/** 每日整轮截止时间：默认 05:30；已过则按「现在 + 90 分钟」计算（手动运行）。 */
export const RUN_DEADLINE_HOUR = 5
export const RUN_DEADLINE_MINUTE = 30
export const MANUAL_RUN_WINDOW_MINUTES = 90

/** 计算本次运行的截止时间（epoch ms）。 */
export function computeRunDeadline(now = new Date()): number {
  const deadline = new Date(now)
  deadline.setHours(RUN_DEADLINE_HOUR, RUN_DEADLINE_MINUTE, 0, 0)
  if (deadline.getTime() > now.getTime()) {
    return deadline.getTime()
  }

  return now.getTime() + MANUAL_RUN_WINDOW_MINUTES * 60 * 1000
}
