/**
 * 写操作闸门：限制同时进行的平台写请求数量，其余排队。
 *
 * 默认并发=1（等价旧的全局串行）；可配置为有界并发（如全局 2、每账号 1）。
 * 多账号并行挂机后登录/开考/交卷/结算可能同时发起，平台对并发写不友好，
 * 因此保留该闸门，但不再强制全局只有 1 个。
 */
export class WriteGateTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WriteGateTimeoutError'
  }
}

export class WriteGate {
  private active = 0
  private readonly queue: Array<() => void> = []

  constructor(
    private readonly queueTimeoutMs = 60_000,
    private readonly maxConcurrency = 1,
    private readonly parent?: WriteGate
  ) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.parent) {
      return this.parent.run(() => this.runSelf(task))
    }
    return this.runSelf(task)
  }

  private async runSelf<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire()
    try {
      return await task()
    } finally {
      this.release()
    }
  }

  private acquire(): Promise<void> {
    if (this.active < Math.max(1, this.maxConcurrency)) {
      this.active += 1
      return Promise.resolve()
    }

    return new Promise<void>((resolve, reject) => {
      const entry = (): void => {
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        const index = this.queue.indexOf(entry)
        if (index >= 0) {
          this.queue.splice(index, 1)
        }
        reject(
          new WriteGateTimeoutError(`写操作排队超过 ${Math.round(this.queueTimeoutMs / 1000)} 秒`)
        )
      }, this.queueTimeoutMs)

      this.queue.push(entry)
    })
  }

  private release(): void {
    const next = this.queue.shift()
    if (next) {
      // 队列里还有人：直接把持有权交给它，active 保持不变
      next()
      return
    }

    this.active = Math.max(0, this.active - 1)
  }
}
