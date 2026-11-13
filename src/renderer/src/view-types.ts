import type { AccountDto } from '../../shared/ipc'

/** 状态胶囊。 */
export interface StatusPill {
  cls: string
  text: string
}

/** 账号列表单个任务格。 */
export interface TaskCell {
  criterion: string
  value: string
  cls: string
  title: string
}

/** 账号列表一行（账号 + 派生展示数据）。 */
export interface AccountRow {
  account: AccountDto
  status: StatusPill
  score: string
  tasks: TaskCell[]
}

/** 待执行计划状态。 */
export type PlanStatus = 'active' | 'waiting' | 'blocked' | 'pending'

export interface PlanRow {
  key: string
  text: string
  status: PlanStatus
}

/** 对账汇总。 */
export interface BoardSummary {
  should: number
  received: number
  gap: number
  gapAccounts: number
  /** 待补任务数（按账号口径时为该账号的任务缺口数）。 */
  pendingTasks?: number
  /** 是否有今日任务板快照；false 表示今天还没跑过，界面显示空白。 */
  hasData?: boolean
}

/** 列表任务列定义。 */
export interface TaskColumn {
  criterion: string
  label: string
}

/** 详情阶段条节点。 */
export interface DetailStep {
  key: string
  label: string
  node: string
  cls: string
  title: string
}

/** 右侧详情视图模型。 */
export interface DetailView {
  name: string
  idCardMasked: string
  status: StatusPill
  hasRuntime: boolean
  countdownText: string
  countdownHint: string
  barPercent: number
  stageLine: string
  sessionLine: string
  examTypeText: string
  ksmxidMasked: string
  bankName: string
  scoreToday: string
  totalMax: string
  reconciliation: string
  reconciliationWarn: boolean
  steps: DetailStep[]
  runtimeMessage: string
  lastLoginText: string
  lastResult: string
  /** 上次结果（带日期），用于详情键值展示。 */
  lastResultText: string
  /** 本账号授权信息（有效期等），与状态栏的全局延迟无关。 */
  licenseText: string
  userId: string
  progressTime: string
}
