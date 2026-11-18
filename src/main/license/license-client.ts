import type { LicenseCacheLike } from './license-cache'
import {
  buildCanonicalPayload,
  describeLicenseStatus,
  verifyLicenseSignature,
  type LicenseResponse,
  type LicenseStatus
} from './license-signature'

/** 一次授权校验的输入。 */
export interface LicenseCheckInput {
  cacheKey: string
  idCard: string
  userId: string
  userName: string
}

/** 校验结论。 */
export interface LicenseVerdict {
  status: LicenseStatus
  expiresAt: number | null
  /** 结论产生时间；离线兜底时是上次成功校验的时间。 */
  verifiedAt: number
  /** 是否来自本地兜底（本次没有连上服务）。 */
  offline: boolean
  message: string
}

export interface LicenseClientOptions {
  endpoint: string
  publicKeyBase64: string
  cache: LicenseCacheLike
  fetchImpl?: typeof fetch
  now?: () => number
  timeoutMs?: number
  /** 允许的服务端签发时间偏差。 */
  issuedSkewMs?: number
}

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_SKEW_MS = 10 * 60 * 1000

/** 授权校验器：HTTP 与数据库两种实现共用这个接口。 */
export interface LicenseChecker {
  check(input: LicenseCheckInput): Promise<LicenseVerdict>
  /** 探测服务连通性；返回往返毫秒数。 */
  ping?(): Promise<number>
}

/** 判定是否允许运行。 */
export function isLicenseAllowed(verdict: LicenseVerdict): boolean {
  return verdict.status === 'active'
}

/** 连不上服务时的兜底：仅允许"同一天内校验成功且未过期"的缓存放行。 */
export function applyLicenseFallback(
  cache: LicenseCacheLike,
  input: LicenseCheckInput,
  now: number
): LicenseVerdict {
  const cached = cache.get(input.cacheKey)
  const usable =
    !!cached &&
    cached.userId === input.userId &&
    cached.status === 'active' &&
    !!cached.expiresAt &&
    cached.expiresAt > now &&
    isSameLocalDay(cached.verifiedAt, now)

  if (usable && cached) {
    return {
      status: 'active',
      expiresAt: cached.expiresAt,
      verifiedAt: cached.verifiedAt,
      offline: true,
      message: '授权服务不可达，使用今日已验证的授权继续运行'
    }
  }

  return {
    status: 'unreachable',
    expiresAt: cached?.expiresAt ?? null,
    verifiedAt: now,
    offline: true,
    message: describeLicenseStatus('unreachable', null)
  }
}

/**
 * 授权校验：请求服务端 → 验签 → 判定；连不上时按"当天兜底"规则处理。
 *
 * 兜底条件（全部满足）：同一天内校验成功过、状态为 active、且未过期。
 */
export class LicenseClient {
  private readonly options: LicenseClientOptions
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly timeoutMs: number
  private readonly issuedSkewMs: number

  constructor(options: LicenseClientOptions) {
    this.options = options
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.issuedSkewMs = options.issuedSkewMs ?? DEFAULT_SKEW_MS
  }

  /** 探测授权服务连通性：GET 一次，有响应即视为连通。 */
  async ping(): Promise<number> {
    const started = this.now()
    await this.fetchImpl(this.options.endpoint, {
      method: 'GET',
      signal: AbortSignal.timeout(this.timeoutMs)
    })
    return this.now() - started
  }

  async check(input: LicenseCheckInput): Promise<LicenseVerdict> {
    // 网络类失败重试一次：Edge 函数冷启动可能超过单次超时
    const first = await this.request(input)
    if (first) {
      return first
    }

    const second = await this.request(input)
    if (second) {
      return second
    }

    return this.fallback(input, this.now())
  }

  /** 发一次请求；网络失败或服务端 5xx 返回 null（可重试）。 */
  private async request(input: LicenseCheckInput): Promise<LicenseVerdict | null> {
    const now = this.now()

    try {
      const response = await this.fetchImpl(this.options.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idCard: input.idCard,
          userId: input.userId,
          userName: input.userName
        }),
        signal: AbortSignal.timeout(this.timeoutMs)
      })

      if (!response.ok) {
        if (response.status === 400) {
          return this.invalid(now, '授权请求参数不正确，已拒绝')
        }
        return null
      }

      const data = (await response.json()) as Partial<LicenseResponse>
      return this.evaluate(input, data, now)
    } catch {
      return null
    }
  }

  private evaluate(
    input: LicenseCheckInput,
    data: Partial<LicenseResponse>,
    now: number
  ): LicenseVerdict {
    const status = data.status
    const issuedAt = data.issuedAt
    const signature = data.signature
    if (
      status !== 'active' &&
      status !== 'expired' &&
      status !== 'revoked' &&
      status !== 'unknown'
    ) {
      return this.invalid(now, '授权服务返回了未知状态，已拒绝')
    }
    if (typeof issuedAt !== 'number' || typeof signature !== 'string' || !signature) {
      return this.invalid(now, '授权服务响应缺少签名字段，已拒绝')
    }
    if (Math.abs(now - issuedAt) > this.issuedSkewMs) {
      return this.invalid(now, '授权服务响应时间异常，已拒绝')
    }

    const expiresAtIso = data.expiresAt ? new Date(data.expiresAt).toISOString() : ''
    const canonical = buildCanonicalPayload({
      userId: input.userId,
      status,
      expiresAt: expiresAtIso,
      issuedAt
    })
    if (
      !verifyLicenseSignature({
        publicKeyBase64: this.options.publicKeyBase64,
        canonical,
        signatureBase64: signature
      })
    ) {
      return this.invalid(now, '授权签名校验失败，已拒绝')
    }

    const expiresAt = data.expiresAt ? Date.parse(data.expiresAt) : null
    if (status === 'active' && (!expiresAt || Number.isNaN(expiresAt))) {
      return this.invalid(now, '授权服务未返回有效期，已拒绝')
    }

    if (status === 'active' && expiresAt) {
      this.options.cache.save({
        cacheKey: input.cacheKey,
        userId: input.userId,
        status: 'active',
        expiresAt,
        verifiedAt: now,
        signature
      })
    } else if ((status === 'expired' || status === 'revoked') && this.options.cache.remove) {
      // 服务端判定过期/撤销：清掉本地缓存，避免同日兜底或界面继续显示已授权
      this.options.cache.remove(input.cacheKey)
    }

    return {
      status,
      expiresAt,
      verifiedAt: now,
      offline: false,
      message: describeLicenseStatus(status, expiresAt)
    }
  }

  /** 连不上服务时的处理：仅允许"同一天内校验成功且未过期"的缓存放行。 */
  private fallback(input: LicenseCheckInput, now: number): LicenseVerdict {
    return applyLicenseFallback(this.options.cache, input, now)
  }

  private invalid(now: number, message: string): LicenseVerdict {
    return { status: 'invalid', expiresAt: null, verifiedAt: now, offline: false, message }
  }
}

/** 是否同一天（本地时区）。 */
export function isSameLocalDay(left: number, right: number): boolean {
  const a = new Date(left)
  const b = new Date(right)
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}
