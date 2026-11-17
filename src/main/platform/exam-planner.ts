import type { TaskBoard, TaskItem } from './types'

/** 单轮考试执行配置；对应原型里的场次与间隔设置。 */
/** 按平台考试时长裁剪挂机秒数：hold ≤ 考试时长 - 60 秒缓冲（不足 0 则取 0）。 */
/** 场次是否算"结算成功"：有积分、或有成绩(Mark>0)、或该任务已封顶、或补位场。 */
export function isSessionSettledOk(input: {
  points: number
  mark: number
  saturated: boolean
  purpose?: 'points' | 'filler'
}): boolean {
  if ((input.purpose ?? 'points') === 'filler') {
    return true
  }
  return input.points > 0 || input.mark > 0 || input.saturated
}

export function capHoldByExamLength(holdSeconds: number, examLengthMinutes: number): number {
  if (!Number.isFinite(examLengthMinutes) || examLengthMinutes <= 0) {
    return Math.max(0, Math.trunc(holdSeconds))
  }
  const ceiling = Math.max(0, Math.trunc(examLengthMinutes) * 60 - 60)
  return Math.max(0, Math.min(Math.trunc(holdSeconds), ceiling))
}

export interface ExamRunConfig {
  maxSessions: 2 | 4 | 8
  createGapSeconds: number
  submitGapSeconds: number
  reviewGapSeconds: number
  maxRounds: number
  maxRepairAttempts: number
  mockPointsPerSession: number
  mobilePointsPerSession: number
  /** 平台规则：手机练习每 50 题得 1 分。 */
  exercisesQuestionsPerPoint: number
  /** 平台规则：签到要求今日已答 ≥50 题。 */
  checkinRequiredQuestions: number
  /** 已废弃：题数不再作为开考目标；保留 0 以免旧配置影响。 */
  requiredQuestions: number
  requiredStudySeconds: number
  questionsPerSession: number
  minHoldSeconds: number
  maxHoldSeconds: number
  /** 时长任务多挂的缓冲秒数；平台要求“超过 2 小时”，刚好 7200 不算。 */
  studyBufferSeconds: number
  /** 连续两轮任务板无增长时是否停止考试循环。 */
  stopWhenNoProgress: boolean
}

export const DEFAULT_EXAM_RUN_CONFIG: ExamRunConfig = {
  maxSessions: 8,
  createGapSeconds: 120,
  submitGapSeconds: 120,
  reviewGapSeconds: 120,
  maxRounds: 6,
  maxRepairAttempts: 5,
  mockPointsPerSession: 4,
  mobilePointsPerSession: 8,
  exercisesQuestionsPerPoint: 50,
  checkinRequiredQuestions: 50,
  requiredQuestions: 0,
  requiredStudySeconds: 7200,
  questionsPerSession: 100,
  minHoldSeconds: 600,
  maxHoldSeconds: 5400,
  studyBufferSeconds: 120,
  stopWhenNoProgress: true
}

export interface PlannedExamSession {
  index: number
  type: 1 | 2
  style: 0 | 1
  label: string
  /** points=为积分开考；filler=只为补题数/时长的补位场（不校验积分、不补交）。 */
  purpose: 'points' | 'filler'
}

/**
 * 追加补位场（纯函数）：把「模拟/手机」补齐到 targetTotal，
 * 每次选当前较少的一类，从而形成 手机↔模拟 交替；标签编号顺延。
 *
 * 用于「首场开考后按实测题数重算场次」：题数与挂机时长两类考试都计入，
 * 因此补位不必固定为手机考试。
 */
export function buildFillerSessions(
  current: { mock: number; mobile: number },
  targetTotal: number
): PlannedExamSession[] {
  let mockCount = Math.max(0, Math.trunc(current.mock))
  let mobileCount = Math.max(0, Math.trunc(current.mobile))
  const currentTotal = mockCount + mobileCount
  const extra: PlannedExamSession[] = []
  for (let position = currentTotal; position < targetTotal; position += 1) {
    if (mobileCount <= mockCount) {
      mobileCount += 1
      extra.push({
        index: position + 1,
        type: 2,
        style: 0,
        label: `手机考试第 ${mobileCount} 场`,
        purpose: 'filler'
      })
    } else {
      mockCount += 1
      extra.push({
        index: position + 1,
        type: 1,
        style: 1,
        label: `模拟考试第 ${mockCount} 场`,
        purpose: 'filler'
      })
    }
  }
  return extra
}

