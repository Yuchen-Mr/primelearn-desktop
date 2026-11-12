import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign as signPayload } from 'node:crypto'
import { LicenseClient, isLicenseAllowed, isSameLocalDay } from './license-client'
import type { CachedLicense, LicenseCacheLike } from './license-cache'
import { buildCanonicalPayload } from './license-signature'

const NOW = new Date(2026, 10, 12, 10, 0, 0).getTime()
const EXPIRES = new Date(2027, 5, 30).getTime()

class MemoryCache implements LicenseCacheLike {
  entries = new Map<string, CachedLicense>()
  get(cacheKey: string): CachedLicense | null {
    return this.entries.get(cacheKey) ?? null
  }
  save(entry: CachedLicense): void {
    this.entries.set(entry.cacheKey, entry)
  }
}

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

function signedResponse(input: {
  userId: string
  status: 'active' | 'expired' | 'revoked' | 'unknown'
  expiresAt: string | null
  issuedAt?: number
}): Response {
  const issuedAt = input.issuedAt ?? NOW
  const canonical = buildCanonicalPayload({
    userId: input.userId,
    status: input.status,
    expiresAt: input.expiresAt ?? '',
    issuedAt
  })
  const signature = signPayload(null, Buffer.from(canonical, 'utf8'), privateKey).toString('base64')
  return new Response(
    JSON.stringify({ status: input.status, expiresAt: input.expiresAt, issuedAt, signature }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  )
}

function createClient(fetchImpl: typeof fetch, cache: LicenseCacheLike): LicenseClient {
  return new LicenseClient({
    endpoint: 'https://example.test/license-check',
    publicKeyBase64: PUBLIC_KEY,
    cache,
    fetchImpl,
    now: () => NOW
  })
}

const INPUT = {
  cacheKey: 'acc-1',
  idCard: '110101199001011234',
  userId: 'u-1',
  userName: '测试'
}

test('active 授权通过并写入缓存', async () => {
  const cache = new MemoryCache()
  const client = createClient(
    async () =>
      signedResponse({
        userId: 'u-1',
        status: 'active',
        expiresAt: new Date(EXPIRES).toISOString()
      }),
    cache
  )

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'active')
  assert.equal(isLicenseAllowed(verdict), true)
  assert.equal(verdict.offline, false)
  assert.ok(cache.get('acc-1'))
})

test('签名被篡改时判为 invalid', async () => {
  const cache = new MemoryCache()
  const client = createClient(async () => {
    const res = signedResponse({
      userId: 'u-1',
      status: 'active',
      expiresAt: new Date(EXPIRES).toISOString()
    })
    const body = (await res.json()) as Record<string, unknown>
    body.status = 'revoked'
    return new Response(JSON.stringify(body), { status: 200 })
  }, cache)

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'invalid')
  assert.equal(isLicenseAllowed(verdict), false)
})

test('服务端返回 revoked 时直接拒绝，即使本地有 active 缓存', async () => {
  const cache = new MemoryCache()
  cache.save({
    cacheKey: 'acc-1',
    userId: 'u-1',
    status: 'active',
    expiresAt: EXPIRES,
    verifiedAt: NOW - 1000,
    signature: 'x'
  })
  const client = createClient(
    async () => signedResponse({ userId: 'u-1', status: 'revoked', expiresAt: null }),
    cache
  )

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'revoked')
  assert.equal(isLicenseAllowed(verdict), false)
})

test('网络异常 + 当天缓存 → 离线兜底放行', async () => {
  const cache = new MemoryCache()
  cache.save({
    cacheKey: 'acc-1',
    userId: 'u-1',
    status: 'active',
    expiresAt: EXPIRES,
    verifiedAt: NOW - 3 * 60 * 60 * 1000,
    signature: 'x'
  })
  const client = createClient(async () => {
    throw new Error('network down')
  }, cache)

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'active')
  assert.equal(verdict.offline, true)
  assert.equal(isLicenseAllowed(verdict), true)
})

test('网络异常 + 缓存是昨天 → 拒绝', async () => {
  const cache = new MemoryCache()
  cache.save({
    cacheKey: 'acc-1',
    userId: 'u-1',
    status: 'active',
    expiresAt: EXPIRES,
    verifiedAt: NOW - 24 * 60 * 60 * 1000,
    signature: 'x'
  })
  const client = createClient(async () => {
    throw new Error('network down')
  }, cache)

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'unreachable')
  assert.equal(isLicenseAllowed(verdict), false)
})

test('网络异常 + 无缓存 → 拒绝', async () => {
  const client = createClient(async () => {
    throw new Error('network down')
  }, new MemoryCache())

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'unreachable')
  assert.match(verdict.message, /无法连接授权服务/)
})

test('网络异常 + 缓存已过期 → 拒绝', async () => {
  const cache = new MemoryCache()
  cache.save({
    cacheKey: 'acc-1',
    userId: 'u-1',
    status: 'active',
    expiresAt: NOW - 1000,
    verifiedAt: NOW - 1000,
    signature: 'x'
  })
  const client = createClient(async () => {
    throw new Error('network down')
  }, cache)

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'unreachable')
})

test('签发时间偏差过大判为 invalid', async () => {
  const cache = new MemoryCache()
  const client = createClient(
    async () =>
      signedResponse({
        userId: 'u-1',
        status: 'active',
        expiresAt: new Date(EXPIRES).toISOString(),
        issuedAt: NOW - 60 * 60 * 1000
      }),
    cache
  )

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'invalid')
})

test('HTTP 400 判为 invalid，不触发兜底', async () => {
  const cache = new MemoryCache()
  cache.save({
    cacheKey: 'acc-1',
    userId: 'u-1',
    status: 'active',
    expiresAt: EXPIRES,
    verifiedAt: NOW - 1000,
    signature: 'x'
  })
  const client = createClient(
    async () => new Response('{"error":"idCard_required"}', { status: 400 }),
    cache
  )

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'invalid')
})

test('isSameLocalDay 只比较本地日期', () => {
  assert.equal(isSameLocalDay(NOW, NOW + 1000), true)
  assert.equal(isSameLocalDay(NOW, NOW + 24 * 60 * 60 * 1000), false)
})

test('首次请求失败、重试成功时返回 active', async () => {
  const cache = new MemoryCache()
  let calls = 0
  const client = createClient(async () => {
    calls += 1
    if (calls === 1) {
      throw new Error('cold start timeout')
    }
    return signedResponse({
      userId: 'u-1',
      status: 'active',
      expiresAt: new Date(EXPIRES).toISOString()
    })
  }, cache)

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'active')
  assert.equal(calls, 2)
})
