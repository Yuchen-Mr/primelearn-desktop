import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  answeredQuestionCount,
  capHoldByExamLength,
  isSessionSettledOk,
  buildFillerSessions,
  DEFAULT_EXAM_RUN_CONFIG,
  examProgressScore,
  isExamComplete,
  isTaskComplete,
  planExamRound
} from './exam-planner'
import type { TaskBoard, TaskItem } from './types'

function item(
  criterion: string,
  curAccumulate: number,
  maxAccumulate: number,
  state = ''
): TaskItem {
  return {
    criterion,
    name: criterion,
    rule: '',
    accumulate: 0,
    maxAccumulate,
    curAccumulate,
    state,
    sort: 0
  }
}

function board(items: TaskItem[]): TaskBoard {
  return { items }
}

test('answeredQuestionCount 解析“已答 N 题”', () => {
  assert.equal(answeredQuestionCount('已答 123 题'), 123)
  assert.equal(answeredQuestionCount('已答 0 题'), 0)
  assert.equal(answeredQuestionCount('无进度'), 0)
})

test('isTaskComplete 按 cur/max 判定', () => {
  const b = board([item('MockExam', 8, 8), item('MobileExam', 7, 8)])
  assert.equal(isTaskComplete(b, 'MockExam'), true)
  assert.equal(isTaskComplete(b, 'MobileExam'), false)
})

test('isExamComplete 需四项全部完成', () => {
  const complete = board([
    item('MockExam', 8, 8),
    item('MobileExam', 16, 16),
    item('MobileExercises', 300, 300),
    item('StudyTime', 7200, 7200)
  ])
  assert.equal(isExamComplete(complete), true)

  const missing = board([
    item('MockExam', 8, 8),
    item('MobileExam', 16, 16),
    item('MobileExercises', 299, 300),
    item('StudyTime', 7200, 7200)
  ])
  assert.equal(isExamComplete(missing), false)
})

test('examProgressScore 汇总四项进度', () => {
  const b = board([
    item('MockExam', 4, 8),
    item('MobileExam', 8, 16),
    item('MobileExercises', 50, 300, '已答 50 题'),
    item('StudyTime', 120, 7200)
  ])
  assert.equal(examProgressScore(b), 4 + 8 + 120 + 50)
})

test('planExamRound 按积分/时长缺口规划 4 场', () => {
  const b = board([
    item('MockExam', 0, 8),
    item('MobileExam', 0, 16),
    item('MobileExercises', 6, 6, '已答 300 题'),
    item('StudyTime', 0, 7200)
  ])
  const plan = planExamRound(b, DEFAULT_EXAM_RUN_CONFIG, 100, 0)
  assert.ok(plan)
  assert.deepEqual(
    plan.sessions.map((s) => s.label),
    ['模拟考试第 1 场', '模拟考试第 2 场', '手机考试第 1 场', '手机考试第 2 场']
  )
  assert.equal(plan.mockGap, 8)
  assert.equal(plan.mobileGap, 16)
  assert.equal(plan.exercisesGap, 0)
  assert.equal(plan.questionGap, 0)
  assert.equal(plan.studyGap, 7200)
  assert.equal(plan.requiredSessions, 4)
  assert.equal(plan.holdSeconds, 1860)
  assert.equal(plan.partial, false)
})

test('planExamRound 全部完成时返回 null', () => {
  const b = board([
    item('MockExam', 8, 8),
    item('MobileExam', 16, 16),
    item('MobileExercises', 6, 6, '已答 300 题'),
    item('StudyTime', 7200, 7200)
  ])
  assert.equal(planExamRound(b, DEFAULT_EXAM_RUN_CONFIG, 100, 7200), null)
})

test('planExamRound 手机练习缺口按题数补场次（手机/模拟交替）', () => {
  const b = board([
    item('MockExam', 8, 8),
    item('MobileExam', 16, 16),
    item('MobileExercises', 3, 6, '已答 150 题'),
    item('StudyTime', 7200, 7200)
  ])
  const plan = planExamRound(b, DEFAULT_EXAM_RUN_CONFIG, 100, 7200)
  assert.ok(plan)
  assert.equal(plan.exercisesGap, 3)
  assert.equal(plan.exercisesQuestionGap, 150)
  assert.equal(plan.sessions.length, 2)
  assert.deepEqual(
    plan.sessions.map((s) => s.type),
    [2, 1]
  )
})

