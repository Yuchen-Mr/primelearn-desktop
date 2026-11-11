import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseCurrentExamBank,
  parseExamBanks,
  parseExamStyles,
  parseExamUnits,
  parseExamYears
} from './bank-parsers'

test('parseExamUnits 解析 vData.Units', () => {
  const html = '<script>var vData={"Units":"1,路径,股份公司,0001^2,路径,澄合矿业,0002"};</script>'
  assert.deepEqual(parseExamUnits(html), [
    { unitId: '1', name: '股份公司' },
    { unitId: '2', name: '澄合矿业' }
  ])
})

test('parseExamUnits 缺少 Units 返回空数组', () => {
  assert.deepEqual(parseExamUnits('<html></html>'), [])
})

test('parseExamStyles 解析一级分类', () => {
  const text = JSON.stringify({
    success: true,
    data: [{ ExamTypeStyleId: 3, StyleName: '法学', DepartmentId: '1' }]
  })
  assert.deepEqual(parseExamStyles(text), [{ styleId: 3, name: '法学', departmentId: '1' }])
})

test('parseExamYears 解析年份', () => {
  const text = JSON.stringify({ success: true, data: [{ Year: '2022', StyleName: '2022年' }] })
  assert.deepEqual(parseExamYears(text), [{ year: '2022', name: '2022年' }])
})

test('parseExamBanks 解析题库列表', () => {
  const text = JSON.stringify({
    success: true,
    data: [
      {
        ExamTypeId: 'g1',
        ExamTypeName: '刑法修正案十一',
        QuestionCount: 20,
        OneQuestionCount: 10,
        MoreQuestionCount: 6,
        CheckQuestionCount: 4,
        StateName: '正常'
      }
    ]
  })
  assert.deepEqual(parseExamBanks(text), [
    {
      examTypeId: 'g1',
      name: '刑法修正案十一',
      questionCount: 20,
      singleCount: 10,
      multipleCount: 6,
      judgeCount: 4,
      stateName: '正常'
    }
  ])
})

test('parseCurrentExamBank 解析 type|name 与无分隔情况', () => {
  assert.deepEqual(parseCurrentExamBank('{"success":true,"data":"guid-1|日常练习"}'), {
    type: 'guid-1',
    name: '日常练习'
  })
  assert.deepEqual(parseCurrentExamBank('{"success":true,"data":"仅名称"}'), {
    type: '',
    name: '仅名称'
  })
})

test('parseCurrentExamBank 失败时抛错', () => {
  assert.throws(
    () => parseCurrentExamBank('{"success":false,"message":"当前题库读取失败"}'),
    /当前题库读取失败/
  )
})
