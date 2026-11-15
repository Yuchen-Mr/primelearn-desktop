import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  capDelayUntilMidnight,
  DEFAULT_SCAN_INTERVAL_MINUTES,
  MAX_BACKOFF_MINUTES,
  MIDNIGHT_GRACE_SECONDS,
  millisecondsUntilNextMidnight,
  nextScanDelayMinutes
} from './scan-policy'

test('无失败时按基础间隔扫描', () => {
  assert.equal(nextScanDelayMinutes(0), DEFAULT_SCAN_INTERVAL_MINUTES)
})

test('连续失败按 2 的幂退避并封顶', () => {
  assert.equal(nextScanDelayMinutes(1), 60)
  assert.equal(nextScanDelayMinutes(2), 120)
  assert.equal(nextScanDelayMinutes(3), 240)
  assert.equal(nextScanDelayMinutes(4), MAX_BACKOFF_MINUTES)
  assert.equal(nextScanDelayMinutes(99), MAX_BACKOFF_MINUTES)
})

test('非法输入按基础间隔处理', () => {
  assert.equal(nextScanDelayMinutes(-5), DEFAULT_SCAN_INTERVAL_MINUTES)
  assert.equal(nextScanDelayMinutes(1.7), 60)
})

test('距下一个零点：23:50 应为 10 分钟', () => {
  const now = new Date(2026, 10, 16, 23, 50, 0, 0)
  assert.equal(millisecondsUntilNextMidnight(now), 10 * 60 * 1000)
})

test('距下一个零点：00:00 应为 24 小时', () => {
  const now = new Date(2026, 10, 17, 0, 0, 0, 0)
  assert.equal(millisecondsUntilNextMidnight(now), 24 * 60 * 60 * 1000)
})

test('零点唤醒：白天的 30 分钟间隔不受影响', () => {
  const now = new Date(2026, 10, 16, 10, 0, 0, 0)
  const delay = 30 * 60 * 1000
  assert.equal(capDelayUntilMidnight(delay, now), delay)
})

test('零点唤醒：23:50 的 30 分钟等待被裁到 00:01', () => {
  const now = new Date(2026, 10, 16, 23, 50, 0, 0)
  const delay = 30 * 60 * 1000
  const expected = 10 * 60 * 1000 + MIDNIGHT_GRACE_SECONDS * 1000
  assert.equal(capDelayUntilMidnight(delay, now), expected)
})

test('零点唤醒：宽限秒数可配，0 表示零点整点', () => {
  const now = new Date(2026, 10, 16, 23, 59, 30, 0)
  const delay = 30 * 60 * 1000
  assert.equal(capDelayUntilMidnight(delay, now, 0), 30 * 1000)
  assert.equal(capDelayUntilMidnight(delay, now, 120), 30 * 1000 + 120 * 1000)
})

test('零点唤醒：原始等待已经很短时不会被放大', () => {
  const now = new Date(2026, 10, 16, 23, 59, 50, 0)
  const delay = 5 * 1000
  assert.equal(capDelayUntilMidnight(delay, now), delay)
})
