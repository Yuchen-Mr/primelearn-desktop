import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign as signPayload } from 'node:crypto'
import {
  buildCanonicalPayload,
  describeLicenseStatus,
  verifyLicenseSignature
} from './license-signature'

function createKeyPair(): { publicKeyBase64: string; sign: (canonical: string) => string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    publicKeyBase64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    sign: (canonical: string) =>
      signPayload(null, Buffer.from(canonical, 'utf8'), privateKey).toString('base64')
  }
}

test('canonical 格式固定为 v1|userId|status|expiresAt|issuedAt', () => {
  assert.equal(
    buildCanonicalPayload({
      userId: 'u-1',
      status: 'active',
      expiresAt: '2027-12-31T00:00:00.000Z',
      issuedAt: 1762900000000
    }),
    'v1|u-1|active|2027-12-31T00:00:00.000Z|1762900000000'
  )
})

test('正常签名可以验签通过', () => {
  const pair = createKeyPair()
  const canonical = buildCanonicalPayload({
    userId: 'u-1',
    status: 'active',
    expiresAt: '2027-12-31T00:00:00.000Z',
    issuedAt: 1762900000000
  })

  assert.equal(
    verifyLicenseSignature({
      publicKeyBase64: pair.publicKeyBase64,
      canonical,
      signatureBase64: pair.sign(canonical)
    }),
    true
  )
})

test('篡改有效期后验签失败', () => {
  const pair = createKeyPair()
  const original = buildCanonicalPayload({
    userId: 'u-1',
    status: 'active',
    expiresAt: '2027-12-31T00:00:00.000Z',
    issuedAt: 1762900000000
  })
  const signature = pair.sign(original)
  const tampered = buildCanonicalPayload({
    userId: 'u-1',
    status: 'active',
    expiresAt: '2099-01-01T00:00:00.000Z',
    issuedAt: 1762900000000
  })

  assert.equal(
    verifyLicenseSignature({
      publicKeyBase64: pair.publicKeyBase64,
      canonical: tampered,
      signatureBase64: signature
    }),
    false
  )
})

test('换 userId 后验签失败', () => {
  const pair = createKeyPair()
  const canonical = buildCanonicalPayload({
    userId: 'u-1',
    status: 'active',
    expiresAt: '2027-12-31T00:00:00.000Z',
    issuedAt: 1762900000000
  })
  const signature = pair.sign(canonical)
  const other = buildCanonicalPayload({
    userId: 'u-2',
    status: 'active',
    expiresAt: '2027-12-31T00:00:00.000Z',
    issuedAt: 1762900000000
  })

  assert.equal(
    verifyLicenseSignature({
      publicKeyBase64: pair.publicKeyBase64,
      canonical: other,
      signatureBase64: signature
    }),
    false
  )
})

test('公钥非法时返回 false 而不是抛错', () => {
  assert.equal(
    verifyLicenseSignature({
      publicKeyBase64: 'not-a-key',
      canonical: 'v1|u|active||1',
      signatureBase64: 'AAAA'
    }),
    false
  )
})

test('状态文案包含有效期', () => {
  const expiresAt = new Date(2027, 5, 30).getTime()
  assert.match(describeLicenseStatus('active', expiresAt), /2027-06-30/)
  assert.match(describeLicenseStatus('expired', expiresAt), /2027-06-30/)
  assert.equal(describeLicenseStatus('revoked', null), '授权已被撤销')
  assert.match(describeLicenseStatus('unknown', null), /未授权/)
  assert.match(describeLicenseStatus('unreachable', null), /无法连接授权服务/)
})
