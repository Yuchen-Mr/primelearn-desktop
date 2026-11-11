import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EsdtV2Cipher } from './esdt-v2'

test('EsdtV2Cipher 输出 v2 格式', () => {
  const cipher = new EsdtV2Cipher()
  const value = cipher.encrypt('hello')
  assert.match(value, /^v2\.\d+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
})

test('EsdtV2Cipher 空字符串返回空', () => {
  const cipher = new EsdtV2Cipher()
  assert.equal(cipher.encrypt(''), '')
})

test('EsdtV2Cipher 不同实例的包裹密钥不同（随机 AES 密钥）', () => {
  const a = new EsdtV2Cipher().encrypt('x').split('.')[2]
  const b = new EsdtV2Cipher().encrypt('x').split('.')[2]
  assert.notEqual(a, b)
})
