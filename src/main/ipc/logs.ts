import { ipcMain } from 'electron'
import { LOGS_CHANNELS, type DailyLogDto, type IpcResult } from '../../shared/ipc'
import type { RunLogStore } from '../logging/run-log-store'

/** 注册运行日志读取 IPC；只读当天日志。 */
export function registerLogsIpc(logs: RunLogStore): void {
  ipcMain.handle(LOGS_CHANNELS.list, (): IpcResult<DailyLogDto[]> => ({
    ok: true,
    data: logs.read()
  }))
}
