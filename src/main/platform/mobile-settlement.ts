import { constants, createCipheriv, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto'

interface RsaPublicKey {
  modulus: string
  exponent: string
}

/** 从考试页 vData.my 的 .NET XML 公钥中读取 Modulus/Exponent。 */
function parseRsaPublicKey(xml: string): RsaPublicKey {
  const modulus = /<Modulus>([^<]+)<\/Modulus>/.exec(xml)?.[1]
  const exponent = /<Exponent>([^<]+)<\/Exponent>/.exec(xml)?.[1]
  if (!modulus || !exponent) {
    throw new Error('考试页缺少手机结算 RSA 公钥')
  }

  return { modulus, exponent }
}

function toBase64Url(value: string): string {
  return value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * 手机考试结算参数：
 * - mxid2 = Base64(AES-128-ECB-PKCS7(ksmxid))
 * - mxid3 = Base64(RSA-PKCS1(Base64(AES密钥)))
 * 这里是标准 Base64，不做 URL-safe 转换。
 */
export function createMobileSettlementPayload(
  ksmxid: string,
  rsaPublicKeyXml: string
): { mxid2: string; mxid3: string } {
  if (!ksmxid) {
    throw new Error('手机考试编号（ksmxid）为空')
  }

  const key = randomBytes(16)
  const cipher = createCipheriv('aes-128-ecb', key, null)
  const encrypted = Buffer.concat([cipher.update(ksmxid, 'utf8'), cipher.final()])
  const mxid2 = encrypted.toString('base64')

  const { modulus, exponent } = parseRsaPublicKey(rsaPublicKeyXml)
  const publicKey = createPublicKey({
    key: {
      kty: 'RSA',
      n: toBase64Url(modulus),
      e: toBase64Url(exponent)
    },
    format: 'jwk'
  })
  const mxid3 = publicEncrypt(
    { key: publicKey, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(key.toString('base64'), 'utf8')
  ).toString('base64')

  return { mxid2, mxid3 }
}
