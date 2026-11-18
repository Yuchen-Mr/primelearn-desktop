import { todayKey } from '../platform/exam-session-store'
import { capDelayUntilMidnight, nextScanDelayMinutes } from './scan-policy'

/** 触发来源：启动补跑 / 日切全量 / 周期扫描。 */
export type SchedulerTrigger = 'startup' | 'daily' | 'scan'

/** 今日任务状态：全部完成 / 有未完成 / 尚无记录（新账号或今天没跑过）。 */
export type TodayStatus = 'complete' | 'pending' | 'unknown'

export interface SchedulerStatus {
  running: boolean
  paused: boolean
}

export interface DailySchedulerOptions {
  /** 执行一轮；返回 false 表示本轮失败（用于退避）。 */
  run: (trigger: SchedulerTrigger, signal: AbortSignal) => Promise<boolean>
  /** 今日任务状态；complete 时周期扫描直接跳过。 */
  todayStatus: () => Promise<TodayStatus>
  /** 手动启动前的预检查（如授权）；返回 ok=false 时直接停止并记录消息。 */
  preStartCheck?: () => Promise<{ ok: boolean; message?: string }>
  /** 周期扫描间隔（分钟），默认 30。 */
  scanIntervalMinutes?: number
  /** 零点唤醒宽限（秒），默认 60；0 表示零点整点即扫。 */
  midnightGraceSeconds?: number
  onLog?: (message: string) => void
  onStateChange?: (status: SchedulerStatus) => void
  now?: () => Date
}

/**
 * 周期扫描调度：启动补跑 + 每 N 分钟扫描未完成任务 + 日切自动全量。
 * 同一时间只允许一个运行；失败按 2 的幂退避，避免平台异常时反复重试。
 * stop() 会中止未开始的账号与轮次，已开考的场次仍会正常交卷收尾。
 */
export class DailyScheduler {
  private readonly options: DailySchedulerOptions
  private readonly scanIntervalMinutes: number
  private readonly midnightGraceSeconds: number
  private timer: ReturnType<typeof setTimeout> | null = null
  private controller: AbortController | null = null
  private running = false
  /** 默认未启动：应用打开不等于开始运行，必须由用户点击「开始运行」。 */
  private stopped = true
  private failedStreak = 0
  private lastError = ''
  private lastDateKey = ''

  constructor(options: DailySchedulerOptions) {
    this.options = options
    this.scanIntervalMinutes = Math.max(1, options.scanIntervalMinutes ?? 30)
    this.midnightGraceSeconds = Math.max(0, options.midnightGraceSeconds ?? 60)
  }

  start(): void {
    this.stopped = false
    this.lastDateKey = this.currentDateKey()
    this.emitState()
    this.catchUp().catch((error) =>
      this.log(`启动补跑失败：${error instanceof Error ? error.message : String(error)}`)
    )
  }

  stop(): void {
    this.stopped = true
    this.controller?.abort()
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.emitState()
  }

  status(): SchedulerStatus {
    return { running: this.running, paused: this.stopped }
  }

  /** 手动触发一次；运行中重复触发会被忽略。 */
  async runNow(trigger: SchedulerTrigger = 'startup'): Promise<void> {
    await this.execute(trigger)
  }

  private async catchUp(): Promise<void> {
    try {
      if (this.stopped) {
        return
      }

      if (this.options.preStartCheck) {
        const pre = await this.options.preStartCheck()
        if (!pre.ok) {
          this.log(pre.message ?? '预检查未通过，已停止运行')
          this.stop()
          return
        }
      }

      const status = await this.options.todayStatus()
      if (status === 'complete') {
        this.log('今日任务已全部完成，无需执行')
        return
      }
      this.log(
        status === 'unknown'
          ? '尚有账号今日无完成记录，开始检查并执行'
          : '今日还有任务未完成，继续执行'
      )
      await this.execute('startup')
    } catch (error) {
      this.log(`启动补跑失败：${this.describe(error)}`)
    } finally {
      this.scheduleNext()
    }
  }

  private scheduleNext(): void {
    if (this.stopped) {
      return
    }

    const delayMinutes = nextScanDelayMinutes(this.failedStreak, this.scanIntervalMinutes)
    if (this.failedStreak > 0) {
      this.log(`上次执行失败（${this.lastError || '本轮无账号完成'}），${delayMinutes} 分钟后重试`)
    }

    if (this.timer) {
      clearTimeout(this.timer)
    }

    // 零点唤醒：若按原间隔会跨过零点之后才醒，则提前到「零点 + 宽限」。
    // 只影响等待时长；是否真正执行仍由 tick() 判断（停止运行时不执行）。
    const now = this.options.now?.() ?? new Date()
    const baseDelayMs = delayMinutes * 60 * 1000
    const delayMs = capDelayUntilMidnight(baseDelayMs, now, this.midnightGraceSeconds)
    if (delayMs < baseDelayMs) {
      const seconds = Math.max(1, Math.round(delayMs / 1000))
      this.log(`距零点不足 ${delayMinutes} 分钟，调整为 ${seconds} 秒后扫描新一天`)
    }

    this.timer = setTimeout(() => {
      this.tick()
        .catch((error) =>
          this.log(`扫描失败：${error instanceof Error ? error.message : String(error)}`)
        )
        .finally(() => this.scheduleNext())
    }, delayMs)
  }

  /** 周期扫描：跨天按全量执行，否则仅在今日未完成时补跑。 */
  private async tick(): Promise<void> {
    if (this.stopped || this.running) {
      return
    }

    const dateKey = this.currentDateKey()
    const isNewDay = dateKey !== this.lastDateKey
    if (isNewDay) {
      this.lastDateKey = dateKey
      this.failedStreak = 0
    }

    if (!isNewDay) {
      try {
        if ((await this.options.todayStatus()) === 'complete') {
          return
        }
      } catch (error) {
        this.log(`检查完成状态失败：${this.describe(error)}`)
      }
    }

    await this.execute(isNewDay ? 'daily' : 'scan')
  }

  private async execute(trigger: SchedulerTrigger): Promise<void> {
    if (this.running) {
      this.log('上一轮仍在执行，本次扫描延后')
      return
    }

    this.running = true
    this.controller = new AbortController()
    this.emitState()
    if (trigger === 'daily') {
      this.log('开始执行（日切全量）')
    } else if (trigger === 'scan') {
      this.log('定时检查：开始补跑')
    }
    try {
      const ok = await this.options.run(trigger, this.controller.signal)
      this.failedStreak = ok ? 0 : this.failedStreak + 1
      this.lastError = ok ? '' : '本轮无账号完成'
    } catch (error) {
      this.failedStreak += 1
      this.lastError = this.describe(error)
      this.log(`执行失败：${this.lastError}`)
    } finally {
      this.running = false
      this.controller = null
      this.emitState()
    }
  }

  private currentDateKey(): string {
    return todayKey(this.options.now?.() ?? new Date())
  }

  private emitState(): void {
    this.options.onStateChange?.(this.status())
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
  }

  private log(message: string): void {
    this.options.onLog?.(message)
  }
}
