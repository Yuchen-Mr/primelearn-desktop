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
