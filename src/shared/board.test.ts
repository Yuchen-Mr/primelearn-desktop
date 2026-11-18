import assert from 'node:assert/strict'
import test from 'node:test'
import { describeLicense, isTaskComplete, summarizeBoard } from './board'
import type { AccountLicenseDto, TaskProgressItemDto } from './ipc'

const task = (
  criterion: string,
  cur: number,
  max: number,
  name = criterion
): TaskProgressItemDto => ({ criterion, cur, max, name, state: '' })

/** 除签到外全部满分的任务板。 */
function fullBoard(signCur: number): TaskProgressItemDto[] {
  return [
    task('CheckIn', signCur, 3),
    task('StudyKnowledge', 1, 1),
    task('MockExam', 8, 8),
    task('MobileExam', 16, 16),
    task('Course', 1, 1),
    task('StudyTime', 10, 10),
    task('MobileExercises', 6, 6)
  ]
}

test('summarizeBoard：连续第 2 天已签到，应得/已到账 44，待补 0', () => {
  const summary = summarizeBoard({
    tasks: fullBoard(2),
    todayPoints: 44,
    consecutiveSignDays: 1
  })
  assert.deepEqual(summary, {
    should: 44,
    received: 44,
    gap: 0,
    hasGap: 0,
    pendingTasks: 0
  })
})

test('summarizeBoard：今天还没签到，按连续天数+1 算应得 44', () => {
  const summary = summarizeBoard({
    tasks: fullBoard(0),
    todayPoints: 42,
    consecutiveSignDays: 1
  })
  assert.equal(summary.should, 44)
  assert.equal(summary.received, 42)
  assert.equal(summary.gap, 2)
  assert.equal(summary.pendingTasks, 1)
})

test('summarizeBoard：快照今日积分滞后为 0 时，已到账按任务板合计显示 42', () => {
  const summary = summarizeBoard({
    tasks: fullBoard(0),
    todayPoints: 0,
    consecutiveSignDays: 0
  })
  assert.equal(summary.received, 42)
  assert.equal(summary.should, 43)
  assert.equal(summary.gap, 1)
})

test('summarizeBoard：签到按得过分算完成，不按上限', () => {
  const summary = summarizeBoard({
    tasks: [task('CheckIn', 1, 3), ...fullBoard(1).filter((item) => item.criterion !== 'CheckIn')],
    todayPoints: 43,
    consecutiveSignDays: 0
  })
  assert.equal(summary.pendingTasks, 0)
  assert.equal(summary.gap, 0)
})

test('isTaskComplete：签到 cur>0 即完成，其余需达到上限', () => {
  assert.equal(isTaskComplete(task('CheckIn', 1, 3)), true)
  assert.equal(isTaskComplete(task('CheckIn', 0, 3)), false)
  assert.equal(isTaskComplete(task('MobileExam', 8, 16)), false)
  assert.equal(isTaskComplete(task('MobileExam', 16, 16)), true)
})

test('describeLicense：各状态文案', () => {
  const expiresAt = new Date(2027, 9, 13).getTime()
  const date = new Date(expiresAt).toLocaleDateString('zh-CN')
  const make = (input: Partial<AccountLicenseDto>): AccountLicenseDto => ({
    status: 'active',
    expiresAt,
    verifiedAt: 0,
    offline: false,
    message: '',
    ...input
  })

  assert.equal(describeLicense(null), '未校验')
  assert.equal(describeLicense(make({})), `有效至 ${date}`)
  assert.equal(describeLicense(make({ offline: true })), `有效至 ${date}（离线核验）`)
  assert.equal(describeLicense(make({ status: 'expired' })), `已于 ${date} 到期`)
  assert.equal(describeLicense(make({ status: 'revoked' })), '已撤销')
  assert.equal(describeLicense(make({ status: 'unreachable' })), '授权服务不可达')
  assert.equal(describeLicense(make({ status: 'invalid' })), '授权校验异常')
  assert.equal(describeLicense(make({ status: 'unknown' })), '未授权')
})

test('describeLicense：active 但已过 expiresAt 显示已到期', () => {
  const past = Date.now() - 60_000
  const text = describeLicense({
    status: 'active',
    expiresAt: past,
    verifiedAt: Date.now(),
    offline: false,
    message: ''
  })
  assert.match(text, /到期/)
})

test('describeLicense：active 且未过期显示有效至', () => {
  const future = Date.now() + 24 * 60 * 60 * 1000
  const text = describeLicense({
    status: 'active',
    expiresAt: future,
    verifiedAt: Date.now(),
    offline: false,
    message: ''
  })
  assert.match(text, /有效至/)
})

test('describeLicense：无 expiresAt 的过期/有效分支', () => {
  assert.equal(
    describeLicense({
      status: 'expired',
      expiresAt: null,
      verifiedAt: Date.now(),
      offline: false,
      message: ''
    }),
    '已到期'
  )
  assert.equal(
    describeLicense({
      status: 'active',
      expiresAt: null,
      verifiedAt: Date.now(),
      offline: false,
      message: ''
    }),
    '已授权'
  )
})
