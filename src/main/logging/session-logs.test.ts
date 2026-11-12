import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterLogsSince } from './run-log-store'
import type { DailyLogDto } from '../../shared/ipc'

function entry(at: number, message: string): DailyLogDto {
  return { at, level: 'info', account: '', message }
}

test('只保留启动之后的日志', () => {
  const logs = [entry(1000, '旧日志'), entry(3000, '新日志')]
  const result = filterLogsSince(logs, 2000)
  assert.equal(result.length, 1)
  assert.equal(result[0].message, '新日志')
})

test('边界时间点算作本次日志', () => {
  const logs = [entry(2000, '刚好')]
  assert.equal(filterLogsSince(logs, 2000).length, 1)
})

test('空列表与全部过期都返回空数组', () => {
  assert.deepEqual(filterLogsSince([], 1000), [])
  assert.deepEqual(filterLogsSince([entry(10, 'a')], 1000), [])
})
