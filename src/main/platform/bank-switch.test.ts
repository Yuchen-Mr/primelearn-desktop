import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureExamBank, isSameBank, type BankSwitchClient } from './bank-switch'

function makeClient(
  currentId: string,
  onSave?: () => void,
  saveResult: { success: boolean; message: string } = { success: true, message: '' }
): BankSwitchClient {
  return {
    refreshFirstIndex: async () => ({ examTypeId: currentId, bankName: currentId }),
    saveExamBank: async () => {
      onSave?.()
      return saveResult
    }
  }
}

test('isSameBank 忽略大小写与首尾空白', () => {
  assert.equal(isSameBank('ABC-123', 'abc-123'), true)
  assert.equal(isSameBank('  ABC-123  ', 'abc-123'), true)
  assert.equal(isSameBank('abc-123', 'abc-124'), false)
  assert.equal(isSameBank('', 'abc'), false)
})

test('题库一致时不调用切换接口', async () => {
  let saves = 0
  const client = makeClient('BANK', () => {
    saves += 1
  })
  const result = await ensureExamBank(client, 'BANK', () => {})
  assert.equal(result.ok, true)
  assert.equal(result.switched, false)
  assert.equal(saves, 0)
})

test('大小写不同但实际一致时也不切库', async () => {
  let saves = 0
  const client = makeClient('AbC-123', () => {
    saves += 1
  })
  const result = await ensureExamBank(client, 'abc-123', () => {})
  assert.equal(result.ok, true)
  assert.equal(saves, 0)
})

test('不一致时保存并轮询到生效', async () => {
  let saves = 0
  let reads = 0
  const client: BankSwitchClient = {
    refreshFirstIndex: async () => {
      reads += 1
      return reads === 1
        ? { examTypeId: 'OLD', bankName: '旧题库' }
        : { examTypeId: 'NEW', bankName: '新题库' }
    },
    saveExamBank: async () => {
      saves += 1
      return { success: true, message: '' }
    }
  }

  const result = await ensureExamBank(client, 'NEW', () => {}, {
    pollIntervalMs: 100,
    pollTimeoutMs: 500
  })
  assert.equal(result.ok, true)
  assert.equal(result.switched, true)
  assert.equal(saves, 1)
})

test('始终不一致时返回失败并带上保存文案', async () => {
  const client: BankSwitchClient = {
    refreshFirstIndex: async () => ({ examTypeId: 'OLD', bankName: '旧题库' }),
    saveExamBank: async () => ({ success: false, message: '无权限' })
  }

  const result = await ensureExamBank(client, 'NEW', () => {}, {
    attempts: 1,
    pollIntervalMs: 50,
    pollTimeoutMs: 100
  })
  assert.equal(result.ok, false)
  assert.match(result.message, /无权限/)
})

test('已取消时不调用保存接口', async () => {
  let saves = 0
  const controller = new AbortController()
  controller.abort()
  const client = makeClient('OLD', () => {
    saves += 1
  })
  const result = await ensureExamBank(client, 'NEW', () => {}, {
    signal: controller.signal
  })
  assert.equal(result.ok, false)
  assert.equal(saves, 0)
})

test('传入已知当前题库时省掉首次读取', async () => {
  let reads = 0
  const client: BankSwitchClient = {
    refreshFirstIndex: async () => {
      reads += 1
      return { examTypeId: 'NEW', bankName: '新题库' }
    },
    saveExamBank: async () => ({ success: true, message: '' })
  }

  const result = await ensureExamBank(client, 'NEW', () => {}, {
    current: { examTypeId: 'NEW', bankName: '新题库' }
  })
  assert.equal(result.ok, true)
  assert.equal(reads, 0)
})
