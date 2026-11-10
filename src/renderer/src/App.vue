<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type {
  AccountDto,
  AccountProgressDto,
  AccountRuntimeDto,
  BankCatalogDto,
  DailyLogDto,
  ExamBankDto,
  ExamPaperDto,
  ExamSettingsDto,
  ExamStyleDto,
  ExamYearDto,
  LogLevel,
  PaperPresetInfoDto,
  RuntimeStepDto,
  SchedulerStatusDto
} from '../../shared/ipc'

/** 列表任务列，顺序与原型一致。 */
const TASK_COLUMNS = [
  { criterion: 'CheckIn', label: '签到' },
  { criterion: 'StudyKnowledge', label: '知识学习' },
  { criterion: 'MockExam', label: '模拟考试' },
  { criterion: 'MobileExam', label: '手机考试' },
  { criterion: 'Course', label: '视频学习' },
  { criterion: 'StudyTime', label: '练习时长' },
  { criterion: 'MobileExercises', label: '手机练习' }
] as const

const accounts = ref<AccountDto[]>([])
const progress = ref<AccountProgressDto[]>([])
const runtimes = ref<AccountRuntimeDto[]>([])
const appSettings = ref<ExamSettingsDto | null>(null)
const now = ref(Date.now())
const selectedId = ref('')
const logs = ref<DailyLogDto[]>([])
const logFilter = ref<'all' | LogLevel>('all')
const logsCollapsed = ref(false)
const logBodyEl = ref<HTMLElement | null>(null)
/** 用户没往上翻时自动跟随最新日志。 */
const logFollowTail = ref(true)
const message = ref('')
const showAdd = ref(false)
const showSettings = ref(false)
const saving = ref(false)
const settingsSaving = ref(false)
const schedulerState = ref<SchedulerStatusDto>({ available: false, running: false, paused: false })
const form = reactive({ idCard: '', password: '' })
const settingsForm = reactive<ExamSettingsDto>({
  maxSessions: 8,
  createGapMinutes: 2,
  submitGapMinutes: 2,
  reviewGapMinutes: 2,
  maxRounds: 6,
  maxRepairAttempts: 2,
  requiredQuestions: 300,
  requiredStudyMinutes: 120,
  stopWhenNoProgress: true,
  bankId: '',
  bankName: '',
  paperId: '',
  paperName: ''
})
const settingsPane = ref<'exam' | 'plan'>('exam')
const paperInfo = ref<PaperPresetInfoDto | null>(null)
const papersLoading = ref(false)
const papersError = ref('')
const bankCatalog = ref<BankCatalogDto | null>(null)
const bankStyles = ref<ExamStyleDto[]>([])
const bankYears = ref<ExamYearDto[]>([])
const bankList = ref<ExamBankDto[]>([])
const bankUnitId = ref('')
const bankStyleId = ref<number | null>(null)
const bankYear = ref('')
const bankLoading = ref(false)
const bankError = ref('')
const sessionOptions = [
  { value: 2 as const, title: '2 场', desc: '每场约 60 分钟' },
  { value: 4 as const, title: '4 场', desc: '每场约 30 分钟' },
  { value: 8 as const, title: '8 场 · 推荐', desc: '每场约 15 分钟' }
]
const gapOptions = [1, 2, 3, 4, 5, 10, 15, 20, 30]

