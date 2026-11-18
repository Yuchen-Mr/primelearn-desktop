import { registerTrusted } from './trust'
import { LOGS_CHANNELS, type DailyLogDto, type IpcResult } from '../../shared/ipc'
import { filterLogsSince, type RunLogStore } from '../logging/run-log-store'

/**
 * 注册运行日志读取 IPC。
 *
 * 只返回本次启动之后产生的日志：历史日志仍写入文件（供导出与审计），
 * 但界面上不加载，避免一打开就是昨天的记录。
 */
export function registerLogsIpc(logs: RunLogStore): void {
  const sessionStartedAt = Date.now()
  registerTrusted(LOGS_CHANNELS.list, (): IpcResult<DailyLogDto[]> => ({
    ok: true,
    data: filterLogsSince(logs.read(), sessionStartedAt)
  }))
}
