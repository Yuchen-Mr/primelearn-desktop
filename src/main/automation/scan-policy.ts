/** 扫描间隔与失败退避策略（纯函数，便于测试）。 */
export const DEFAULT_SCAN_INTERVAL_MINUTES = 30
/** 失败后最长退避间隔。 */
export const MAX_BACKOFF_MINUTES = 240
/** 退避指数上限：30 → 60 → 120 → 240。 */
const MAX_BACKOFF_STEPS = 3

/**
 * 零点唤醒宽限：跨零点后延迟多少秒扫描。
 * 目的：避免「上一轮在零点前跑完 → 下一扫要等满 30 分钟」导致新一天迟迟不开始。
 */
export const MIDNIGHT_GRACE_SECONDS = 60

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

/** 距下一个本地零点的毫秒数（永远为正，按当前本地时区计算）。 */
export function millisecondsUntilNextMidnight(now: Date): number {
  const next = new Date(now.getTime())
  next.setHours(24, 0, 0, 0)
  return Math.max(0, next.getTime() - now.getTime())
}

/**
 * 把等待时间裁剪到「下一个零点 + 宽限秒」。
 *
 * - 若按原间隔会在零点之后才醒（例如 23:50 跑完、原间隔 30 分钟），
 *   则提前到「00:00 + grace」唤醒，让新一天尽快开跑；
 * - 否则原样返回，不影响日常 30 分钟节拍。
 *
 * 注意：本函数只调整时间，不改变「停止运行」语义——真正的执行判断在调度器的 tick 里。
 */
export function capDelayUntilMidnight(
  delayMs: number,
  now: Date,
  graceSeconds = MIDNIGHT_GRACE_SECONDS
): number {
  const graceMs = Math.max(0, Math.trunc(graceSeconds)) * 1000
  const target = millisecondsUntilNextMidnight(now) + graceMs
  return target < delayMs ? target : delayMs
}
