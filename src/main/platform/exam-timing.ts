/** 结算当天截止时间（当日 23:59，不跨日）。 */
export function computeSettleDeadline(now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 0, 0).getTime()
}

export interface OpeningWindow {
  /** 整轮截止时间（epoch ms）；不传表示只看零点边界。 */
  deadlineAt?: number
  /** 距零点不足多少分钟就停止开新场（默认 5）。 */
  stopBeforeMidnightMinutes?: number
}

/**
 * 是否应停止开新场：
 * - 有整轮截止时：距截止不足「零点缓冲 + 10 分钟结算预留」即停；
 * - 无整轮截止时：剩余时间不足以完成「本场挂机 + 零点缓冲 + 10 分钟结算预留」即停。
 */
export function shouldStopOpening(now: number, window: OpeningWindow, holdSeconds = 0): boolean {
  const bufferMinutes = (window.stopBeforeMidnightMinutes ?? 5) + 10
  const reserveMs = bufferMinutes * 60 * 1000
  const holdMs = Math.max(0, holdSeconds) * 1000

  if (window.deadlineAt && now + reserveMs >= window.deadlineAt) {
    return true
  }

  const date = new Date(now)
  const minutes = date.getHours() * 60 + date.getMinutes()
  return (24 * 60 - minutes) * 60 * 1000 <= holdMs + reserveMs
}
