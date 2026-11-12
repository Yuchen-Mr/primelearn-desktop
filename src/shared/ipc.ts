/** 主进程与渲染层之间的通用 IPC 返回结构。 */
export interface IpcSuccess<T> {
  ok: true
  data: T
}

export interface IpcFailure {
  ok: false
  error: {
    code: string
    message: string
  }
}

export type IpcResult<T> = IpcSuccess<T> | IpcFailure

/** 授权状态。 */
export type LicenseStatusDto =
  'active' | 'expired' | 'revoked' | 'unknown' | 'unreachable' | 'invalid'

/** 单账号授权信息。 */
export interface AccountLicenseDto {
  status: LicenseStatusDto
  expiresAt: number | null
  verifiedAt: number
  /** 是否来自断网兜底（当天已校验过）。 */
  offline: boolean
  message: string
}

/** 账号摘要：不含凭据，可安全传给渲染层。 */
export interface AccountDto {
  id: string
  name: string
  idCardMasked: string
  userId: string
  enabled: boolean
  createdAt: number
  lastLoginAt: number | null
  lastResult: string
  /** 最近一次授权校验结论；未校验过为 null。 */
  license?: AccountLicenseDto | null
}

export interface AddAccountInput {
  idCard: string
  password: string
  name?: string
}

export interface AccountVerifyResult {
  success: boolean
  message: string
  name: string
  userId: string
}

/** 平台任务板单项进度。 */
export interface TaskProgressItemDto {
  criterion: string
  name: string
  cur: number
  max: number
  state: string
}

/** 单账号今日任务进度；来自最近一次平台任务板快照。 */
export interface AccountProgressDto {
  accountId: string
  dateKey: string
  updatedAt: number
  /** 今日积分；尚未读取到时为 null。 */
  todayPoints: number | null
  /** 已连续签到天数；用于推算今日可达积分上限（43/44/45）。 */
  consecutiveSignDays?: number | null
  tasks: TaskProgressItemDto[]
}

/** 运行步骤状态。 */
export type RuntimeStepStatus = 'pending' | 'active' | 'done' | 'skipped' | 'blocked' | 'failed'

/** 运行阶段步骤，用于右侧详情与状态胶囊。 */
export interface RuntimeStepDto {
  key: string
  label: string
  status: RuntimeStepStatus
  message: string
}

/** 单场考试运行信息。 */
export interface RuntimeSessionDto {
  label: string
  type: 1 | 2
  /** points=为积分开考；filler=只为补题数/时长的补位场。 */
  purpose: 'points' | 'filler'
  stage: 'opened' | 'submitted' | 'settled' | 'verified'
  questionCount: number
  points: number
  message: string
}

/** 当前考试轮次运行信息。 */
export interface ExamRuntimeDto {
  round: number
  paperName: string
  bankName: string
  holdSeconds: number
  sessionCount: number
  /** 当前场次序号，从 1 开始；没有正在处理的场次为 0。 */
  currentIndex: number
  currentLabel: string
  currentType: 1 | 2
  currentStage: '' | 'opened' | 'submitted' | 'settled' | 'verified'
  questionCount: number
  ksmxidMasked: string
  /** 下一场预计交卷时间；界面据此本地倒计时。 */
  nextSubmitAt: number | null
  sessions: RuntimeSessionDto[]
}

/** 单账号运行状态；由主进程推送。 */
export interface AccountRuntimeDto {
  accountId: string
  dateKey: string
  status: 'idle' | 'running' | 'completed' | 'failed'
  /** 当前阶段：login / video / knowledge / exams / checkin / done。 */
  phase: string
  message: string
  updatedAt: number
  steps: RuntimeStepDto[]
  exam: ExamRuntimeDto | null
}

