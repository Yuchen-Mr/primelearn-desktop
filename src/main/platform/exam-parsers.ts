import { readDataArray, readNumber, readString, type JsonRecord } from './parsers'
import type {
  AccumulateRecord,
  ExamAchievement,
  ExamPageInfo,
  ExamPaper,
  ExamSettlementResult,
  OperationResult
} from './types'

/** 解析当前题库下可开考的试卷。 */
export function parsePapers(text: string): ExamPaper[] {
  return readDataArray(text, '可考试卷').map((record) => ({
    paperId: readString(record, ['PaperId', 'paperId']),
    paperName: readString(record, ['PaperName', 'paperName']),
    totalScore: readNumber(record, ['TotalScore', 'totalScore']),
    passingGrade: readNumber(record, ['PassingGrade', 'passingGrade'])
  }))
}

/** 解析创建考试响应中的 ksmxid。 */
export function parseCreatedKsmxid(text: string): string {
  let root: JsonRecord
  try {
    root = JSON.parse(text) as JsonRecord
  } catch {
    throw new Error('创建考试响应不是有效 JSON')
  }

  if (root.success === false || root.success === 'false') {
    throw new Error(typeof root.message === 'string' ? root.message : '创建考试失败')
  }

  const data = root.data
  if (typeof data !== 'string' || !data.trim()) {
    throw new Error('创建考试响应缺少考试编号（ksmxid）')
  }

  return data.trim()
}

/** 从考试页 HTML 中提取 var vData={...}; 的花括号对象。 */
export function extractVDataJson(html: string): string {
  if (!html) {
    throw new Error('考试页 HTML 为空')
  }

  const assignment = /\bvData\s*=/.exec(html)
  const searchFrom = assignment ? assignment.index + assignment[0].length : html.indexOf('vData')
  const start = html.indexOf('{', searchFrom)
  if (start < 0) {
    throw new Error('考试页缺少数据段（vData）')
  }

  let depth = 0
  let inString = false
  let escaped = false

  for (let index = start; index < html.length; index += 1) {
    const ch = html[index]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        return html.slice(start, index + 1)
      }
    }
  }

  throw new Error('考试页数据段（vData）花括号不配平')
}

/** 解析考试页 vData；缺少题目数组视为无效考试页。 */
export function parseExamPage(html: string): ExamPageInfo {
  const json = extractVDataJson(html)
  let record: JsonRecord
  try {
    record = JSON.parse(json) as JsonRecord
  } catch {
    throw new Error('考试页数据段（vData）不是有效 JSON')
  }

  const allQuestionArray = readString(record, ['AllQuestionArray', 'allQuestionArray'])
  if (!allQuestionArray) {
    throw new Error('考试页缺少 AllQuestionArray')
  }

  return {
    allCount: readNumber(record, ['AllCount', 'allCount']),
    examLengthMinutes: readNumber(record, ['ExamLength', 'examLength']),
    allQuestionArray,
    rsaPublicKeyXml: readString(record, ['my']),
    code: readString(record, ['Code', 'code']),
    examTypeId: readString(record, ['ExamTypeId', 'examTypeId']),
    examTypeName: readString(record, ['ExamTypeName', 'examTypeName'])
  }
}

/**
 * 由 AllQuestionArray 构造整卷答案。
 * 每题取前 15 项，第 4 项覆盖为第 13 项；缺第 13 项时按题型填 A/N。
 */
export function buildExamAnswer(allQuestionArray: string): string {
  if (!allQuestionArray.trim()) {
    throw new Error('题目数组为空')
  }

  const answers: string[] = []
  for (const record of allQuestionArray.split('|')) {
    if (!record) {
      continue
    }

    const fields = record.split(',')
    if (fields.length < 15) {
      throw new Error(`题目记录不足 15 项：${fields.length} 项`)
    }

    const current = fields.slice(0, 15)
    current[4] = current[13] || (current[14] === '3' ? 'N' : 'A')
    answers.push(current.join(','))
  }

  if (answers.length === 0) {
    throw new Error('题目数组没有有效记录')
  }

  return answers.join('|')
}

/** 解析 DoWriteAnswerAll；兼容键未加引号的非标准 JSON。 */
export function parseExamSubmit(text: string): OperationResult {
  if (!text.trim()) {
    throw new Error('提交答案响应为空')
  }

  try {
    const root = JSON.parse(text) as JsonRecord
    if (typeof root.success === 'boolean') {
      const message =
        typeof root.error === 'string'
          ? root.error
          : typeof root.message === 'string'
            ? root.message
            : ''
      return { success: root.success, message }
    }
  } catch {
    // 非标准 JSON 继续走正则解析。
  }

  const successMatch = text.match(/(?<!["A-Za-z0-9_$])(?:"success"|success)\s*:\s*(true|false)/i)
  if (!successMatch) {
    throw new Error('提交答案响应缺少成功标志')
  }

  const messageMatch = text.match(
    /(?<!["A-Za-z0-9_$])(?:"error"|error|"message"|message)\s*:\s*"((?:[^"\\]|\\.)*)"/i
  )

  return {
    success: successMatch[1].toLowerCase() === 'true',
    message: messageMatch?.[1] ?? ''
  }
}

/** 解析结算文本：您的分数为：100,合格！|100|合格！。 */
export function parseSettlement(text: string): ExamSettlementResult {
  if (!text.trim()) {
    throw new Error('结算响应为空')
  }

  const parts = text.trim().split('|')
  if (parts[0] === 'error') {
    return { success: false, score: 0, passed: false, message: 'error' }
  }

  const score = Number.parseInt(parts[1] ?? '', 10)
  if (parts.length < 2 || !Number.isFinite(score)) {
    return { success: false, score: 0, passed: false, message: parts[0] ?? '' }
  }

  const passed =
    parts.length >= 3 && (parts[2] ?? '').includes('合格') && !(parts[2] ?? '').includes('不合格')

  return { success: true, score, passed, message: parts[0] ?? '' }
}

/** 解析学习统计 rows 数组。 */
export function parseAchievements(text: string): ExamAchievement[] {
  let root: JsonRecord
  try {
    root = JSON.parse(text) as JsonRecord
  } catch {
    return []
  }

  const rows = root.rows
  if (!Array.isArray(rows)) {
    return []
  }

  return (rows as JsonRecord[]).map((record) => ({
    examDetailId: readString(record, ['ExamDetailId', 'examDetailId']),
    examName: readString(record, ['ExamName', 'examName']),
    examType: readString(record, ['ExamType', 'examType']),
    startTime: readString(record, ['StartTime', 'startTime']),
    endTime: readString(record, ['EndTime', 'endTime']),
    mark: readNumber(record, ['Mark', 'mark'])
  }))
}

/** 解析积分流水。 */
export function parseAccumulateRecords(text: string): AccumulateRecord[] {
  return readDataArray(text, '积分流水').map((record) => ({
    accumulateName: readString(record, ['AccumulateName', 'accumulateName']),
    accumulate: readNumber(record, ['Accumulate', 'accumulate']),
    accumulateDate: readString(record, ['AccumulateDate', 'accumulateDate']),
    examDetailId: readString(record, ['ExamDetailId', 'examDetailId'])
  }))
}
