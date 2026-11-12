/**
 * 授权服务配置。
 *
 * 公钥用于校验服务端签名，可以公开；私钥只存在于 Supabase Secrets。
 * 更换密钥对时必须同步发布新版客户端。
 */

/** 授权服务地址；可在设置里覆盖。 */
export const DEFAULT_LICENSE_ENDPOINT =
  'https://ojzzglqnoywtfycikhtv.supabase.co/functions/v1/license-check'

/** Ed25519 公钥（Base64 SPKI）。 */
export const LICENSE_PUBLIC_KEY_BASE64 =
  'MCowBQYDK2VwAyEAQ94ytzrrwqPJROKtn2uqkq9GYZRlERHUa/qCphT3irM='

/** 单次校验超时；Edge 函数冷启动可能较慢，留足时间。 */
export const LICENSE_TIMEOUT_MS = 15_000

/** 服务端签发时间与本机的最大允许偏差，防重放。 */
export const LICENSE_ISSUED_SKEW_MS = 10 * 60 * 1000
