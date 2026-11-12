/**
 * HTTP/3 引导。
 *
 * 目标网络对 `*.supabase.co` 的 TCP 握手会被重置，但 Cloudflare 的 DNS 记录已声明
 * `alpn="h3,h2"`；只要告诉 Chromium"这个域名支持 HTTP/3"，它就会走 UDP。
 * 这里按授权服务地址自动推导需要引导的 origin。
 */

/** 从授权服务地址推导出 QUIC origin（host:port）；非法地址返回 null。 */
export function quicOriginFor(endpoint: string): string | null {
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:') {
      return null
    }

    const port = url.port || '443'
    return `${url.hostname}:${port}`
  } catch {
    return null
  }
}
