<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type {
  AccountDto,
  AccountProgressDto,
  AccountRuntimeDto,
  DailyLogDto,
  ExamSettingsDto,
  LicenseStatusInfoDto,
  PlatformStatusInfoDto,
  RuntimeStepDto,
  SchedulerStatusDto
} from '../../shared/ipc'
import type {
  AccountRow,
  BoardSummary,
  DetailView,
  PlanRow,
  PlanStatus,
  TaskColumn
} from './view-types'
import AccountList from './components/AccountList.vue'
import RunDetail from './components/RunDetail.vue'
import RunLogs from './components/RunLogs.vue'
import StatusBar from './components/StatusBar.vue'
import AddAccountModal from './components/AddAccountModal.vue'
import SettingsModal from './components/SettingsModal.vue'

/** 列表任务列，顺序与原型一致。 */
const TASK_COLUMNS: readonly TaskColumn[] = [
  { criterion: 'CheckIn', label: '签到' },
  { criterion: 'StudyKnowledge', label: '知识学习' },
  { criterion: 'MockExam', label: '模拟考试' },
  { criterion: 'MobileExam', label: '手机考试' },
  { criterion: 'Course', label: '视频学习' },
  { criterion: 'StudyTime', label: '练习时长' },
  { criterion: 'MobileExercises', label: '手机练习' }
]

const accounts = ref<AccountDto[]>([])
const progress = ref<AccountProgressDto[]>([])
const runtimes = ref<AccountRuntimeDto[]>([])
const appSettings = ref<ExamSettingsDto | null>(null)
const now = ref(Date.now())
const selectedId = ref('')
const showLogs = ref(false)
const logs = ref<DailyLogDto[]>([])
const message = ref('')
const showAdd = ref(false)
const showSettings = ref(false)
const saving = ref(false)
const schedulerState = ref<SchedulerStatusDto>({ available: false, running: false, paused: true })
const licenseState = ref<LicenseStatusInfoDto | null>(null)
const platformState = ref<PlatformStatusInfoDto | null>(null)
const contextMenu = reactive({
  visible: false,
  x: 0,
  y: 0,
  account: null as AccountDto | null
})

let unsubscribe: (() => void) | undefined
let unsubscribeRuntime: (() => void) | undefined
let unsubscribeScheduler: (() => void) | undefined
let unsubscribeLicense: (() => void) | undefined
let unsubscribePlatform: (() => void) | undefined
let ticker: number | undefined

const selected = computed(
  () => accounts.value.find((account) => account.id === selectedId.value) ?? null
)
const enabledCount = computed(() => accounts.value.filter((account) => account.enabled).length)

/** 顶栏日期：用 Intl 生成，避免硬编码格式。 */
const todayLabel = computed(() => {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short'
  }).formatToParts(new Date())
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')} 年 ${get('month')} 月 ${get('day')} 日 · ${get('weekday')}`
})

/** 今日已完成账号数。 */
const completedCount = computed(
  () => accountRows.value.filter((row) => row.status.cls === 'done').length
)

