import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WriteGate, WriteGateTimeoutError } from './write-gate'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

test('WriteGate 串行执行，不会并发进入临界区', async () => {
  const gate = new WriteGate()
  let running = 0
  let maxRunning = 0

  await Promise.all(
    [1, 2, 3, 4].map(() =>
      gate.run(async () => {
        running += 1
        maxRunning = Math.max(maxRunning, running)
        await delay(10)
        running -= 1
      })
    )
  )

  assert.equal(maxRunning, 1)
})

test('WriteGate 任务抛错后仍会释放，后续任务可继续', async () => {
  const gate = new WriteGate()
  await assert.rejects(
    gate.run(async () => {
      throw new Error('boom')
    }),
    /boom/
  )

  const value = await gate.run(async () => 42)
  assert.equal(value, 42)
})

test('WriteGate 排队超时会抛 WriteGateTimeoutError', async () => {
  const gate = new WriteGate(50)
  const first = gate.run(async () => {
    await delay(200)
  })

  await assert.rejects(
    gate.run(async () => 'never'),
    (error: unknown) => error instanceof WriteGateTimeoutError
  )
  await first
})

test('WriteGate 有界并发：并发上限 2 时最多 2 个同时执行', async () => {
  const gate = new WriteGate(60_000, 2)
  let running = 0
  let maxRunning = 0
  await Promise.all(
    [1, 2, 3, 4].map(() =>
      gate.run(async () => {
        running += 1
        maxRunning = Math.max(maxRunning, running)
        await delay(20)
        running -= 1
      })
    )
  )
  assert.equal(maxRunning, 2)
})

test('WriteGate 两级嵌套：父闸门全局限流，子闸门账号内串行', async () => {
  const parent = new WriteGate(60_000, 2)
  const childA = new WriteGate(60_000, 1, parent)
  const childB = new WriteGate(60_000, 1, parent)
  let running = 0
  let maxRunning = 0
  const task = async (): Promise<void> => {
    running += 1
    maxRunning = Math.max(maxRunning, running)
    await delay(20)
    running -= 1
  }
  await Promise.all([childA.run(task), childA.run(task), childB.run(task), childB.run(task)])
  // 父闸门并发上限 2
  assert.equal(maxRunning, 2)
})
