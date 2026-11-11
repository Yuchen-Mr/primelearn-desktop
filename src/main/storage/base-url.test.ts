import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeBaseUrl } from './settings-store'

test('normalizeBaseUrl 去掉首尾空白与结尾斜杠', () => {
  assert.equal(normalizeBaseUrl('  http://61.150.84.25:100/  '), 'http://61.150.84.25:100')
  assert.equal(normalizeBaseUrl('https://example.com///'), 'https://example.com')
})

test('normalizeBaseUrl 非 http(s) 或空值返回空串', () => {
  assert.equal(normalizeBaseUrl(''), '')
  assert.equal(normalizeBaseUrl('   '), '')
  assert.equal(normalizeBaseUrl('61.150.84.25:100'), '')
  assert.equal(normalizeBaseUrl('ftp://example.com'), '')
  assert.equal(normalizeBaseUrl(undefined), '')
})
