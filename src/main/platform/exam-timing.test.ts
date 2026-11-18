import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeSettleDeadline, shouldStopOpening } from './exam-timing'

test('computeSettleDeadline：返回当日 23:59:00', () => {
  const now = new Date(2026, 10, 18, 10, 30, 0, 0)
  const deadline = new Date(computeSettleDeadline(now))
  assert.equal(deadline.getFullYear(), 2026)
  assert.equal(deadline.getMonth(), 10)
  assert.equal(deadline.getDate(), 18)
  assert.equal(deadline.getHours(), 23)
  assert.equal(deadline.getMinutes(), 59)
  assert.equal(deadline.getSeconds(), 0)
})

test('shouldStopOpening：距截止不足预留时停止', () => {
  const deadline = new Date(2026, 10, 18, 23, 50, 0, 0).getTime()
  // 现在 23:40，预留 15 分钟（5+10）→ 23:40+15min = 23:55 > 23:50 → 停止
  const now = new Date(2026, 10, 18, 23, 40, 0, 0).getTime()
  assert.equal(shouldStopOpening(now, { deadlineAt: deadline }, 0), true)
})

test('shouldStopOpening：距截止充足时不停止', () => {
  const deadline = new Date(2026, 10, 18, 23, 50, 0, 0).getTime()
  const now = new Date(2026, 10, 18, 23, 20, 0, 0).getTime()
  assert.equal(shouldStopOpening(now, { deadlineAt: deadline }, 0), false)
})

test('shouldStopOpening：无截止时按零点+挂机+预留判断', () => {
  // 现在 23:30，距零点 30 分钟；预留 15 分钟 + 挂机 10 分钟 = 25 分钟 ≤ 30 → 不停止
  const now = new Date(2026, 10, 18, 23, 30, 0, 0).getTime()
  assert.equal(shouldStopOpening(now, {}, 600), false)
  // 挂机 20 分钟 + 预留 15 = 35 分钟 > 30 → 停止
  assert.equal(shouldStopOpening(now, {}, 1200), true)
})

test('shouldStopOpening：白天不受零点分支影响', () => {
  const now = new Date(2026, 10, 18, 10, 0, 0, 0).getTime()
  assert.equal(shouldStopOpening(now, {}, 5400), false)
})
