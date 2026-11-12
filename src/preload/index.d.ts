import { ElectronAPI } from '@electron-toolkit/preload'
import type {
  AccountApi,
  AccountRuntimeDto,
  DailyLogDto,
  IpcResult,
  LicenseApi,
  LicenseStatusInfoDto,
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
      license: LicenseApi
      onDailyEvent: (callback: (entry: DailyLogDto) => void) => () => void
      onRuntimeEvent: (callback: (state: AccountRuntimeDto) => void) => () => void
      onLicenseState: (callback: (status: LicenseStatusInfoDto) => void) => () => void
      onSchedulerState: (callback: (status: SchedulerStatusDto) => void) => () => void
    }
  }
}
