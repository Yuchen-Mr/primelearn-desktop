/** 秒 → 「X 小时 Y 分 Z 秒」；不足 1 小时省略小时。 */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const parts: string[] = []
  if (hours > 0) {
    parts.push(`${hours} 小时`)
  }
  if (minutes > 0 || hours > 0) {
    parts.push(`${minutes} 分`)
  }
  parts.push(`${secs} 秒`)
  return parts.join(' ')
}
