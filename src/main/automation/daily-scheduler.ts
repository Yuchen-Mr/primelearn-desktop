export type SchedulerTrigger = 'startup' | 'daily' | 'video'

export interface SchedulerTime {
  hour: number
  minute: number
  trigger: SchedulerTrigger
}

export interface SchedulerStatus {
  running: boolean
  paused: boolean
}

export interface DailySchedulerOptions {
  run: (trigger: SchedulerTrigger, signal: AbortSignal) => Promise<void>
  isComplete: () => Promise<boolean>
  /** 默认 00:05 全量、21:00 补视频。 */
  runAt?: SchedulerTime[]
  onLog?: (message: string) => void
  onStateChange?: (status: SchedulerStatus) => void
  now?: () => Date
}

const DEFAULT_TIMES: SchedulerTime[] = [
  { hour: 0, minute: 5, trigger: 'daily' },
  { hour: 21, minute: 0, trigger: 'video' }
]

/**
 * 每日调度：启动时补跑未完成任务，之后按 00:05 / 21:00 触发。
 * 同一时间只允许一个运行，避免重复开考；
 * stop() 会中止未开始的账号与轮次，已开考的场次仍会正常交卷收尾。
 */
export class DailyScheduler {
  private readonly options: DailySchedulerOptions
  private readonly times: SchedulerTime[]
  private timer: ReturnType<typeof setTimeout> | null = null
  private controller: AbortController | null = null
  private running = false
  private stopped = false

  constructor(options: DailySchedulerOptions) {
    this.options = options
    this.times = options.runAt ?? DEFAULT_TIMES
  }

  start(): void {
    this.stopped = false
    this.emitState()
    void this.catchUp()
    this.scheduleNext()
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

      if (!(await this.options.isComplete())) {
        this.log('检测到今日任务未完成，启动补跑')
        await this.execute('startup')
      }
    } catch (error) {
      this.log(`启动补跑失败：${this.describe(error)}`)
    }
  }

  private scheduleNext(): void {
    if (this.stopped) {
      return
    }

    const next = this.nextFire()
    this.timer = setTimeout(
      () => {
        void this.execute(next.trigger).finally(() => this.scheduleNext())
      },
      Math.max(1_000, next.delayMs)
    )
  }

  private async execute(trigger: SchedulerTrigger): Promise<void> {
    if (this.running) {
      this.log('上一次任务尚未结束，跳过本次触发')
      return
    }

    this.running = true
    this.controller = new AbortController()
    this.emitState()
    this.log(`开始执行（${this.triggerLabel(trigger)}）`)
    try {
      await this.options.run(trigger, this.controller.signal)
    } catch (error) {
      this.log(`执行失败：${this.describe(error)}`)
    } finally {
      this.running = false
      this.controller = null
      this.emitState()
    }
  }

  private nextFire(): { delayMs: number; trigger: SchedulerTrigger } {
    const now = this.options.now?.() ?? new Date()
    const candidates = this.times.map((item) => {
      const fireAt = new Date(now)
      fireAt.setHours(item.hour, item.minute, 0, 0)
      if (fireAt.getTime() <= now.getTime()) {
        fireAt.setDate(fireAt.getDate() + 1)
      }

      return { at: fireAt.getTime(), trigger: item.trigger }
    })

    candidates.sort((left, right) => left.at - right.at)
    const first = candidates[0]
    return { delayMs: first.at - now.getTime(), trigger: first.trigger }
  }

  private triggerLabel(trigger: SchedulerTrigger): string {
    if (trigger === 'daily') {
      return '每日全量'
    }

    return trigger === 'video' ? '视频补跑' : '启动补跑'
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