/** 选中账号的任务单元，供详情页 7 项任务使用。 */
const selectedTasks = computed(
  () => accountRows.value.find((row) => row.account.id === selectedId.value)?.tasks ?? []
)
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
const boardSummary = computed<BoardSummary>(() => {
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

/** 列表视图模型：账号 + 状态/任务格/积分。 */
const accountRows = computed<AccountRow[]>(() =>
  accounts.value.map((account) => ({
    account,
    status: statusOf(account),
    score: scoreOf(account.id),
    tasks: TASK_COLUMNS.map((column) => ({
      criterion: column.criterion,
      value: taskValue(account.id, column.criterion),
      cls: taskClass(account.id, column.criterion),
      title: taskTitle(account.id, column.criterion)
    }))
  }))
)

/** 右侧详情视图模型。 */
const detailView = computed<DetailView | null>(() => {
  const account = selected.value
  if (!account) {
    return null
  }

  const runtime = selectedRuntime.value
  const exam = selectedExam.value
  const base = {
    name: account.name || '未登录',
    idCardMasked: account.idCardMasked,
    status: statusOf(account)
  }

  if (runtime) {
    return {
      ...base,
      hasRuntime: true,
      countdownText: countdownText.value,
      countdownHint: countdownHint.value,
      barPercent: barPercent.value,
      stageLine: stageLine.value,
      sessionLine: sessionLine.value,
      examTypeText: examTypeText.value,
      ksmxidMasked: exam?.ksmxidMasked || '—',
      bankName: exam?.bankName || '—',
      scoreToday: scoreOf(account.id),
      totalMax: totalMaxOf(account.id),
      reconciliation: reconciliation.value,
      reconciliationWarn: reconciliationWarn.value,
      steps: runtime.steps.map((step, index) => ({
        key: step.key,
        label: step.label,
        node: stepNode(step, index),
        cls: stepClass(step),
        title: step.message
      })),
      runtimeMessage: runtime.message,
      lastLoginText: '',
      lastResult: '',
      userId: '',
      progressTime: ''
    }
  }

  return {
    ...base,
    hasRuntime: false,
    countdownText: '',
    countdownHint: '',
    barPercent: 0,
    stageLine: '',
    sessionLine: '',
    examTypeText: '',
    ksmxidMasked: '',
    bankName: '',
    scoreToday: '',
    totalMax: '',
    reconciliation: '',
    reconciliationWarn: false,
    steps: [],
    runtimeMessage: '',
    lastLoginText: account.lastLoginAt
      ? new Date(account.lastLoginAt).toLocaleString('zh-CN', { hour12: false })
      : '未校验',
    lastResult: account.lastResult || '—',
    userId: account.userId || '—',
    progressTime: progressTimeOf(account.id)
  }
})

function pushLog(text: string, account = ''): void {
  logs.value.push({ at: Date.now(), level: 'info', account, message: text })
  if (logs.value.length > 1000) {
    logs.value.shift()
  }
}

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
  await refreshLicense()
  await refreshPlatform()
}

async function refreshPlatform(): Promise<void> {
  const result = await window.api.platform.status()
  if (result.ok) {
    platformState.value = result.data
  }
}

async function refreshLicense(): Promise<void> {
  const result = await window.api.license.status()
  if (result.ok) {
    licenseState.value = result.data
  }
}

async function toggleRun(): Promise<void> {
  // 未配置平台地址时，引导到设置
  if (!schedulerState.value.available) {
    message.value = '请先在设置中填写平台地址'
    showSettings.value = true
    return
  }

  if (schedulerState.value.paused) {
    // 开始前门禁：题库、可考试卷、阅读预设必须已设置
    const settingsResult = await window.api.settings.get()
    if (!settingsResult.ok) {
      message.value = settingsResult.error.message
      return
    }
    const preset = settingsResult.data
    if (!preset.bankId || !preset.paperId || !preset.readingArticleId) {
      message.value = '请先在设置中完成题库、可考试卷和阅读预设'
      showSettings.value = true
      return
    }
    if (enabledCount.value === 0) {
      message.value = '请先添加并启用账号'
      return
    }
  }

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

function openSettings(): void {
  showSettings.value = true
}

function onSettingsSaved(settings: ExamSettingsDto): void {
  appSettings.value = settings
  message.value = '设置已保存，对所有账号生效'
  pushLog('设置已保存，对所有账号生效')
  showSettings.value = false
  // 平台地址可能刚被填写，刷新可用状态
  void refreshScheduler()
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

function selectAccount(accountId: string): void {
  selectedId.value = accountId
  contextMenu.visible = false
}

function openMenu(event: MouseEvent, account: AccountDto): void {
  selectedId.value = account.id
  contextMenu.visible = true
  contextMenu.account = account
  contextMenu.x = Math.min(event.clientX, window.innerWidth - 140)
  contextMenu.y = Math.min(event.clientY, window.innerHeight - 130)
}

async function submitAdd(payload: { idCard: string; password: string }): Promise<void> {
  const idCard = payload.idCard.trim()
  if (!/^\d{15}$/.test(idCard) && !/^\d{17}[\dXx]$/.test(idCard)) {
    message.value = '证件号格式不正确'
    return
  }
  if (!payload.password) {
    message.value = '密码不能为空'
    return
  }

  saving.value = true
  try {
    const added = await window.api.accounts.add({ idCard, password: payload.password })
    if (!added.ok) {
      // 平台登录探测失败时主进程不会落库，直接提示原因。
      message.value = added.error.message
      return
    }

    const name = added.data.name || '账号'
    message.value = `${name} 校验通过，账号已保存`
    pushLog(`${name} 校验通过，账号已保存`)
    showAdd.value = false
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
  }
  unsubscribeLicense = window.api.onLicenseState((status) => {
    licenseState.value = status
  })
  unsubscribePlatform = window.api.onPlatformState((status) => {
    platformState.value = status
  })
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
  unsubscribeLicense?.()
  unsubscribePlatform?.()
  if (ticker !== undefined) {
    window.clearInterval(ticker)
  }
})
</script>

<template>
  <div class="app" @contextmenu.prevent>
    <header class="topbar">
      <div class="brand"><span class="brand-mark" aria-hidden="true">P</span>PrimeLearn</div>
      <div class="today">
        <span class="today-date">{{ todayLabel }}</span>
        <span class="today-summary">
          今天 <b>{{ completedCount }}</b> / {{ accountRows.length }} 个账号已完成
        </span>
      </div>
      <div class="topbar-right">
        <button class="icon-btn" type="button" title="设置" aria-label="设置" @click="openSettings">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3"></circle>
            <path
              d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
            ></path>
          </svg>
        </button>
      </div>
    </header>

    <main class="main">
      <AccountList
        :rows="accountRows"
        :selected-id="selectedId"
        :plan-rows="planRows"
        :plan-more="planMore"
        :board-summary="boardSummary"
        :task-columns="TASK_COLUMNS"
        @select="selectAccount"
        @menu="openMenu"
        @add="showAdd = true"
      />
      <RunDetail
        :view="detailView"
        :tasks="selectedTasks"
        :columns="TASK_COLUMNS"
        :logs="logs"
        :board-summary="boardSummary"
        @open-logs="showLogs = true"
      />
    </main>

    <StatusBar
      :account-count="accounts.length"
      :enabled-count="enabledCount"
      :message="message"
      :scheduler-state="schedulerState"
      :license-state="licenseState"
      :platform-state="platformState"
      @open-settings="openSettings"
      @toggle-run="toggleRun"
    />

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

    <AddAccountModal v-if="showAdd" :saving="saving" @close="showAdd = false" @submit="submitAdd" />

    <div v-if="showLogs" class="overlay" @click.self="showLogs = false">
      <div class="modal" style="width: min(920px, 92vw); height: min(640px, 80vh)">
        <div class="modal-head">
          <h2>运行日志</h2>
          <button class="close" type="button" aria-label="关闭日志" @click="showLogs = false">
            ✕
          </button>
        </div>
        <div class="modal-body" style="padding: 0">
          <RunLogs :logs="logs" />
        </div>
      </div>
    </div>

    <SettingsModal
      :open="showSettings"
      @close="showSettings = false"
      @saved="onSettingsSaved"
      @notify="(text) => (message = text)"
    />
  </div>
</template>
