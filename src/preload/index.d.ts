import { ElectronAPI } from '@electron-toolkit/preload'
import type { AccountApi } from '../shared/ipc'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      accounts: AccountApi
      onDailyEvent: (callback: (message: string) => void) => () => void
    }
  }
}
