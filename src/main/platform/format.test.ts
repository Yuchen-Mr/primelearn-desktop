import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatDuration } from './format'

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
