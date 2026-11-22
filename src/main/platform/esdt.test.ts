import { test } from 'node:test'
import assert from 'node:assert/strict'
import { esdt } from './esdt'

test('esdt 与网页 login.js 输出一致', () => {
  assert.equal(esdt('hello'), '104101108108111%5E3%2C3%2C3%2C3%2C3')
  assert.equal(esdt('123456'), '495051525354%5E2%2C2%2C2%2C2%2C2%2C2')
  assert.equal(esdt('abc@!'), '9798996433%5E2%2C2%2C2%2C2%2C2')
  assert.equal(esdt('中文'), '2001325991%5E5%2C5')
})

test('esdt 空字符串', () => {
  assert.equal(esdt(''), '%5E')
})
