import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeRunDeadline, MANUAL_RUN_WINDOW_MINUTES } from './run-window'

test('零点后运行时，截止时间为当日 05:30', () => {
  const now = new Date(2026, 10, 12, 0, 5, 0)
  const deadline = new Date(computeRunDeadline(now))
  assert.equal(deadline.getHours(), 5)
  assert.equal(deadline.getMinutes(), 30)
  assert.equal(deadline.getDate(), 12)
})

test('已过 05:30 时按「现在 + 90 分钟」计算', () => {
  const now = new Date(2026, 10, 12, 14, 0, 0)
  assert.equal(computeRunDeadline(now), now.getTime() + MANUAL_RUN_WINDOW_MINUTES * 60 * 1000)
})

test('刚好 05:30 视为已过，使用手动窗口', () => {
  const now = new Date(2026, 10, 12, 5, 30, 0)
  assert.equal(computeRunDeadline(now), now.getTime() + MANUAL_RUN_WINDOW_MINUTES * 60 * 1000)
})
