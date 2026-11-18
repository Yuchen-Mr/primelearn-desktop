import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isVideoWindowOpen, shouldSkipVideoByWindow } from './client'

function at(hour: number, minute = 0): Date {
  return new Date(2026, 10, 18, hour, minute, 0, 0)
}

test('isVideoWindowOpen：21:00–08:00 开放', () => {
  assert.equal(isVideoWindowOpen(at(20, 59)), false)
  assert.equal(isVideoWindowOpen(at(21, 0)), true)
  assert.equal(isVideoWindowOpen(at(23, 59)), true)
  assert.equal(isVideoWindowOpen(at(0, 0)), true)
  assert.equal(isVideoWindowOpen(at(7, 59)), true)
  assert.equal(isVideoWindowOpen(at(8, 0)), false)
  assert.equal(isVideoWindowOpen(at(12, 0)), false)
})

test('shouldSkipVideoByWindow：默认按时段拦截', () => {
  const previous = process.env.PRIMELEARN_VIDEO_WINDOW_STRICT
  delete process.env.PRIMELEARN_VIDEO_WINDOW_STRICT
  try {
    assert.equal(shouldSkipVideoByWindow(at(12, 0)), true)
    assert.equal(shouldSkipVideoByWindow(at(22, 0)), false)
  } finally {
    if (previous === undefined) {
      delete process.env.PRIMELEARN_VIDEO_WINDOW_STRICT
    } else {
      process.env.PRIMELEARN_VIDEO_WINDOW_STRICT = previous
    }
  }
})

test('shouldSkipVideoByWindow：设 0 可临时放开', () => {
  const previous = process.env.PRIMELEARN_VIDEO_WINDOW_STRICT
  process.env.PRIMELEARN_VIDEO_WINDOW_STRICT = '0'
  try {
    assert.equal(shouldSkipVideoByWindow(at(12, 0)), false)
  } finally {
    if (previous === undefined) {
      delete process.env.PRIMELEARN_VIDEO_WINDOW_STRICT
    } else {
      process.env.PRIMELEARN_VIDEO_WINDOW_STRICT = previous
    }
  }
})
