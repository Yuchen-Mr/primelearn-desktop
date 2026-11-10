/** 主进程与渲染层之间的通用 IPC 返回结构。 */
export interface IpcSuccess<T> {
  ok: true
  data: T
}

export interface IpcFailure {
  ok: false
  error: {
    code: string
    message: string
  }
}

export type IpcResult<T> = IpcSuccess<T> | IpcFailure

/** 账号摘要：不含凭据，可安全传给渲染层。 */
export interface AccountDto {
  id: string
  name: string
  idCardMasked: string
  userId: string
  enabled: boolean
  createdAt: number
  lastLoginAt: number | null
  lastResult: string
}

export interface AddAccountInput {
  idCard: string
  password: string
  name?: string
}

export interface AccountVerifyResult {
  success: boolean
  message: string
  name: string
  userId: string
}

/** 渲染层可用的账号 API。 */
export interface AccountApi {
  list(): Promise<IpcResult<AccountDto[]>>
  add(input: AddAccountInput): Promise<IpcResult<AccountDto>>
  setEnabled(id: string, enabled: boolean): Promise<IpcResult<AccountDto>>
  remove(id: string): Promise<IpcResult<{ removed: boolean }>>
  updatePassword(id: string, password: string): Promise<IpcResult<AccountDto>>
  verify(id: string): Promise<IpcResult<AccountVerifyResult>>
}

export const ACCOUNT_CHANNELS = {
  list: 'accounts:list',
  add: 'accounts:add',
  setEnabled: 'accounts:setEnabled',
  remove: 'accounts:remove',
  updatePassword: 'accounts:updatePassword',
  verify: 'accounts:verify'
} as const
