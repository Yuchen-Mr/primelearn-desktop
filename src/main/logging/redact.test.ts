import { test } from 'node:test'
import assert from 'node:assert/strict'
import { redactSensitive } from './redact'

test('脱敏 18 位身份证，保留前后段', () => {
  assert.equal(redactSensitive('账号 110101199001011234 登录'), '账号 110101********1234 登录')
})

test('脱敏 15 位身份证', () => {
  assert.equal(redactSensitive('证件 110101199001011 已读'), '证件 110101*****1011 已读')
})

test('脱敏 URL 参数里的密码', () => {
  assert.equal(redactSensitive('请求 pwd=abc123&pid=x'), '请求 pwd=***&pid=x')
})

test('脱敏 JSON 里的密码', () => {
  assert.equal(redactSensitive('{"password":"secret","user":"a"}'), '{"password":***,"user":"a"}')
})

test('脱敏整行 Cookie', () => {
  assert.equal(redactSensitive('Cookie: sessionid=abc; token=xyz'), 'Cookie=***')
})

test('脱敏 token 参数', () => {
  assert.equal(redactSensitive('token=abc.def 无效'), 'token=*** 无效')
})

test('脱敏 idcard 键值（非 18 位形态也能兜底）', () => {
  assert.equal(redactSensitive('idcard=abc123 校验'), 'idcard=*** 校验')
})

test('普通文案不受影响', () => {
  assert.equal(redactSensitive('视频学习：已上报 300 秒'), '视频学习：已上报 300 秒')
})

test('14 位数字不被误判为身份证', () => {
  assert.equal(redactSensitive('编号 12345678901234'), '编号 12345678901234')
})

test('重复脱敏结果不变（幂等）', () => {
  const input = 'pwd=abc&idcard=110101199001011234 Cookie: a=b'
  const once = redactSensitive(input)
  assert.equal(redactSensitive(once), once)
})

test('空字符串原样返回', () => {
  assert.equal(redactSensitive(''), '')
})
