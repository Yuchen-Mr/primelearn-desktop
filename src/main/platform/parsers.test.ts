import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseCheckIn,
  parseLogin,
  parseOperation,
  parseSignInInfo,
  parseStudyTimeStat,
  parseFirstIndex,
  parseTaskBoard,
  readDataArray,
  splitPipe
} from './parsers'

test('splitPipe 保留首段空字符串', () => {
  assert.deepEqual(splitPipe('|a|b'), ['', 'a', 'b'])
})

test('parseLogin 解析成功', () => {
  assert.deepEqual(parseLogin('|U123|张三|HASH-XYZ|0'), {
    userId: 'U123',
    userName: '张三',
    sessionHash: 'HASH-XYZ',
    returnCode: '0'
  })
})

test('parseLogin 平台报错时抛错', () => {
  assert.throws(() => parseLogin('用户名或密码错误|'), /用户名或密码错误/)
})

test('parseLogin 空响应抛错', () => {
  assert.throws(() => parseLogin(''), /登录响应为空/)
})

test('parseLogin 缺少用户 ID 抛错', () => {
  assert.throws(() => parseLogin('|'), /缺少用户 ID/)
})

test('parseFirstIndex 解析题库与今日积分', () => {
  const parts = Array<string>(15).fill('')
  parts[4] = '日常练习'
  parts[6] = 'BANK-GUID'
  parts[14] = '32'
  assert.deepEqual(parseFirstIndex(parts.join('|')), {
    bankName: '日常练习',
    examTypeId: 'BANK-GUID',
    todayPoints: 32
  })
})

test('parseFirstIndex 段数不足抛错', () => {
  assert.throws(() => parseFirstIndex('|x'), /不足 15 段/)
})

test('parseOperation 解析成功与失败', () => {
  assert.deepEqual(parseOperation('{"success":true,"message":"ok"}'), {
    success: true,
    message: 'ok'
  })
  assert.deepEqual(parseOperation('{"success":false,"error":"nope"}'), {
    success: false,
    message: 'nope'
  })
})

test('parseTaskBoard 映射大写键', () => {
  const text = JSON.stringify({
    success: true,
    data: [
      {
        Criterion: 'CheckIn',
        AccumulateName: '签到',
        AccumulateRule: 'r',
        Accumulate: 2,
        MaxAccumulate: 1,
        CurAccumulate: 1,
        CurAccumulateState: '已签到',
        Sort: 1
      }
    ]
  })
  const board = parseTaskBoard(text)
  assert.equal(board.items.length, 1)
  assert.equal(board.items[0].criterion, 'CheckIn')
  assert.equal(board.items[0].name, '签到')
  assert.equal(board.items[0].curAccumulate, 1)
  assert.equal(board.items[0].maxAccumulate, 1)
})

test('parseTaskBoard 兼容小写键', () => {
  const text = JSON.stringify({
    success: true,
    data: [
      {
        criterion: 'MockExam',
        accumulateName: '模拟考试',
        accumulate: 4,
        maxAccumulate: 8,
        curAccumulate: 0,
        curAccumulateState: '已答 0 题'
      }
    ]
  })
  const item = parseTaskBoard(text).items[0]
  assert.equal(item.criterion, 'MockExam')
  assert.equal(item.maxAccumulate, 8)
  assert.equal(item.state, '已答 0 题')
})

test('parseCheckIn 识别题数不足', () => {
  const result = parseCheckIn('{"success":"false","message":"练习50题后才能签到!"}')
  assert.equal(result.success, false)
  assert.equal(result.message, '练习50题后才能签到!')
})

test('parseSignInInfo 解析 7 段数据', () => {
  const result = parseSignInInfo('{"success":true,"data":"31|2|5|10|x|1|60"}')
  assert.deepEqual(result, {
    totalPoints: 31,
    tomorrowPoints: 2,
    continuousDays: 5,
    maxDailyPoints: 10,
    isSignedIn: true,
    todayQuestionCount: 60
  })
})

test('parseStudyTimeStat 解析个人汇总', () => {
  const result = parseStudyTimeStat('{"success":true,"message":"张三|1|930|120|240"}')
  assert.equal(result.personName, '张三')
  assert.equal(result.todaySeconds, 120)
  assert.equal(result.questionCount, 240)
})

test('readDataArray 在 success=false 时抛平台文案', () => {
  assert.throws(() => readDataArray('{"success":false,"message":"无数据"}', '任务板'), /无数据/)
})
