import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'

/** 加解密适配器；Electron 侧用 safeStorage 实现，测试可注入内存实现。 */
export interface SecretCipher {
  isAvailable(): boolean
  encrypt(plain: string): string
  decrypt(encrypted: string): string
}

/** 账号文件里的原始记录；证件号与密码只存密文。 */
export interface StoredAccount {
  id: string
  name: string
  idCard: string
  password: string
  userId: string
  enabled: boolean
  createdAt: number
  updatedAt: number
  lastLoginAt: number | null
  lastResult: string
}

/** 渲染层可用的账号摘要，不含凭据。 */
export interface AccountSummary {
  id: string
  name: string
  idCardMasked: string
  userId: string
  enabled: boolean
  createdAt: number
  lastLoginAt: number | null
  lastResult: string
}

export interface AccountCredentials {
  id: string
  name: string
  idCard: string
  password: string
}

interface AccountsFile {
  version: 1
  accounts: StoredAccount[]
}

/** 证件号脱敏：保留前 6 位和后 4 位。 */
export function maskIdCard(idCard: string): string {
  if (idCard.length <= 10) {
    return `${idCard.slice(0, 2)}${'*'.repeat(Math.max(0, idCard.length - 4))}${idCard.slice(-2)}`
  }

  return `${idCard.slice(0, 6)}${'*'.repeat(idCard.length - 10)}${idCard.slice(-4)}`
}

/**
 * 账号存储：accounts.json 单文件，凭据经 SecretCipher 加密。
 * 明文只在解密后的内存对象里出现，不写盘。
 */
export class AccountStore {
  private readonly filePath: string
  private readonly cipher: SecretCipher

  constructor(filePath: string, cipher: SecretCipher) {
    this.filePath = filePath
    this.cipher = cipher
  }

  list(): AccountSummary[] {
    return this.read().accounts.map((account) => this.toSummary(account))
  }

  /** 供调度使用：只返回启用账号的明文凭据。 */
  enabledCredentials(): AccountCredentials[] {
    return this.read()
      .accounts.filter((account) => account.enabled)
      .map((account) => this.toCredentials(account))
  }

  credentials(id: string): AccountCredentials | null {
    const account = this.read().accounts.find((entry) => entry.id === id)
    return account ? this.toCredentials(account) : null
  }

  add(input: { idCard: string; password: string; name?: string }): AccountSummary {
    if (!this.cipher.isAvailable()) {
      throw new Error('系统加密不可用，拒绝保存账号凭据')
    }

    const now = Date.now()
    const account: StoredAccount = {
      id: randomUUID(),
      name: input.name?.trim() ?? '',
      idCard: this.cipher.encrypt(input.idCard.trim()),
      password: this.cipher.encrypt(input.password),
      userId: '',
      enabled: true,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null,
      lastResult: ''
    }

    const file = this.read()
    file.accounts.push(account)
    this.write(file)
    return this.toSummary(account)
  }

  setEnabled(id: string, enabled: boolean): AccountSummary | null {
    return this.patch(id, (account) => {
      account.enabled = enabled
    })
  }

  updatePassword(id: string, password: string): AccountSummary | null {
    if (!this.cipher.isAvailable()) {
      throw new Error('系统加密不可用，拒绝保存账号凭据')
    }

    return this.patch(id, (account) => {
      account.password = this.cipher.encrypt(password)
    })
  }

  remove(id: string): boolean {
    const file = this.read()
    const next = file.accounts.filter((account) => account.id !== id)
    if (next.length === file.accounts.length) {
      return false
    }

    file.accounts = next
    this.write(file)
    return true
  }

  /** 登录成功后回填用户 ID 与姓名，供按账号隔离状态文件。 */
  markLogin(id: string, userId: string, name: string): void {
    this.patch(id, (account) => {
      account.userId = userId
      if (name) {
        account.name = name
      }
      account.lastLoginAt = Date.now()
    })
  }

  markResult(id: string, result: string): void {
    this.patch(id, (account) => {
      account.lastResult = result
    })
  }

  private patch(id: string, mutate: (account: StoredAccount) => void): AccountSummary | null {
    const file = this.read()
    const account = file.accounts.find((entry) => entry.id === id)
    if (!account) {
      return null
    }

    mutate(account)
    account.updatedAt = Date.now()
    this.write(file)
    return this.toSummary(account)
  }

  private toSummary(account: StoredAccount): AccountSummary {
    return {
      id: account.id,
      name: account.name,
      idCardMasked: maskIdCard(this.cipher.decrypt(account.idCard)),
      userId: account.userId,
      enabled: account.enabled,
      createdAt: account.createdAt,
      lastLoginAt: account.lastLoginAt,
      lastResult: account.lastResult
    }
  }

  private toCredentials(account: StoredAccount): AccountCredentials {
    return {
      id: account.id,
      name: account.name,
      idCard: this.cipher.decrypt(account.idCard),
      password: this.cipher.decrypt(account.password)
    }
  }

  private read(): AccountsFile {
    if (!existsSync(this.filePath)) {
      return { version: 1, accounts: [] }
    }

    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as AccountsFile
      if (parsed?.version !== 1 || !Array.isArray(parsed.accounts)) {
        return { version: 1, accounts: [] }
      }

      return parsed
    } catch {
      return { version: 1, accounts: [] }
    }
  }

  private write(file: AccountsFile): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const temporaryPath = `${this.filePath}.tmp`
    writeFileSync(temporaryPath, JSON.stringify(file, null, 2), 'utf8')
    renameSync(temporaryPath, this.filePath)
  }
}

/** 删除账号文件（仅联调/重置用）。 */
export function clearAccounts(filePath: string): void {
  if (existsSync(filePath)) {
    unlinkSync(filePath)
  }
}
