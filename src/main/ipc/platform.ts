import { registerTrusted } from './trust'
import { PLATFORM_CHANNELS, type IpcResult, type PlatformStatusInfoDto } from '../../shared/ipc'
import type { PlatformHealth } from '../platform/platform-health'

/** 平台连通状态：底部状态栏用来显示平台连接速率。 */
export function registerPlatformIpc(health: PlatformHealth): void {
  registerTrusted(PLATFORM_CHANNELS.status, (): IpcResult<PlatformStatusInfoDto> => ({
    ok: true,
    data: health.statusInfo()
  }))
}
