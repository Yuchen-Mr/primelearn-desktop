import { shouldSkipVideoByWindow, type PlatformClient } from '../platform/client'
import { answeredQuestionCount, isExamComplete, isTaskComplete } from '../platform/exam-planner'
import { ExamRunner, type ExamRunnerOptions } from '../platform/exam-runner'
import { todayKey, type ExamSessionStore } from '../platform/exam-session-store'
import type { TaskBoard, TaskOutcome } from '../platform/types'
import type { RuntimeStepStatus } from '../../shared/ipc'
import {
  createDailyRun,
  type DailyPhaseName,
  type DailyPhaseState,
  type DailyRunState,
  type DailyRunStore
} from './daily-run-store'

export interface DailyOrchestratorOptions {
  accountKey: string
  store: DailyRunStore
  examStore?: ExamSessionStore
  examOptions?: Partial<ExamRunnerOptions>
  /** 阅读预设：优先阅读该文章，失效时按 fallback 决定是否回退首篇。 */
  knowledgePreset?: { articleId?: string; articleTitle?: string; fallback?: boolean }
  /** 签到门槛：手机练习已答 50 题；平台统计有延迟，需要轮询等待。 */
  checkinRequiredQuestions?: number
  /** 签到被题数挡住时的重试次数。 */
  checkinRetries?: number
  checkinRetryDelayMs?: number
  /** 调用方已经登录时跳过内部登录。 */
  skipLogin?: boolean
  now?: () => Date
  /** 停止指令；在阶段之间生效，已开考的场次仍会交卷收尾。 */
  signal?: AbortSignal
  /** 阶段状态变化；用于界面阶段条。 */
  onStep?: (phase: DailyPhaseName, status: RuntimeStepStatus, message: string) => void
}

export interface DailyPhaseResult {
  phase: DailyPhaseName
  status: DailyPhaseState['status'] | 'pending'
  message: string
}

export interface DailyRunResult {
  dateKey: string
  phases: DailyPhaseResult[]
  board: TaskBoard
  complete: boolean
}

const PHASE_LABELS: Record<DailyPhaseName, string> = {
  video: '视频学习',
  knowledge: '知识学习',
  exams: '考试与练习',
  checkin: '签到'
}

const STATUS_LABELS: Record<DailyPhaseResult['status'], string> = {
  completed: '完成',
  skipped: '未执行',
  failed: '失败',
  blocked: '阻塞',
  pending: '待执行'
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}

/** 7 项任务是否都已达成；签到按“今日得过分”判定。 */
export function isDayComplete(board: TaskBoard): boolean {
  if (board.items.length === 0) {
    return false
  }

  return board.items.every((item) =>
    item.criterion === 'CheckIn' ? item.curAccumulate > 0 : item.curAccumulate >= item.maxAccumulate
  )
}

/**
 * 单账号每日编排：视频 → 知识 → 考试 → 签到。
 * 阶段结果按账号+日期落盘，重启或跨天重跑时只补未完成阶段。
 */
export class DailyOrchestrator {
  private readonly client: PlatformClient
  private readonly options: DailyOrchestratorOptions
  private readonly onProgress?: (message: string) => void

  constructor(
    client: PlatformClient,
    options: DailyOrchestratorOptions,
    onProgress?: (message: string) => void
  ) {
    this.client = client
    this.options = options
    this.onProgress = onProgress
  }

