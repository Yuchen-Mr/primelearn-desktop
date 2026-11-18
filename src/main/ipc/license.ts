import { registerTrusted } from './trust'
import { LICENSE_CHANNELS, type IpcResult, type LicenseStatusInfoDto } from '../../shared/ipc'
import type { LicenseService } from '../license/license-service'

/** 授权服务状态：底部状态栏用来显示当前通道与连通性。 */
export function registerLicenseIpc(license: LicenseService): void {
  registerTrusted(LICENSE_CHANNELS.status, (): IpcResult<LicenseStatusInfoDto> => ({
    ok: true,
    data: license.statusInfo()
  }))
}
