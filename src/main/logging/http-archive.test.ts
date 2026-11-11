import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeArchiveEntry } from './http-archive'

test('报文留档会脱敏密码/证件号', () => {
  const safe = sanitizeArchiveEntry({
    at: 1,
    method: 'POST',
    path: '/PersonWap/GetPersonInfo',
    requestBody: 'idcard=610101199001011234&pwd=secret123&yzm=auto',
    status: 200
  })
  assert.ok(safe.requestBody)
  assert.ok(!safe.requestBody.includes('610101199001011234'))
  assert.ok(!safe.requestBody.includes('secret123'))
  assert.match(safe.requestBody, /idcard=\*\*\*/)
  assert.match(safe.requestBody, /pwd=\*\*\*/)
})

test('报文留档会截断超长响应', () => {
  const safe = sanitizeArchiveEntry({
    at: 1,
    method: 'GET',
    path: '/ExamManger/x',
    status: 200,
    responseBody: 'a'.repeat(5000)
  })
  assert.equal(safe.responseBody?.length, 800)
})