const studyTargetText = computed(() => {
  const hours = settingsForm.requiredStudyMinutes / 60
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} 小时`
})
const contextMenu = reactive({
  visible: false,
  x: 0,
  y: 0,
  account: null as AccountDto | null
})

let unsubscribe: (() => void) | undefined
let unsubscribeRuntime: (() => void) | undefined
let unsubscribeScheduler: (() => void) | undefined
let ticker: number | undefined

const selected = computed(
  () => accounts.value.find((account) => account.id === selectedId.value) ?? null
)
const enabledCount = computed(() => accounts.value.filter((account) => account.enabled).length)
const progressByAccount = computed(
  () => new Map(progress.value.map((item) => [item.accountId, item]))
)
const runtimeByAccount = computed(
  () => new Map(runtimes.value.map((item) => [item.accountId, item]))
)
const selectedRuntime = computed(() =>
  selected.value ? (runtimeByAccount.value.get(selected.value.id) ?? null) : null
)
const selectedExam = computed(() => selectedRuntime.value?.exam ?? null)

const phaseLabels: Record<string, string> = {
  login: '登录平台',
  video: '视频学习',
  knowledge: '知识学习',
  exams: '考试挂机',
  checkin: '签到',
  done: '已完成'
}

const countdownText = computed(() => {
  const nextSubmitAt = selectedExam.value?.nextSubmitAt
  if (!nextSubmitAt) {
    return '—'
  }

  const remaining = Math.max(0, nextSubmitAt - now.value)
  const minutes = Math.floor(remaining / 60_000)
  const seconds = Math.floor((remaining % 60_000) / 1000)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
})

const countdownHint = computed(() => {
  if (!selectedRuntime.value) {
    return '未运行'
  }
  if (!selectedExam.value) {
    return '未在考试'
  }

  const stage = selectedExam.value.currentStage
  if (stage === 'submitted' || stage === 'settled') {
    return '结算复核中'
  }
  return selectedExam.value.nextSubmitAt ? '分:秒' : '等待开考'
})

const barPercent = computed(() => {
  const exam = selectedExam.value
  if (!exam || exam.sessionCount <= 0) {
    return 0
  }

  return Math.min(100, Math.round((exam.currentIndex / exam.sessionCount) * 100))
})

const stageLine = computed(() => {
  const exam = selectedExam.value
  if (exam) {
    return exam.currentIndex > 0
      ? `考试挂机 · 第 ${exam.currentIndex} 场`
      : `考试挂机 · 本轮 ${exam.sessionCount} 场`
  }

  const phase = selectedRuntime.value?.phase ?? ''
  return phaseLabels[phase] ?? '未运行'
})

const sessionLine = computed(() =>
  selectedExam.value ? `共 ${selectedExam.value.sessionCount} 场` : ''
)

const examTypeText = computed(() => {
  const exam = selectedExam.value
  if (!exam || !exam.currentLabel) {
    return '—'
  }

  return `${exam.currentType === 2 ? '手机考试' : '模拟考试'} · ${exam.questionCount} 题`
})

const reconciliation = computed(() => {
  const exam = selectedExam.value
  if (!exam || exam.sessions.length === 0) {
    return '—'
  }

  const verified = exam.sessions.filter((session) => session.stage === 'verified')
  if (verified.length === 0) {
    return '复核中'
  }

  const missed = verified.filter((session) => session.points <= 0)
  return missed.length > 0 ? `${missed.length} 场未到账` : '全部到账'
})

const reconciliationWarn = computed(
  () => reconciliation.value !== '—' && reconciliation.value !== '全部到账'
)

/** 选了题库但该题库没有可考卷：禁止保存，避免运行时开不了考。 */
const bankWithoutPapers = computed(
  () => !!settingsForm.bankId && !!paperInfo.value && paperInfo.value.papers.length === 0
)

type PlanStatus = 'active' | 'waiting' | 'blocked' | 'pending'

interface PlanRow {
  key: string
  text: string
  status: PlanStatus
}

/** 视频学习只在 21:00–08:00 开放。 */
function videoWindowOpen(at: number): boolean {
  const hour = new Date(at).getHours()
  return hour >= 21 || hour < 8
}

function answeredQuestionsOf(accountId: string): number {
  const state = taskOf(accountId, 'MobileExercises')?.state ?? ''
  const match = /已答\s*(\d+)\s*题/.exec(state)
  return match ? Number.parseInt(match[1], 10) : 0
}

/** 按依赖顺序汇总所有启用账号的待执行动作。 */
const allPlanRows = computed<PlanRow[]>(() => {
  const rows: PlanRow[] = []
  const targetQuestions = appSettings.value?.requiredQuestions ?? 300
  const windowOpen = videoWindowOpen(now.value)

  for (const account of accounts.value) {
    if (!account.enabled) {
      continue
    }

    const name = account.name || '未登录'
    const items = progressByAccount.value.get(account.id)
    const runtime = runtimeByAccount.value.get(account.id)
    const phase = runtime?.status === 'running' ? runtime.phase : ''
    const push = (key: string, text: string, status: PlanStatus): void => {
      rows.push({ key: `${account.id}-${key}`, text: `${name} · ${text}`, status })
    }

    if (!items) {
      push('idle', '等待首次运行', 'waiting')
      continue
    }

    const task = (criterion: string): AccountProgressDto['tasks'][number] | undefined =>
      items.tasks.find((item) => item.criterion === criterion)
    const video = task('Course')
    const knowledge = task('StudyKnowledge')
    const mock = task('MockExam')
    const mobile = task('MobileExam')
    const study = task('StudyTime')
    const checkIn = task('CheckIn')

    if (video && video.cur < video.max) {
      push(
        'video',
        windowOpen ? '视频学习：上报学习时长' : '视频学习：窗口外，21:00 后补跑',
        phase === 'video' ? 'active' : windowOpen ? 'pending' : 'waiting'
      )
    }

    if (knowledge && knowledge.cur < knowledge.max) {
      push('knowledge', '知识学习：阅读一篇并计分', phase === 'knowledge' ? 'active' : 'pending')
    }

    if (mock && mock.cur < mock.max) {
      push(
        'mock',
        `模拟考试：还差 ${mock.max - mock.cur} 分`,
        phase === 'exams' ? 'active' : 'pending'
      )
    }

    if (mobile && mobile.cur < mobile.max) {
      push(
        'mobile',
        `手机考试：还差 ${mobile.max - mobile.cur} 分`,
        phase === 'exams' ? 'active' : 'pending'
      )
    }

    if (study && study.cur < study.max) {
      push(
        'study',
        `练习时长：${study.cur}/${study.max}，挂机补足`,
        phase === 'exams' ? 'active' : 'pending'
      )
    }

    const answered = answeredQuestionsOf(account.id)
    if (answered < targetQuestions) {
      push(
        'questions',
        `手机练习：已答 ${answered} 题，还差 ${targetQuestions - answered} 题`,
        phase === 'exams' ? 'active' : 'pending'
      )
    }

    if (checkIn && checkIn.cur <= 0) {
      if (answered >= 50) {
        push('checkin', '签到', phase === 'checkin' ? 'active' : 'pending')
      } else {
        push('checkin', `签到被挡：已答 ${answered} 题 < 50，考试后自动重试`, 'blocked')
      }
    }
  }

  return rows
})

const planRows = computed(() => allPlanRows.value.slice(0, 6))
const planMore = computed(() => Math.max(0, allPlanRows.value.length - planRows.value.length))

/**
 * 对账汇总全部取自任务板的真实 curAccumulate / maxAccumulate，
 * 不再用首页今日积分配平，避免两边刷新时机不同导致的对不上。
 */
const boardSummary = computed(() => {
  let should = 0
  let received = 0
  let gapAccounts = 0

  for (const account of accounts.value) {
    if (!account.enabled) {
      continue
    }

    const items = progressByAccount.value.get(account.id)
    if (!items) {
      gapAccounts += 1
      continue
    }

    const total = items.tasks.reduce((sum, item) => sum + item.max, 0)
    const accumulated = items.tasks.reduce((sum, item) => sum + Math.min(item.cur, item.max), 0)
    should += total
    received += accumulated
    if (accumulated < total) {
      gapAccounts += 1
    }
  }

  return { should, received, gap: Math.max(0, should - received), gapAccounts }
})

function planPill(status: PlanStatus): string {
  if (status === 'active') {
    return 'run'
  }

  return status === 'waiting' ? 'warn' : 'idle'
}

function planLabel(status: PlanStatus): string {
  if (status === 'active') {
    return '进行中'
  }
  if (status === 'waiting') {
    return '等待'
  }

  return status === 'blocked' ? '阻塞' : '待执行'
}

const visibleLogs = computed(() =>
  logs.value.filter((entry) => logFilter.value === 'all' || entry.level === logFilter.value)
)
const warnCount = computed(() => logs.value.filter((entry) => entry.level === 'warn').length)
const errorCount = computed(() => logs.value.filter((entry) => entry.level === 'error').length)

function taskOf(accountId: string, criterion: string): AccountProgressDto['tasks'][number] | null {
  return (
    progressByAccount.value.get(accountId)?.tasks.find((task) => task.criterion === criterion) ??
    null
  )
}

function taskValue(accountId: string, criterion: string): string {
  const task = taskOf(accountId, criterion)
  return task ? `${task.cur}/${task.max}` : '—'
}

function taskClass(accountId: string, criterion: string): string {
  const task = taskOf(accountId, criterion)
  if (!task) {
    return 'v'
  }

  return task.cur >= task.max ? 'v full' : 'v gap'
}

function taskTitle(accountId: string, criterion: string): string {
  return taskOf(accountId, criterion)?.state ?? ''
}

function scoreOf(accountId: string): string {
  const points = progressByAccount.value.get(accountId)?.todayPoints
  return points === null || points === undefined ? '—' : String(points)
}

function progressTimeOf(accountId: string): string {
  const updatedAt = progressByAccount.value.get(accountId)?.updatedAt
  return updatedAt ? new Date(updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
}

function totalMaxOf(accountId: string): string {
  const tasks = progressByAccount.value.get(accountId)?.tasks ?? []
  const total = tasks.reduce((sum, task) => sum + task.max, 0)
  return total > 0 ? String(total) : '—'
}

function runtimeOf(accountId: string): AccountRuntimeDto | null {
  return runtimeByAccount.value.get(accountId) ?? null
}

function stepClass(step: RuntimeStepDto): string {
  if (step.status === 'active') {
    return 'active'
  }
  if (step.status === 'done') {
    return 'done'
  }
  if (step.status === 'failed') {
    return 'failed'
  }
  if (step.status === 'blocked') {
    return 'blocked'
  }
  if (step.status === 'skipped') {
    return 'skipped'
  }
  return 'pending'
}

function stepNode(step: RuntimeStepDto, index: number): string {
  if (step.status === 'done') {
    return '✓'
  }
  if (step.status === 'failed') {
    return '✕'
  }
  if (step.status === 'blocked') {
    return '!'
  }
  if (step.status === 'skipped') {
    return '·'
  }
  return String(index + 1)
}

function pushLog(text: string, account = ''): void {
  logs.value.push({ at: Date.now(), level: 'info', account, message: text })
  if (logs.value.length > 1000) {
    logs.value.shift()
  }
}

function formatLogTime(at: number): string {
  return new Date(at).toLocaleTimeString('zh-CN', { hour12: false })
}

/** 距底部 24px 内视为跟随最新日志。 */
function onLogScroll(): void {
  const el = logBodyEl.value
  if (!el) {
    return
  }

  logFollowTail.value = el.scrollHeight - el.scrollTop - el.clientHeight < 24
}

async function scrollLogsToBottom(): Promise<void> {
  await nextTick()
  const el = logBodyEl.value
  if (el) {
    el.scrollTop = el.scrollHeight
  }
}

watch(
  () => logs.value[logs.value.length - 1],
  () => {
    if (logFollowTail.value && !logsCollapsed.value) {
      void scrollLogsToBottom()
    }
  }
)

watch(logsCollapsed, (collapsed) => {
  if (!collapsed && logFollowTail.value) {
    void scrollLogsToBottom()
  }
})

async function refresh(): Promise<void> {
  const [listed, progressed, running] = await Promise.all([
    window.api.accounts.list(),
    window.api.accounts.progress(),
    window.api.accounts.runtime()
  ])

  if (!listed.ok) {
    message.value = listed.error.message
    return
  }

  accounts.value = listed.data
  progress.value = progressed.ok ? progressed.data : []
  runtimes.value = running.ok ? running.data : []
  if (!accounts.value.some((account) => account.id === selectedId.value)) {
    selectedId.value = accounts.value[0]?.id ?? ''
  }
}

async function refreshScheduler(): Promise<void> {
  const result = await window.api.scheduler.status()
  if (result.ok) {
    schedulerState.value = result.data
  }
}

async function toggleRun(): Promise<void> {
  const result = schedulerState.value.paused
    ? await window.api.scheduler.start()
    : await window.api.scheduler.stop()
  if (!result.ok) {
    message.value = result.error.message
    return
  }

  schedulerState.value = result.data
  if (schedulerState.value.paused) {
    message.value = '已停止：未结算的场次将在下次启动时恢复'
    pushLog('已停止运行')
  } else {
    message.value = `已开始，${enabledCount.value} 个账号将错峰启动`
    pushLog('已开始运行')
  }
}

async function openSettings(): Promise<void> {
  const result = await window.api.settings.get()
  if (!result.ok) {
    message.value = result.error.message
    return
  }

  Object.assign(settingsForm, result.data)
  settingsPane.value = 'exam'
  showSettings.value = true
  void loadPapers(settingsForm.bankId || undefined)
  if (!bankCatalog.value) {
    void loadBankCatalog()
  }
}

async function loadBankCatalog(): Promise<void> {
  if (bankLoading.value) {
    return
  }

  bankLoading.value = true
  bankError.value = ''
  try {
    const result = await window.api.settings.bankUnits()
    if (!result.ok) {
      bankError.value = result.error.message
      return
    }

    bankCatalog.value = result.data
    const unit = result.data.units[0]
    bankUnitId.value = unit?.unitId ?? ''
    if (unit) {
      await loadBankStyles(unit.unitId)
    }
  } finally {
    bankLoading.value = false
  }
}

async function loadBankStyles(unitId: string): Promise<void> {
  bankStyles.value = []
  bankYears.value = []
  bankList.value = []
  bankStyleId.value = null
  bankYear.value = ''
  if (!unitId) {
    return
  }

  const result = await window.api.settings.bankStyles(unitId)
  if (!result.ok) {
    bankError.value = result.error.message
    return
  }

  bankStyles.value = result.data
  const style = result.data[0]
  if (style) {
    bankStyleId.value = style.styleId
    await loadBankYears(unitId, style.styleId)
  }
}

function departmentOf(styleId: number | null): string {
  if (styleId === null) {
    return ''
  }

  return bankStyles.value.find((style) => style.styleId === styleId)?.departmentId ?? ''
}

async function loadBankYears(unitId: string, styleId: number): Promise<void> {
  bankYears.value = []
  bankList.value = []
  bankYear.value = ''

  const result = await window.api.settings.bankYears(unitId, styleId, departmentOf(styleId))
  if (!result.ok) {
    bankError.value = result.error.message
    return
  }

  bankYears.value = result.data
  const year = result.data[0]
  if (year) {
    bankYear.value = year.year
    await loadBankList(unitId, styleId, year.year)
  }
}

async function loadBankList(unitId: string, styleId: number, year: string): Promise<void> {
  bankList.value = []
  if (!unitId || !year) {
    return
  }

  const result = await window.api.settings.bankList(unitId, styleId, year, departmentOf(styleId))
  if (!result.ok) {
    bankError.value = result.error.message
    return
  }

  bankList.value = result.data
}

function onBankUnitChange(): void {
  void loadBankStyles(bankUnitId.value)
}

function onBankStyleChange(): void {
  if (bankStyleId.value !== null) {
    void loadBankYears(bankUnitId.value, bankStyleId.value)
  }
}

function onBankYearChange(): void {
  if (bankStyleId.value !== null) {
    void loadBankList(bankUnitId.value, bankStyleId.value, bankYear.value)
  }
}

function selectBank(bank: ExamBankDto | null): void {
  settingsForm.bankId = bank?.examTypeId ?? ''
  settingsForm.bankName = bank?.name ?? ''
  // 题库变了，旧试卷不一定还在，先清空再按新题库重读可考卷
  settingsForm.paperId = ''
  settingsForm.paperName = ''
  paperInfo.value = null
  void loadPapers(settingsForm.bankId || undefined)
}

async function loadPapers(bankId?: string): Promise<void> {
  papersLoading.value = true
  papersError.value = ''
  try {
    const result = await window.api.settings.papers(bankId)
    if (!result.ok) {
      papersError.value = result.error.message
      return
    }

    paperInfo.value = result.data
  } finally {
    papersLoading.value = false
  }
}

function selectPaper(paper: ExamPaperDto | null): void {
  settingsForm.paperId = paper?.paperId ?? ''
  settingsForm.paperName = paper?.paperName ?? ''
}

async function saveSettings(): Promise<void> {
  // 预设题库必须先确认有可考卷，否则运行时开不了考
  if (settingsForm.bankId) {
    if (!paperInfo.value) {
      await loadPapers(settingsForm.bankId)
    }

    if (papersError.value) {
      message.value = papersError.value
      return
    }

    if (!paperInfo.value || paperInfo.value.papers.length === 0) {
      message.value = '该题库没有可考卷，请换一个题库再保存'
      return
    }

    if (
      settingsForm.paperId &&
      !paperInfo.value.papers.some((paper) => paper.paperId === settingsForm.paperId)
    ) {
      settingsForm.paperId = ''
      settingsForm.paperName = ''
    }
  }

  settingsSaving.value = true
  try {
    const result = await window.api.settings.save({ ...settingsForm })
    if (!result.ok) {
      message.value = result.error.message
      return
    }

    Object.assign(settingsForm, result.data)
    appSettings.value = result.data
    showSettings.value = false
    message.value = '设置已保存，对所有账号生效'
    pushLog('设置已保存，对所有账号生效')
  } finally {
    settingsSaving.value = false
  }
}

function statusOf(account: AccountDto): { cls: string; text: string } {
  const runtime = runtimeOf(account.id)
  if (runtime?.status === 'running') {
    const stage = runtime.exam?.currentStage
    if (stage === 'opened') {
      return { cls: 'run', text: '挂机中' }
    }
    if (stage === 'submitted' || stage === 'settled') {
      return { cls: 'run', text: '结算中' }
    }
    if (runtime.phase === 'exams') {
      return { cls: 'run', text: '开考中' }
    }

    const labels: Record<string, string> = {
      login: '登录中',
      video: '视频学习',
      knowledge: '知识学习',
      checkin: '签到中'
    }
    return { cls: 'run', text: labels[runtime.phase] ?? '运行中' }
  }

  if (runtime?.status === 'failed') {
    return { cls: 'error', text: '失败' }
  }

  if (!account.enabled) {
    return { cls: 'idle', text: '已停用' }
  }

  if (runtime?.status === 'completed' || account.lastResult === '完成') {
    return { cls: 'done', text: '已完成' }
  }

  if (account.lastResult === '未完成') {
    return { cls: 'warn', text: '待补做' }
  }

  if (account.lastResult === '失败') {
    return { cls: 'error', text: '失败' }
  }

  return { cls: 'idle', text: '未运行' }
}

function selectRow(account: AccountDto): void {
  selectedId.value = account.id
  contextMenu.visible = false
}

function openMenu(event: MouseEvent, account: AccountDto): void {
  selectedId.value = account.id
  contextMenu.visible = true
  contextMenu.account = account
  contextMenu.x = Math.min(event.clientX, window.innerWidth - 140)
  contextMenu.y = Math.min(event.clientY, window.innerHeight - 130)
}

async function submitAdd(): Promise<void> {
  const idCard = form.idCard.trim()
  if (!/^\d{15}$/.test(idCard) && !/^\d{17}[\dXx]$/.test(idCard)) {
    message.value = '证件号格式不正确'
    return
  }
  if (!form.password) {
    message.value = '密码不能为空'
    return
  }

  saving.value = true
  try {
    const added = await window.api.accounts.add({ idCard, password: form.password })
    if (!added.ok) {
      message.value = added.error.message
      return
    }

    message.value = '账号已保存，正在校验登录'
    const verified = await window.api.accounts.verify(added.data.id)
    if (verified.ok && verified.data.success) {
      message.value = `${verified.data.name || '账号'} 校验通过`
      pushLog(`${verified.data.name || '账号'} 校验通过`)
    } else {
      message.value = verified.ok ? verified.data.message : verified.error.message
    }

    showAdd.value = false
    form.idCard = ''
    form.password = ''
    await refresh()
  } finally {
    saving.value = false
  }
}

async function verify(account: AccountDto): Promise<void> {
  contextMenu.visible = false
  message.value = `正在校验 ${account.idCardMasked}`
  const result = await window.api.accounts.verify(account.id)
  if (result.ok && result.data.success) {
    message.value = `${result.data.name || '账号'} 校验通过`
    pushLog(`${result.data.name || '账号'} 校验通过`)
  } else {
    message.value = result.ok ? result.data.message : result.error.message
  }
  await refresh()
}

async function toggleEnabled(account: AccountDto): Promise<void> {
  contextMenu.visible = false
  const result = await window.api.accounts.setEnabled(account.id, !account.enabled)
  if (!result.ok) {
    message.value = result.error.message
    return
  }

  message.value = result.data.enabled ? '账号已启用' : '账号已停用'
  await refresh()
}

async function removeAccount(account: AccountDto): Promise<void> {
  contextMenu.visible = false
  const labels: Record<string, string> = {
    身份证号: account.idCardMasked,
    姓名: account.name || '未登录'
  }
  if (
    !window.confirm(`确定删除该账号？\n身份证号：${labels['身份证号']}\n姓名：${labels['姓名']}`)
  ) {
    return
  }

  const result = await window.api.accounts.remove(account.id)
  if (!result.ok) {
    message.value = result.error.message
    return
  }

  message.value = '账号已删除'
  await refresh()
}

onMounted(async () => {
  await refresh()
  await refreshScheduler()
  const settingsResult = await window.api.settings.get()
  if (settingsResult.ok) {
    appSettings.value = settingsResult.data
  }
  const history = await window.api.logs.list()
  if (history.ok) {
    logs.value = history.data
    await scrollLogsToBottom()
  }
  unsubscribe = window.api.onDailyEvent((entry) => {
    logs.value.push(entry)
    if (logs.value.length > 1000) {
      logs.value.shift()
    }
    void refresh()
  })
  unsubscribeRuntime = window.api.onRuntimeEvent((state) => {
    const index = runtimes.value.findIndex((item) => item.accountId === state.accountId)
    if (index >= 0) {
      runtimes.value[index] = state
    } else {
      runtimes.value.push(state)
    }
  })
  unsubscribeScheduler = window.api.onSchedulerState((status) => {
    schedulerState.value = status
  })
  ticker = window.setInterval(() => {
    now.value = Date.now()
  }, 1000)
  window.addEventListener('click', () => {
    contextMenu.visible = false
  })
})

onBeforeUnmount(() => {
  unsubscribe?.()
  unsubscribeRuntime?.()
  unsubscribeScheduler?.()
  if (ticker !== undefined) {
    window.clearInterval(ticker)
  }
})
</script>

<template>
  <div class="app" @contextmenu.prevent>
    <main class="main">
      <section class="accounts" :class="{ 'is-empty': accounts.length === 0 }">
        <div v-if="accounts.length" class="acct-head-row">
          <div class="c-name">账号</div>
          <div class="c-id">身份证</div>
          <div class="c-status">状态</div>
          <div class="metrics">
            <div v-for="column in TASK_COLUMNS" :key="column.criterion" class="metric">
              {{ column.label }}
            </div>
          </div>
          <div class="score">今日积分</div>
        </div>

        <div class="acct-list">
          <div
            v-for="account in accounts"
            :key="account.id"
            class="acct-row"
            :class="{ active: account.id === selectedId, dead: !account.enabled }"
            @click="selectRow(account)"
            @contextmenu.prevent.stop="openMenu($event, account)"
          >
            <div class="c-name">{{ account.name || '未登录' }}</div>
            <div class="c-id">{{ account.idCardMasked }}</div>
            <span class="pill" :class="statusOf(account).cls">
              <span class="dot"></span>{{ statusOf(account).text }}
            </span>
            <div class="metrics">
              <div v-for="column in TASK_COLUMNS" :key="column.criterion" class="metric">
                <span
                  :class="taskClass(account.id, column.criterion)"
                  :title="taskTitle(account.id, column.criterion)"
                >
                  {{ taskValue(account.id, column.criterion) }}
                </span>
              </div>
            </div>
            <div class="score">
              <div class="score-num">
                <b>{{ scoreOf(account.id) }}</b>
              </div>
            </div>
          </div>
        </div>

        <button class="acct-add" type="button" @click.stop="showAdd = true">
          <span>＋</span>添加账号
        </button>

        <div v-if="accounts.length" class="plan" aria-label="本轮待执行">
          <div class="plan-head">
            本轮待执行
            <span>依赖顺序：视频学习 → 知识学习 → 考试 → 签到重试</span>
          </div>
          <div v-for="(row, index) in planRows" :key="row.key" class="plan-row">
            <span class="idx">{{ index + 1 }}</span>
            <span class="t">{{ row.text }}</span>
            <span class="pill" :class="planPill(row.status)">{{ planLabel(row.status) }}</span>
          </div>
          <div v-if="planRows.length === 0" class="plan-row">
            <span class="t">今日任务已全部完成，等待下一次调度</span>
          </div>
          <div v-if="planMore > 0" class="plan-row">
            <span class="idx">+</span>
            <span class="t">其余 {{ planMore }} 项待执行</span>
          </div>
        </div>

        <div v-if="accounts.length" class="board-sum" aria-label="对账汇总">
          <div>
            <span class="k">应得</span><b>{{ boardSummary.should || '—' }}</b>
          </div>
          <div>
            <span class="k">已到账</span><b>{{ boardSummary.received }}</b>
          </div>
          <div>
            <span class="k">缺口</span>
            <b :class="{ warn: boardSummary.gap > 0 }">{{
              boardSummary.should ? boardSummary.gap : '—'
            }}</b>
          </div>
          <div>
            <span class="k">有缺口</span><b>{{ boardSummary.gapAccounts }} 个账号</b>
          </div>
          <div class="right"><span class="k">下一轮</span><b>00:05 / 21:00</b></div>
        </div>

        <div v-if="accounts.length === 0" class="empty">
          <h3>还没有账号</h3>
          <p>添加账号后，程序会自动完成每日签到、学习与考试任务。</p>
          <button class="btn primary" type="button" @click.stop="showAdd = true">添加账号</button>
        </div>
      </section>

      <aside class="detail">
        <template v-if="selected">
          <div class="detail-head">
            <div class="who">
              <div class="name">{{ selected.name || '未登录' }}</div>
              <div class="sub">{{ selected.idCardMasked }}</div>
            </div>
            <span class="pill" :class="statusOf(selected).cls">
              <span class="dot"></span>{{ statusOf(selected).text }}
            </span>
          </div>
          <div class="detail-body">
            <template v-if="selectedRuntime">
              <p class="section-label">本场剩余挂机</p>
              <div class="countdown">
                {{ countdownText }}<small>{{ countdownHint }}</small>
              </div>
              <div class="bar"><i :style="{ width: `${barPercent}%` }"></i></div>
              <div class="bar-label">
                <span>{{ stageLine }}</span>
                <span>{{ sessionLine }}</span>
              </div>

              <div class="divider"></div>

              <p class="section-label">本次考试</p>
              <dl class="exam-kv">
                <dt>类型</dt>
                <dd>{{ examTypeText }}</dd>
                <dt>会话</dt>
                <dd>{{ selectedExam?.ksmxidMasked || '—' }}</dd>
                <dt>题库</dt>
                <dd>{{ selectedExam?.bankName || '—' }}</dd>
                <dt>今日</dt>
                <dd>{{ scoreOf(selected.id) }} / {{ totalMaxOf(selected.id) }}</dd>
                <dt>对账</dt>
                <dd :class="{ warn: reconciliationWarn }">{{ reconciliation }}</dd>
              </dl>

              <div class="divider"></div>

              <p class="section-label">阶段</p>
              <div class="steps">
                <div
                  v-for="(step, index) in selectedRuntime.steps"
                  :key="step.key"
                  class="step"
                  :class="stepClass(step)"
                  :title="step.message"
                >
                  <span class="node">{{ stepNode(step, index) }}</span>
                  <span class="t">{{ step.label }}</span>
                </div>
              </div>
              <p v-if="selectedRuntime.message" class="hint">{{ selectedRuntime.message }}</p>
            </template>
            <template v-else>
              <div class="section-label">账号信息</div>
              <div class="kv">
                <span>最后校验</span
                ><b>{{
                  selected.lastLoginAt
                    ? new Date(selected.lastLoginAt).toLocaleString('zh-CN', { hour12: false })
                    : '未校验'
                }}</b>
              </div>
              <div class="kv">
                <span>最近结果</span><b>{{ selected.lastResult || '—' }}</b>
              </div>
              <div class="kv">
                <span>平台用户 ID</span><b>{{ selected.userId || '—' }}</b>
              </div>
              <div class="kv">
                <span>进度更新</span><b>{{ progressTimeOf(selected.id) }}</b>
              </div>
              <div class="hint">今日运行时会显示倒计时、场次与阶段进度。</div>
            </template>
          </div>
        </template>
        <div v-else class="detail-empty">选择左侧账号查看详情</div>
      </aside>
    </main>

    <section class="logs" :class="{ collapsed: logsCollapsed }">
      <div class="logs-head">
        <span>运行日志</span>
        <span class="muted">
          {{ logs.length }} 条 · {{ warnCount }} 条告警<template v-if="errorCount">
            · {{ errorCount }} 条错误</template
          >
        </span>
        <div class="filters">
          <button
            class="chip"
            :class="{ active: logFilter === 'all' }"
            type="button"
            @click="logFilter = 'all'"
          >
            全部
          </button>
          <button
            class="chip"
            :class="{ active: logFilter === 'warn' }"
            type="button"
            @click="logFilter = 'warn'"
          >
            告警
          </button>
          <button
            class="chip"
            :class="{ active: logFilter === 'error' }"
            type="button"
            @click="logFilter = 'error'"
          >
            错误
          </button>
        </div>
        <button
          class="logs-chev"
          type="button"
          :aria-expanded="!logsCollapsed"
          :aria-label="logsCollapsed ? '展开日志' : '收起日志'"
          @click="logsCollapsed = !logsCollapsed"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M6 9l6 6 6-6"></path>
          </svg>
        </button>
      </div>
      <div ref="logBodyEl" class="log-body" @scroll="onLogScroll">
        <div
          v-for="(entry, index) in visibleLogs"
          :key="`${entry.at}-${index}`"
          class="log"
          :class="entry.level"
        >
          <span class="log-time">{{ formatLogTime(entry.at) }}</span>
          <span class="log-who">{{ entry.account }}</span>
          <span class="log-text">{{ entry.message }}</span>
        </div>
        <div v-if="visibleLogs.length === 0" class="log-empty">暂无日志</div>
      </div>
    </section>

    <footer class="statusbar">
      <span class="item"
        >本地账号 <b>{{ accounts.length }}</b> · 启用 <b>{{ enabledCount }}</b></span
      >
      <span class="right">
        <span class="msg">{{ message }}</span>
        <button
          class="icon-btn"
          type="button"
          title="设置"
          aria-label="设置"
          @click.stop="openSettings"
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3"></circle>
            <path
              d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
            ></path>
          </svg>
        </button>
        <button
          class="btn sm"
          :class="schedulerState.paused ? 'primary' : 'stop'"
          type="button"
          :disabled="!schedulerState.available"
          :title="schedulerState.available ? '' : '未配置平台地址'"
          @click.stop="toggleRun"
        >
          {{ schedulerState.paused ? '开始运行' : '停止运行' }}
        </button>
      </span>
    </footer>

    <div
      v-if="contextMenu.visible && contextMenu.account"
      class="menu"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      @click.stop
    >
      <button type="button" @click="verify(contextMenu.account!)">重新校验</button>
      <button type="button" @click="toggleEnabled(contextMenu.account!)">
        {{ contextMenu.account!.enabled ? '停用账号' : '启用账号' }}
      </button>
      <button class="danger" type="button" @click="removeAccount(contextMenu.account!)">
        删除账号
      </button>
    </div>

    <div v-if="showAdd" class="overlay" @click.self="showAdd = false">
      <div class="modal">
        <header class="modal-head">
          <h2>添加账号</h2>
          <button class="close" type="button" aria-label="关闭" @click="showAdd = false">✕</button>
        </header>
        <div class="modal-body">
          <label class="field">
            <span>身份证号</span>
            <input v-model="form.idCard" class="input" type="text" autocomplete="off" />
          </label>
          <label class="field">
            <span>密码</span>
            <input v-model="form.password" class="input" type="password" autocomplete="off" />
          </label>
          <div class="hint">姓名、题库、今日积分由平台返回，不手工填写。</div>
        </div>
        <footer class="modal-foot">
          <button class="btn" type="button" @click="showAdd = false">取消</button>
          <button class="btn primary" type="button" :disabled="saving" @click="submitAdd">
            {{ saving ? '校验中…' : '保存并校验' }}
          </button>
        </footer>
      </div>
    </div>

    <div v-if="showSettings" class="overlay" @click.self="showSettings = false">
      <div class="modal policy">
        <header class="modal-head">
          <div>
            <h2>设置</h2>
            <p>全局设置 · 保存后对所有账号生效</p>
          </div>
          <button class="icon-btn" type="button" aria-label="关闭" @click="showSettings = false">
            ✕
          </button>
        </header>
        <div class="policy-body">
          <nav class="policy-nav" aria-label="设置分组">
            <button
              class="pn-item"
              :class="{ active: settingsPane === 'exam' }"
              type="button"
              @click="settingsPane = 'exam'"
            >
              题库与试卷
            </button>
            <button
              class="pn-item"
              :class="{ active: settingsPane === 'plan' }"
              type="button"
              @click="settingsPane = 'plan'"
            >
              运行计划
            </button>
          </nav>
          <div class="policy-panes">
            <section v-if="settingsPane === 'exam'" class="pane">
              <p class="pane-lead">
                题库挂单位与分类下：先预设题库，再选它下面的可考卷。运行时若平台当前题库与预设不一致，会自动切换并复核。
              </p>

              <div class="pane-meta">
                <span class="k">预设题库</span>
                <b>{{
                  settingsForm.bankId ? settingsForm.bankName || settingsForm.bankId : '不切换'
                }}</b>
                <span v-if="bankCatalog" class="muted">
                  平台当前：{{ bankCatalog.currentBankName || '未选择' }}
                </span>
                <button
                  class="btn ghost sm"
                  type="button"
                  :disabled="bankLoading"
                  @click="loadBankCatalog"
                >
                  {{ bankLoading ? '读取中…' : bankCatalog ? '重新读取' : '读取题库目录' }}
                </button>
              </div>

              <template v-if="bankCatalog">
                <div class="grid-3">
                  <div class="field">
                    <label>单位</label>
                    <select v-model="bankUnitId" class="input" @change="onBankUnitChange">
                      <option
                        v-for="unit in bankCatalog.units"
                        :key="unit.unitId"
                        :value="unit.unitId"
                      >
                        {{ unit.name || unit.unitId }}
                      </option>
                    </select>
                  </div>
                  <div class="field">
                    <label>分类</label>
                    <select v-model="bankStyleId" class="input" @change="onBankStyleChange">
                      <option
                        v-for="style in bankStyles"
                        :key="style.styleId"
                        :value="style.styleId"
                      >
                        {{ style.name || style.styleId }}
                      </option>
                    </select>
                  </div>
                  <div class="field">
                    <label>年份</label>
                    <select v-model="bankYear" class="input" @change="onBankYearChange">
                      <option v-for="year in bankYears" :key="year.year" :value="year.year">
                        {{ year.name || year.year }}
                      </option>
                    </select>
                  </div>
                </div>

                <div class="pick-group">
                  <div class="pick-head">
                    <span>题库</span>
                    <span class="muted">{{ bankList.length }} 个</span>
                  </div>
                  <div class="pick-list">
                    <label class="pick">
                      <input
                        type="radio"
                        name="bank"
                        :checked="!settingsForm.bankId"
                        @change="selectBank(null)"
                      />
                      <span class="pn">不切换：沿用平台当前题库</span>
                      <span class="meta">推荐</span>
                    </label>
                    <label v-for="bank in bankList" :key="bank.examTypeId" class="pick">
                      <input
                        type="radio"
                        name="bank"
                        :checked="settingsForm.bankId === bank.examTypeId"
                        @change="selectBank(bank)"
                      />
                      <span class="pn">{{ bank.name || bank.examTypeId }}</span>
                      <span class="meta">{{ bank.questionCount }} 题</span>
                    </label>
                    <div v-if="bankError" class="pick-empty">{{ bankError }}</div>
                    <div v-else-if="bankLoading" class="pick-empty">正在读取题库目录…</div>
                    <div v-else-if="bankList.length === 0" class="pick-empty">
                      当前分类/年份下没有题库
                    </div>
                  </div>
                </div>
                <div class="hintline">
                  保存后每次运行前都会校验：与平台当前题库不一致就自动切换，切换后复核；复核失败会继续重试。
                </div>
              </template>
              <div v-else-if="bankError" class="pick-empty">{{ bankError }}</div>

              <div class="divider"></div>

              <div class="pane-meta">
                <span class="k">可考卷题库</span>
                <b>{{
                  settingsForm.bankId
                    ? settingsForm.bankName || settingsForm.bankId
                    : paperInfo?.bankName || '未读取'
                }}</b>
                <span v-if="paperInfo" class="muted">读取账号：{{ paperInfo.accountName }}</span>
                <button
                  class="btn ghost sm"
                  type="button"
                  :disabled="papersLoading"
                  @click="loadPapers(settingsForm.bankId || undefined)"
                >
                  {{ papersLoading ? '读取中…' : paperInfo ? '重新读取' : '读取可考卷' }}
                </button>
              </div>

              <div class="pick-group">
                <div class="pick-head">
                  <span>可考卷</span>
                  <span class="muted">{{
                    paperInfo ? `${paperInfo.papers.length} 份` : '未读取'
                  }}</span>
                </div>
                <div class="pick-list">
                  <label class="pick">
                    <input
                      type="radio"
                      name="paper"
                      :checked="!settingsForm.paperId"
                      @change="selectPaper(null)"
                    />
                    <span class="pn">自动：使用第一份可考卷</span>
                    <span class="meta">推荐</span>
                  </label>
                  <label v-for="paper in paperInfo?.papers ?? []" :key="paper.paperId" class="pick">
                    <input
                      type="radio"
                      name="paper"
                      :checked="settingsForm.paperId === paper.paperId"
                      @change="selectPaper(paper)"
                    />
                    <span class="pn">{{ paper.paperName }}</span>
                    <span class="meta"
                      >总分 {{ paper.totalScore }} · 及格 {{ paper.passingGrade }}</span
                    >
                  </label>
                  <div v-if="papersError" class="pick-empty">{{ papersError }}</div>
                  <div v-else-if="papersLoading" class="pick-empty">正在读取可考卷…</div>
                  <div v-else-if="paperInfo && paperInfo.papers.length === 0" class="pick-empty">
                    该题库没有可考卷，运行时会无法开考
                  </div>
                </div>
              </div>

              <div class="hintline">
                试卷列表不含题数，只有进考场后才显示；预设卷不可用时自动使用第一份。
              </div>
              <div v-if="settingsForm.paperId" class="hintline">
                当前预设：{{ settingsForm.paperName || settingsForm.paperId }}
              </div>
              <div v-else class="hintline">当前未预设，运行时使用第一份可考卷。</div>
            </section>

            <section v-else class="pane">
              <p class="pane-lead">平台要求：累计练习时长超过 2 小时得 10 分，不足得 0 分。</p>
              <div class="hintline warn">
                同账号可并行开多场（已实测：2 场同时进行，逐场交卷、逐场结算不受影响）。
              </div>

              <div class="field pane-field">
                <label>单轮最多开几场（场次越多，每场挂得越短）</label>
                <div class="seg">
                  <label v-for="option in sessionOptions" :key="option.value">
                    <input
                      v-model.number="settingsForm.maxSessions"
                      type="radio"
                      name="maxSessions"
                      :value="option.value"
                    />
                    <span class="seg-t">{{ option.title }}</span>
                    <span class="seg-s">{{ option.desc }}</span>
                  </label>
                </div>
              </div>

              <div class="grid-3">
                <div class="field">
                  <label>创建间隔</label>
                  <select v-model.number="settingsForm.createGapMinutes" class="input">
                    <option v-for="minute in gapOptions" :key="minute" :value="minute">
                      {{ minute }} 分钟
                    </option>
                  </select>
                  <div class="hintline">不一次性创建，逐场开考</div>
                </div>
                <div class="field">
                  <label>提交间隔</label>
                  <select v-model.number="settingsForm.submitGapMinutes" class="input">
                    <option v-for="minute in gapOptions" :key="minute" :value="minute">
                      {{ minute }} 分钟
                    </option>
                  </select>
                  <div class="hintline">逐场交卷，避免批量结算丢分</div>
                </div>
                <div class="field">
                  <label>结算后复核</label>
                  <select v-model.number="settingsForm.reviewGapMinutes" class="input">
                    <option v-for="minute in gapOptions" :key="minute" :value="minute">
                      {{ minute }} 分钟
                    </option>
                  </select>
                  <div class="hintline">核对流水到账再开下一场</div>
                </div>
              </div>

              <div class="grid-3">
                <div class="field">
                  <label>单轮最大轮次</label>
                  <input
                    v-model.number="settingsForm.maxRounds"
                    class="input"
                    type="number"
                    min="1"
                    max="12"
                  />
                  <div class="hintline">连续两轮无增长即停</div>
                </div>
                <div class="field">
                  <label>未到账补交次数</label>
                  <input
                    v-model.number="settingsForm.maxRepairAttempts"
                    class="input"
                    type="number"
                    min="0"
                    max="5"
                  />
                  <div class="hintline">补交后再查流水</div>
                </div>
                <div class="field">
                  <label>目标题数</label>
                  <input
                    v-model.number="settingsForm.requiredQuestions"
                    class="input"
                    type="number"
                    min="50"
                    max="1000"
                    step="10"
                  />
                  <div class="hintline">每场题数由试卷决定</div>
                </div>
              </div>

              <div class="grid-2">
                <div class="field">
                  <label>目标练习时长（分钟）</label>
                  <input
                    v-model.number="settingsForm.requiredStudyMinutes"
                    class="input"
                    type="number"
                    min="30"
                    max="600"
                    step="10"
                  />
                  <div class="hintline">平台要求超过 2 小时（120 分钟），按今日已学扣减</div>
                </div>
                <div class="field">
                  <label>无增长处理</label>
                  <label class="checkbox">
                    <input v-model="settingsForm.stopWhenNoProgress" type="checkbox" />
                    连续两轮无增长时自动停止
                  </label>
                  <div class="hintline">关闭后会一直跑到最大轮次</div>
                </div>
              </div>

              <div class="summary">
                <div class="sum-row">
                  <span>场次构成</span>
                  <b>按缺口动态排 · 最多 {{ settingsForm.maxSessions }} 场</b>
                  <span class="muted">先补积分，再凑题数/时长</span>
                </div>
                <div class="sum-row">
                  <span>累计时长</span>
                  <b>按剩余缺口补足</b>
                  <span class="ok">目标 {{ studyTargetText }}，扣除今日已学</span>
                </div>
                <div class="sum-row">
                  <span>执行方式</span>
                  <b>逐场开考 · 并行挂机 · 逐场交卷</b>
                  <span class="muted">每场核对流水</span>
                </div>
                <div class="sum-row">
                  <span>顺带得分</span>
                  <b>模拟 8 分 · 手机 16 分</b>
                  <span class="muted">多开的场次只凑时长/题数</span>
                </div>
                <div class="sum-row">
                  <span>题数</span>
                  <b>目标 {{ settingsForm.requiredQuestions }} 题</b>
                  <span class="muted">超出不计分</span>
                </div>
              </div>

              <div class="hintline warn">
                不一次性创建或提交：批量结算容易只加进度、不写积分（11-05
                模拟考试第二场即为此类）。每场结算后先核对流水再继续。
              </div>
            </section>
          </div>
        </div>
        <footer class="modal-foot policy-foot">
          <span class="note" :class="{ warn: bankWithoutPapers }">
            {{
              bankWithoutPapers
                ? '该题库没有可考卷，请先更换题库'
                : '配置完整 · 保存后对所有账号生效'
            }}
          </span>
          <div class="acts">
            <button class="btn" type="button" @click="showSettings = false">取消</button>
            <button
              class="btn primary"
              type="button"
              :disabled="settingsSaving || bankWithoutPapers"
              @click="saveSettings"
            >
              {{ settingsSaving ? '保存中…' : '保存' }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 1180px;
  min-height: 620px;
  background: var(--bg2);
}
.main {
  flex: 1;
  display: flex;
  min-height: 0;
}
.accounts {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.acct-list {
  flex: 0 1 auto;
  min-height: 0;
  overflow: auto;
}
.acct-head-row,
.acct-row {
  display: grid;
  grid-template-columns: minmax(64px, 84px) 126px 66px repeat(7, minmax(50px, 1fr)) 80px;
  column-gap: 12px;
  align-items: center;
  padding: 0 16px;
}
.acct-head-row {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 32px;
  text-align: center;
  border-bottom: 1px solid var(--rule);
  background: var(--panel);
  font-size: 10px;
  font-weight: 600;
  color: var(--faint);
  letter-spacing: 0.05em;
}
.acct-row {
  height: 58px;
  cursor: pointer;
  border-bottom: 1px solid var(--rule);
}
.acct-row:hover {
  background: #fafaf8;
}
.acct-row.active {
  background: var(--accent-row);
  box-shadow: inset 2px 0 0 var(--accent);
}
.acct-row.dead {
  opacity: 0.55;
}
.c-name {
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}
.c-id {
  text-align: center;
  font-size: 10.5px;
  color: var(--faint);
  font-family: var(--mono);
}
.c-status {
  text-align: center;
}
.metrics {
  display: contents;
}
.metric {
  text-align: center;
}
.v {
  display: block;
  font-family: var(--mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}
.v.full {
  color: var(--ink);
}
.v.gap {
  color: var(--warn);
  font-weight: 700;
}
.score {
  text-align: center;
  font-family: var(--mono);
  font-size: 12.5px;
  color: var(--muted);
}
.score-num b {
  font-weight: 600;
  color: var(--ink);
}
.pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  justify-self: center;
}
.pill .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.pill.run {
  background: var(--accent-soft);
  color: var(--accent);
}
.pill.done {
  background: var(--ok-soft);
  color: var(--ok);
}
.pill.warn {
  background: var(--warn-soft);
  color: var(--warn);
}
.pill.error {
  background: var(--danger-soft);
  color: var(--danger);
}
.pill.idle {
  background: #f1f1ee;
  color: var(--muted);
}
.v {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--muted);
}
.acct-add {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 50px;
  border: 0;
  border-top: 1px solid var(--rule);
  border-bottom: 1px solid var(--rule);
  background: var(--bg2);
  color: var(--faint);
  font-size: 12px;
}
.acct-add:hover {
  background: var(--accent-row);
  color: var(--accent);
}
.plan {
  flex: none;
  padding: 10px 20px 12px;
  margin-bottom: auto;
}
.plan-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 4px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--faint);
  letter-spacing: 0.06em;
}
.plan-head span {
  font-weight: 400;
  letter-spacing: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.plan-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 0;
  font-size: 12px;
  color: var(--muted);
}
.plan-row .idx {
  width: 17px;
  height: 17px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #f1f1ee;
  color: var(--faint);
  font-family: var(--mono);
  font-size: 9.5px;
}
.plan-row .t {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.plan-row .pill {
  flex: none;
}
.board-sum {
  flex: none;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 11px 20px;
  border-top: 1px solid var(--rule);
  background: var(--panel);
  font-size: 11.5px;
  color: var(--muted);
}
.board-sum .k {
  margin-right: 5px;
  color: var(--faint);
}
.board-sum b {
  font-family: var(--mono);
  font-weight: 600;
  color: var(--ink);
}
.board-sum b.warn {
  color: var(--warn);
}
.board-sum .right {
  margin-left: auto;
  display: flex;
  gap: 16px;
  align-items: center;
}
.empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px 20px;
  text-align: center;
}
.empty h3 {
  margin: 0;
  font-size: 15px;
}
.empty p {
  margin: 0;
  max-width: 260px;
  font-size: 12px;
  color: var(--faint);
}
.detail {
  width: 330px;
  flex: none;
  border-left: 1px solid var(--rule);
  background: var(--panel);
  display: flex;
  flex-direction: column;
}
.detail-head {
  padding: 16px 18px 14px;
  border-bottom: 1px solid var(--rule);
  display: flex;
  align-items: center;
  gap: 10px;
}
.detail-head .who {
  flex: 1;
  min-width: 0;
}
.detail-head .name {
  font-size: 14px;
  font-weight: 600;
}
.detail-head .sub {
  font-size: 10.5px;
  color: var(--faint);
  font-family: var(--mono);
}
.detail-body {
  flex: 1;
  padding: 14px 18px;
  overflow-y: auto;
}
.section-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--faint);
  letter-spacing: 0.06em;
  margin: 0 0 8px;
}
.countdown {
  font-family: var(--mono);
  font-size: 32px;
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.countdown small {
  font-size: 11px;
  font-family: var(--font);
  font-weight: 400;
  color: var(--faint);
  margin-left: 5px;
}
.bar {
  height: 5px;
  border-radius: 3px;
  background: #eaeae7;
  overflow: hidden;
  margin: 10px 0 6px;
}
.bar > i {
  display: block;
  height: 100%;
  background: var(--accent);
  border-radius: 3px;
  transition: width 0.3s ease;
}
.bar-label {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--faint);
}
.divider {
  height: 1px;
  background: var(--rule);
  margin: 13px 0;
}
.exam-kv {
  display: grid;
  grid-template-columns: 58px 1fr;
  gap: 6px 10px;
  font-size: 11.5px;
  margin: 0;
}
.exam-kv dt {
  color: var(--faint);
}
.exam-kv dd {
  margin: 0;
  font-family: var(--mono);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.exam-kv dd.warn {
  color: var(--warn);
}
.steps {
  display: flex;
  align-items: flex-start;
  gap: 2px;
  margin-top: 4px;
}
.step {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--faint);
  text-align: center;
}
.step .node {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 1.5px solid var(--rule-strong);
  display: grid;
  place-items: center;
  font-size: 9px;
  color: var(--faint);
  background: var(--bg2);
}
.step.done {
  color: var(--muted);
}
.step.done .node {
  background: var(--ok);
  border-color: var(--ok);
  color: #fff;
}
.step.active {
  color: var(--accent);
  font-weight: 600;
}
.step.active .node {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.step.failed {
  color: var(--danger);
}
.step.failed .node {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
}
.step.blocked {
  color: var(--warn);
}
.step.blocked .node {
  background: var(--warn-soft);
  border-color: var(--warn);
  color: var(--warn);
}
.step.skipped .node {
  color: var(--muted);
}
.kv {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid var(--rule);
  font-size: 12px;
  color: var(--muted);
}
.kv b {
  font-weight: 500;
  color: var(--ink);
}
.hint {
  margin-top: 12px;
  font-size: 11px;
  color: var(--faint);
}
.detail-empty {
  flex: 1;
  display: grid;
  place-items: center;
  color: var(--faint);
  font-size: 12px;
}
.logs {
  flex: none;
  height: 160px;
  border-top: 1px solid var(--rule);
  display: flex;
  flex-direction: column;
}
.logs.collapsed {
  height: 30px;
}
.logs.collapsed .log-body {
  display: none;
}
.logs-head {
  flex: none;
  height: 30px;
  padding: 0 12px 0 16px;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11px;
  color: var(--faint);
  border-bottom: 1px solid var(--rule);
}
.logs-head .muted {
  color: var(--faint);
}
.logs-head .filters {
  display: flex;
  gap: 4px;
  margin-left: 6px;
}
.chip {
  height: 20px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  font-size: 10.5px;
}
.chip:hover {
  background: rgba(0, 0, 0, 0.04);
}
.chip.active {
  background: var(--accent-soft);
  border-color: rgba(15, 108, 189, 0.18);
  color: var(--accent);
  font-weight: 600;
}
.logs-chev {
  margin-left: auto;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--muted);
  transition: transform 0.15s ease;
}
.logs-chev:hover {
  background: rgba(0, 0, 0, 0.05);
}
.logs.collapsed .logs-chev {
  transform: rotate(180deg);
}
.log-body {
  flex: 1;
  overflow: auto;
  padding: 6px 16px;
  font-family: var(--mono);
  font-size: 11px;
}
.log {
  display: flex;
  gap: 10px;
  padding: 2px 0;
}
.log-time {
  flex: none;
  color: var(--faint);
}
.log-who {
  flex: none;
  width: 64px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
  font-family: var(--font);
}
.log-text {
  color: var(--muted);
}
.log.warn .log-text {
  color: var(--warn);
}
.log.error .log-text {
  color: var(--danger);
}
.log-empty {
  color: var(--faint);
  font-family: var(--font);
}
.statusbar {
  flex: none;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 0 12px 0 20px;
  border-top: 1px solid var(--rule);
  background: var(--panel);
  font-size: 11px;
  color: var(--faint);
  white-space: nowrap;
}
.statusbar b {
  color: var(--ink);
  font-family: var(--mono);
  font-weight: 600;
}
.statusbar .right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 10px;
}
.statusbar .msg {
  max-width: 460px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.menu {
  position: fixed;
  z-index: 20;
  min-width: 130px;
  padding: 4px;
  background: var(--bg2);
  border: 1px solid var(--rule-strong);
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
}
.menu button {
  border: 0;
  background: transparent;
  text-align: left;
  padding: 7px 10px;
  border-radius: 4px;
  color: var(--ink);
}
.menu button:hover {
  background: #f5f5f3;
}
.menu button.danger {
  color: var(--danger);
}
.overlay {
  position: fixed;
  inset: 0;
  z-index: 30;
  background: rgba(20, 20, 22, 0.32);
  display: flex;
  align-items: center;
  justify-content: center;
}
.modal {
  width: 420px;
  background: var(--bg2);
  border-radius: 12px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.24);
  display: flex;
  flex-direction: column;
}
.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--rule);
}
.modal-head h2 {
  margin: 0;
  font-size: 15px;
}
.modal-head .close {
  border: 0;
  background: transparent;
  color: var(--faint);
  font-size: 14px;
}
.modal-body {
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}
.input {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--radius-sm);
  background: var(--bg2);
  outline: none;
}
.input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px 20px;
  border-top: 1px solid var(--rule);
}
.btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--rule-strong);
  background: var(--bg2);
  color: var(--ink);
  font-weight: 500;
}
.btn:hover {
  background: #f5f5f3;
}
.btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}
.btn.primary:hover {
  background: #0c5c9f;
}
.btn:disabled {
  opacity: 0.6;
  pointer-events: none;
}
.btn.sm {
  height: 24px;
  padding: 0 10px;
  font-size: 11px;
  border-radius: 5px;
}
.btn.stop {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
}
.btn.stop:hover {
  background: #a82840;
}
.btn.ghost {
  border-color: transparent;
  background: transparent;
  color: var(--muted);
}
.btn.ghost:hover {
  background: rgba(0, 0, 0, 0.04);
  color: var(--ink);
}
.icon-btn {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted);
}
.icon-btn:hover {
  background: rgba(0, 0, 0, 0.06);
  color: var(--ink);
}
.modal.policy {
  width: min(820px, calc(100vw - 48px));
  height: 560px;
  max-height: 86vh;
}
.modal.policy .modal-head p {
  margin: 3px 0 0;
  font-size: 11px;
  color: var(--faint);
}
.modal.policy .modal-head .icon-btn {
  font-size: 13px;
}
.policy-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 168px 1fr;
  border-top: 1px solid var(--rule);
}
.policy-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px 10px;
  border-right: 1px solid var(--rule);
  background: var(--panel);
  overflow-y: auto;
}
.pn-item {
  text-align: left;
  padding: 8px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
}
.pn-item:hover {
  background: rgba(0, 0, 0, 0.04);
  color: var(--ink);
}
.pn-item.active {
  background: var(--bg2);
  color: var(--ink);
  font-weight: 600;
  box-shadow: inset 2px 0 0 var(--accent);
}
.policy-panes {
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px;
}
.pane-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  margin-bottom: 12px;
  border: 1px solid var(--rule);
  border-radius: 6px;
  background: var(--panel);
  font-size: 11.5px;
  color: var(--ink);
}
.pane-meta .k {
  color: var(--faint);
}
.pane-meta b {
  font-weight: 600;
}
.pane-meta .muted {
  color: var(--faint);
  font-size: 11px;
}
.pane-meta .btn {
  margin-left: auto;
}
.pick-group {
  margin-top: 12px;
}
.pick-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 11px;
  color: var(--faint);
}
.pick-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pick {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--rule);
  border-radius: 6px;
  background: var(--bg2);
  font-size: 12px;
  cursor: pointer;
}
.pick:hover {
  background: #fafaf8;
}
.pick:has(input:checked) {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.pick input {
  flex: none;
  accent-color: var(--accent);
}
.pick .pn {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pick .meta {
  flex: none;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--muted);
}
.pick-empty {
  padding: 14px 12px;
  border: 1px dashed var(--rule-strong);
  border-radius: 6px;
  font-size: 11.5px;
  color: var(--faint);
  text-align: center;
}
.pane-lead {
  margin: 0 0 10px;
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--faint);
}
.hintline {
  margin-top: 4px;
  font-size: 11px;
  color: var(--faint);
  line-height: 1.6;
}
.hintline.warn {
  margin-top: 8px;
  color: var(--warn);
}
.pane-field {
  margin-top: 14px;
}
.field > label {
  display: block;
  font-size: 11px;
  color: var(--faint);
  margin-bottom: 5px;
}
.grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-top: 12px;
}
.grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 12px;
}
.checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  font-size: 11.5px;
  color: var(--muted);
  cursor: pointer;
}
.checkbox input {
  accent-color: var(--accent);
}
.seg {
  display: flex;
  gap: 8px;
}
.seg label {
  flex: 1;
  display: grid;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--radius-sm);
  background: var(--bg2);
  cursor: pointer;
}
.seg label:has(input:checked) {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.seg input {
  display: none;
}
.seg-t {
  font-size: 12.5px;
  font-weight: 600;
}
.seg-s {
  font-size: 10.5px;
  color: var(--muted);
}
.summary {
  margin-top: 14px;
  border: 1px solid var(--rule);
  border-radius: 8px;
  overflow: hidden;
}
.sum-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--rule);
  font-size: 11.5px;
}
.sum-row:last-child {
  border-bottom: none;
}
.sum-row > span:first-child {
  width: 64px;
  flex: none;
  color: var(--faint);
}
.sum-row b {
  font-family: var(--mono);
  font-weight: 600;
  color: var(--ink);
}
.sum-row .muted {
  margin-left: auto;
  font-size: 11px;
  color: var(--faint);
}
.sum-row .ok {
  margin-left: auto;
  font-size: 11px;
  color: var(--ok);
}
.policy-foot {
  justify-content: space-between;
}
.policy-foot .note {
  font-size: 11px;
  color: var(--ok);
}
.policy-foot .note.warn {
  color: var(--warn);
}
.policy-foot .acts {
  display: flex;
  gap: 8px;
}
</style>
