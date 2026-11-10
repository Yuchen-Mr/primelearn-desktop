import type {
  CheckInResult,
  Courseware,
  CoursewareCategory,
  CoursewareDetail,
  FirstIndexInfo,
  KnowledgeArticle,
  KnowledgeCategory,
  LoginResult,
  OperationResult,
  SignInInfo,
  StudyTimeStat,
  TaskBoard,
  TaskItem
} from './types'

export type JsonRecord = Record<string, unknown>

/** 按竖线拆分平台响应；保留首段空字符串，不能整体 trim。 */
export function splitPipe(text: string): string[] {
  return text.split('|')
}

/** 平台错误首段清理：HTML 或超长文本替换成可读提示。 */
function failureMessage(raw: string): string {
  const text = raw.trim()
  if (!text) {
    return '平台返回空错误信息'
  }

  if (text.length > 200 || (text.includes('<') && text.includes('>'))) {
    return '平台返回异常响应（可能是登录页或错误页）'
  }

  return text
}

export function parseLogin(text: string): LoginResult {
  if (!text) {
    throw new Error('登录响应为空')
  }

  const parts = splitPipe(text)
  if ((parts[0] ?? '').length > 0) {
    throw new Error(failureMessage(parts[0] ?? ''))
  }

  const userId = parts[1] ?? ''
  if (!userId) {
    throw new Error('登录响应缺少用户 ID')
  }

  return {
    userId,
    userName: parts[2] ?? '',
    sessionHash: parts[3] ?? '',
    returnCode: parts[4] ?? ''
  }
}

export function parseFirstIndex(text: string): FirstIndexInfo {
  const parts = splitPipe(text)
  if ((parts[0] ?? '').length > 0) {
    throw new Error(failureMessage(parts[0] ?? ''))
  }

  if (parts.length < 15) {
    throw new Error(`首页数据不足 15 段（实际 ${parts.length} 段），pid 可能无效`)
  }

  const todayPoints = Number.parseInt(parts[14] ?? '', 10)
  return {
    bankName: parts[4] ?? '',
    examTypeId: parts[6] ?? '',
    todayPoints: Number.isFinite(todayPoints) ? todayPoints : 0
  }
}

function parseJson(text: string, name: string): JsonRecord {
  try {
    return JSON.parse(text) as JsonRecord
  } catch {
    throw new Error(`${name}响应不是有效 JSON`)
  }
}

function isSuccessValue(value: unknown): boolean {
  return value === true || (typeof value === 'string' && value.toLowerCase() === 'true')
}

function readMessage(root: JsonRecord): string {
  const error = root.error
  if (typeof error === 'string') {
    return error
  }

  return typeof root.message === 'string' ? root.message : ''
}

/** 读取 { success, data[] } 信封中的数组；失败时抛出平台文案。 */
export function readDataArray(text: string, name: string): JsonRecord[] {
  const root = parseJson(text, name)
  if (root.success !== undefined && !isSuccessValue(root.success)) {
    const message = readMessage(root)
    throw new Error(message || `${name}请求失败`)
  }

  const data = root.data
  if (!Array.isArray(data)) {
    throw new Error(`${name}响应缺少 data 数组`)
  }

  return data as JsonRecord[]
}

/** 解析通用写操作结果。 */
export function parseOperation(text: string): OperationResult {
  const root = parseJson(text, '操作')
  return {
    success: root.success !== undefined && isSuccessValue(root.success),
    message: readMessage(root)
  }
}

/**
 * 解析学习时长排行里的个人汇总。
 * message 格式：姓名|排名|总秒数|今日秒数|练习题数。
 */
export function parseStudyTimeStat(text: string): StudyTimeStat {
  const root = parseJson(text, '学习时长')
  if (root.success !== undefined && !isSuccessValue(root.success)) {
    throw new Error(readMessage(root) || '学习时长请求失败')
  }

  const parts = splitPipe(readMessage(root))
  if (parts.length < 5) {
    throw new Error('学习时长响应缺少个人汇总')
  }

  return {
    personName: parts[0] ?? '',
    rank: Number.parseInt(parts[1] ?? '', 10) || 0,
    totalSeconds: Number.parseInt(parts[2] ?? '', 10) || 0,
    todaySeconds: Number.parseInt(parts[3] ?? '', 10) || 0,
    questionCount: Number.parseInt(parts[4] ?? '', 10) || 0
  }
}

function findValue(record: JsonRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (key in record) {
      return record[key]
    }
  }

  const lowerKeys = new Set(keys.map((key) => key.toLowerCase()))
  for (const [key, value] of Object.entries(record)) {
    if (lowerKeys.has(key.toLowerCase())) {
      return value
    }
  }

  return undefined
}

