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
