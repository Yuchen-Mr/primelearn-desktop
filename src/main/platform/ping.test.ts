import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveTcpTarget } from './ping'
import { PlatformHealth } from './platform-health'

test('解析 http 地址与显式端口', () => {
  assert.deepEqual(resolveTcpTarget('http://61.150.84.25:100'), {
    host: '61.150.84.25',
    port: 100
  })
})

test('解析 https 默认 443、http 默认 80', () => {
  assert.deepEqual(resolveTcpTarget('https://example.com/api'), { host: 'example.com', port: 443 })
  assert.deepEqual(resolveTcpTarget('http://example.com'), { host: 'example.com', port: 80 })
})

test('非法地址返回 null', () => {
  assert.equal(resolveTcpTarget(''), null)
  assert.equal(resolveTcpTarget('not a url'), null)
  assert.equal(resolveTcpTarget('ftp://example.com'), null)
})

test('探测成功时记录耗时并标记已连接', async () => {
  const health = new PlatformHealth({
    probe: async () => 37,
    getBaseUrl: () => 'http://61.150.84.25:100'
  })

  await health.ping()
  const info = health.statusInfo()
  assert.equal(info.connected, true)
  assert.equal(info.latencyMs, 37)
  assert.equal(info.url, 'http://61.150.84.25:100')
})

test('探测失败时标记未连接', async () => {
  const health = new PlatformHealth({
    probe: async () => {
      throw new Error('timeout')
    },
    getBaseUrl: () => 'http://61.150.84.25:100'
  })

  await health.ping()
  const info = health.statusInfo()
  assert.equal(info.connected, false)
  assert.equal(info.latencyMs, null)
})

test('未配置平台地址时不探测且标记未连接', async () => {
  let called = 0
  const health = new PlatformHealth({
    probe: async () => {
      called += 1
      return 10
    },
    getBaseUrl: () => ''
  })

  await health.ping()
  assert.equal(called, 0)
  assert.equal(health.statusInfo().connected, false)
})