export function readString(record: JsonRecord, keys: string[]): string {
  const value = findValue(record, keys)
  if (typeof value === 'string') {
    return value
  }

  if (typeof value === 'number') {
    return String(value)
  }

  return ''
}

export function readNumber(record: JsonRecord, keys: string[]): number {
  const value = findValue(record, keys)
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : 0
  }

  return 0
}

/** 解析今日任务板。 */
export function parseTaskBoard(text: string): TaskBoard {
  const data = readDataArray(text, '今日任务板')
  const items: TaskItem[] = data.map((record) => ({
    criterion: readString(record, ['Criterion', 'criterion']),
    name: readString(record, ['AccumulateName', 'accumulateName']),
    rule: readString(record, ['AccumulateRule', 'accumulateRule']),
    accumulate: readNumber(record, ['Accumulate', 'accumulate']),
    maxAccumulate: readNumber(record, ['MaxAccumulate', 'maxAccumulate']),
    curAccumulate: readNumber(record, ['CurAccumulate', 'curAccumulate']),
    state: readString(record, ['CurAccumulateState', 'curAccumulateState']),
    sort: readNumber(record, ['Sort', 'sort'])
  }))

  return { items }
}

function parseInteger(value: string, field: string): number {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) {
    throw new Error(`${field}不是有效整数：${value}`)
  }

  return parsed
}

/** 解析签到页 7 段数据。 */
export function parseSignInInfo(text: string): SignInInfo {
  const root = parseJson(text, '签到信息')
  if (root.success !== undefined && !isSuccessValue(root.success)) {
    throw new Error(readMessage(root) || '签到信息读取失败')
  }

  const data = root.data
  if (typeof data !== 'string') {
    throw new Error('签到信息响应缺少 data')
  }

  const parts = data.split('|')
  if (parts.length < 7) {
    throw new Error('签到信息不足 7 段')
  }

  return {
    totalPoints: parseInteger(parts[0] ?? '', '当前总积分'),
    tomorrowPoints: parseInteger(parts[1] ?? '', '明日签到积分'),
    continuousDays: parseInteger(parts[2] ?? '', '连续签到天数'),
    maxDailyPoints: parseInteger(parts[3] ?? '', '每日最大积分'),
    isSignedIn: parts[5] === '1',
    todayQuestionCount: parseInteger(parts[6] ?? '', '今日题数')
  }
}

/** 解析签到执行结果。 */
export function parseCheckIn(text: string): CheckInResult {
  const root = parseJson(text, '签到')
  return {
    success: root.success !== undefined && isSuccessValue(root.success),
    message: readMessage(root),
    data: typeof root.data === 'string' ? root.data : ''
  }
}

export function parseKnowledgeCategories(text: string): KnowledgeCategory[] {
  return readDataArray(text, '知识学习分类').map((record) => ({
    knowledgeTypeId: readString(record, ['KnowledgeTypeId', 'knowledgeTypeId']),
    typeName: readString(record, ['TypeName', 'typeName']),
    departmentId: readString(record, ['DepartmentId', 'departmentId'])
  }))
}

export function parseKnowledgeArticles(text: string): KnowledgeArticle[] {
  return readDataArray(text, '知识学习文章').map((record) => ({
    knowledgeSubjectId: readString(record, ['KnowledgeSubjectId', 'knowledgeSubjectId']),
    title: readString(record, ['Title', 'title']),
    style: readNumber(record, ['Style', 'style']),
    createTime: readString(record, ['CreateTime', 'createTime'])
  }))
}

export function parseCoursewareCategories(text: string): CoursewareCategory[] {
  return readDataArray(text, '课件分类').map((record) => ({
    id: readString(record, ['ID', 'id']),
    name: readString(record, ['Name', 'name']),
    style: readNumber(record, ['Style', 'style']),
    parentId: readString(record, ['ParentID', 'parentId'])
  }))
}

export function parseCoursewareList(text: string): Courseware[] {
  return readDataArray(text, '课件列表').map((record) => ({
    id: readString(record, ['ID', 'id']),
    name: readString(record, ['Name', 'CoursewareName', 'name', 'coursewareName']),
    videoTime: readNumber(record, ['VideoTime', 'AllLen', 'videoTime', 'allLen'])
  }))
}

export function parseCoursewareDetails(text: string): CoursewareDetail[] {
  return readDataArray(text, '课件章节').map((record) => ({
    id: readString(record, ['ID', 'id']),
    name: readString(record, ['Name', 'name']),
    videoTime: readNumber(record, ['VideoTime', 'videoTime']),
    fileStyle: readNumber(record, ['FileStyle', 'fileStyle'])
  }))
}
