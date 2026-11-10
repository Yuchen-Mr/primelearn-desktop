const MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'

interface RequestOptions {
  /** 是否带 X-Requested-With；接口请求默认 true，验证码等页面请求为 false。 */
  ajax?: boolean
  timeoutMs?: number
  referer?: string
}

/** 单账号 Cookie 容器，避免多账号共享会话。 */
class CookieJar {
  private readonly values = new Map<string, string>()

  store(headers: Headers): void {
    const headersWithSetCookie = headers as Headers & {
      getSetCookie?: () => string[]
    }
    const setCookies =
      headersWithSetCookie.getSetCookie?.() ??
      (headers.get('set-cookie') ? [headers.get('set-cookie') as string] : [])

    for (const header of setCookies) {
      const pair = header.split(';', 1)[0]
      const separator = pair.indexOf('=')
      if (separator <= 0) {
        continue
      }

      this.values.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim())
    }
  }

  toHeader(): string {
    return Array.from(this.values.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join('; ')
  }
}

/** 平台 HTTP 会话：移动端 UA、不自动跳转、表单编码一次。 */
export class PlatformHttp {
  private readonly baseUrl: string
  private readonly cookies = new CookieJar()

  constructor(baseUrl: string) {
    const normalized = baseUrl.trim().replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(normalized)) {
      throw new Error('平台地址必须以 http:// 或 https:// 开头')
    }

    this.baseUrl = normalized
  }

  get(path: string, options: RequestOptions = {}): Promise<string> {
    return this.send('GET', path, undefined, options)
  }

  /** 读取 HTML 页面；不带 AJAX 标识，可带 Referer。 */
  getPage(path: string, referer?: string): Promise<string> {
    return this.send('GET', path, undefined, { ajax: false, referer })
  }

  postForm(
    path: string,
    fields: Record<string, string>,
    options: RequestOptions = {}
  ): Promise<string> {
    const body = new URLSearchParams(fields)
    return this.send('POST', path, body, { ...options, ajax: true })
  }

  private async send(
    method: 'GET' | 'POST',
    path: string,
    body: URLSearchParams | undefined,
    options: RequestOptions
  ): Promise<string> {
    const headers: Record<string, string> = {
      'User-Agent': MOBILE_USER_AGENT,
      'Accept-Language': 'zh-CN,zh;q=0.9'
    }

    if (options.ajax !== false) {
      headers['X-Requested-With'] = 'XMLHttpRequest'
      headers.Accept = 'text/html'
    } else {
      headers.Accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      headers['Upgrade-Insecure-Requests'] = '1'
      headers['Sec-Fetch-Dest'] = 'document'
      headers['Sec-Fetch-Mode'] = 'navigate'
      headers['Sec-Fetch-Site'] = 'none'
      headers['Sec-Fetch-User'] = '?1'
    }

    const cookie = this.cookies.toHeader()
    if (cookie) {
      headers.Cookie = cookie
    }

    if (options.referer) {
      headers.Referer = new URL(options.referer, this.baseUrl + '/').toString()
    }

    const response = await fetch(new URL(path, this.baseUrl + '/'), {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000)
    })

    this.cookies.store(response.headers)

    if (!response.ok) {
      throw new Error(`接口请求失败（HTTP ${response.status}）：${path}`)
    }

    return response.text()
  }
}
