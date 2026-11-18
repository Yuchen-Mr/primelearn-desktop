import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatDuration, formatError } from './format'

test('formatDuration：分钟/秒', () => {
  assert.equal(formatDuration(0), '0 秒')
  assert.equal(formatDuration(1), '1 秒')
  assert.equal(formatDuration(59), '59 秒')
  assert.equal(formatDuration(60), '1 分 0 秒')
  assert.equal(formatDuration(75), '1 分 15 秒')
  assert.equal(formatDuration(4440), '1 小时 14 分 0 秒')
})

test('formatDuration：小时', () => {
  assert.equal(formatDuration(7200), '2 小时 0 分 0 秒')
  assert.equal(formatDuration(7385), '2 小时 3 分 5 秒')
})

test('formatDuration：异常输入按 0 处理', () => {
  assert.equal(formatDuration(-5), '0 秒')
  assert.equal(formatDuration(Number.NaN), '0 秒')
})

test('formatError：常见网络错误转中文并保留错误码', () => {
  assert.equal(formatError(new Error('read ECONNRESET')), '连接被重置（ECONNRESET）')
  assert.equal(
    formatError(new Error('UND_ERR_SOCKET: other side closed')),
    '连接被中断（UND_ERR_SOCKET）'
  )
  assert.match(formatError(new Error('TimeoutError: timeout')), /超时/)
})

test('formatError：中文错误原样返回，未知空值给默认', () => {
  assert.equal(formatError(new Error('平台未返回原因')), '平台未返回原因')
  assert.equal(formatError(''), '未知错误')
})

test('formatError：非 Error 输入兜底为未知错误', () => {
  assert.equal(formatError(undefined), '未知错误')
  assert.equal(formatError(null), '未知错误')
  assert.equal(formatError({ code: 5 }), '未知错误')
})
