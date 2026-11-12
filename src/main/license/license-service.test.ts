import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AccountStore } from '../storage/account-store'
import type { CachedLicense, LicenseCacheLike } from './license-cache'
import { LicenseService } from './license-service'
import type { LicenseChecker } from './license-client'

class MemoryCache implements LicenseCacheLike {
  entries = new Map<string, CachedLicense>()
  get(cacheKey: string): CachedLicense | null {
    return this.entries.get(cacheKey) ?? null
  }
  save(entry: CachedLicense): void {
    this.entries.set(entry.cacheKey, entry)
  }
}

/** 只实现授权服务用到的那几个方法。 */
function stubAccounts(
  items: Array<{ id: string; userId: string; name: string; enabled: boolean; idCard: string }>
): AccountStore {
  return {
    list: () =>
      items.map((item) => ({
        id: item.id,
        name: item.name,
        idCardMasked: '***',
        userId: item.userId,
        enabled: item.enabled,
        createdAt: 0,
        lastLoginAt: null,
        lastResult: ''
      })),
    credentials: (id: string) => {
      const found = items.find((item) => item.id === id)
      return found ? { idCard: found.idCard, password: 'x' } : null
    }
  } as unknown as AccountStore
}

function stubClient(
  record: Array<{ cacheKey: string; idCard: string; userId: string }>
): LicenseChecker {
  return {
    check: async (input: { cacheKey: string; idCard: string; userId: string }) => {
      record.push(input)
      return {
        status: 'active' as const,
        expiresAt: Date.now() + 86_400_000,
        verifiedAt: Date.now(),
        offline: false,
        message: '已授权'
      }
    }
  } as unknown as LicenseChecker
}

test('缓存以平台 userId 为键，与账号 id 无关', async () => {
  const cache = new MemoryCache()
  const accounts = stubAccounts([
    { id: 'acc-1', userId: 'u-1', name: '张三', enabled: true, idCard: '110101199001011234' }
  ])
  const calls: Array<{ cacheKey: string }> = []
  const service = new LicenseService(stubClient(calls as never), accounts, cache)

  await service.check('acc-1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cacheKey, 'u-1')
})

test('账号不存在时返回 unknown 且不发请求', async () => {
  const accounts = stubAccounts([])
  const calls: unknown[] = []
  const service = new LicenseService(stubClient(calls as never), accounts, new MemoryCache())

  const verdict = await service.check('missing')
  assert.equal(verdict.status, 'unknown')
  assert.equal(calls.length, 0)
})

test('账号未登录过平台时不发请求', async () => {
  const accounts = stubAccounts([
    { id: 'acc-1', userId: '', name: '张三', enabled: true, idCard: '110101199001011234' }
  ])
  const calls: unknown[] = []
  const service = new LicenseService(stubClient(calls as never), accounts, new MemoryCache())

  const verdict = await service.check('acc-1')
  assert.equal(verdict.status, 'unknown')
  assert.match(verdict.message, /尚未登录/)
  assert.equal(calls.length, 0)
})

test('checkAll 只校验启用账号', async () => {
  const accounts = stubAccounts([
    { id: 'acc-1', userId: 'u-1', name: '张三', enabled: true, idCard: '110101199001011234' },
    { id: 'acc-2', userId: 'u-2', name: '李四', enabled: false, idCard: '110101199001015678' }
  ])
  const calls: Array<{ cacheKey: string }> = []
  const service = new LicenseService(stubClient(calls as never), accounts, new MemoryCache())

  const result = await service.checkAll()
  assert.equal(result.size, 1)
  assert.ok(result.has('acc-1'))
  assert.equal(calls.length, 1)
})

test('cached 只读缓存，不发请求', () => {
  const cache = new MemoryCache()
  cache.save({
    cacheKey: 'u-1',
    userId: 'u-1',
    status: 'active',
    expiresAt: Date.now() + 86_400_000,
    verifiedAt: Date.now(),
    signature: 'x'
  })
  const accounts = stubAccounts([
    { id: 'acc-1', userId: 'u-1', name: '张三', enabled: true, idCard: '110101199001011234' }
  ])
  const calls: unknown[] = []
  const service = new LicenseService(stubClient(calls as never), accounts, cache)

  const verdict = service.cached('acc-1')
  assert.equal(verdict?.status, 'active')
  assert.equal(calls.length, 0)
})

test('ping 成功后记录耗时并标记已连接', async () => {
  const accounts = stubAccounts([
    { id: 'acc-1', userId: 'u-1', name: '张三', enabled: true, idCard: '110101199001011234' }
  ])
  const checker = {
    check: async () => ({
      status: 'active' as const,
      expiresAt: Date.now() + 86_400_000,
      verifiedAt: Date.now(),
      offline: false,
      message: '已授权'
    }),
    ping: async () => 42
  }
  const service = new LicenseService(checker, accounts, new MemoryCache(), 'db')

  await service.ping()
  const info = service.statusInfo()
  assert.equal(info.channel, 'db')
  assert.equal(info.connected, true)
  assert.equal(info.latencyMs, 42)
})

test('ping 失败后标记未连接且耗时为空', async () => {
  const accounts = stubAccounts([])
  const checker = {
    check: async () => {
      throw new Error('never')
    },
    ping: async (): Promise<number> => {
      throw new Error('down')
    }
  }
  const service = new LicenseService(checker, accounts, new MemoryCache(), 'http')

  await service.ping()
  const info = service.statusInfo()
  assert.equal(info.connected, false)
  assert.equal(info.latencyMs, null)
})
