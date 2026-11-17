import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildExamAnswer,
  extractVDataJson,
  parseAccumulateRecords,
  parseAchievements,
  parseCreatedKsmxid,
  parseExamPage,
  parseExamSubmit,
  parsePapers,
  parseSettlement
} from './exam-parsers'

test('parsePapers 解析可考试卷', () => {
  const text = JSON.stringify({
    success: true,
    data: [{ PaperId: 'p1', PaperName: '卷1', TotalScore: 100, PassingGrade: 80 }]
  })
  assert.deepEqual(parsePapers(text), [
    { paperId: 'p1', paperName: '卷1', totalScore: 100, passingGrade: 80 }
  ])
})

test('parseCreatedKsmxid 成功与失败', () => {
  assert.equal(parseCreatedKsmxid('{"success":true,"data":" abc123 "}'), 'abc123')
  assert.throws(() => parseCreatedKsmxid('{"success":false,"message":"参数错误！"}'), /参数错误/)
  assert.throws(() => parseCreatedKsmxid('{"success":true,"data":""}'), /缺少 ksmxid/)
})

test('extractVDataJson 提取花括号对象（含字符串内花括号）', () => {
  const html = '<script>var vData={"a":1,"b":{"c":2},"s":"}x"}; var other=1;</script>'
  assert.equal(extractVDataJson(html), '{"a":1,"b":{"c":2},"s":"}x"}')
})

test('parseExamPage 解析 vData 关键字段', () => {
  const record = {
    AllCount: 2,
    AllQuestionArray: 'q1|q2',
    my: '<RSAKeyValue/>',
    Code: 'C',
    ExamTypeId: 'T',
    ExamTypeName: 'N'
  }
  const page = parseExamPage(`<script>var vData=${JSON.stringify(record)};</script>`)
  assert.equal(page.allCount, 2)
  assert.equal(page.allQuestionArray, 'q1|q2')
  assert.equal(page.rsaPublicKeyXml, '<RSAKeyValue/>')
  assert.equal(page.code, 'C')
  assert.equal(page.examTypeId, 'T')
  assert.equal(page.examTypeName, 'N')
})

test('parseExamPage 解析 ExamLength（单场考试时长上限）', () => {
  const record = { AllCount: 1, AllQuestionArray: 'q1', my: '', ExamLength: '60' }
  const page = parseExamPage(`<script>var vData=${JSON.stringify(record)};</script>`)
  assert.equal(page.examLengthMinutes, 60)
})

test('parseExamPage 缺少题目数组抛错', () => {
  const record = { AllCount: 0, my: '<RSAKeyValue/>' }
  assert.throws(
    () => parseExamPage(`<script>var vData=${JSON.stringify(record)};</script>`),
    /缺少 AllQuestionArray/
  )
})

test('buildExamAnswer 用第 13 项覆盖第 4 项', () => {
  const record = '1,2,3,4,0,6,7,8,9,10,11,12,13,ZZ,3'
  assert.equal(buildExamAnswer(record), '1,2,3,4,ZZ,6,7,8,9,10,11,12,13,ZZ,3')
})

test('buildExamAnswer 缺第 13 项时按题型填 N/A', () => {
  assert.equal(
    buildExamAnswer('1,2,3,4,0,6,7,8,9,10,11,12,13,,3'),
    '1,2,3,4,N,6,7,8,9,10,11,12,13,,3'
  )
  assert.equal(
    buildExamAnswer('1,2,3,4,0,6,7,8,9,10,11,12,13,,1'),
    '1,2,3,4,A,6,7,8,9,10,11,12,13,,1'
  )
})

test('buildExamAnswer 记录不足 15 项 / 空数组抛错', () => {
  assert.throws(() => buildExamAnswer('1,2,3'), /不足 15 项/)
  assert.throws(() => buildExamAnswer('   '), /题目数组为空/)
})

test('parseExamSubmit 兼容标准 JSON', () => {
  assert.deepEqual(parseExamSubmit('{"success":true,"message":"ok"}'), {
    success: true,
    message: 'ok'
  })
})

test('parseExamSubmit 兼容非标准 JSON（键未加引号）', () => {
  assert.deepEqual(parseExamSubmit('{success:true,error:"交卷失败"}'), {
    success: true,
    message: '交卷失败'
  })
})

test('parseExamSubmit 缺少 success 抛错', () => {
  assert.throws(() => parseExamSubmit('{"foo":1}'), /缺少 success/)
})

test('parseSettlement 识别合格 / 不合格 / error', () => {
  assert.deepEqual(parseSettlement('您的分数为：100,合格！|100|合格！'), {
    success: true,
    score: 100,
    passed: true,
    message: '您的分数为：100,合格！'
  })
  assert.deepEqual(parseSettlement('不合格|50|不合格'), {
    success: true,
    score: 50,
    passed: false,
    message: '不合格'
  })
  assert.deepEqual(parseSettlement('error'), {
    success: false,
    score: 0,
    passed: false,
    message: 'error'
  })
})

test('parseSettlement 缺分数按失败处理', () => {
  assert.deepEqual(parseSettlement('oops'), {
    success: false,
    score: 0,
    passed: false,
    message: 'oops'
  })
  assert.throws(() => parseSettlement(''), /结算响应为空/)
})

test('parseAchievements 解析 rows，非法 JSON 返回空数组', () => {
  const text = JSON.stringify({
    rows: [
      {
        ExamDetailId: 'k1',
        ExamName: '模拟',
        ExamType: 't',
        StartTime: 's',
        EndTime: 'e',
        Mark: null
      }
    ]
  })
  const rows = parseAchievements(text)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].examDetailId, 'k1')
  assert.equal(rows[0].mark, 0)
  assert.deepEqual(parseAchievements('not json'), [])
})

test('parseAccumulateRecords 解析积分流水', () => {
  const text = JSON.stringify({
    success: true,
    data: [
      {
        AccumulateName: '模拟考试',
        Accumulate: 4,
        AccumulateDate: '2026-11-11',
        ExamDetailId: 'k1'
      }
    ]
  })
  assert.deepEqual(parseAccumulateRecords(text), [
    { accumulateName: '模拟考试', accumulate: 4, accumulateDate: '2026-11-11', examDetailId: 'k1' }
  ])
})
