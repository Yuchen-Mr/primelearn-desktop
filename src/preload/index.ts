import { contextBridge, ipcRenderer } from 'electron'
import {
  ACCOUNT_CHANNELS,
  DAILY_EVENT_CHANNEL,
  LICENSE_CHANNELS,
  LICENSE_STATE_CHANNEL,
  PLATFORM_CHANNELS,
  PLATFORM_STATE_CHANNEL,
  LOGS_CHANNELS,
  RUNTIME_CHANNEL,
  SCHEDULER_CHANNELS,
  SCHEDULER_STATE_CHANNEL,
  SETTINGS_CHANNELS,
  type AccountApi,
  type AccountRuntimeDto,
  type AddAccountInput,
  type BankCatalogDto,
  type DailyLogDto,
  type LicenseStatusInfoDto,
  type PlatformStatusInfoDto,
  type ExamBankDto,
  type ExamSettingsDto,
  type ExamStyleDto,
  type ExamYearDto,
  type IpcResult,
  type KnowledgeCategoryDto,
  type PaperPresetInfoDto,
  type ReadingArticleListDto,
  type ReadingCatalogDto,
  type SchedulerApi,
  type SchedulerStatusDto,
  type SettingsApi
} from '../shared/ipc'

const accounts: AccountApi = {
  list: () => ipcRenderer.invoke(ACCOUNT_CHANNELS.list),
  add: (input: AddAccountInput) => ipcRenderer.invoke(ACCOUNT_CHANNELS.add, input),
  setEnabled: (id: string, enabled: boolean) =>
    ipcRenderer.invoke(ACCOUNT_CHANNELS.setEnabled, id, enabled),
  remove: (id: string) => ipcRenderer.invoke(ACCOUNT_CHANNELS.remove, id),
  verify: (id: string) => ipcRenderer.invoke(ACCOUNT_CHANNELS.verify, id),
  progress: () => ipcRenderer.invoke(ACCOUNT_CHANNELS.progress),
  runtime: () => ipcRenderer.invoke(ACCOUNT_CHANNELS.runtime)
}

const settings: SettingsApi = {
  get: () => ipcRenderer.invoke(SETTINGS_CHANNELS.get),
  save: (input: ExamSettingsDto) => ipcRenderer.invoke(SETTINGS_CHANNELS.save, input),
  papers: (bankId?: string): Promise<IpcResult<PaperPresetInfoDto>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.papers, bankId),
  bankUnits: (): Promise<IpcResult<BankCatalogDto>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.bankUnits),
  bankStyles: (unitId: string): Promise<IpcResult<ExamStyleDto[]>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.bankStyles, unitId),
  bankYears: (
    unitId: string,
    styleId: number,
    departmentId: string
  ): Promise<IpcResult<ExamYearDto[]>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.bankYears, unitId, styleId, departmentId),
  bankList: (
    unitId: string,
    styleId: number,
    year: string,
    departmentId: string
  ): Promise<IpcResult<ExamBankDto[]>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.bankList, unitId, styleId, year, departmentId),
  readingCategories: (): Promise<IpcResult<ReadingCatalogDto>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.readingCategories),
  readingChildren: (
    categoryId: string,
    departmentId: string
  ): Promise<IpcResult<KnowledgeCategoryDto[]>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.readingChildren, categoryId, departmentId),
  readingArticles: (categoryId: string): Promise<IpcResult<ReadingArticleListDto>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.readingArticles, categoryId),
  testNotification: (): Promise<IpcResult<{ shown: boolean }>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.testNotification),
  openLogDir: (): Promise<IpcResult<{ opened: boolean }>> =>
    ipcRenderer.invoke(SETTINGS_CHANNELS.openLogDir)
}

const scheduler: SchedulerApi = {
  status: () => ipcRenderer.invoke(SCHEDULER_CHANNELS.status),
  start: () => ipcRenderer.invoke(SCHEDULER_CHANNELS.start),
  stop: () => ipcRenderer.invoke(SCHEDULER_CHANNELS.stop)
}

const logs = {
  list: (): Promise<IpcResult<DailyLogDto[]>> => ipcRenderer.invoke(LOGS_CHANNELS.list)
}

const platform = {
  status: (): Promise<IpcResult<PlatformStatusInfoDto>> =>
    ipcRenderer.invoke(PLATFORM_CHANNELS.status)
}

const license = {
  status: (): Promise<IpcResult<LicenseStatusInfoDto>> =>
    ipcRenderer.invoke(LICENSE_CHANNELS.status)
}

// Custom APIs for renderer
const api = {
  accounts,
  settings,
  scheduler,
  logs,
  license,
  platform,
  /** 订阅无人值守调度事件；返回取消订阅函数。 */
  onDailyEvent: (callback: (entry: DailyLogDto) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, entry: DailyLogDto): void => {
      callback(entry)
    }

    ipcRenderer.on(DAILY_EVENT_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(DAILY_EVENT_CHANNEL, listener)
    }
  },
  /** 订阅单账号运行状态；返回取消订阅函数。 */
  onRuntimeEvent: (callback: (state: AccountRuntimeDto) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: AccountRuntimeDto): void => {
      callback(state)
    }

    ipcRenderer.on(RUNTIME_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(RUNTIME_CHANNEL, listener)
    }
  },
  /** 订阅调度开始/停止状态；返回取消订阅函数。 */
  /** 订阅平台连通状态（TCP 测速）。 */
  onPlatformState: (callback: (status: PlatformStatusInfoDto) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: PlatformStatusInfoDto): void => {
      callback(status)
    }
    ipcRenderer.on(PLATFORM_STATE_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(PLATFORM_STATE_CHANNEL, listener)
    }
  },
  /** 订阅授权服务状态（连接速率）。 */
  onLicenseState: (callback: (status: LicenseStatusInfoDto) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: LicenseStatusInfoDto): void => {
      callback(status)
    }
    ipcRenderer.on(LICENSE_STATE_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(LICENSE_STATE_CHANNEL, listener)
    }
  },
  onSchedulerState: (callback: (status: SchedulerStatusDto) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: SchedulerStatusDto): void => {
      callback(status)
    }

    ipcRenderer.on(SCHEDULER_STATE_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(SCHEDULER_STATE_CHANNEL, listener)
    }
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
// 只暴露白名单 API；不再暴露 @electron-toolkit 的通用 electronAPI（含原始 ipcRenderer）。
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  Object.assign(window, { api })
}