/** 运行计划设置；保存后对全部账号生效。 */
export interface ExamSettingsDto {
  /** 平台地址，形如 http://host:port；为空时回退环境变量。 */
  baseUrl: string
  createGapMinutes: number
  submitGapMinutes: number
  reviewGapMinutes: number
  maxRounds: number
  maxRepairAttempts: number
  /** 目标练习时长（分钟），平台要求超过 2 小时。 */
  requiredStudyMinutes: number
  /** 连续两轮任务板无增长时是否自动停止。 */
  stopWhenNoProgress: boolean
  /** 预设题库 ID；空串表示沿用平台当前题库。 */
  bankId: string
  bankName: string
  /** 预设试卷 ID；空串表示自动使用第一份可考卷。 */
  paperId: string
  paperName: string
  /** 阅读预设：一级分类。 */
  readingCategoryId: string
  readingCategoryName: string
  /** 阅读预设：子分类（可选）。 */
  readingSubCategoryId: string
  readingSubCategoryName: string
  /** 阅读预设：文章 ID；空串表示不指定。 */
  readingArticleId: string
  readingArticleTitle: string
  /** 预设文章失效时是否回退到首篇可用文章。 */
  readingFallback: boolean
  /** 账号失败时是否发送系统通知。 */
  notifyOnFailure: boolean
  /** 运行日志保留天数。 */
  logRetentionDays: number
}

/** 题库链路：可选单位。 */
export interface ExamUnitDto {
  unitId: string
  name: string
}

/** 题库链路：一级分类。 */
export interface ExamStyleDto {
  styleId: number
  name: string
  /** 该分类所属部门/单位，后续年份与题库查询要用它。 */
  departmentId: string
}

/** 题库链路：年份。 */
export interface ExamYearDto {
  year: string
  name: string
}

/** 题库链路：题库。 */
export interface ExamBankDto {
  examTypeId: string
  name: string
  questionCount: number
  /** 单选题数。 */
  singleCount: number
  /** 多选题数。 */
  multipleCount: number
  /** 判断题数。 */
  judgeCount: number
  /** 平台题库状态文案（如“正常”）。 */
  stateName: string
}

/** 题库目录入口：账号、平台当前题库与单位列表。 */
export interface BankCatalogDto {
  accountName: string
  currentBankId: string
  currentBankName: string
  units: ExamUnitDto[]
}

/** 可考卷。 */
export interface ExamPaperDto {
  paperId: string
  paperName: string
  totalScore: number
  passingGrade: number
}

/** 从平台读取的题库与试卷信息；用第一个启用账号读取。 */
export interface PaperPresetInfoDto {
  accountName: string
  bankName: string
  papers: ExamPaperDto[]
}

/** 阅读一级/子分类。 */
export interface KnowledgeCategoryDto {
  knowledgeTypeId: string
  name: string
  departmentId: string
}

/** 阅读文章。 */
export interface KnowledgeArticleDto {
  knowledgeSubjectId: string
  title: string
  /** 0=普通文章；非 0=PDF 文档。 */
  style: number
  createTime: string
}

/** 阅读分类目录：读取账号 + 一级分类列表。 */
export interface ReadingCatalogDto {
  accountName: string
  categories: KnowledgeCategoryDto[]
}

/** 阅读文章列表：读取账号 + 文章列表。 */
export interface ReadingArticleListDto {
  accountName: string
  articles: KnowledgeArticleDto[]
}

/** 调度运行状态。 */
export interface SchedulerStatusDto {
  /** 未配置平台地址时为 false，界面禁用开始/停止。 */
  available: boolean
  running: boolean
  paused: boolean
}

/** 运行日志等级；write 表示平台写操作（签到/上报/交卷/结算等）。 */
export type LogLevel = 'info' | 'write' | 'warn' | 'error'

/** 一条运行日志；同时用于落盘与实时推送。 */
export interface DailyLogDto {
  at: number
  level: LogLevel
  /** 账号名；系统级日志为空串。 */
  account: string
  message: string
}

/** 设置读写 API。 */
export interface SettingsApi {
  get(): Promise<IpcResult<ExamSettingsDto>>
  save(input: ExamSettingsDto): Promise<IpcResult<ExamSettingsDto>>
  /** 用第一个启用账号读取可考卷；传题库 ID 时按该题库查。 */
  papers(bankId?: string): Promise<IpcResult<PaperPresetInfoDto>>
  /** 题库链路：读取单位列表与平台当前题库。 */
  bankUnits(): Promise<IpcResult<BankCatalogDto>>
  bankStyles(unitId: string): Promise<IpcResult<ExamStyleDto[]>>
  bankYears(
    unitId: string,
    styleId: number,
    departmentId: string
  ): Promise<IpcResult<ExamYearDto[]>>
  bankList(
    unitId: string,
    styleId: number,
    year: string,
    departmentId: string
  ): Promise<IpcResult<ExamBankDto[]>>
  /** 阅读预设：读取一级分类。 */
  readingCategories(): Promise<IpcResult<ReadingCatalogDto>>
  /** 阅读预设：读取子分类。 */
  readingChildren(
    categoryId: string,
    departmentId: string
  ): Promise<IpcResult<KnowledgeCategoryDto[]>>
  /** 阅读预设：读取文章列表。 */
  readingArticles(categoryId: string): Promise<IpcResult<ReadingArticleListDto>>
  /** 发送一条测试通知。 */
  testNotification(): Promise<IpcResult<{ shown: boolean }>>
  /** 打开日志目录。 */
  openLogDir(): Promise<IpcResult<{ opened: boolean }>>
}

