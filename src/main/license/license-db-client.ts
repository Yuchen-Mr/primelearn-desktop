import type { LicenseCacheLike } from './license-cache'
import {
  applyLicenseFallback,
  isSameLocalDay,
  type LicenseCheckInput,
  type LicenseChecker,
  type LicenseVerdict
} from './license-client'
import type { DbLicenseResult } from './license-db'
import { describeLicenseStatus } from './license-signature'

export interface DbLicenseClientOptions {
  /** 实际查询函数；测试时可注入假实现。 */
  query: (input: LicenseCheckInput) => Promise<DbLicenseResult | null>
  /** 连接探测；返回往返毫秒数。 */
  ping?: () => Promise<number>
  cache: LicenseCacheLike
  now?: () => number
}

/**
 * 数据库直连模式的授权校验。
 *
 * 与 HTTP 模式的区别：没有服务端签名，授权结论直接来自数据库函数；
 * 兜底规则（同一天内成功过且未过期）保持一致。
 */
export class DbLicenseClient implements LicenseChecker {
  private readonly options: DbLicenseClientOptions
  private readonly now: () => number

  constructor(options: DbLicenseClientOptions) {
    this.options = options
    this.now = options.now ?? Date.now
  }

  /** 探测数据库连通性；不可用时抛错。 */
  async ping(): Promise<number> {
    if (!this.options.ping) {
      throw new Error('no ping')
    }
    return this.options.ping()
  }

  async check(input: LicenseCheckInput): Promise<LicenseVerdict> {
    const now = this.now()

    let result: DbLicenseResult | null
    try {
      result = await this.options.query(input)
    } catch {
      result = null
    }

    if (!result) {
      return applyLicenseFallback(this.options.cache, input, now)
    }

    if (result.status === 'active' && result.expiresAt) {
      this.options.cache.save({
        cacheKey: input.cacheKey,
        userId: input.userId,
        status: 'active',
        expiresAt: result.expiresAt,
        verifiedAt: now,
        signature: ''
      })
    }

    return {
      status: result.status,
      expiresAt: result.expiresAt,
      verifiedAt: now,
      offline: false,
      message: describeLicenseStatus(result.status, result.expiresAt)
    }
  }
}

export { isSameLocalDay }