  async run(): Promise<DailyRunResult> {
    const dateKey = this.currentDateKey()
    const state = this.loadState(dateKey)
    const phases: DailyPhaseResult[] = []
    const record = (
      phase: DailyPhaseName,
      status: TaskOutcome['status'],
      message: string,
      done: boolean
    ): void => {
      state.phases[phase] = { status, message, done, updatedAt: Date.now() }
      state.updatedAt = Date.now()
      this.options.store.save(state)
      phases.push({ phase, status, message })

      // 跳过类日志不再出现“跳过”字样：已有结果的直接说结果，未到窗口的说稍后补跑
      if (status === 'skipped') {
        this.onProgress?.(
          message.startsWith('平台提示')
            ? `${PHASE_LABELS[phase]}：稍后自动补跑（${message}）`
            : `${PHASE_LABELS[phase]}：${message || '本次未执行'}`
        )
      } else {
        this.onProgress?.(
          message
            ? `${PHASE_LABELS[phase]}：${STATUS_LABELS[status]}（${message}）`
            : `${PHASE_LABELS[phase]}：${STATUS_LABELS[status]}`
        )
      }
      this.options.onStep?.(phase, status === 'completed' ? 'done' : status, message)
    }

    if (!this.options.skipLogin) {
      this.onProgress?.('开始登录平台')
      await this.client.login()
    }

    let board = await this.client.getTaskBoard()
    if (this.cancelled()) {
      return this.finishPartial(state, phases, board, dateKey)
    }

    if (this.phaseDone(state, 'video') || isTaskComplete(board, 'Course')) {
      record('video', 'skipped', '今日已完成', true)
    } else if (shouldSkipVideoByWindow(this.now())) {
      record(
        'video',
        'skipped',
        '因系统带宽不足，视频学习不在 6 点至 21 点开放，以免影响正常考试及练习',
        false
      )
    } else {
      this.options.onStep?.('video', 'active', '正在上报视频学习')
      const outcome = await this.client.studyVideo()
      record('video', outcome.status, outcome.message, outcome.status === 'completed')
      board = await this.client.getTaskBoard()
    }
    if (this.crossedDay(dateKey)) {
      return this.finish(state, phases, board, dateKey)
    }
    if (this.cancelled()) {
      return this.finishPartial(state, phases, board, dateKey)
    }

    if (this.phaseDone(state, 'knowledge') || isTaskComplete(board, 'StudyKnowledge')) {
      record('knowledge', 'skipped', '今日已完成', true)
    } else {
      this.options.onStep?.('knowledge', 'active', '正在阅读知识文章')
      const outcome = await this.client.studyKnowledge(this.options.knowledgePreset)
      record('knowledge', outcome.status, outcome.message, outcome.status === 'completed')
      board = await this.client.getTaskBoard()
    }
    if (this.crossedDay(dateKey)) {
      return this.finish(state, phases, board, dateKey)
    }
    if (this.cancelled()) {
      return this.finishPartial(state, phases, board, dateKey)
    }

    if (this.phaseDone(state, 'exams') || isExamComplete(board)) {
      record('exams', 'skipped', '任务已完成', true)
    } else {
      this.options.onStep?.('exams', 'active', '正在开考与挂机')
      const runner = new ExamRunner(
        this.client,
        {
          ...this.options.examOptions,
          accountKey: this.options.accountKey,
          store: this.options.examStore
        },
        (message) => this.onProgress?.(message)
      )
      const loop = await runner.run()
      board = loop.board
      record(
        'exams',
        loop.complete ? 'completed' : 'failed',
        loop.complete ? `${loop.rounds.length} 轮完成` : `${loop.rounds.length} 轮后仍有缺口`,
        loop.complete
      )
    }
    if (this.crossedDay(dateKey)) {
      return this.finish(state, phases, board, dateKey)
    }
    if (this.cancelled()) {
      return this.finishPartial(state, phases, board, dateKey)
    }

    if (this.phaseDone(state, 'checkin') || this.checkinDone(board)) {
      record('checkin', 'skipped', '今日已经完成', true)
    } else {
      this.options.onStep?.('checkin', 'active', '正在签到')
      const required = this.options.checkinRequiredQuestions ?? 50
      const retries = this.options.checkinRetries ?? 5
      const waitMs = this.options.checkinRetryDelayMs ?? 5 * 60 * 1000
      let checkinBoard = board
      let answered = this.answeredQuestions(checkinBoard)
      let outcome: TaskOutcome | null = null

      for (let attempt = 0; attempt <= retries; attempt += 1) {
        if (answered < required && attempt < retries) {
          this.onProgress?.(
            `手机练习已答 ${answered} 题，未到签到门槛 ${required} 题，${Math.round(waitMs / 1000)} 秒后重试（${attempt + 1}/${retries}）`
          )
          await delay(waitMs)
          checkinBoard = await this.client.getTaskBoard()
          answered = this.answeredQuestions(checkinBoard)
          continue
        }

        outcome = await this.client.checkIn(checkinBoard)
        if (outcome.status !== 'blocked' || attempt === retries) {
          break
        }

        this.onProgress?.(
          `签到被阻塞，${Math.round(waitMs / 1000)} 秒后重试（${attempt + 1}/${retries}）`
        )
        await delay(waitMs)
        checkinBoard = await this.client.getTaskBoard()
        answered = this.answeredQuestions(checkinBoard)
      }

      const result: TaskOutcome = outcome ?? {
        task: '签到',
        status: 'failed',
        message: '签到未执行'
      }
      record(
        'checkin',
        result.status,
        result.message,
        result.status === 'completed' || result.status === 'skipped'
      )
      board = await this.client.getTaskBoard()
    }

    return this.finish(state, phases, board, dateKey)
  }

  private now(): Date {
    return this.options.now?.() ?? new Date()
  }

  private currentDateKey(): string {
    return todayKey(this.now())
  }

  private crossedDay(dateKey: string): boolean {
    return this.currentDateKey() !== dateKey
  }

  private cancelled(): boolean {
    return this.options.signal?.aborted === true
  }

  private phaseDone(state: DailyRunState, phase: DailyPhaseName): boolean {
    return state.phases[phase]?.done === true
  }

  private checkinDone(board: TaskBoard): boolean {
    const item = board.items.find((entry) => entry.criterion === 'CheckIn')
    return !!item && item.curAccumulate > 0
  }

  /** 从任务板取「手机练习已答 N 题」。 */
  private answeredQuestions(board: TaskBoard): number {
    const item = board.items.find((entry) => entry.criterion === 'MobileExercises')
    return answeredQuestionCount(item?.state ?? '')
  }

  private loadState(dateKey: string): DailyRunState {
    const stored = this.options.store.load()
    if (stored && stored.accountKey === this.options.accountKey && stored.dateKey === dateKey) {
      return stored
    }

    const state = createDailyRun(this.options.accountKey, dateKey)
    this.options.store.save(state)
    return state
  }

  /** 收到停止指令：保留已完成阶段，剩余任务留给下次运行。 */
  private finishPartial(
    state: DailyRunState,
    phases: DailyPhaseResult[],
    board: TaskBoard,
    dateKey: string
  ): DailyRunResult {
    this.onProgress?.('已收到停止指令，剩余任务下次继续')
    state.complete = false
    state.updatedAt = Date.now()
    this.options.store.save(state)
    return { dateKey, phases, board, complete: false }
  }

  private finish(
    state: DailyRunState,
    phases: DailyPhaseResult[],
    board: TaskBoard,
    dateKey: string
  ): DailyRunResult {
    const complete = isDayComplete(board) && !this.crossedDay(dateKey)
    state.complete = complete
    state.updatedAt = Date.now()
    this.options.store.save(state)

    if (complete) {
      const total = board.items.reduce((sum, item) => sum + item.curAccumulate, 0)
      this.onProgress?.(`【今日】7 项任务全部完成，合计 ${total} 分`)
    }

    return { dateKey, phases, board, complete }
  }
}