/** 手动开始/停止调度 API。 */
export interface SchedulerApi {
  status(): Promise<IpcResult<SchedulerStatusDto>>
  start(): Promise<IpcResult<SchedulerStatusDto>>
  stop(): Promise<IpcResult<SchedulerStatusDto>>
}

/** 渲染层可用的账号 API。 */
export interface AccountApi {
  list(): Promise<IpcResult<AccountDto[]>>
  add(input: AddAccountInput): Promise<IpcResult<AccountDto>>
  setEnabled(id: string, enabled: boolean): Promise<IpcResult<AccountDto>>
  remove(id: string): Promise<IpcResult<{ removed: boolean }>>
  updatePassword(id: string, password: string): Promise<IpcResult<AccountDto>>
  verify(id: string): Promise<IpcResult<AccountVerifyResult>>
  progress(): Promise<IpcResult<AccountProgressDto[]>>
  runtime(): Promise<IpcResult<AccountRuntimeDto[]>>
  /** 实时校验单个账号的授权。 */
  license(id: string): Promise<IpcResult<AccountLicenseDto>>
}

export const ACCOUNT_CHANNELS = {
  list: 'accounts:list',
  add: 'accounts:add',
  setEnabled: 'accounts:setEnabled',
  remove: 'accounts:remove',
  updatePassword: 'accounts:updatePassword',
  verify: 'accounts:verify',
  progress: 'accounts:progress',
  runtime: 'accounts:runtime',
  license: 'accounts:license'
} as const

/** 授权服务状态；显示在底部状态栏。 */
export interface LicenseStatusInfoDto {
  /** 校验通道：数据库直连 / Edge Function。 */
  channel: 'db' | 'http'
  /** 是否连得上授权服务。 */
  connected: boolean
  /** 往返耗时（毫秒）；未连接为 null。 */
  latencyMs: number | null
  /** 最近一次校验是否通过；从未校验过为 null。 */
  ok: boolean | null
  message: string
  checkedAt: number | null
}

export interface LicenseApi {
  status(): Promise<IpcResult<LicenseStatusInfoDto>>
}

export const LICENSE_CHANNELS = {
  status: 'license:status'
} as const

/** 主进程推送的授权服务状态事件。 */
export const LICENSE_STATE_CHANNEL = 'license:state'

/** 主进程推送的单账号运行状态事件。 */
export const RUNTIME_CHANNEL = 'daily:runtime'

export const SETTINGS_CHANNELS = {
  get: 'settings:get',
  save: 'settings:save',
  papers: 'settings:papers',
  bankUnits: 'settings:bankUnits',
  bankStyles: 'settings:bankStyles',
  bankYears: 'settings:bankYears',
  bankList: 'settings:bankList',
  readingCategories: 'settings:readingCategories',
  readingChildren: 'settings:readingChildren',
  readingArticles: 'settings:readingArticles',
  testNotification: 'settings:testNotification',
  openLogDir: 'settings:openLogDir'
} as const

export const SCHEDULER_CHANNELS = {
  status: 'scheduler:status',
  start: 'scheduler:start',
  stop: 'scheduler:stop'
} as const

/** 主进程推送的调度状态事件。 */
export const SCHEDULER_STATE_CHANNEL = 'scheduler:state'

export const LOGS_CHANNELS = {
  list: 'logs:list'
} as const

/** 平台连通状态；只用 TCP 建连测速，不调用业务接口。 */
export interface PlatformStatusInfoDto {
  url: string
  connected: boolean
  latencyMs: number | null
}

export interface PlatformApi {
  status(): Promise<IpcResult<PlatformStatusInfoDto>>
}

export const PLATFORM_CHANNELS = {
  status: 'platform:status'
} as const

/** 主进程推送的平台连通状态事件。 */
export const PLATFORM_STATE_CHANNEL = 'platform:state'
