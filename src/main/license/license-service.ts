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
 * 授权服务：把账号库与校验器串起来。
 *
 * 缓存以平台 userId 为键，避免删除重加账号后缓存错位。
 */
export class LicenseService {
  private lastOk: boolean | null = null
  private lastMessage = ''
  private lastCheckedAt: number | null = null
  /** 最近一次连通探测耗时；null 表示未连上或未探测。 */
  private latencyMs: number | null = null
  private connected = false

  constructor(
    private readonly client: LicenseChecker,
    private readonly accounts: AccountStore,
    private readonly cache: LicenseCacheLike,
    private readonly channel: 'db' | 'http' = 'http'
  ) {}

  /** 供状态栏展示的通道与最近结果。 */
  statusInfo(): {
    channel: 'db' | 'http'
    connected: boolean
    latencyMs: number | null
    ok: boolean | null
    message: string
    checkedAt: number | null
  } {
    return {
      channel: this.channel,
      connected: this.connected,
      latencyMs: this.latencyMs,
      ok: this.lastOk,
      message: this.lastMessage,
      checkedAt: this.lastCheckedAt
    }
  }

  /** 探测一次连通性并记录耗时；失败则标记未连接。 */
  async ping(): Promise<void> {
    if (!this.client.ping) {
      return
    }
    try {
      this.latencyMs = await this.client.ping()
      this.connected = true
    } catch {
      this.latencyMs = null
      this.connected = false
    }
  }

  private remember(verdict: LicenseVerdict): LicenseVerdict {
    this.lastOk = verdict.status === 'active'
    this.connected = verdict.status !== 'unreachable'
    this.lastMessage = verdict.message
    this.lastCheckedAt = verdict.verifiedAt
    return verdict
  }

  /** 校验单个账号；账号不存在时返回 unknown。 */
  async check(accountId: string): Promise<LicenseVerdict> {
    const account = this.accounts.list().find((item) => item.id === accountId)
    if (!account) {
      return this.remember(missingAccount())
    }

    const credentials = this.accounts.credentials(accountId)
    if (!credentials || !account.userId) {
      return this.remember({
        status: 'unknown',
        expiresAt: null,
        verifiedAt: Date.now(),
        offline: false,
        message: '账号尚未登录过平台，无法校验授权'
      })
    }

    return this.remember(
      await this.client.check({
        cacheKey: account.userId,
        idCard: credentials.idCard,
        userId: account.userId,
        userName: account.name
      })
    )
  }

  /** 添加账号前的预校验：此时还没有账号记录，用登录探测结果代替。 */
  async checkBeforeAdd(input: {
    idCard: string
    userId: string
    userName: string
  }): Promise<LicenseVerdict> {
    return this.remember(
      await this.client.check({
        cacheKey: input.userId,
        idCard: input.idCard,
        userId: input.userId,
        userName: input.userName
      })
    )
  }

  /** 校验全部启用账号，返回 accountId → 结论。 */
  async checkAll(): Promise<Map<string, LicenseVerdict>> {
    const enabled = this.accounts.list().filter((account) => account.enabled)
    const entries = await Promise.all(
      enabled.map(async (account) => [account.id, await this.check(account.id)] as const)
    )
    return new Map(entries)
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

    // 缓存里的 active 可能已过 expiresAt：展示时按当前时间纠正为 expired
    const expired = entry.status === 'active' && !!entry.expiresAt && entry.expiresAt <= Date.now()
    const status: LicenseStatus = expired ? 'expired' : entry.status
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
