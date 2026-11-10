import { ElectronAPI } from '@electron-toolkit/preload'
import type {
  AccountApi,
  AccountRuntimeDto,
  DailyLogDto,
  IpcResult,
  SchedulerApi,
  SchedulerStatusDto,
  SettingsApi
} from '../shared/ipc'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      accounts: AccountApi
      settings: SettingsApi
      scheduler: SchedulerApi
      logs: {
        list: () => Promise<IpcResult<DailyLogDto[]>>
      }
      onDailyEvent: (callback: (entry: DailyLogDto) => void) => () => void
      onRuntimeEvent: (callback: (state: AccountRuntimeDto) => void) => () => void
      onSchedulerState: (callback: (status: SchedulerStatusDto) => void) => () => void
    }
  }
}
