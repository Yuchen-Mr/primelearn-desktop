const MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'

interface RequestOptions {
  /** 是否带 X-Requested-With；接口请求默认 true，验证码等页面请求为 false。 */
  ajax?: boolean
  timeoutMs?: number
  referer?: string
}

/** 请求/响应报文留档条目；由主进程注入的 sink 落盘。 */
export interface HttpArchiveEntry {
  at: number
  method: 'GET' | 'POST'
  path: string
  requestBody?: string
  status?: number
  responseBody?: string
  error?: string
  elapsedMs?: number
}

export type HttpArchiveSink = (entry: HttpArchiveEntry) => void

let archiveSink: HttpArchiveSink | null = null

/** 设置报文留档 sink；传 null 关闭。 */
export function setHttpArchiveSink(sink: HttpArchiveSink | null): void {
  archiveSink = sink
}

function recordHttp(entry: HttpArchiveEntry): void {
  try {
    archiveSink?.(entry)
  } catch {
    // 留档失败不影响请求
  }
}

function shouldStoreResponseBody(path: string): boolean {
  // 登录响应含会话哈希，正文不入档
  return !path.startsWith('/PersonWap/GetPersonInfo')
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

/** 请求失败分类，用于区分网络问题与平台限流。 */
export class PlatformRequestError extends Error {
  readonly code: string
  readonly status?: number
  /** 仅“请求肯定没到平台”的错误才允许重试。 */
  readonly retryable: boolean

  constructor(message: string, details: { code: string; status?: number; retryable: boolean }) {
    super(message)
    this.name = 'PlatformRequestError'
    this.code = details.code
    this.status = details.status
    this.retryable = details.retryable
  }
}

const FETCH_ERROR_HINTS: Record<string, { hint: string; retryable: boolean }> = {
  ECONNRESET: { hint: '连接被重置，若发生在连续请求之后，可能是平台限流', retryable: false },
  UND_ERR_SOCKET: { hint: '连接中断', retryable: false },
  ETIMEDOUT: { hint: '连接超时', retryable: true },
  UND_ERR_CONNECT_TIMEOUT: { hint: '建立连接超时', retryable: true },
  ECONNREFUSED: { hint: '端口拒绝连接', retryable: true },
  ENOTFOUND: { hint: '域名解析失败', retryable: true },
  EAI_AGAIN: { hint: 'DNS 暂时不可用', retryable: true },
  TimeoutError: { hint: '请求超时，平台可能已处理', retryable: false }
}

/** 从 fetch 错误链里取出最内层的系统错误码（Node 会把 ECONNREFUSED 等包在 cause 里）。 */
function extractErrorCode(error: unknown): string | undefined {
  let current: unknown = error
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const record = current as {
      code?: unknown
      cause?: unknown
      errors?: unknown[]
    }
    if (typeof record.code === 'string') {
      return record.code
    }

    if (Array.isArray(record.errors)) {
      for (const inner of record.errors) {
        const innerCode = (inner as { code?: unknown })?.code
        if (typeof innerCode === 'string') {
          return innerCode
        }
      }
    }

    current = record.cause
  }

  return undefined
}

function describeFetchError(error: unknown, elapsedMs: number): PlatformRequestError {
  const code = extractErrorCode(error) ?? (error instanceof Error ? error.name : 'UNKNOWN')
  const mapped = FETCH_ERROR_HINTS[code] ?? {
    hint: '网络异常（未拿到具体错误码）',
    retryable: false
  }
  const elapsed =
    elapsedMs < 1000 ? `${elapsedMs}ms 内立即失败` : `${Math.round(elapsedMs / 1000)} 秒后失败`

  return new PlatformRequestError(`网络请求失败（${code}，${elapsed}，${mapped.hint}）`, {
    code,
    retryable: mapped.retryable
  })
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

    const startedAt = Date.now()
    const requestBody = body?.toString()
    let response: Response
    try {
      response = await fetch(new URL(path, this.baseUrl + '/'), {
        method,
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(options.timeoutMs ?? 30_000)
      })
    } catch (error) {
      const requestError = describeFetchError(error, Date.now() - startedAt)
      recordHttp({
        at: Date.now(),
        method,
        path,
        requestBody,
        error: requestError.message,
        elapsedMs: Date.now() - startedAt
      })
      throw requestError
    }

    this.cookies.store(response.headers)

    if (!response.ok) {
      const errorText = await response.text().catch(() => '')
      recordHttp({
        at: Date.now(),
        method,
        path,
        requestBody,
        status: response.status,
        responseBody: errorText,
        elapsedMs: Date.now() - startedAt
      })
      throw this.describeHttpError(response, path)
    }

    const text = await response.text()
    recordHttp({
      at: Date.now(),
      method,
      path,
      requestBody,
      status: response.status,
      responseBody: shouldStoreResponseBody(path) ? text : undefined,
      elapsedMs: Date.now() - startedAt
    })
    return text
  }

  private describeHttpError(response: Response, path: string): PlatformRequestError {
    const { status } = response
    const retryAfter = response.headers.get('retry-after')
    const rateLimited = status === 429
    const hint =
      status === 429
        ? '可能触发平台限流'
        : status === 503
          ? '平台服务暂不可用'
          : status === 403
            ? '拒绝访问，可能被限流或登录态失效'
            : ''

    return new PlatformRequestError(
      `接口请求失败（HTTP ${status}${hint ? `，${hint}` : ''}${rateLimited && retryAfter ? `，建议等待 ${retryAfter} 秒` : ''}）：${path}`,
      { code: `HTTP_${status}`, status, retryable: rateLimited }
    )
  }
}
