import { ipcMain, type IpcMainInvokeEvent } from 'electron'

const DEV_URL = process.env['ELECTRON_RENDERER_URL']

/** 只允许来自本应用渲染页（打包后的 file:// renderer 或开发服务器）的调用。 */
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? ''
  if (DEV_URL && url.startsWith(DEV_URL)) {
    return true
  }
  return /^file:\/\/.*\/renderer\//.test(url)
}

type TrustedHandler = (event: IpcMainInvokeEvent, ...args: never[]) => unknown

/** 带来源校验的 ipcMain.handle 包装；来源不受信任时返回统一错误。 */
export function registerTrusted(channel: string, handler: TrustedHandler): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: '请求来源不受信任' } }
    }
    return handler(event, ...(args as never[]))
  })
}
