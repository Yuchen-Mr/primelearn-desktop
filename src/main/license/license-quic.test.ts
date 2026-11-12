import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quicOriginFor } from './license-quic'

test('从 https 地址推导 host:443', () => {
  assert.equal(
    quicOriginFor('https://ojzzglqnoywtfycikhtv.supabase.co/functions/v1/license-check'),
    'ojzzglqnoywtfycikhtv.supabase.co:443'
  )
})

test('保留显式端口', () => {
  assert.equal(quicOriginFor('https://example.com:8443/api'), 'example.com:8443')
})

test('非 https 或非法地址返回 null', () => {
  assert.equal(quicOriginFor('http://example.com/api'), null)
  assert.equal(quicOriginFor('not a url'), null)
  assert.equal(quicOriginFor(''), null)
})
