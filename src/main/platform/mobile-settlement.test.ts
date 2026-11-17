import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  constants,
  createDecipheriv,
  generateKeyPairSync,
  privateDecrypt,
  type KeyObject
} from 'node:crypto'
import { createMobileSettlementPayload } from './mobile-settlement'

/** 把 RSA 公钥导出为 .NET XML（Modulus/Exponent 用标准 Base64）。 */
function toRsaXml(publicKey: KeyObject): string {
  const jwk = publicKey.export({ format: 'jwk' }) as { n: string; e: string }
  const modulus = Buffer.from(jwk.n, 'base64url').toString('base64')
  const exponent = Buffer.from(jwk.e, 'base64url').toString('base64')
  return `<RSAKeyValue><Modulus>${modulus}</Modulus><Exponent>${exponent}</Exponent></RSAKeyValue>`
}

test('createMobileSettlementPayload 生成的参数可被私钥解回 ksmxid', () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const payload = createMobileSettlementPayload('KSMXID-123', toRsaXml(pair.publicKey))

  assert.match(payload.mxid2, /^[A-Za-z0-9+/]+=*$/)
  assert.match(payload.mxid3, /^[A-Za-z0-9+/]+=*$/)

  const wrapped = privateDecrypt(
    { key: pair.privateKey, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(payload.mxid3, 'base64')
  )
  const aesKey = Buffer.from(wrapped.toString('utf8'), 'base64')
  assert.equal(aesKey.length, 16)

  const decipher = createDecipheriv('aes-128-ecb', aesKey, null)
  const plain = Buffer.concat([
    decipher.update(Buffer.from(payload.mxid2, 'base64')),
    decipher.final()
  ]).toString('utf8')
  assert.equal(plain, 'KSMXID-123')
})

test('createMobileSettlementPayload ksmxid 为空时抛错', () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  assert.throws(
    () => createMobileSettlementPayload('', toRsaXml(pair.publicKey)),
    /编号（ksmxid）为空/
  )
})

test('createMobileSettlementPayload 缺少 RSA 公钥时抛错', () => {
  assert.throws(
    () => createMobileSettlementPayload('K1', '<RSAKeyValue></RSAKeyValue>'),
    /缺少手机结算 RSA 公钥/
  )
})
