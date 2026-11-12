import { connect } from 'node:net'

/** 从平台地址解析出 TCP 探测目标；非法地址返回 null。 */
export function resolveTcpTarget(baseUrl: string): { host: string; port: number } | null {
  try {
    const url = new URL(baseUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null
    }
    const host = url.hostname
    if (!host) {
      return null
    }
    const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
    return Number.isFinite(port) ? { host, port } : null
  } catch {
    return null
  }
}

/**
 * TCP 建连测速：只做三次握手，不发任何 HTTP 请求。
 *
 * 这样既能反映平台可达性与网络延迟，又不会触发登录、限流或业务副作用。
 */
export function tcpPing(host: string, port: number, timeoutMs = 3_000): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const started = Date.now()
    const socket = connect({ host, port })
    let settled = false

    const finish = (error?: Error): void => {
      if (settled) {
        return
      }
      settled = true
      socket.destroy()
      if (error) {
        reject(error)
        return
      }
      resolve(Date.now() - started)
    }

    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish())
    socket.once('timeout', () => finish(new Error('连接超时')))
    socket.once('error', (error: Error) => finish(error))
  })
}
