import { createPublicKey, verify } from 'node:crypto'

/** 授权状态；unreachable 表示网络不可达，invalid 表示响应不可信。 */
export type LicenseStatus = 'active' | 'expired' | 'revoked' | 'unknown' | 'unreachable' | 'invalid'

/** 服务端返回的原始响应。 */
export interface LicenseResponse {
  status: 'active' | 'expired' | 'revoked' | 'unknown'
  expiresAt: string | null
  issuedAt: number
  signature: string
}

/** 待签名内容；服务端与客户端必须完全一致。 */
export function buildCanonicalPayload(input: {
  userId: string
  status: string
  expiresAt: string
  issuedAt: number
}): string {
  return `v1|${input.userId}|${input.status}|${input.expiresAt}|${input.issuedAt}`
}

/** 用内置公钥校验服务端签名。 */
export function verifyLicenseSignature(input: {
  publicKeyBase64: string
  canonical: string
  signatureBase64: string
}): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(input.publicKeyBase64, 'base64'),
      format: 'der',
      type: 'spki'
    })
    return verify(
      null,
      Buffer.from(input.canonical, 'utf8'),
      key,
      Buffer.from(input.signatureBase64, 'base64')
    )
  } catch {
    return false
  }
}

/** 状态对应的中文说明，供界面与日志复用。 */
export function describeLicenseStatus(status: LicenseStatus, expiresAt: number | null): string {
  switch (status) {
    case 'active':
      return expiresAt ? `已授权，有效期至 ${formatDate(expiresAt)}` : '已授权'
    case 'expired':
      return expiresAt
        ? `授权已于 ${formatDate(expiresAt)} 到期，请联系管理员续期后再添加账号`
        : '授权已过期，请联系管理员续期后再添加账号'
    case 'revoked':
      return '授权已被撤销'
    case 'unknown':
      return '未授权：该身份证号尚未登记使用授权。请联系管理员在授权名单中登记并设置有效期，登记完成后重新添加即可'
    case 'unreachable':
      return '无法连接授权服务：请检查网络连接或稍后重试，本次校验未通过'
    default:
      return '授权服务响应异常，已拒绝本次校验，请稍后重试或联系管理员'
  }
}

function formatDate(timestamp: number): string {
  const date = new Date(timestamp)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
