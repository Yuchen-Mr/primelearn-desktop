import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      onDailyEvent: (callback: (message: string) => void) => () => void
    }
  }
}
