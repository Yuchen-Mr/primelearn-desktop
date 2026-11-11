import type { ExamBankDto, ExamStyleDto, ExamUnitDto, ExamYearDto } from '../../shared/ipc'
import { readDataArray, readNumber, readString, type JsonRecord } from './parsers'

/** 从 SelectExamType 页面 HTML 的 vData.Units 解析单位列表。 */
export function parseExamUnits(html: string): ExamUnitDto[] {
  const match = /"Units"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(html)
  if (!match) {
    return []
  }

  let raw = match[1]
  try {
    raw = JSON.parse(`"${raw}"`) as string
  } catch {
    // 保持原始字符串
  }

  return raw
    .split('^')
    .map((segment) => {
      const parts = segment.split(',')
      return {
        unitId: (parts[0] ?? '').trim(),
        name: (parts[2] ?? parts[1] ?? '').trim()
      }
    })
    .filter((unit) => unit.unitId.length > 0)
}

/** 一级分类。 */
export function parseExamStyles(text: string): ExamStyleDto[] {
  return readDataArray(text, '题库分类').map((record) => ({
    styleId: readNumber(record, ['ExamTypeStyleId', 'examTypeStyleId']),
    name: readString(record, ['StyleName', 'styleName']),
    departmentId: readString(record, ['DepartmentId', 'departmentId'])
  }))
}

/** 年份。 */
export function parseExamYears(text: string): ExamYearDto[] {
  return readDataArray(text, '题库年份').map((record) => ({
    year: readString(record, ['Year', 'year']),
    name: readString(record, ['StyleName', 'styleName'])
  }))
}

/** 题库列表。 */
export function parseExamBanks(text: string): ExamBankDto[] {
  return readDataArray(text, '题库列表').map((record) => ({
    examTypeId: readString(record, ['ExamTypeId', 'examTypeId']),
    name: readString(record, ['ExamTypeName', 'examTypeName']),
    questionCount: readNumber(record, ['QuestionCount', 'questionCount']),
    singleCount: readNumber(record, ['OneQuestionCount', 'oneQuestionCount']),
    multipleCount: readNumber(record, ['MoreQuestionCount', 'moreQuestionCount']),
    judgeCount: readNumber(record, ['CheckQuestionCount', 'checkQuestionCount']),
    stateName: readString(record, ['StateName', 'stateName'])
  }))
}

/** 当前正在学习的题库：`{type}|{name}`。 */
export function parseCurrentExamBank(text: string): { type: string; name: string } {
  let root: JsonRecord
  try {
    root = JSON.parse(text) as JsonRecord
  } catch {
    throw new Error('当前题库响应不是有效 JSON')
  }

  if (root.success !== undefined && root.success !== true && root.success !== 'true') {
    throw new Error(typeof root.message === 'string' ? root.message : '当前题库请求失败')
  }

  const data = typeof root.data === 'string' ? root.data : ''
  const separator = data.indexOf('|')
  return separator >= 0
    ? { type: data.slice(0, separator), name: data.slice(separator + 1) }
    : { type: '', name: data }
}