test('planExamRound 小题库时按每场题量放大手机场次并受单轮上限约束', () => {
  const b = board([
    item('MockExam', 8, 8),
    item('MobileExam', 16, 16),
    item('MobileExercises', 0, 6, '已答 0 题'),
    item('StudyTime', 7200, 7200)
  ])
  // 150 题缺口 / 每场 15 题 = 10 场，超过单轮上限 8 → 排 8 场且 partial
  const plan = planExamRound(
    b,
    { ...DEFAULT_EXAM_RUN_CONFIG, requiredStudySeconds: 7200 },
    15,
    7200
  )
  assert.ok(plan)
  assert.equal(plan.exercisesQuestionGap, 300)
  assert.equal(plan.sessions.length, 8)
  assert.equal(plan.partial, true)
})

test('planExamRound 支持强制场次（联调）', () => {
  const b = board([
    item('MockExam', 8, 8),
    item('MobileExam', 16, 16),
    item('MobileExercises', 6, 6, '已答 300 题'),
    item('StudyTime', 7200, 7200)
  ])
  const plan = planExamRound(b, DEFAULT_EXAM_RUN_CONFIG, 100, 7200, 2)
  assert.ok(plan)
  assert.equal(plan.sessions.length, 2)
  assert.deepEqual(
    plan.sessions.map((s) => s.type),
    [2, 1]
  )
})

test('buildFillerSessions：从 2 模拟 + 2 手机补到 5 场时只加 1 场手机（少的一类优先）', () => {
  const extra = buildFillerSessions({ mock: 2, mobile: 2 }, 5)
  assert.equal(extra.length, 1)
  assert.equal(extra[0].type, 2)
  assert.equal(extra[0].label, '手机考试第 3 场')
  assert.equal(extra[0].purpose, 'filler')
})

test('buildFillerSessions：从 0 补到 4 场时手机/模拟交替', () => {
  const extra = buildFillerSessions({ mock: 0, mobile: 0 }, 4)
  assert.deepEqual(
    extra.map((s) => s.type),
    [2, 1, 2, 1]
  )
  assert.deepEqual(
    extra.map((s) => s.label),
    ['手机考试第 1 场', '模拟考试第 1 场', '手机考试第 2 场', '模拟考试第 2 场']
  )
})

test('buildFillerSessions：已达标时返回空数组', () => {
  assert.deepEqual(buildFillerSessions({ mock: 2, mobile: 2 }, 4), [])
  assert.deepEqual(buildFillerSessions({ mock: 2, mobile: 2 }, 3), [])
})

test('buildFillerSessions：模拟偏多时优先补手机', () => {
  const extra = buildFillerSessions({ mock: 4, mobile: 1 }, 6)
  assert.equal(extra[0].type, 2)
  assert.equal(extra[0].label, '手机考试第 2 场')
})

test('capHoldByExamLength：60 分钟卷最多挂 3540 秒（留 60 秒缓冲）', () => {
  assert.equal(capHoldByExamLength(5400, 60), 3540)
  assert.equal(capHoldByExamLength(1860, 60), 1860)
})

test('capHoldByExamLength：未知时长时原样返回', () => {
  assert.equal(capHoldByExamLength(1860, 0), 1860)
  assert.equal(capHoldByExamLength(1860, Number.NaN), 1860)
})

test('isSessionSettledOk：有积分/有成绩/已封顶/补位场 都算成功', () => {
  assert.equal(isSessionSettledOk({ points: 4, mark: 100, saturated: false }), true)
  assert.equal(isSessionSettledOk({ points: 0, mark: 100, saturated: false }), true)
  assert.equal(isSessionSettledOk({ points: 0, mark: 0, saturated: true }), true)
  assert.equal(
    isSessionSettledOk({ points: 0, mark: 0, saturated: false, purpose: 'filler' }),
    true
  )
})

test('isSessionSettledOk：无分无成绩未封顶的积分场算失败', () => {
  assert.equal(isSessionSettledOk({ points: 0, mark: 0, saturated: false }), false)
  assert.equal(
    isSessionSettledOk({ points: 0, mark: 0, saturated: false, purpose: 'points' }),
    false
  )
})
