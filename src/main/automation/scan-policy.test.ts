import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SCAN_INTERVAL_MINUTES,
  MAX_BACKOFF_MINUTES,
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
