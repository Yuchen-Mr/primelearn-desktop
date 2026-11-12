import type { AccountStore } from '../storage/account-store'
import type { LicenseCacheLike } from './license-cache'
import { isLicenseAllowed, type LicenseChecker, type LicenseVerdict } from './license-client'
import { describeLicenseStatus, type LicenseStatus } from './license-signature'

/** 未登记账号时的占位结论。 */
function missingAccount(): LicenseVerdict {
  return {
    status: 'unknown',
    expiresAt: null,
    verifiedAt: Date.now(),
    offline: false,
    message: '账号不存在，无法校验授权'
  }
}

/**
 * 授权服务：把账号库与 LicenseClient 串起来。
 *
 * 缓存以平台 userId 为键，避免删除重加账号后缓存错位。
 */
export class LicenseService {
  constructor(
    private readonly client: LicenseChecker,
    private readonly accounts: AccountStore,
    private readonly cache: LicenseCacheLike
  ) {}

  /** 校验单个账号；账号不存在时返回 unknown。 */
  async check(accountId: string): Promise<LicenseVerdict> {
    const account = this.accounts.list().find((item) => item.id === accountId)
    if (!account) {
      return missingAccount()
    }

    const credentials = this.accounts.credentials(accountId)
    if (!credentials || !account.userId) {
      return {
        status: 'unknown',
        expiresAt: null,
        verifiedAt: Date.now(),
        offline: false,
        message: '账号尚未登录过平台，无法校验授权'
      }
    }

    return this.client.check({
      cacheKey: account.userId,
      idCard: credentials.idCard,
      userId: account.userId,
      userName: account.name
    })
  }

  /** 添加账号前的预校验：此时还没有账号记录，用登录探测结果代替。 */
  async checkBeforeAdd(input: {
    idCard: string
    userId: string
    userName: string
  }): Promise<LicenseVerdict> {
    return this.client.check({
      cacheKey: input.userId,
      idCard: input.idCard,
      userId: input.userId,
      userName: input.userName
    })
  }

  /** 校验全部启用账号，返回 accountId → 结论。 */
  async checkAll(): Promise<Map<string, LicenseVerdict>> {
    const result = new Map<string, LicenseVerdict>()
    for (const account of this.accounts.list()) {
      if (!account.enabled) {
        continue
      }
      result.set(account.id, await this.check(account.id))
    }
    return result
  }

  /** 只读缓存，不发请求；用于列表展示。 */
  cached(accountId: string): LicenseVerdict | null {
    const account = this.accounts.list().find((item) => item.id === accountId)
    if (!account?.userId) {
      return null
    }

    const entry = this.cache.get(account.userId)
    if (!entry) {
      return null
    }

    const status: LicenseStatus = entry.status
    return {
      status,
      expiresAt: entry.expiresAt,
      verifiedAt: entry.verifiedAt,
      offline: false,
      message: describeLicenseStatus(status, entry.expiresAt)
    }
  }
}

/** 判断结论是否允许运行。 */
export { isLicenseAllowed }
