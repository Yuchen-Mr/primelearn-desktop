import type { PlatformClient } from './client'
import {
  answeredQuestionCount,
  buildFillerSessions,
  capHoldByExamLength,
  isSessionSettledOk,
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
import { formatDuration, formatError } from './format'
import { computeSettleDeadline, shouldStopOpening } from './exam-timing'
import {
  todayKey,
  type ExamSessionStore,
  type PersistedExamRound,
  type PersistedExamRun,
  type PersistedExamSession
} from './exam-session-store'
import type { ExamAchievement, ExamPaper, ExamSettlementResult, TaskBoard } from './types'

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
  /** 结构化埋点；每场关键阶段一条。 */
  onTelemetry?: (event: Record<string, unknown>) => void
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

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}

/** 题库核对结果的有效期；期间不重复请求平台。 */
const BANK_VERIFY_CACHE_MS = 5 * 60 * 1000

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
    // 收尾前把未结算成功的场次挪到 pendingSessions，避免随轮次一起丢失
    const sessions = this.state.activeRound?.sessions ?? []
    const keep = sessions.filter((s) => s.stage !== 'verified' && !s.voidReason)
    if (keep.length > 0) {
      const merged = [...(this.state.pendingSessions ?? [])]
      for (const s of keep) {
        if (!merged.some((m) => m.ksmxid === s.ksmxid)) {
          merged.push({ ...s, voidReason: s.voidReason ?? null })
        }
      }
      this.state.pendingSessions = merged
    }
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

    // 先尝试恢复上一轮遗留的未结算场次（当日有效；不跨日）
    await this.recoverPendingSessions()

    // 平台仍存在的未完成考试：直接续考、交卷、结算；不依赖成绩记录
    const resumePaper = await this.resolvePaper(this.options.paperId)
    if (resumePaper) {
      await this.resumePlatformUnfinished(resumePaper.paperId)
    }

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
        this.onProgress?.(`【考试】剩余时间不足以完成挂机与结算预留，不再开新场`)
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
        `【考试】第 ${round} 轮：${plan.sessions.length} 场（模拟考试 ${plan.sessions.filter((s) => s.type === 1).length} / 手机考试 ${plan.sessions.filter((s) => s.type === 2).length}），` +
          `单场挂机 ${formatDuration(this.options.holdOverrideSeconds ?? plan.holdSeconds)}` +
          (studySeconds === null
            ? '；未读到今日练习时长'
            : `；今日练习时长 ${formatDuration(studySeconds)}`)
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

  /** 继续并交卷平台已有的未完成考试；不依赖成绩记录，以任务板分数判断是否已满。 */
  private async resumePlatformUnfinished(paperId?: string): Promise<void> {
    if (!paperId) return
    for (const type of [2, 3] as const) {
      let list
      try {
        list = await this.client.getUnfinishedExams(type)
      } catch (error) {
        this.onProgress?.(`【考试】读取未完成考试失败：${formatError(error)}`)
        continue
      }
      for (const item of list) {
        if (item.paperId && item.paperId !== paperId) continue
        const isMock = item.examType.includes('模拟')
        const criterion = isMock ? 'MockExam' : 'MobileExam'
        const boardBefore = await this.client.getTaskBoard()
        const task = boardBefore.items.find((entry) => entry.criterion === criterion)
        if (task && task.curAccumulate >= task.maxAccumulate) {
          this.onProgress?.(
            `【考试】${item.examType} 已满，跳过未完成场次 ${item.examDetailId.slice(0, 8)}`
          )
          continue
        }
        this.onProgress?.(
          `【考试】继续未完成 ${item.examType}（${item.examDetailId.slice(0, 8)}）：补交并结算`
        )
        try {
          const style = isMock ? 1 : 0
          let entered = await this.client.enterExam(item.examDetailId, style)
          if (!entered.success) {
            entered = await this.client.enterExam(item.examDetailId, isMock ? 0 : 1)
          }
          if (!entered.success) {
            this.onProgress?.(
              `【考试】继续 ${item.examDetailId.slice(0, 8)} 失败：${entered.message}`
            )
            continue
          }
          await delay(300)
          const page = await this.client.getExamPage()
          const answer = buildExamAnswer(page.allQuestionArray)
          const submit = await this.client.submitAnswers(answer, item.examDetailId, isMock ? 1 : 2)
          if (!submit.success) {
            this.onProgress?.(
              `【考试】继续 ${item.examDetailId.slice(0, 8)} 交卷失败：${submit.message}`
            )
            continue
          }
          const settlement = isMock
            ? await this.client.settleMockExam(item.examDetailId, page.rsaPublicKeyXml)
            : await this.client.settleMobileExam(item.examDetailId, page.rsaPublicKeyXml)
          this.onProgress?.(`【考试】补交未完成 ${item.examType}：${settlement.score} 分`)
          const boardAfter = await this.client.getTaskBoard()
          const taskAfter = boardAfter.items.find((entry) => entry.criterion === criterion)
          if (taskAfter && taskAfter.curAccumulate >= taskAfter.maxAccumulate) {
            this.onProgress?.(`【考试】${item.examType} 已满，停止补交`)
          }
        } catch (error) {
          this.onProgress?.(
            `【考试】补交未完成 ${item.examDetailId.slice(0, 8)} 异常：${formatError(error)}`
          )
        }
      }
    }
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
    // 题数口径以后台任务板缺口为准，而不是本轮计划场次×题数。
    const expectedQuestions = Math.max(0, active.plan.exercisesQuestionGap)
    const missedQuestions = expectedQuestions - (questionsAfter - questionsBefore)

    if (studySecondsAfter !== null && active.studyBeforeSeconds != null) {
      this.onProgress?.(
        `【练习时长】第 ${active.round} 轮：${formatDuration(active.studyBeforeSeconds ?? 0)} → ${formatDuration(studySecondsAfter)}` +
          `（+${formatDuration(studySecondsAfter - (active.studyBeforeSeconds ?? 0))}）`
      )
    }

    const exercisesItem = after.items.find((item) => item.criterion === 'MobileExercises')
    const exercisesPoints = exercisesItem?.curAccumulate ?? 0
    const exercisesMax = exercisesItem?.maxAccumulate ?? 0
    const fullQuestions = exercisesMax * (this.options.exercisesQuestionsPerPoint || 50)
    const questionsThisRound = questionsAfter - questionsBefore
    if (exercisesMax > 0) {
      const reached = exercisesPoints >= exercisesMax
      this.onProgress?.(
        reached
          ? `【手机练习】得 ${exercisesPoints}/${exercisesMax} 分（已满），今日已答 ${questionsAfter} 题（本轮 +${questionsThisRound}；满分线 ${fullQuestions} 题）`
          : `【手机练习】得 ${exercisesPoints}/${exercisesMax} 分，今日已答 ${questionsAfter} 题（本轮 +${questionsThisRound}，还差 ${Math.max(0, fullQuestions - questionsAfter)} 题满分）`
      )
    } else {
      this.onProgress?.(`【手机练习】今日已答 ${questionsAfter} 题（本轮 +${questionsThisRound}）`)
    }

    if (missedQuestions > 0) {
      this.onProgress?.(
        `【手机练习】题数少记 ${missedQuestions} 题（本轮计划 ${expectedQuestions} 题、平台实际记 ${questionsThisRound}），下一轮补场次`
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

    // 收尾必须走 clearRound：把未结算成功的场次迁入 pendingSessions，避免丢失
    this.clearRound()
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
        this.onProgress?.('【考试】已收到停止指令，不再开剩余场次')
        break
      }

      if (this.shouldStopOpening(active.plan.holdSeconds) || todayKey() !== this.state.dateKey) {
        this.onProgress?.('【考试】剩余时间不足以完成挂机与结算，不再开剩余场次')
        break
      }

      if (lastActionAt > 0) {
        await waitUntil(lastActionAt + this.options.createGapSeconds * 1000)
      }

      try {
        this.onProgress?.(
          `【考试】开考 ${item.label}（第 ${index + 1}/${active.plan.sessions.length} 场）`
        )
        // 开考前只读守卫：平台若已有未完成考试，仅提示（本地台账才是主闸门）
        try {
          const unfinished = await this.client.existsNoFinish(paper.paperId, item.type)
          // 只在本轮第 1 场提示：后续场次的“未完成”就是本轮刚开的并行场次，提示会误导
          if (unfinished > 0 && index === 0) {
            this.onProgress?.(
              `【考试】提示：平台存在 ${unfinished} 场未完成考试（${item.type === 1 ? '模拟考试' : '手机考试'}），本轮仍按计划开考`
            )
          }
        } catch (error) {
          console.warn('[忽略异常]', error)
          // 守卫失败不阻塞开考
        }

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
        this.options.onTelemetry?.({
          kind: 'exam_opened',
          label: item.label,
          ksmxid,
          type: item.type,
          purpose: item.purpose ?? 'points',
          questionCount,
          examLengthMinutes: page.examLengthMinutes
        })
      } catch (error) {
        lastActionAt = Date.now()
        this.onProgress?.(`【考试】${item.label} 开考失败：${formatError(error)}`)
        this.options.onTelemetry?.({
          kind: 'exam_open_failed',
          label: item.label,
          error: error instanceof Error ? error.message : String(error)
        })
      }
    }
  }

  private async submitAll(active: PersistedExamRound): Promise<void> {
    for (const session of active.sessions) {
      if (session.stage === 'verified') {
        continue
      }

      try {
        await this.submitSession(active, session)
      } catch (error) {
        // 单场异常只影响该场，不终止整轮/整账号
        session.stage = 'verified'
        session.verifiedAt = Date.now()
        session.voidReason = `执行异常：${formatError(error)}`
        session.message = session.voidReason
        this.onProgress?.(`【考试】${session.label}：处理异常，已隔离（${session.message}）`)
        this.activeSession = null
        this.nextSubmitAt = null
        this.saveState()
        this.emitRuntime()
      }
    }
  }

  private async submitSession(
    active: PersistedExamRound,
    session: PersistedExamSession
  ): Promise<void> {
    const rawHoldSeconds = this.options.holdOverrideSeconds ?? active.plan.holdSeconds
    const plannedHold = capHoldByExamLength(rawHoldSeconds, session.examLengthMinutes ?? 0)
    // 挂机抖动 0~60 秒：打散多场同时到期，避免结算洪峰
    const jitterSeconds = plannedHold > 0 ? Math.floor(Math.random() * 61) : 0
    const holdSeconds = capHoldByExamLength(
      plannedHold + jitterSeconds,
      session.examLengthMinutes ?? 0
    )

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
        `【考试】交卷 ${session.label}：挂机 ${formatDuration(holdSeconds)}，${session.questionCount} 题`
      )
      const submit = await this.client.submitAnswers(session.answer, session.ksmxid, session.type)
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

      // 交卷返回值不可信：回读考试记录确认已落库（EndTime 已写入），否则重交一次
      if (submit.success && !(await this.confirmSubmitted(session))) {
        this.onProgress?.(`【考试】交卷 ${session.label}：未确认落库，重交一次`)
        try {
          const again = await this.client.submitAnswers(
            session.answer,
            session.ksmxid,
            session.type
          )
          active.lastSubmitAt = Date.now()
          session.submitAt = active.lastSubmitAt
          session.submitSuccess = again.success
        } catch (error) {
          this.onProgress?.(`【考试】${session.label} 重交失败：${formatError(error)}`)
        }
        if (!(await this.confirmSubmitted(session))) {
          // 2026-11-23：平台的成绩记录 EndTime 可能延迟/不返回，但这不代表答案没交；
          // 继续走结算，以 CloseEndTime 的实际分数/流水为准，避免把成功场次作废。
          session.voidReason = null
          session.message = '未确认落库，继续尝试结算'
          this.onProgress?.(`【考试】${session.label}：未确认落库，继续尝试结算`)
        }
      }

      session.stage = 'submitted'
      this.saveState()
      this.emitRuntime()
    }

    if (session.stage === 'submitted') {
      const result = await this.settleWithRetry(session)
      session.settlement = result
      if (!result) {
        session.stage = 'submitted'
        this.onProgress?.(`【考试】结算 ${session.label}：暂未成功，保留待重试`)
        this.activeSession = null
        this.nextSubmitAt = null
        this.saveState()
        this.emitRuntime()
        return
      }
      session.stage = 'settled'
      session.settledAt = session.settledAt ?? Date.now()
      this.onProgress?.(
        `【考试】结算 ${session.label}：${result.score} 分（${result.passed ? '合格' : '不合格'}）`
      )
      this.saveState()
      this.emitRuntime()
    }

    if (session.stage === 'settled') {
      const purpose = session.purpose ?? 'points'
      await waitUntil((session.settledAt ?? Date.now()) + this.options.reviewGapSeconds * 1000)
      let outcome = await this.readSessionOutcome(session)
      const settledOk = (): boolean => isSessionSettledOk({ ...outcome, purpose })

      // 未出分也未到账：只做一次「重结算」（不重交答案、不重开考）
      if (!settledOk()) {
        session.repaired += 1
        this.onProgress?.(
          `【考试】结算 ${session.label}：未出分也未到账（成绩 0、流水 0、已封顶=${outcome.saturated ? '是' : '否'}），第 ${session.repaired} 次重结算`
        )
        const retry = await this.settleWithRetry(session)
        if (retry) {
          session.settlement = retry
          session.settledAt = Date.now()
          await waitUntil((session.settledAt ?? Date.now()) + this.options.reviewGapSeconds * 1000)
          outcome = await this.readSessionOutcome(session)
        }
      }

      session.points = outcome.points
      session.pointsCredited = outcome.points
      session.ledgerAvailable = true
      session.achievement =
        outcome.mark > 0
          ? ({
              examDetailId: session.ksmxid,
              examName: '',
              examType: session.type === 2 ? '手机自测' : '手机模拟',
              startTime: '',
              endTime: '',
              mark: outcome.mark
            } as ExamAchievement)
          : null
      const ok = isSessionSettledOk({ ...outcome, purpose })
      session.message = ok
        ? purpose === 'filler'
          ? '补位场完成（只补练习时长/手机练习题数，不计积分）'
          : outcome.points > 0
            ? `已到账 ${outcome.points} 分（成绩 ${outcome.mark}）`
            : outcome.saturated
              ? `任务已封顶（成绩 ${outcome.mark}）`
              : `已出分（成绩 ${outcome.mark}），积分未到账`
        : `未到账（成绩 ${outcome.mark}、任务未封顶），已重结算 ${session.repaired} 次`
      session.stage = 'verified'
      session.verifiedAt = Date.now()
      active.reviewFinishedAt = session.verifiedAt
      this.activeSession = null
      this.nextSubmitAt = null
      this.onProgress?.(`【考试】复核 ${session.label}：${session.message}`)
      this.options.onTelemetry?.({
        kind: 'session_verified',
        label: session.label,
        ksmxid: session.ksmxid,
        type: session.type,
        purpose: session.purpose ?? 'points',
        mark: outcome.mark,
        points: outcome.points,
        saturated: outcome.saturated,
        ok
      })
      await this.options.refreshProgress?.()
      this.saveState()
      this.emitRuntime()
    }
  }

  /** 回读考试记录，确认交卷已落库（EndTime 已写入）。 */
  private async confirmSubmitted(session: PersistedExamSession): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const list = await this.client.getAchievements(session.type === 2 ? '手机自测' : '手机模拟')
        if (list.length === 0) {
          // 平台成绩列表偶尔整页为空；交卷响应成功时不能因此反复重交，
          // 后续由 /Home/CEndTime 的结果决定是否真正成功。
          this.onProgress?.(`【考试】${session.label}：成绩列表暂时为空，按交卷成功继续`)
          return true
        }
        const hit = list.find((x) => x.examDetailId.toLowerCase() === session.ksmxid.toLowerCase())
        if (hit && (hit.endTime ?? '').trim().length > 0) {
          return true
        }
      } catch (error) {
        console.warn('[忽略异常]', error)
        // 读取失败按未确认处理，继续重试
      }
      if (attempt === 0) {
        await delay(2_000)
      }
    }
    return false
  }

  /** 恢复上一轮遗留的未结算场次：只重结算，不重开考、不重交答案。 */
  private async recoverPendingSessions(): Promise<void> {
    const pending = this.state.pendingSessions ?? []
    if (pending.length === 0) {
      return
    }

    const remain: PersistedExamSession[] = []
    for (const session of pending) {
      if (session.voidReason) {
        // 旧逻辑把“未确认落库”直接作废；现在允许补结算，先恢复为待结算
        if (session.voidReason.includes('未确认落库')) {
          session.voidReason = null
          session.stage = 'submitted'
        } else {
          continue
        }
      }
      if (session.stage === 'opened') {
        session.voidReason = '开考后未交卷，无法补结算（只保留已产生的时长）'
        this.onProgress?.(`【考试】${session.label}：未交卷，已作废`)
        continue
      }

      this.onProgress?.(`【考试】恢复 ${session.label}（${session.ksmxid.slice(0, 8)}）：重结算`)
      const result = await this.settleWithRetry(session)
      if (result) {
        const outcome = await this.readSessionOutcome(session)
        session.points = outcome.points
        session.pointsCredited = outcome.points
        session.message = `恢复结算：成绩 ${outcome.mark}，积分 ${outcome.points}`
        session.stage = 'verified'
        session.verifiedAt = Date.now()
        this.onProgress?.(`【考试】恢复 ${session.label}：${session.message}`)
      } else {
        remain.push(session)
      }
    }

    this.state.pendingSessions = remain
    this.saveState()
    if (remain.length > 0) {
      this.onProgress?.(`【考试】仍有 ${remain.length} 场未结算成功，等下一轮扫描再试`)
    }
  }

  /** 结算当天截止时间（23:59，不跨日）。 */
  private settleDeadline(): number {
    return computeSettleDeadline()
  }

  /** 结算重试：多次退避，且每次先读 Mark/流水做幂等跳过。 */
  private async settleWithRetry(
    session: PersistedExamSession
  ): Promise<ExamSettlementResult | null> {
    const delays = [0, 5_000, 15_000, 45_000, 120_000]
    const deadline = this.settleDeadline()
    let lastError: unknown = null

    for (let attempt = 0; attempt < delays.length; attempt += 1) {
      if (Date.now() > deadline) {
        this.onProgress?.(`【考试】结算 ${session.label}：已过当日截止（23:45），停止重试`)
        break
      }
      const wait = delays[attempt]
      if (wait > 0) {
        await delay(wait)
      }

      try {
        const known = await this.readSessionOutcome(session)
        if (known.mark > 0 || known.points > 0) {
          return {
            success: true,
            score: known.mark,
            passed: known.mark >= 60,
            message: '已结算（复核命中）'
          }
        }
      } catch (error) {
        console.warn('[忽略异常]', error)
        // 读取失败不阻塞结算
      }

      try {
        session.settleAttempts = (session.settleAttempts ?? 0) + 1
        const attemptStartedAt = Date.now()
        const result = await withRepairLock(() => this.settle(session))
        session.settledAt = Date.now()
        this.options.onTelemetry?.({
          kind: 'settle_ok',
          label: session.label,
          ksmxid: session.ksmxid,
          attempt: session.settleAttempts,
          elapsedMs: Date.now() - attemptStartedAt,
          score: result.score,
          passed: result.passed
        })
        return result
      } catch (error) {
        lastError = error
        this.options.onTelemetry?.({
          kind: 'settle_failed',
          label: session.label,
          ksmxid: session.ksmxid,
          attempt: session.settleAttempts,
          error: error instanceof Error ? error.message : String(error)
        })
        const message = formatError(error)
        this.onProgress?.(
          `【考试】结算 ${session.label} 失败（第 ${session.settleAttempts ?? 0} 次）：${message}`
        )

        // 2026-11-23 平台 CloseEndTime 有时返回空响应，但任务板仍可能已到账/已封顶。
        // 空响应不能直接判失败，先回读任务板/流水/成绩确认。
        if (message.includes('结算响应为空')) {
          try {
            const known = await this.readSessionOutcome(session)
            if (known.mark > 0 || known.points > 0 || known.saturated) {
              const score = known.mark
              this.onProgress?.(
                `【考试】结算 ${session.label}：空响应，任务板复核确认` +
                  (score > 0 ? `（成绩 ${score}）` : '（任务已封顶）')
              )
              return {
                success: true,
                score,
                passed: score >= 60,
                message: score > 0 ? '结算空响应，任务板复核确认' : '结算空响应，任务已封顶'
              }
            }
            // 空响应且任务板没有任何增长：本次不再 5 次重试，避免日志刷屏和无效等待。
            // 下次轮次/下次运行再复核即可。
            this.onProgress?.(`【考试】结算 ${session.label}：空响应且任务板无增长，停止本轮重试`)
            return null
          } catch (probeError) {
            console.warn('[忽略异常]', probeError)
          }
        }
      }
    }

    if (lastError) {
      this.onProgress?.(`【考试】结算 ${session.label}：暂未成功，保留待重试`)
    }
    return null
  }

  /** 读取某场的真实结果：积分流水 + 成绩 Mark + 该任务是否已封顶。 */
  private async readSessionOutcome(
    session: PersistedExamSession
  ): Promise<{ points: number; mark: number; saturated: boolean }> {
    let points = 0
    try {
      const rows = await this.client.getRecentAccumulate(100, 1)
      points = rows
        .filter((r) => r.examDetailId.toLowerCase() === session.ksmxid.toLowerCase())
        .reduce((sum, r) => sum + r.accumulate, 0)
    } catch (error) {
      console.warn('[忽略异常]', error)
      // 流水不可用时由 Mark 兜底
    }

    let mark = 0
    try {
      const list = await this.client.getAchievements(session.type === 2 ? '手机自测' : '手机模拟')
      const hit = list.find((x) => x.examDetailId.toLowerCase() === session.ksmxid.toLowerCase())
      mark = hit?.mark ?? 0
    } catch (error) {
      console.warn('[忽略异常]', error)
      // 成绩不可用时由已拿到的 CEndTime 结果兜底
    }
    // 成绩列表为空/延迟时，CEndTime 的 Result 是主依据。
    if (mark === 0 && session.settlement?.success) {
      mark = session.settlement.score
    }

    let saturated = false
    try {
      const board = await this.client.getTaskBoard()
      const criterion = session.type === 1 ? 'MockExam' : 'MobileExam'
      const item = board.items.find((i) => i.criterion === criterion)
      saturated = !!item && item.curAccumulate >= item.maxAccumulate
    } catch (error) {
      console.warn('[忽略异常]', error)
      // 任务板不可用时按未封顶处理
    }

    return { points, mark, saturated }
  }

  private async resolvePaper(paperId?: string): Promise<ExamPaper | null> {
    const papers = await this.client.getPapers()
    if (papers.length === 0) {
      return null
    }

    if (!paperId) {
      throw new Error('未设置可考试卷，该账号本次不执行')
    }

    const matched = papers.find((item) => item.paperId === paperId)
    if (matched) {
      return matched
    }

    throw new Error('预设试卷不在当前可考卷列表中，该账号本次不执行')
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
      throw new Error(`题库复核失败，该账号本次不执行：${result.message}`)
    }

    this.lastBankVerifiedAt = Date.now()
  }

  private settle(session: PersistedExamSession): Promise<ExamSettlementResult> {
    return session.type === 2
      ? this.client.settleMobileExam(session.ksmxid, session.rsaPublicKeyXml)
      : this.client.settleMockExam(session.ksmxid, session.rsaPublicKeyXml)
  }

  /** 今日学习秒数；接口不可用时返回 null。 */
  private async readStudySeconds(): Promise<number | null> {
    try {
      const stat = await this.client.getStudyTimeStat()
      return stat.todaySeconds
    } catch (error) {
      console.warn('[忽略异常]', error)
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
  private shouldStopOpening(holdSeconds = 0): boolean {
    return shouldStopOpening(
      Date.now(),
      {
        deadlineAt: this.options.deadlineAt,
        stopBeforeMidnightMinutes: this.options.stopBeforeMidnightMinutes
      },
      holdSeconds
    )
  }

  /** 网页版考试期间每 60 秒一次心跳；提示时间到/已收卷时提前交卷。 */
  private sendHeartbeats(active: PersistedExamRound): void {
    for (const session of active.sessions) {
      if (session.stage !== 'opened') {
        continue
      }

      // 网页版 ExamClock 成功后调用 SaveDA()；应用心跳也必须同步保存答案，
      // 否则平台只会返回考试分数，但不会记录手机练习/练习时长。
      void this.client.submitAnswers(session.answer, session.ksmxid).catch(() => {
        // 保存失败不阻断考试流程
      })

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
