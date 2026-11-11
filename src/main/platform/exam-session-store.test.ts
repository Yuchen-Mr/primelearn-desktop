import { test } from 'node:test'
import assert from 'node:assert/strict'
import { storeFileKey, todayKey } from './exam-session-store'

test('todayKey 生成 YYYY-MM-DD', () => {
  assert.equal(todayKey(new Date(2026, 10, 11)), '2026-11-11')
  assert.equal(todayKey(new Date(2026, 0, 5)), '2026-01-05')
})

test('storeFileKey 过滤非法文件名字符', () => {
  assert.equal(storeFileKey('a b/c'), 'a_b_c')
  assert.equal(storeFileKey('user-123_x'), 'user-123_x')
  assert.equal(storeFileKey(''), 'default')
})