export interface ExamRoundPlan {
  sessions: PlannedExamSession[]
  holdSeconds: number
  mockGap: number
  mobileGap: number
  /** 手机练习缺口（分）。1 分/题，上限 6 分，靠手机考试答题累计。 */
  exercisesGap: number
  /** 手机练习还差多少题（目标 = 上限分 × 50 题/分）。 */
  exercisesQuestionGap: number
  questionGap: number
  studyGap: number
  requiredSessions: number
  partial: boolean
}

function findItem(board: TaskBoard, criterion: string): TaskItem | undefined {
  return board.items.find((item) => item.criterion === criterion)
}

function ceilDiv(value: number, divisor: number): number {
  if (value <= 0) {
    return 0
  }

  return Math.ceil(value / Math.max(1, divisor))
}

function roundUpToMinute(seconds: number): number {
  return Math.ceil(seconds / 60) * 60
}

/** 解析任务板“已答 N 题”。 */
export function answeredQuestionCount(state: string): number {
  const match = /已答\s*(\d+)\s*题/.exec(state)
  return match ? Number.parseInt(match[1], 10) : 0
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * 按任务板缺口计算单轮场次。
 * 2/4/8 是单轮上限，实际场次由积分、题数、时长缺口共同决定。
 * todayStudySeconds 来自学习统计的今日秒数，用来算真实的时长缺口。
 */
export function planExamRound(
  board: TaskBoard,
  config: ExamRunConfig,
  questionCountHint?: number,
  todayStudySeconds = 0,
  forcedSessions = 0
): ExamRoundPlan | null {
  const mock = findItem(board, 'MockExam')
  const mobile = findItem(board, 'MobileExam')
  const exercises = findItem(board, 'MobileExercises')
  const study = findItem(board, 'StudyTime')

  const mockGap = mock ? Math.max(0, mock.maxAccumulate - mock.curAccumulate) : 0
  const mobileGap = mobile ? Math.max(0, mobile.maxAccumulate - mobile.curAccumulate) : 0
  const answered = answeredQuestionCount(exercises?.state ?? '')
  // 手机练习：任务板上限是「分」（默认 6 分），平台 50 题 = 1 分。
  const exercisesGap = exercises
    ? Math.max(0, exercises.maxAccumulate - exercises.curAccumulate)
    : 0
  const exercisesTargetQuestions = exercises
    ? exercises.maxAccumulate * config.exercisesQuestionsPerPoint
    : 0
  const exercisesQuestionGap = Math.max(0, exercisesTargetQuestions - answered)
  const perSessionQuestions = Math.max(1, questionCountHint ?? config.questionsPerSession)
  const signinSessions =
    answered < config.checkinRequiredQuestions
      ? ceilDiv(config.checkinRequiredQuestions - answered, perSessionQuestions)
      : 0
  const questionGap = Math.max(0, config.requiredQuestions - answered)
  const studyGap =
    study && study.curAccumulate < study.maxAccumulate
      ? Math.max(0, config.requiredStudySeconds - Math.max(0, todayStudySeconds))
      : 0

  // 积分驱动的场次：模拟缺口按 4 分/场、手机缺口按 8 分/场，各类最多 2 场。
  const mockNeeded = Math.min(2, ceilDiv(mockGap, config.mockPointsPerSession))
  const mobileNeeded = Math.min(2, ceilDiv(mobileGap, config.mobilePointsPerSession))
  const pointSessions = mockNeeded + mobileNeeded

  // 非积分缺口：手机练习题数、签到题数、练习时长。
  // 平台统计「已答」时包含模拟考试答题，因此两类考试都能补。
  const exerciseSessions = ceilDiv(exercisesQuestionGap, perSessionQuestions)
  const questionSessions = ceilDiv(questionGap, perSessionQuestions)
  const timeSessions = studyGap > 0 ? ceilDiv(studyGap, config.maxHoldSeconds) : 0
  const requiredSessions = Math.max(
    pointSessions,
    exerciseSessions,
    signinSessions,
    questionSessions,
    timeSessions
  )
  const total = Math.min(
    config.maxSessions,
    Math.max(requiredSessions, Math.max(0, forcedSessions))
  )

  if (total <= 0) {
    return null
  }

  const types: Array<1 | 2> = []
  for (let index = 0; index < mockNeeded; index += 1) {
    types.push(1)
  }
  for (let index = 0; index < mobileNeeded; index += 1) {
    types.push(2)
  }

  // 剩余场次用于补题数/时长：手机与模拟交替，避免同类连续开考过多。
  while (types.length < total) {
    const mockCount = types.filter((type) => type === 1).length
    const mobileCount = types.length - mockCount
    types.push(mobileCount <= mockCount ? 2 : 1)
  }

  while (types.length > total) {
    const mockCount = types.filter((type) => type === 1).length
    const mobileCount = types.length - mockCount
    if (mockCount > mobileCount && mockCount > 1) {
      types.splice(types.lastIndexOf(1), 1)
    } else if (mobileCount > 1) {
      types.splice(types.lastIndexOf(2), 1)
    } else {
      types.pop()
    }
  }

  while (types.length < total) {
    const mockCount = types.filter((type) => type === 1).length
    const mobileCount = types.length - mockCount
    if (mockGap > 0 && mobileGap > 0) {
      types.push(mockCount <= mobileCount ? 1 : 2)
    } else if (mockGap > 0) {
      types.push(1)
    } else {
      types.push(2)
    }
  }

  const sessions: PlannedExamSession[] = []
  let mockIndex = 0
  let mobileIndex = 0
  const pointCount = mockNeeded + mobileNeeded
  types.forEach((type, index) => {
    const label =
      type === 1 ? `模拟考试第 ${(mockIndex += 1)} 场` : `手机考试第 ${(mobileIndex += 1)} 场`
    sessions.push({
      index: index + 1,
      type,
      style: type === 1 ? 1 : 0,
      label,
      purpose: index < pointCount ? 'points' : 'filler'
    })
  })

  const rawHold =
    studyGap > 0 ? roundUpToMinute(ceilDiv(studyGap + config.studyBufferSeconds, total)) : 0
  const holdSeconds =
    studyGap > 0 ? clamp(rawHold, config.minHoldSeconds, config.maxHoldSeconds) : 0
  const partial = total < requiredSessions || (studyGap > 0 && total * holdSeconds < studyGap)

  return {
    sessions,
    holdSeconds,
    mockGap,
    mobileGap,
    exercisesGap,
    exercisesQuestionGap,
    questionGap,
    studyGap,
    requiredSessions,
    partial
  }
}

/** 单项任务是否已完成。 */
export function isTaskComplete(board: TaskBoard, criterion: string): boolean {
  const item = findItem(board, criterion)
  return !!item && item.curAccumulate >= item.maxAccumulate
}

/** 考试类四项是否全部完成。 */
export function isExamComplete(board: TaskBoard): boolean {
  for (const criterion of ['MockExam', 'MobileExam', 'MobileExercises', 'StudyTime']) {
    if (!isTaskComplete(board, criterion)) {
      return false
    }
  }

  return true
}

/** 用于判断两轮之间是否有增长。 */
export function examProgressScore(board: TaskBoard): number {
  const mock = findItem(board, 'MockExam')?.curAccumulate ?? 0
  const mobile = findItem(board, 'MobileExam')?.curAccumulate ?? 0
  const study = findItem(board, 'StudyTime')?.curAccumulate ?? 0
  const answered = answeredQuestionCount(findItem(board, 'MobileExercises')?.state ?? '')
  return mock + mobile + study + answered
}
