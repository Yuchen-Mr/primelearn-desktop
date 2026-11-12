import { ipcMain } from 'electron'
import { join } from 'node:path'
import {
  ACCOUNT_CHANNELS,
  type AccountDto,
  type AccountLicenseDto,
  type AccountProgressDto,
  type AccountRuntimeDto,
  type AccountVerifyResult,
  type AddAccountInput,
  type IpcResult
} from '../../shared/ipc'
import type { RuntimeRegistry } from '../automation/runtime-registry'
import { isLicenseAllowed, type LicenseService } from '../license/license-service'
import type { LicenseStatus } from '../license/license-signature'
import { PlatformClient } from '../platform/client'
import { storeFileKey, todayKey } from '../platform/exam-session-store'
import type { LoginResult } from '../platform/types'
import { ProgressStore } from '../platform/progress-store'
import type { AccountStore } from '../storage/account-store'

function success<T>(data: T): IpcResult<T> {
  return { ok: true, data }
}

function failure(code: string, message: string): IpcResult<never> {
  return { ok: false, error: { code, message } }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isValidIdCard(value: string): boolean {
  return /^\d{15}$/.test(value) || /^\d{17}[\dXx]$/.test(value)
}

/** 授权状态 → IPC 错误码。 */
function licenseErrorCode(status: LicenseStatus): string {
  switch (status) {
    case 'expired':
      return 'LICENSE_EXPIRED'
    case 'revoked':
      return 'LICENSE_REVOKED'
    case 'unreachable':
      return 'LICENSE_UNREACHABLE'
    case 'invalid':
      return 'LICENSE_INVALID'
    default:
      return 'LICENSE_UNKNOWN'
  }
}

/** 读取今天各账号的任务进度快照；没有当天快照的账号不返回。 */
function readProgress(accounts: AccountStore, dataDir: string): AccountProgressDto[] {
  const dateKey = todayKey()
  const result: AccountProgressDto[] = []

  for (const account of accounts.list()) {
    if (!account.userId) {
      continue
    }

    const snapshot = new ProgressStore(
      join(dataDir, 'progress', `${storeFileKey(account.userId)}.json`)
    ).load()
    if (!snapshot || snapshot.accountKey !== account.userId || snapshot.dateKey !== dateKey) {
      continue
    }

    result.push({
      accountId: account.id,
      dateKey: snapshot.dateKey,
      updatedAt: snapshot.updatedAt,
      todayPoints: snapshot.todayPoints,
      consecutiveSignDays: snapshot.consecutiveSignDays ?? null,
      tasks: snapshot.tasks.map((task) => ({
        criterion: task.criterion,
        name: task.name,
        cur: task.curAccumulate,
        max: task.maxAccumulate,
        state: task.state
      }))
    })
  }

  return result
}

/** 注册账号管理 IPC；只传摘要，明文凭据不出主进程。 */
export function registerAccountIpc(
  accounts: AccountStore,
  getBaseUrl: () => string,
  dataDir: string,
  runtime: RuntimeRegistry,
  license: LicenseService
): void {
  ipcMain.handle(ACCOUNT_CHANNELS.list, () =>
    success(accounts.list().map((account) => ({ ...account, license: license.cached(account.id) })))
  )

  ipcMain.handle(
    ACCOUNT_CHANNELS.license,
    async (_event, id: unknown): Promise<IpcResult<AccountLicenseDto>> => {
      if (typeof id !== 'string') {
        return failure('INVALID_INPUT', '参数不正确')
      }

      const verdict = await license.check(id)
      return success({
        status: verdict.status,
        expiresAt: verdict.expiresAt,
        verifiedAt: verdict.verifiedAt,
        offline: verdict.offline,
        message: verdict.message
      })
    }
  )

  ipcMain.handle(ACCOUNT_CHANNELS.progress, () => success(readProgress(accounts, dataDir)))

  ipcMain.handle(ACCOUNT_CHANNELS.runtime, (): IpcResult<AccountRuntimeDto[]> =>
    success(runtime.list())
  )

  ipcMain.handle(
    ACCOUNT_CHANNELS.add,
    async (_event, input: Partial<AddAccountInput> | undefined): Promise<IpcResult<AccountDto>> => {
      const idCard = typeof input?.idCard === 'string' ? input.idCard.trim() : ''
      const password = typeof input?.password === 'string' ? input.password : ''
      if (!isValidIdCard(idCard)) {
        return failure('INVALID_ID_CARD', '证件号格式不正确')
      }
      if (!password) {
        return failure('INVALID_PASSWORD', '密码不能为空')
      }
      if (!getBaseUrl()) {
        return failure(
          'NO_BASE_URL',
          '尚未配置平台地址，无法验证登录。请先在「设置 → 平台连接」填写平台地址，保存后再添加账号。'
        )
      }

      // 先做平台登录探测，探测失败直接返回，账号不落库。
      let login: LoginResult
      try {
        const client = new PlatformClient({ baseUrl: getBaseUrl(), idCard, password })
        login = (await client.login()).login
      } catch (error) {
        return failure(
          'LOGIN_FAILED',
          `登录校验未通过：${describe(error)}。请确认身份证号与平台密码是否正确。`
        )
      }

      // 授权校验：未授权/过期/撤销/连不上都不保存账号
      const verdict = await license.checkBeforeAdd({
        idCard,
        userId: login.userId,
        userName: login.userName
      })
      if (!isLicenseAllowed(verdict)) {
        return failure(licenseErrorCode(verdict.status), `授权校验未通过：${verdict.message}`)
      }

      try {
        const created = accounts.add({
          idCard,
          password,
          name: typeof input?.name === 'string' ? input.name : undefined
        })
        accounts.markLogin(created.id, login.userId, login.userName)
        const saved = accounts.list().find((account) => account.id === created.id) ?? created
        return success(saved)
      } catch (error) {
        return failure('STORE_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(
    ACCOUNT_CHANNELS.setEnabled,
    (_event, id: unknown, enabled: unknown): IpcResult<AccountDto> => {
      if (typeof id !== 'string' || typeof enabled !== 'boolean') {
        return failure('INVALID_INPUT', '参数不正确')
      }

      const updated = accounts.setEnabled(id, enabled)
      return updated ? success(updated) : failure('NOT_FOUND', '账号不存在')
    }
  )

  ipcMain.handle(
    ACCOUNT_CHANNELS.remove,
    (_event, id: unknown): IpcResult<{ removed: boolean }> => {
      if (typeof id !== 'string') {
        return failure('INVALID_INPUT', '参数不正确')
      }

      return success({ removed: accounts.remove(id) })
    }
  )

  ipcMain.handle(
    ACCOUNT_CHANNELS.updatePassword,
    (_event, id: unknown, password: unknown): IpcResult<AccountDto> => {
      if (typeof id !== 'string' || typeof password !== 'string' || !password) {
        return failure('INVALID_INPUT', '参数不正确')
      }

      try {
        const updated = accounts.updatePassword(id, password)
        return updated ? success(updated) : failure('NOT_FOUND', '账号不存在')
      } catch (error) {
        return failure('STORE_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(
    ACCOUNT_CHANNELS.verify,
    async (_event, id: unknown): Promise<IpcResult<AccountVerifyResult>> => {
      if (typeof id !== 'string') {
        return failure('INVALID_INPUT', '参数不正确')
      }
      if (!getBaseUrl()) {
        return failure('NO_BASE_URL', '未配置平台地址')
      }

      const credentials = accounts.credentials(id)
      if (!credentials) {
        return failure('NOT_FOUND', '账号不存在')
      }

      try {
        const client = new PlatformClient({
          baseUrl: getBaseUrl(),
          idCard: credentials.idCard,
          password: credentials.password
        })
        const { login } = await client.login()
        accounts.markLogin(id, login.userId, login.userName)
        return success({
          success: true,
          message: '登录成功',
          name: login.userName,
          userId: login.userId
        })
      } catch (error) {
        return success({
          success: false,
          message: describe(error),
          name: '',
          userId: ''
        })
      }
    }
  )
}
