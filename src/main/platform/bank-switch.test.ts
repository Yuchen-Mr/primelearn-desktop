import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureExamBank, type BankSwitchClient } from './bank-switch'

function makeClient(
  refresh: () => Promise<{ examTypeId: string; bankName: string }>,
  onSave: () => void = () => {}
): BankSwitchClient {
  return {
    refreshFirstIndex: refresh,
    saveExamBank: async () => {
      onSave()
      return { success: true, message: '' }
    }
  }
}

test('题库已一致时直接返回 true，不保存', async () => {
  let saves = 0
  const client = makeClient(
    async () => ({ examTypeId: 'BANK', bankName: '题库' }),
    () => {
      saves += 1
    }
  )
  assert.equal(await ensureExamBank(client, 'BANK', () => {}), true)
  assert.equal(saves, 0)
})

test('不一致时保存并复核通过', async () => {
  let saves = 0
  let calls = 0
  const client = makeClient(
    async () => {
      calls += 1
      return calls === 1
        ? { examTypeId: 'OLD', bankName: '旧' }
        : { examTypeId: 'NEW', bankName: '新' }
    },
    () => {
      saves += 1
    }
  )
  assert.equal(await ensureExamBank(client, 'NEW', () => {}, { delayMs: 0 }), true)
  assert.equal(saves, 1)
})

test('始终不一致时返回 false', async () => {
  let saves = 0
  const client = makeClient(
    async () => ({ examTypeId: 'OLD', bankName: '旧' }),
    () => {
      saves += 1
    }
  )
  assert.equal(await ensureExamBank(client, 'NEW', () => {}, { attempts: 2, delayMs: 0 }), false)
  assert.equal(saves, 2)
})

test('已取消时不访问平台并返回 false', async () => {
  let calls = 0
  const controller = new AbortController()
  controller.abort()
  const client = makeClient(async () => {
    calls += 1
    return { examTypeId: 'X', bankName: 'X' }
  })
  assert.equal(await ensureExamBank(client, 'NEW', () => {}, { signal: controller.signal }), false)
  assert.equal(calls, 0)
})
