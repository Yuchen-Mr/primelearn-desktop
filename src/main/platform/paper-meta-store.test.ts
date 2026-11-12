import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PaperMetaStore } from './paper-meta-store'

test('PaperMetaStore 保存后可在新实例读回', () => {
  const dir = mkdtempSync(join(tmpdir(), 'primelearn-paper-meta-'))
  try {
    const path = join(dir, 'paper-meta.json')
    const store = new PaperMetaStore(path)
    assert.equal(store.get('paper-a'), null)

    store.set('paper-a', 15)
    assert.equal(store.get('paper-a'), 15)

    const reloaded = new PaperMetaStore(path)
    assert.equal(reloaded.get('paper-a'), 15)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('PaperMetaStore 忽略非法题数', () => {
  const dir = mkdtempSync(join(tmpdir(), 'primelearn-paper-meta-'))
  try {
    const store = new PaperMetaStore(join(dir, 'paper-meta.json'))
    store.set('paper-a', 0)
    store.set('paper-a', Number.NaN)
    assert.equal(store.get('paper-a'), null)
    assert.equal(store.get(''), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
