import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyLogLevel } from './run-log-store'

test('classifyLogLevel 识别失败/告警/写操作/普通', () => {
  assert.equal(classifyLogLevel('执行失败：网络异常'), 'error')
  assert.equal(classifyLogLevel('签到被阻塞，300 秒后重试'), 'warn')
  assert.equal(classifyLogLevel('已上报 300 秒：课件一'), 'write')
  assert.equal(classifyLogLevel('交卷：模拟1'), 'write')
  assert.equal(classifyLogLevel('登录成功'), 'info')
})
