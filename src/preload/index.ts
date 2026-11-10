import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { ACCOUNT_CHANNELS, type AccountApi, type AddAccountInput } from '../shared/ipc'

const accounts: AccountApi = {
  list: () => ipcRenderer.invoke(ACCOUNT_CHANNELS.list),
  add: (input: AddAccountInput) => ipcRenderer.invoke(ACCOUNT_CHANNELS.add, input),
  setEnabled: (id: string, enabled: boolean) =>
    ipcRenderer.invoke(ACCOUNT_CHANNELS.setEnabled, id, enabled),
  remove: (id: string) => ipcRenderer.invoke(ACCOUNT_CHANNELS.remove, id),
  updatePassword: (id: string, password: string) =>
    ipcRenderer.invoke(ACCOUNT_CHANNELS.updatePassword, id, password),
  verify: (id: string) => ipcRenderer.invoke(ACCOUNT_CHANNELS.verify, id)
}

// Custom APIs for renderer
const api = {
  accounts,
  /** 订阅无人值守调度事件；返回取消订阅函数。 */
  onDailyEvent: (callback: (message: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, message: string): void => {
      callback(message)
    }

    ipcRenderer.on('daily:event', listener)
    return () => {
      ipcRenderer.removeListener('daily:event', listener)
    }
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
