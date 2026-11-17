import type { PlatformClient } from './client'
import {
  answeredQuestionCount,
  buildFillerSessions,
  capHoldByExamLength,
  DEFAULT_EXAM_RUN_CONFIG,
  examProgressScore,
  isExamComplete,
  planExamRound,
  type ExamRoundPlan,
  type ExamRunConfig,
  type PlannedExamSession
} from './exam-planner'
import type { ExamRuntimeDto } from '../../shared/ipc'
import { ensureExamBank } from './bank-switch'
import type { PaperMetaStore } from './paper-meta-store'
import { buildExamAnswer } from './exam-parsers'
import {
  todayKey,
  type ExamSessionStore,
  type PersistedExamRound,
  type PersistedExamRun,
  type PersistedExamSession
} from './exam-session-store'
import type {
  AccumulateRecord,
  ExamAchievement,
  ExamPaper,
  ExamSettlementResult,
  TaskBoard
} from './types'

/**
 * 补交串行闸门：多账号同时漏记时，补交请求排队执行，
 * 避免挤在平台写闸门里排队超时。
 */
let repairQueue: Promise<unknown> = Promise.resolve()
function withRepairLock<T>(task: () => Promise<T>): Promise<T> {
  const run = repairQueue.then(task, task)
  repairQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

export interface ExamRunnerOptions extends ExamRunConfig {
  /** 状态文件归属的账号标识，用于区分多账号。 */
  accountKey?: string
  /** 预设题库 ID；每轮开考前会核对并按需切换。 */
  bankId?: string
  /** 账号开始时刚对齐题库的时间戳；短时间内不重复核对。 */
  bankAlignedAt?: number
  paperId?: string
  /** 仅用于联调：覆盖计划中的挂机秒数。 */
  holdOverrideSeconds?: number
  /** 强制单轮场次；用于联调时压缩墙钟时间。 */
  forcedSessions?: number
  /** 距零点不足多少分钟就停止开新场，默认 5 分钟。 */
  stopBeforeMidnightMinutes?: number
  /** 整轮截止时间（epoch ms）；留出结算预留时间后不再开新场。 */
  deadlineAt?: number
  /** 相邻交卷间隔的随机抖动秒数，避免同类型多场在同一秒提交。 */
  submitGapJitterSeconds?: number
  /** 不传时不做持久化。 */
  store?: ExamSessionStore
  /** 试卷题数缓存；用于排程时使用实测题量而不是默认估值。 */
  paperMeta?: PaperMetaStore
  /** 本轮/场次运行状态变化；传 null 表示本轮结束。 */
  onState?: (state: ExamRuntimeDto | null) => void
  /** 停止指令；只在轮次之间与开考之前生效。 */
  signal?: AbortSignal
  /** 每场复核后刷新界面进度（任务板 + 今日积分）。 */
  refreshProgress?: () => Promise<void>
}

export interface SessionRunResult {
  label: string
  ksmxid: string
  type: 1 | 2
  submitSuccess: boolean
  settlement: ExamSettlementResult | null
  achievement: ExamAchievement | null
  points: number
  pointed: boolean
  repaired: number
  ledgerAvailable: boolean
  message: string
}

export interface RoundRunResult {
  round: number
  plan: ExamRoundPlan
  opened: number
  sessions: SessionRunResult[]
  before: TaskBoard
  after: TaskBoard
  /** 本轮开始/结束时的今日学习秒数；读不到时为 null。 */
  studySecondsBefore: number | null
  studySecondsAfter: number | null
  /** 本轮开始/结束时的手机练习已答题数。 */
  questionsBefore: number
  questionsAfter: number
  /** 本轮所有场次题数之和；与实际增量不一致说明平台漏记。 */
  expectedQuestions: number
  progressed: boolean
}

export interface ExamLoopResult {
  rounds: RoundRunResult[]
  board: TaskBoard
  complete: boolean
}

interface VerificationResult {
  points: number
  achievement: ExamAchievement | null
  ledgerAvailable: boolean
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}

/** 题库核对结果的有效期；期间不重复请求平台。 */
const BANK_VERIFY_CACHE_MS = 5 * 60 * 1000
/** 积分明细读取失败后的重试等待（毫秒）；只重试一次，避免拖长复核。 */
const LEDGER_RETRY_DELAY_MS = 2000

/** 会话 ID 脱敏：保留前 6 位与后 4 位。 */
function maskKsmxid(value: string): string {
  return value.length <= 10 ? value : `${value.slice(0, 6)}••••${value.slice(-4)}`
}

async function waitUntil(timestamp: number): Promise<void> {
  const remaining = timestamp - Date.now()
  if (remaining > 0) {
    await delay(remaining)
  }
}

function toSessionResult(session: PersistedExamSession): SessionRunResult {
  return {
    label: session.label,
    ksmxid: session.ksmxid,
    type: session.type,
    submitSuccess: session.submitSuccess,
    settlement: session.settlement,
    achievement: session.achievement,
    points: session.points,
    pointed: session.points > 0,
    repaired: session.repaired,
    ledgerAvailable: session.ledgerAvailable,
    message: session.message
  }
}

/**
 * 单账号多轮考试执行器。
 * 负责：开考间隔、并行挂机、逐场交卷、逐场复核、立即补交、轮次循环。
 * 传入 store 后，未完成的轮次会落盘，重启后从上次阶段继续。
 */
export class ExamRunner {
  private readonly client: PlatformClient
  private readonly options: ExamRunnerOptions
  private readonly onProgress?: (message: string) => void
  private readonly store?: ExamSessionStore
  private state: PersistedExamRun
  private questionCountHint?: number
  /** 心跳提示「时间到 / 已收卷」的场次，需要立即交卷。 */
  private readonly forcedSubmissions = new Set<string>()
  /** 正在处理的场次与预计交卷时间，仅用于界面展示。 */
  private activeSession: PersistedExamSession | null = null
  private nextSubmitAt: number | null = null
  private paperName = ''
  /** 最近一次题库核对通过的时间；用于避免每轮重复请求。 */
  private lastBankVerifiedAt = 0

  constructor(
    client: PlatformClient,
    options: Partial<ExamRunnerOptions> = {},
    onProgress?: (message: string) => void
  ) {
    this.client = client
    this.options = { ...DEFAULT_EXAM_RUN_CONFIG, ...options }
    this.onProgress = onProgress
    this.store = this.options.store
    this.state = {
      version: 1,
      accountKey: this.options.accountKey ?? 'default',
      dateKey: todayKey(),
      updatedAt: Date.now(),
      activeRound: null,
      complete: false
    }
  }

  /** 推送本轮运行状态给界面；没有活动轮次时推送 null。 */
  private emitRuntime(): void {
    const onState = this.options.onState
    if (!onState) {
      return
    }

    const round = this.state.activeRound
    if (!round) {
      onState(null)
      return
    }

    const session = this.activeSession
    onState({
      round: round.round,
      paperName: this.paperName,
      bankName: this.client.getBankName(),
      holdSeconds: this.options.holdOverrideSeconds ?? round.plan.holdSeconds,
      sessionCount: round.plan.sessions.length,
      currentIndex: session ? round.sessions.indexOf(session) + 1 : 0,
      currentLabel: session?.label ?? '',
      currentType: session?.type ?? 1,
      currentStage: session?.stage ?? '',
      questionCount: session?.questionCount ?? 0,
      ksmxidMasked: session ? maskKsmxid(session.ksmxid) : '',
      nextSubmitAt: this.nextSubmitAt,
      sessions: round.sessions.map((item) => ({
        label: item.label,
        type: item.type,
        purpose: item.purpose ?? 'points',
        stage: item.stage,
        questionCount: item.questionCount,
        points: item.points,
        message: item.message
      }))
    })
  }

  /** 收尾当前轮并清空界面状态。 */
  private clearRound(): void {
    this.state.activeRound = null
    this.activeSession = null
    this.nextSubmitAt = null
    this.saveState()
    this.emitRuntime()
  }

  async run(): Promise<ExamLoopResult> {
    this.state = this.loadState()
    const rounds: RoundRunResult[] = []
    let noProgress = 0

    const active = this.state.activeRound
    if (active) {
      // 恢复未完成的轮次前也核对一次题库
      await this.verifyBankOrThrow()
      this.questionCountHint =
        active.sessions.reduce((max, session) => Math.max(max, session.questionCount), 0) ||
        undefined

      const board = await this.client.getTaskBoard()
      if (isExamComplete(board)) {
        this.clearRound()
        this.state.complete = true
        this.saveState()
        return { rounds, board, complete: true }
      }

      this.onProgress?.(
        `【考试】恢复第 ${active.round} 轮：已开考 ${active.sessions.length} 场，继续交卷`
      )
      const result = await this.completeRound(active)
      rounds.push(result)
      if (!result.progressed) {
        noProgress = 1
      }
    }

    const firstRound = (active?.round ?? 0) + 1
    for (let round = firstRound; round <= this.options.maxRounds; round += 1) {
      // 每轮开考前核对题库：与预设不一致就先切换并复核，失败则跳过该账号
      await this.verifyBankOrThrow()

      const before = await this.client.getTaskBoard()
      if (isExamComplete(before)) {
        this.clearRound()
        this.state.complete = true
        this.saveState()
        return { rounds, board: before, complete: true }
      }

      if (todayKey() !== this.state.dateKey) {
        this.onProgress?.('【考试】已跨天，不再开新场')
        return this.finish(before, rounds)
      }

      if (this.shouldStopOpening()) {
        this.onProgress?.(
          `【考试】距截止时间（或零点）不足 ${this.options.stopBeforeMidnightMinutes ?? 5} 分钟，不再开新场`
        )
        return this.finish(before, rounds)
      }

      if (this.options.signal?.aborted) {
        this.onProgress?.('【考试】已收到停止指令，不再开新场')
        return this.finish(before, rounds)
      }

      const studySeconds = await this.readStudySeconds()
      const knownQuestions =
        this.options.paperMeta?.get(this.options.paperId ?? '') ?? this.questionCountHint
      const plan = planExamRound(
        before,
        this.options,
        knownQuestions,
        studySeconds ?? 0,
        this.options.forcedSessions ?? 0
      )
      if (!plan) {
        return this.finish(before, rounds)
      }

      this.onProgress?.(
        `【考试】第 ${round} 轮计划：${plan.sessions.length} 场（模拟 ${plan.sessions.filter((s) => s.type === 1).length} / 手机 ${plan.sessions.filter((s) => s.type === 2).length}），每场挂机 ${this.options.holdOverrideSeconds ?? plan.holdSeconds} 秒` +
          (studySeconds === null ? '，未读到今日学习时长' : `，今日已学 ${studySeconds} 秒`)
      )
      const result = await this.startRound(round, plan, before, studySeconds)
      rounds.push(result)

      if (result.progressed) {
        noProgress = 0
      } else {
        noProgress += 1
      }

      if (this.options.stopWhenNoProgress && noProgress >= 2) {
        this.onProgress?.('【考试】连续两轮任务板无增长，停止开新场')
        break
      }
    }

    return this.finish(await this.client.getTaskBoard(), rounds)
  }

  private async startRound(
    round: number,
    plan: ExamRoundPlan,
    before: TaskBoard,
    studySeconds: number | null
  ): Promise<RoundRunResult> {
    const paper = await this.resolvePaper(this.options.paperId)
    if (!paper) {
      throw new Error('当前题库没有可考试卷')
    }

    const active: PersistedExamRound = {
      round,
      paperId: paper.paperId,
      plan,
      before,
      sessions: [],
      lastSubmitAt: 0,
      reviewFinishedAt: 0,
      studyBeforeSeconds: studySeconds
    }
    this.state.activeRound = active
    this.paperName = paper.paperName
    this.activeSession = null
    this.nextSubmitAt = null
    this.saveState()
    this.emitRuntime()

    return this.completeRound(active, paper)
  }

  /** 开考并跟进本轮的每一场；可重复调用，按阶段跳过已完成步骤。 */
  private async completeRound(
    active: PersistedExamRound,
    knownPaper?: ExamPaper | null
  ): Promise<RoundRunResult> {
    let paper = knownPaper
    if (paper === undefined) {
      paper = await this.resolvePaper(active.paperId)
      if (!paper) {
        this.onProgress?.('【考试】当前题库没有可考试卷，停止开新场')
      }
    }
    if (paper) {
      this.paperName = paper.paperName
    }
    this.emitRuntime()

    const heartbeatTimer = setInterval(() => this.sendHeartbeats(active), 60_000)
    try {
      await this.openSessions(active, paper ?? null)

      if (active.sessions.length === 0) {
        const after = await this.client.getTaskBoard()
        this.clearRound()
        return {
          round: active.round,
          plan: active.plan,
          opened: 0,
          sessions: [],
          before: active.before,
          after,
          studySecondsBefore: active.studyBeforeSeconds ?? null,
          studySecondsAfter: null,
          questionsBefore: this.boardQuestions(active.before),
          questionsAfter: this.boardQuestions(after),
          expectedQuestions: 0,
          progressed: false
        }
      }

      await this.submitAll(active)
    } finally {
      clearInterval(heartbeatTimer)
    }

    const after = await this.client.getTaskBoard()
    const studySecondsAfter = await this.readStudySeconds()
    const studyProgressed =
      studySecondsAfter !== null &&
      active.studyBeforeSeconds != null &&
      studySecondsAfter > active.studyBeforeSeconds

    const questionsBefore = this.boardQuestions(active.before)
    const questionsAfter = this.boardQuestions(after)
    const expectedQuestions = active.sessions.reduce(
      (sum, session) => sum + session.questionCount,
      0
    )
    const missedQuestions = expectedQuestions - (questionsAfter - questionsBefore)

    if (studySecondsAfter !== null && active.studyBeforeSeconds != null) {
      this.onProgress?.(
        `【考试】第 ${active.round} 轮学习时长：${active.studyBeforeSeconds} → ${studySecondsAfter} 秒（+${studySecondsAfter - active.studyBeforeSeconds}）`
      )
    }

    if (missedQuestions > 0) {
      this.onProgress?.(
        `【考试】平台少记 ${missedQuestions} 题（期望 ${expectedQuestions}，实际 ${questionsAfter - questionsBefore}），下一轮补场次`
      )
    }

    const result: RoundRunResult = {
      round: active.round,
      plan: active.plan,
      opened: active.sessions.length,
      sessions: active.sessions.map(toSessionResult),
      before: active.before,
      after,
      studySecondsBefore: active.studyBeforeSeconds ?? null,
      studySecondsAfter,
      questionsBefore,
      questionsAfter,
      expectedQuestions,
      progressed: examProgressScore(after) > examProgressScore(active.before) || studyProgressed
    }

    this.state.activeRound = null
    this.activeSession = null
    this.nextSubmitAt = null
    this.saveState()
    this.emitRuntime()
    return result
  }

  /**
   * 首场开考拿到真实题数后，按实测题数重算本轮场次。
   *
   * 排程在开考前只能按预设题量估算；这里用实测值把「手机练习 300 题 /
   * 签到 50 题」所需的手机场次补齐或截断，避免首轮排少了再跑一轮。
   */
  private adjustPlanForLearnedQuestionCount(
    active: PersistedExamRound,
    questionCount: number
  ): void {
    if (!Number.isFinite(questionCount) || questionCount <= 0) {
      return
    }

    const exercises = active.before.items.find((item) => item.criterion === 'MobileExercises')
    if (!exercises) {
      return
    }

    const answered = answeredQuestionCount(exercises.state ?? '')
    const target = exercises.maxAccumulate * this.options.exercisesQuestionsPerPoint
    const questionGap = Math.max(0, target - answered)
    if (questionGap <= 0) {
      return
    }

    // 平台统计「已答」时同时包含模拟考试与手机考试的答题，挂机时长两者也都计入；
    // 因此题数与签到缺口都按「总场次」折算，补位场再按「手机/模拟交替」追加，
    // 与规划阶段（planExamRound）的策略保持一致。
    const mockCount = active.plan.sessions.filter((s) => s.type === 1).length
    const mobileCount = active.plan.sessions.filter((s) => s.type === 2).length
    const currentTotal = active.plan.sessions.length

    const totalForExercises = Math.ceil(questionGap / questionCount)
    const totalForSignin =
      answered < this.options.checkinRequiredQuestions
        ? Math.ceil((this.options.checkinRequiredQuestions - answered) / questionCount)
        : 0

    // 目标总场次：至少覆盖题数与签到门槛，且不超过单轮上限
    const targetTotal = Math.min(
      this.options.maxSessions,
      Math.max(currentTotal, totalForExercises, totalForSignin)
    )

    const opened = new Set(active.sessions.map((session) => session.label))
    if (targetTotal > currentTotal) {
      // 补齐场次：手机/模拟交替（与规划阶段一致）
      const extra = buildFillerSessions({ mock: mockCount, mobile: mobileCount }, targetTotal)
      active.plan.sessions = [...active.plan.sessions, ...extra]
    } else if (targetTotal < currentTotal) {
      // 仅当单轮上限调小才可能走到这里：从尾部移除未开考的补位场
      let removable = currentTotal - targetTotal
      const kept = [...active.plan.sessions]
      for (let index = kept.length - 1; index >= 0 && removable > 0; index -= 1) {
        const session = kept[index]
        if (session.purpose === 'filler' && !opened.has(session.label)) {
          kept.splice(index, 1)
          removable -= 1
        }
      }
      active.plan.sessions = kept
    } else {
      return
    }

    active.plan.sessions = active.plan.sessions.map((session, index) => ({
      ...session,
      index: index + 1
    }))
    active.plan.requiredSessions = active.plan.sessions.length
    active.plan.partial = false

    // 场次变了，单场挂机时长随之重算（按剩余时长缺口摊薄）。
    const studyItem = active.before.items.find((item) => item.criterion === 'StudyTime')
    const studyGap =
      studyItem && studyItem.curAccumulate < studyItem.maxAccumulate
        ? Math.max(
            0,
            this.options.requiredStudySeconds - Math.max(0, active.studyBeforeSeconds ?? 0)
          )
        : 0
    if (studyGap > 0 && active.plan.sessions.length > 0) {
      const raw =
        Math.ceil((studyGap + this.options.studyBufferSeconds) / active.plan.sessions.length / 60) *
        60
      active.plan.holdSeconds = Math.min(
        this.options.maxHoldSeconds,
        Math.max(this.options.minHoldSeconds, raw)
      )
    }

    this.saveState()
    this.emitRuntime()
    this.onProgress?.(
      `【考试】实测每场 ${questionCount} 题，本轮计划调整为 ${active.plan.sessions.length} 场` +
        `（手机练习缺 ${questionGap} 题）`
    )
  }

  private async openSessions(active: PersistedExamRound, paper: ExamPaper | null): Promise<void> {
    let lastActionAt = active.sessions.reduce((max, session) => Math.max(max, session.openedAt), 0)

    for (let index = 0; index < active.plan.sessions.length && paper; index += 1) {
      const item = active.plan.sessions[index]
      if (active.sessions.some((session) => session.label === item.label)) {
        continue
      }

      if (this.options.signal?.aborted) {
        this.onProgress?.('【考试】已收到停止指令，跳过剩余开考')
        break
      }

      if (this.shouldStopOpening() || todayKey() !== this.state.dateKey) {
        this.onProgress?.('【考试】临近截止时间或已跨天，跳过剩余开考')
        break
      }

      if (lastActionAt > 0) {
        await waitUntil(lastActionAt + this.options.createGapSeconds * 1000)
      }

      try {
        this.onProgress?.(
          `【考试】开考 ${item.label}（第 ${index + 1}/${active.plan.sessions.length} 场）`
        )
        const ksmxid = await this.client.createExam(paper.paperId, item.type)
        const entered = await this.client.enterExam(ksmxid, item.style)
        if (!entered.success) {
          this.onProgress?.(
            `【考试】${item.label} 进入失败：${entered.message || '平台未返回原因'}`
          )
          lastActionAt = Date.now()
          continue
        }

        await delay(300)
        const page = await this.client.getExamPage()
        const answer = buildExamAnswer(page.allQuestionArray)
        const questionCount = answer.split('|').length
        const firstLearn = this.questionCountHint === undefined
        this.questionCountHint ??= questionCount
        this.options.paperMeta?.set(active.paperId, questionCount)
        if (firstLearn) {
          this.adjustPlanForLearnedQuestionCount(active, questionCount)
        }

        active.sessions.push({
          label: item.label,
          ksmxid,
          type: item.type,
          style: item.style,
          purpose: item.purpose ?? 'points',
          examLengthMinutes: page.examLengthMinutes,
          settleAttempts: 0,
          pointsCredited: 0,
          voidReason: null,
          answer,
          rsaPublicKeyXml: page.rsaPublicKeyXml,
          openedAt: Date.now(),
          questionCount,
          stage: 'opened',
          submitAt: null,
          settledAt: null,
          verifiedAt: null,
          submitSuccess: false,
          settlement: null,
          achievement: null,
          points: 0,
          repaired: 0,
          saturated: false,
          ledgerAvailable: false,
          message: ''
        })
        lastActionAt = Date.now()
        this.saveState()
        this.emitRuntime()
      } catch (error) {
        lastActionAt = Date.now()
        this.onProgress?.(
          `【考试】${item.label} 开考失败：${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
  }

  private async submitAll(active: PersistedExamRound): Promise<void> {
    for (const session of active.sessions) {
      if (session.stage === 'verified') {
        continue
      }

      await this.submitSession(active, session)
    }
  }

  private async submitSession(
    active: PersistedExamRound,
    session: PersistedExamSession
  ): Promise<void> {
    const rawHoldSeconds = this.options.holdOverrideSeconds ?? active.plan.holdSeconds
    const holdSeconds = capHoldByExamLength(rawHoldSeconds, session.examLengthMinutes ?? 0)

    if (session.stage === 'opened') {
      const target = session.openedAt + Math.max(0, holdSeconds) * 1000
      const jitterMs = this.randomSubmitJitterMs()
      const earliest = Math.max(
        target,
        active.lastSubmitAt + this.options.submitGapSeconds * 1000 + jitterMs,
        active.reviewFinishedAt
      )
      this.activeSession = session
      this.nextSubmitAt = earliest
      this.emitRuntime()
      await this.waitForSubmit(earliest, session.ksmxid)
      this.nextSubmitAt = null

      this.onProgress?.(
        `【考试】交卷 ${session.label}（已挂机 ${holdSeconds} 秒，题数 ${session.questionCount}）`
      )
      const submit = await this.client.submitAnswers(session.answer, session.ksmxid)
      active.lastSubmitAt = Date.now()
      session.submitAt = active.lastSubmitAt
      session.submitSuccess = submit.success

      const forced = this.forcedSubmissions.has(session.ksmxid)
      this.forcedSubmissions.delete(session.ksmxid)

      if (!submit.success && !forced) {
        session.stage = 'verified'
        session.verifiedAt = active.lastSubmitAt
        session.message = `交卷失败：${submit.message || '平台未返回原因'}`
        this.activeSession = null
        this.saveState()
        this.emitRuntime()
        return
      }

      if (!submit.success) {
        this.onProgress?.(
          `${session.label} 交卷失败（${submit.message || '平台未返回原因'}），继续尝试结算`
        )
      }

      session.stage = 'submitted'
      this.saveState()
      this.emitRuntime()
    }

    if (session.stage === 'submitted') {
      try {
        session.settlement = await this.settle(session)
      } catch (error) {
        session.settlement = null
        this.onProgress?.(
          `【考试】${session.label} 结算失败：${error instanceof Error ? error.message : String(error)}`
        )
      }
      session.settledAt = Date.now()
      session.stage = 'settled'
      this.onProgress?.(
        session.settlement
          ? `【考试】${session.label} 结算完成：${session.settlement.score} 分，${session.settlement.passed ? '合格' : '不合格'}`
          : `【考试】${session.label} 结算未返回结果`
      )
      this.saveState()
      this.emitRuntime()
    }

    if (session.stage === 'settled') {
      // 补位场只为补题数/时长，积分任务已封顶，0 分属正常，不校验也不补交。
      if ((session.purpose ?? 'points') === 'filler') {
        session.points = 0
        session.ledgerAvailable = true
        session.achievement = null
        session.message = '补位场：只补题数/时长，不计积分'
        session.stage = 'verified'
        session.verifiedAt = Date.now()
        active.reviewFinishedAt = session.verifiedAt
        this.activeSession = null
        this.nextSubmitAt = null
        this.onProgress?.(`【考试】${session.label} 补位场完成（只补题数/时长，不计积分）`)
        await this.options.refreshProgress?.()
        this.saveState()
        this.emitRuntime()
        return
      }

      await waitUntil((session.settledAt ?? Date.now()) + this.options.reviewGapSeconds * 1000)
      let verification = await this.verify(session)

      // 明细里没这笔就补交；补到到账为止，maxRepairAttempts 只作防失控的安全上限。
      while (
        verification.ledgerAvailable &&
        verification.points === 0 &&
        session.repaired < this.options.maxRepairAttempts
      ) {
        session.repaired += 1
        await waitUntil(active.lastSubmitAt + this.options.submitGapSeconds * 1000)
        this.onProgress?.(`【考试】${session.label} 积分未到账，第 ${session.repaired} 次补交`)
        try {
          const submit = await withRepairLock(() =>
            this.client.submitAnswers(session.answer, session.ksmxid)
          )
          active.lastSubmitAt = Date.now()
          session.submitAt = active.lastSubmitAt
          session.submitSuccess = submit.success
          if (!submit.success) {
            this.saveState()
            break
          }

          session.stage = 'submitted'
          this.saveState()
          this.emitRuntime()
          session.settlement = await withRepairLock(() => this.settle(session))
          session.settledAt = Date.now()
          session.stage = 'settled'
          this.saveState()
          this.emitRuntime()
        } catch (error) {
          this.onProgress?.(
            `【考试】${session.label} 补交失败，先放弃本次补交：${error instanceof Error ? error.message : String(error)}`
          )
          this.saveState()
          break
        }

        await waitUntil(session.settledAt + this.options.reviewGapSeconds * 1000)
        verification = await this.verify(session)
      }

      session.achievement = verification.achievement
      session.points = verification.points
      session.ledgerAvailable = verification.ledgerAvailable
      session.message = verification.ledgerAvailable
        ? verification.points > 0
          ? `已到账 ${verification.points} 分`
          : `补交 ${session.repaired} 次仍未到账（疑似漏记）`
        : '积分流水不可用，未核验'
      session.stage = 'verified'
      session.verifiedAt = Date.now()
      active.reviewFinishedAt = session.verifiedAt
      this.activeSession = null
      this.nextSubmitAt = null
      this.onProgress?.(`【考试】${session.label} 复核：${session.message}`)
      await this.options.refreshProgress?.()
      this.saveState()
      this.emitRuntime()
    }
  }

  private async resolvePaper(paperId?: string): Promise<ExamPaper | null> {
    const papers = await this.client.getPapers()
    if (papers.length === 0) {
      return null
    }

    if (!paperId) {
      throw new Error('未设置可考试卷，已跳过该账号')
    }

    const matched = papers.find((item) => item.paperId === paperId)
    if (matched) {
      return matched
    }

    throw new Error('预设试卷不在当前可考卷列表中，已跳过该账号')
  }

  /** 核对预设题库；不一致时切换并复核，失败抛错跳过该账号。 */
  private async verifyBankOrThrow(): Promise<void> {
    if (!this.options.bankId) {
      return
    }

    // 账号开始时刚对齐过，短时间内无需重复核对（每轮都查会多一次请求）
    const verifiedAt = Math.max(this.options.bankAlignedAt ?? 0, this.lastBankVerifiedAt)
    if (verifiedAt > 0 && Date.now() - verifiedAt < BANK_VERIFY_CACHE_MS) {
      return
    }

    const result = await ensureExamBank(
      this.client,
      this.options.bankId,
      (message) => this.onProgress?.(message),
      { signal: this.options.signal }
    )
    if (!result.ok) {
      throw new Error(`题库复核失败，已跳过该账号：${result.message}`)
    }

    this.lastBankVerifiedAt = Date.now()
  }

  private settle(session: PersistedExamSession): Promise<ExamSettlementResult> {
    return session.type === 2
      ? this.client.settleMobileExam(session.ksmxid, session.rsaPublicKeyXml)
      : this.client.settleMockExam(session.ksmxid)
  }

  /** 今日学习秒数；接口不可用时返回 null。 */
  private async readStudySeconds(): Promise<number | null> {
    try {
      const stat = await this.client.getStudyTimeStat()
      return stat.todaySeconds
    } catch {
      return null
    }
  }

  /** 任务板「手机练习已答 N 题」。 */
  private boardQuestions(board: TaskBoard): number {
    const item = board.items.find((entry) => entry.criterion === 'MobileExercises')
    return answeredQuestionCount(item?.state ?? '')
  }

  /** 交卷间隔的随机抖动；未配置时为 0。 */
  private randomSubmitJitterMs(): number {
    const jitterSeconds = Math.max(0, this.options.submitGapJitterSeconds ?? 0)
    return jitterSeconds > 0 ? Math.floor(Math.random() * (jitterSeconds + 1)) * 1000 : 0
  }

  /** 距截止时间（或零点）不足预留时间时不再开新场。 */
  private shouldStopOpening(): boolean {
    const reserveMs = (this.options.stopBeforeMidnightMinutes ?? 5) * 60 * 1000
    const now = Date.now()

    if (this.options.deadlineAt && now + reserveMs >= this.options.deadlineAt) {
      return true
    }

    const date = new Date(now)
    const minutes = date.getHours() * 60 + date.getMinutes()
    return 24 * 60 - minutes <= (this.options.stopBeforeMidnightMinutes ?? 5)
  }

  /** 网页版考试期间每 60 秒一次心跳；提示时间到/已收卷时提前交卷。 */
  private sendHeartbeats(active: PersistedExamRound): void {
    for (const session of active.sessions) {
      if (session.stage !== 'opened') {
        continue
      }

      void this.client
        .heartbeatExam(session.ksmxid, session.type)
        .then((body) => {
          if (!/时间到|已收卷/.test(body) || this.forcedSubmissions.has(session.ksmxid)) {
            return
          }

          this.forcedSubmissions.add(session.ksmxid)
          this.onProgress?.(
            `【考试】${session.label} 平台提示「${body.trim().slice(0, 20)}」，提前交卷`
          )
        })
        .catch(() => {
          // 心跳失败不阻断考试流程
        })
    }
  }

  /** 等待到交卷时间；若心跳提示需要立即交卷则提前返回。 */
  private async waitForSubmit(timestamp: number, ksmxid: string): Promise<void> {
    while (Date.now() < timestamp && !this.forcedSubmissions.has(ksmxid)) {
      await delay(Math.min(2_000, Math.max(200, timestamp - Date.now())))
    }
  }

  private async verify(session: PersistedExamSession): Promise<VerificationResult> {
    let ledgerAvailable = true
    let records: AccumulateRecord[] = []
    // 明细接口偶发抖动（超时/网络重置）：重试一次，
    // 避免把「接口暂时不可用」误判成「未核验」，导致该场积分查不到。
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        records = await this.client.getRecentAccumulate(100, 1)
        ledgerAvailable = true
        break
      } catch {
        ledgerAvailable = false
        if (attempt < 2) {
          this.onProgress?.('【考试】积分明细读取失败，2 秒后重试')
          await waitUntil(Date.now() + LEDGER_RETRY_DELAY_MS)
        }
      }
    }

    let achievements: ExamAchievement[] = []
    try {
      achievements = await this.client.getAchievements(session.type === 2 ? '手机自测' : '手机模拟')
    } catch {
      // 学习统计读取失败不影响流水判断。
    }

    const points = records
      .filter((record) => record.examDetailId.toLowerCase() === session.ksmxid.toLowerCase())
      .reduce((sum, record) => sum + record.accumulate, 0)
    const achievement =
      achievements.find(
        (item) => item.examDetailId.toLowerCase() === session.ksmxid.toLowerCase()
      ) ?? null

    return { points, achievement, ledgerAvailable }
  }

  private loadState(): PersistedExamRun {
    const accountKey = this.options.accountKey ?? 'default'
    const dateKey = todayKey()
    const stored = this.store?.load() ?? null

    if (
      stored &&
      stored.accountKey === accountKey &&
      stored.dateKey === dateKey &&
      !stored.complete
    ) {
      return stored
    }

    return {
      version: 1,
      accountKey,
      dateKey,
      updatedAt: Date.now(),
      activeRound: null,
      complete: false
    }
  }

  private saveState(): void {
    if (!this.store) {
      return
    }

    this.state.updatedAt = Date.now()
    this.store.save(this.state)
  }

  private finish(board: TaskBoard, rounds: RoundRunResult[]): ExamLoopResult {
    const complete = isExamComplete(board)
    this.clearRound()
    this.state.complete = complete
    this.saveState()
    return { rounds, board, complete }
  }
}

export type { PlannedExamSession }
