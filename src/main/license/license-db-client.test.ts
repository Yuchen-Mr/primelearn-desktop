import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CachedLicense, LicenseCacheLike } from './license-cache'
import { DbLicenseClient } from './license-db-client'
import type { LicenseCheckInput } from './license-client'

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

const INPUT: LicenseCheckInput = {
  cacheKey: 'u-1',
  idCard: '610524199412261251',
  userId: 'u-1',
  userName: '聂伟'
}

function createClient(
  query: (input: LicenseCheckInput) => Promise<{
    status: 'active' | 'expired' | 'revoked' | 'unknown'
    expiresAt: number | null
  } | null>,
  cache: LicenseCacheLike = new MemoryCache()
): DbLicenseClient {
  return new DbLicenseClient({ query, cache, now: () => NOW })
}

test('数据库返回 active 时放行并写缓存', async () => {
  const cache = new MemoryCache()
  const client = createClient(async () => ({ status: 'active', expiresAt: EXPIRES }), cache)

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'active')
  assert.equal(verdict.offline, false)
  assert.ok(cache.get('u-1'))
})

test('数据库返回 unknown 时拒绝', async () => {
  const client = createClient(async () => ({ status: 'unknown', expiresAt: null }))
  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'unknown')
  assert.match(verdict.message, /未授权/)
})

test('数据库返回 revoked 时拒绝', async () => {
  const client = createClient(async () => ({ status: 'revoked', expiresAt: EXPIRES }))
  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'revoked')
})

test('查询抛错 + 当天缓存 → 离线兜底放行', async () => {
  const cache = new MemoryCache()
  cache.save({
    cacheKey: 'u-1',
    userId: 'u-1',
    status: 'active',
    expiresAt: EXPIRES,
    verifiedAt: NOW - 60 * 60 * 1000,
    signature: ''
  })
  const client = createClient(async () => {
    throw new Error('connect timeout')
  }, cache)

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'active')
  assert.equal(verdict.offline, true)
})

test('查询抛错 + 跨天缓存 → 拒绝', async () => {
  const cache = new MemoryCache()
  cache.save({
    cacheKey: 'u-1',
    userId: 'u-1',
    status: 'active',
    expiresAt: EXPIRES,
    verifiedAt: NOW - 24 * 60 * 60 * 1000,
    signature: ''
  })
  const client = createClient(async () => {
    throw new Error('connect timeout')
  }, cache)

  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'unreachable')
})

test('查询返回空 → 按不可达处理', async () => {
  const client = createClient(async () => null)
  const verdict = await client.check(INPUT)
  assert.equal(verdict.status, 'unreachable')
})
