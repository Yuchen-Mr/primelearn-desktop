import { constants, createCipheriv, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto'

const RSA_MODULUS =
  'yzK/EIm99bnvJj2hAJZm59w1pgLS//dFmFd2nVvTMdxIdEaR3N4FfxxWXJuEu6fCDAbvOznHSuHc4jxE85bW/p4iBt6ZIoZlgWIP6zkYuh1pv1qGa/QE9xDWUwsnH0R6q+x2ItVFppBOzQSpNFXzHUt7wuDQtCL88fwICdTjXPEq2nqVOQIFaT7JRE24mRORyLkDZPG/rKYqpFvgh3rG0fXtALHpOroEniezh8s5Gx+qTuR1me9bApv+SiudOcBLQhlZgtTktETqKq6M8ew1mBqlXYwuV2JdmBxhsmKabShh0HQZiYjsiUNkoR/31pBRa/FXZiuFDI288/2UeMlPbQ=='
const RSA_EXPONENT = 'AQAB'
const RSA_MODULUS_BYTES = Buffer.from(RSA_MODULUS, 'base64')
if (RSA_MODULUS_BYTES.length !== 256) {
  throw new Error(`RSA 公钥 Modulus 应为 256 字节，实际 ${RSA_MODULUS_BYTES.length} 字节`)
}

function toBase64Url(value: Buffer | string): string {
  const base64 = typeof value === 'string' ? value : value.toString('base64')
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function toJwkBase64Url(value: string): string {
  return value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * Esdt v2：AES-256-ECB + RSA PKCS#1 v1.5 混合加密。
 * 密文格式：v2.{ts}.{rsaWrappedAesKey}.{aesCipher}
 */
export class EsdtV2Cipher {
  private readonly aesKey: Buffer
  private readonly wrappedKey: string

  constructor() {
    this.aesKey = randomBytes(32)
    const aesKeyText = this.aesKey.toString('base64')
    const publicKey = createPublicKey({
      key: {
        kty: 'RSA',
        n: toJwkBase64Url(RSA_MODULUS),
        e: RSA_EXPONENT
      },
      format: 'jwk'
    })

    this.wrappedKey = toBase64Url(
      publicEncrypt(
        { key: publicKey, padding: constants.RSA_PKCS1_PADDING },
        Buffer.from(aesKeyText, 'utf8')
      )
    )
  }

  encrypt(value: string): string {
    if (!value) {
      return ''
    }

    const cipher = createCipheriv('aes-256-ecb', this.aesKey, null)
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])

    return `v2.${Date.now()}.${this.wrappedKey}.${toBase64Url(encrypted)}`
  }
}
