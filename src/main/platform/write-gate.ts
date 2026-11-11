/**
 * 写操作闸门：同一时刻只允许一个平台写请求，其余排队。
 *
 * 多账号并行挂机后，登录、开考、交卷、结算可能同时发起；平台对并发写不友好
 * （容易只加进度不写积分），因此把写操作串行化，等待类动作仍然并行。
 */
export class WriteGateTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WriteGateTimeoutError'
  }
}

export class WriteGate {
  private readonly queue: Array<() => void> = []
  private busy = false

  constructor(private readonly queueTimeoutMs = 30_000) {}

  /** 串行执行一个写操作；排队超时抛 WriteGateTimeoutError。 */
  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire()
    try {
      return await task()
    } finally {
      this.release()
    }
  }

  private acquire(): Promise<void> {
    if (!this.busy) {
      this.busy = true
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
      // 队列里还有人：直接把持有权交给它，busy 保持 true
      next()
      return
    }

    this.busy = false
  }
}
