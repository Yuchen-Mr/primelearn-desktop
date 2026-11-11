/** 扫描间隔与失败退避策略（纯函数，便于测试）。 */
export const DEFAULT_SCAN_INTERVAL_MINUTES = 30
/** 失败后最长退避间隔。 */
export const MAX_BACKOFF_MINUTES = 240
/** 退避指数上限：30 → 60 → 120 → 240。 */
const MAX_BACKOFF_STEPS = 3

/**
 * 计算下一次扫描的间隔。
 * 连续失败时按 2 的幂退避，避免平台异常时反复重试。
 */
export function nextScanDelayMinutes(
  failedStreak: number,
  baseMinutes = DEFAULT_SCAN_INTERVAL_MINUTES
): number {
  const steps = Math.min(Math.max(0, Math.trunc(failedStreak)), MAX_BACKOFF_STEPS)
  const delay = Math.max(1, baseMinutes) * 2 ** steps
  return Math.min(delay, MAX_BACKOFF_MINUTES)
}
