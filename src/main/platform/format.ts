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

const ERROR_HINTS: Array<[RegExp, string]> = [
  [/ECONNRESET/, '连接被重置'],
  [/UND_ERR_SOCKET/, '连接被中断'],
  [/UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT|TimeoutError|timed out|timeout/i, '连接或响应超时'],
  [/ECONNREFUSED/, '连接被拒绝'],
  [/ENOTFOUND|EAI_AGAIN/, '域名解析失败'],
  [/\b429\b/, '请求过于频繁'],
  [/\b50[0-9]\b/, '平台服务异常'],
  [/\b40[13]\b/, '登录状态失效']
]

/** 把底层错误转成中文描述（保留原始错误码作为括号说明）。 */
export function formatError(error: unknown): string {
  if (error === undefined || error === null) {
    return '未知错误'
  }
  const raw = error instanceof Error ? error.message : String(error)
  for (const [pattern, hint] of ERROR_HINTS) {
    const hit = raw.match(pattern)
    if (hit) {
      return `${hint}（${hit[0]}）`
    }
  }
  return raw && raw !== '[object Object]' ? raw : '未知错误'
}
