import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_BASE_URL, normalizeBaseUrl, normalizeExamSettings } from './settings-store'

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

test('未配置过平台地址时使用内置默认值', () => {
  assert.equal(normalizeExamSettings(undefined).baseUrl, DEFAULT_BASE_URL)
  assert.equal(normalizeExamSettings({}).baseUrl, DEFAULT_BASE_URL)
  assert.equal(normalizeExamSettings({ baseUrl: '' }).baseUrl, DEFAULT_BASE_URL)
  assert.equal(normalizeExamSettings({ baseUrl: 'bad-address' }).baseUrl, DEFAULT_BASE_URL)
})

test('已配置的合法地址被保留并规范化', () => {
  assert.equal(
    normalizeExamSettings({ baseUrl: ' http://10.0.0.8:8080/ ' }).baseUrl,
    'http://10.0.0.8:8080'
  )
})
