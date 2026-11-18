import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RuntimeRegistry } from './runtime-registry'
import type { RuntimeStepDto } from '../../shared/ipc'
import type { TaskBoard, TaskItem } from '../platform/types'

function item(criterion: string, cur: number, max: number): TaskItem {
  return {
    criterion,
    name: criterion,
    rule: '',
    accumulate: cur,
    maxAccumulate: max,
    curAccumulate: cur,
    state: '',
    sort: 0
  }
}

function board(items: TaskItem[]): TaskBoard {
  return { items }
}

test('applyBoard：达到上限记完成，进行中保持当前，未开始为待执行', () => {
  const runtime = new RuntimeRegistry()
  runtime.begin('a')
  runtime.step('a', 'exams', 'active', '')

  runtime.applyBoard(
    'a',
    board([
      item('Course', 1, 1),
      item('StudyKnowledge', 0, 1),
      item('MockExam', 8, 8),
      item('MobileExam', 4, 16),
      item('StudyTime', 0, 10),
      item('MobileExercises', 1, 6),
      item('CheckIn', 0, 3)
    ])
  )

  const steps = runtime.list()[0].steps
  const by = (key: string): RuntimeStepDto => steps.find((s) => s.key === key)!
  assert.equal(by('video').status, 'done')
  assert.equal(by('knowledge').status, 'pending')
  assert.equal(by('mockExam').status, 'done')
  assert.equal(by('mobileExam').status, 'active')
  assert.equal(by('studyTime').status, 'active')
  assert.equal(by('checkin').status, 'pending')
  assert.equal(by('mockExam').message, '8/8')
})

test('applyBoard：全部达成后 7 个任务都是完成', () => {
  const runtime = new RuntimeRegistry()
  runtime.begin('a')
  runtime.applyBoard(
    'a',
    board([
      item('Course', 1, 1),
      item('StudyKnowledge', 1, 1),
      item('MockExam', 8, 8),
      item('MobileExam', 16, 16),
      item('StudyTime', 10, 10),
      item('MobileExercises', 6, 6),
      item('CheckIn', 3, 3)
    ])
  )
  const steps = runtime.list()[0].steps
  const taskKeys = [
    'video',
    'knowledge',
    'mockExam',
    'mobileExam',
    'studyTime',
    'mobileExercises',
    'checkin'
  ]
  for (const key of taskKeys) {
    assert.equal(steps.find((s) => s.key === key)!.status, 'done', key)
  }
})

test('step：login/bank 映射到“准备”，exams 不覆盖已完成的考试任务', () => {
  const runtime = new RuntimeRegistry()
  runtime.begin('a')
  runtime.step('a', 'login', 'done', '登录成功')
  const prepare = runtime.list()[0].steps.find((s) => s.key === 'prepare')!
  assert.equal(prepare.status, 'done')
  assert.equal(prepare.message, '登录成功')

  runtime.applyBoard('a', board([item('MockExam', 8, 8)]))
  runtime.step('a', 'exams', 'active', '')
  const mock = runtime.list()[0].steps.find((s) => s.key === 'mockExam')!
  assert.equal(mock.status, 'done')
})

test('applyBoard：失败/阻塞步骤不被任务板刷新重置', () => {
  const runtime = new RuntimeRegistry()
  runtime.begin('a')
  runtime.step('a', 'video', 'failed', '上报失败')
  runtime.step('a', 'knowledge', 'blocked', '被阻塞')
  runtime.applyBoard(
    'a',
    board([item('Course', 0, 1), item('StudyKnowledge', 0, 1), item('MockExam', 8, 8)])
  )
  const steps = runtime.list()[0].steps
  assert.equal(steps.find((s) => s.key === 'video')!.status, 'failed')
  assert.equal(steps.find((s) => s.key === 'knowledge')!.status, 'blocked')
})
