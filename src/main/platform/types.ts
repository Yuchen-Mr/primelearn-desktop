/** 平台登录返回的会话信息。 */
export interface LoginResult {
  userId: string
  userName: string
  sessionHash: string
  returnCode: string
}

/** 首页校验返回的题库信息与今日积分。 */
export interface FirstIndexInfo {
  bankName: string
  examTypeId: string
  todayPoints: number
}

/** 今日任务板的一项。 */
export interface TaskItem {
  criterion: string
  name: string
  rule: string
  accumulate: number
  maxAccumulate: number
  curAccumulate: number
  state: string
  sort: number
}

/** 今日任务板。 */
export interface TaskBoard {
  items: TaskItem[]
}

/** 签到页初始化数据。 */
export interface SignInInfo {
  totalPoints: number
  tomorrowPoints: number
  continuousDays: number
  maxDailyPoints: number
  isSignedIn: boolean
  todayQuestionCount: number
}

/** 通用写操作结果。 */
export interface OperationResult {
  success: boolean
  message: string
}

/** 签到执行结果。 */
export interface CheckInResult extends OperationResult {
  data: string
}

/** 知识学习分类。 */
export interface KnowledgeCategory {
  knowledgeTypeId: string
  typeName: string
  departmentId: string
}

/** 知识学习文章。 */
export interface KnowledgeArticle {
  knowledgeSubjectId: string
  title: string
  style: number
  createTime: string
}

/** 视频课件分类。 */
export interface CoursewareCategory {
  id: string
  name: string
  style: number
  parentId: string
}

/** 视频课件。 */
export interface Courseware {
  id: string
  name: string
  videoTime: number
}

/** 视频课件章节。 */
export interface CoursewareDetail {
  id: string
  name: string
  videoTime: number
  fileStyle: number
}

/** 任务执行状态。 */
export type TaskStatus = 'completed' | 'skipped' | 'blocked' | 'failed'

/** 单个任务的结果。 */
export interface TaskOutcome {
  task: string
  status: TaskStatus
  message: string
}

/** 可开考试卷。 */
export interface ExamPaper {
  paperId: string
  paperName: string
  totalScore: number
  passingGrade: number
}

/** 考试页 vData 的关键字段。 */
export interface ExamPageInfo {
  allCount: number
  /** 本场考试时长上限（分钟，来自 vData.ExamLength）；0/缺失表示未知。 */
  examLengthMinutes: number
  allQuestionArray: string
  rsaPublicKeyXml: string
  code: string
  examTypeId: string
  examTypeName: string
}

/** 学习统计中的考试记录。 */
export interface ExamAchievement {
  examDetailId: string
  examName: string
  examType: string
  startTime: string
  endTime: string
  mark: number
}

/** 学习统计中的个人学习时长汇总。 */
export interface StudyTimeStat {
  personName: string
  rank: number
  totalSeconds: number
  todaySeconds: number
  questionCount: number
}

/** 考试结算结果。 */
export interface ExamSettlementResult {
  success: boolean
  score: number
  passed: boolean
  message: string
}

/** 积分流水记录。 */
export interface AccumulateRecord {
  accumulateName: string
  accumulate: number
  accumulateDate: string
  examDetailId: string
}

/** 单场考试完整链路的结果。 */
export interface ExamRunResult {
  paper: ExamPaper
  ksmxid: string
  questionCount: number
  submit: OperationResult
  settlement: ExamSettlementResult
  achievement: ExamAchievement | null
  points: number
  board: TaskBoard
}

/** 兼容旧命名。 */
export type MockExamRunResult = ExamRunResult
