<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type {
  BankCatalogDto,
  ExamBankDto,
  ExamPaperDto,
  ExamSettingsDto,
  ExamStyleDto,
  ExamYearDto,
  KnowledgeArticleDto,
  KnowledgeCategoryDto,
  PaperPresetInfoDto
} from '../../../shared/ipc'

const props = defineProps<{ open: boolean }>()

const emit = defineEmits<{
  close: []
  saved: [settings: ExamSettingsDto]
  notify: [message: string]
}>()

const settingsForm = reactive<ExamSettingsDto>({
  baseUrl: '',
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
  paperName: '',
  readingCategoryId: '',
  readingCategoryName: '',
  readingSubCategoryId: '',
  readingSubCategoryName: '',
  readingArticleId: '',
  readingArticleTitle: '',
  readingFallback: true,
  notifyOnFailure: true,
  logRetentionDays: 14
})
const settingsPane = ref<'platform' | 'exam' | 'reading' | 'plan' | 'log'>('platform')
const settingsSaving = ref(false)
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
const readingCategories = ref<KnowledgeCategoryDto[]>([])
const readingChildrenList = ref<KnowledgeCategoryDto[]>([])
const readingArticlesList = ref<KnowledgeArticleDto[]>([])
const readingLoading = ref(false)
const readingError = ref('')
const readingAccountName = ref('')
const logActionMessage = ref('')
const connectionTesting = ref(false)
const connectionResult = ref<{ ok: boolean; message: string } | null>(null)
/** 是否存在启用账号；没有则题库/阅读预设不可配置。 */
const hasEnabledAccount = ref(false)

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

/** 保存前校验：只要求平台地址合法；预设完整性由「开始运行」把关。 */
const validationMessage = computed(() => {
  if (!settingsForm.baseUrl.trim()) {
    return '请填写平台地址'
  }
  if (!/^https?:\/\/[^\s]+$/i.test(settingsForm.baseUrl.trim())) {
    return '平台地址必须以 http:// 或 https:// 开头'
  }
  if (!settingsForm.bankId) {
    return '可先保存；开始运行前需设置题库'
  }
  if (!settingsForm.paperId) {
    return '可先保存；开始运行前需选择可考试卷'
  }
  if (!settingsForm.readingArticleId) {
    return '可先保存；开始运行前需设置阅读文章'
  }
  return '配置完整 · 保存后对所有账号生效'
})
/** 只有平台地址缺失/非法时才禁止保存。 */
const hasValidationError = computed(
  () => !settingsForm.baseUrl.trim() || !/^https?:\/\/[^\s]+$/i.test(settingsForm.baseUrl.trim())
)

/** 阅读预设：当前选中的文章与分类路径（用于预览）。 */
const selectedReadingArticle = computed(
  () =>
    readingArticlesList.value.find(
      (article) => article.knowledgeSubjectId === settingsForm.readingArticleId
    ) ?? null
)
const readingPath = computed(() => {
  const parts = [settingsForm.readingCategoryName, settingsForm.readingSubCategoryName].filter(
    (part) => !!part
  )
  return parts.length > 0 ? parts.join(' / ') : '未选择'
})

// 组件常驻，靠 open 控制显隐：题库目录在两次打开之间保留缓存，避免重复登录。
watch(
  () => props.open,
  (open) => {
    if (open) {
      void loadSettings()
    }
  }
)

async function loadSettings(): Promise<void> {
  const result = await window.api.settings.get()
  if (!result.ok) {
    emit('notify', result.error.message)
    emit('close')
    return
  }

  Object.assign(settingsForm, result.data)
  // 没配平台地址时优先引导到平台设置
  settingsPane.value = result.data.baseUrl ? 'exam' : 'platform'

  // 预设数据依赖账号接口；没有启用账号时禁止配置
  const accountsResult = await window.api.accounts.list()
  hasEnabledAccount.value =
    accountsResult.ok && accountsResult.data.some((account) => account.enabled)
  if (!hasEnabledAccount.value) {
    paperInfo.value = null
    bankCatalog.value = null
    bankError.value = ''
    readingCategories.value = []
    return
  }

  // 只有已选题库才读取该题库的可考试卷；未选题库不读取当前题库
  if (settingsForm.bankId) {
    void loadPapers(settingsForm.bankId)
  } else {
    paperInfo.value = null
  }
  if (!bankCatalog.value) {
    void loadBankCatalog()
  }
}

async function loadBankCatalog(): Promise<void> {
  if (bankLoading.value || !hasEnabledAccount.value) {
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

/** 题库选择弹窗状态。 */
const bankPicker = reactive<{
  open: boolean
  kind: 'unit' | 'style' | 'year' | 'bank'
  title: string
  query: string
}>({ open: false, kind: 'unit', title: '', query: '' })

function bankMatches(text: string): boolean {
  return text.toLowerCase().includes(bankPicker.query.trim().toLowerCase())
}

const filteredBankUnits = computed(() =>
  (bankCatalog.value?.units ?? []).filter((item) => bankMatches(item.name || item.unitId))
)
const filteredBankStyles = computed(() =>
  bankStyles.value.filter((item) => bankMatches(item.name || String(item.styleId)))
)
const filteredBankYears = computed(() =>
  bankYears.value.filter((item) => bankMatches(item.name || item.year))
)
const filteredBankOptions = computed(() =>
  bankList.value.filter((item) => bankMatches(item.name || item.examTypeId))
)
const bankPickerEmpty = computed(() => {
  if (bankPicker.kind === 'unit') return filteredBankUnits.value.length === 0
  if (bankPicker.kind === 'style') return filteredBankStyles.value.length === 0
  if (bankPicker.kind === 'year') return filteredBankYears.value.length === 0
  return filteredBankOptions.value.length === 0
})

const selectedUnitName = computed(
  () =>
    bankCatalog.value?.units.find((item) => item.unitId === bankUnitId.value)?.name ??
    bankUnitId.value
)
const selectedStyleName = computed(
  () =>
    bankStyles.value.find((item) => item.styleId === bankStyleId.value)?.name ??
    (bankStyleId.value === null ? '' : String(bankStyleId.value))
)
const selectedYearName = computed(() => bankYear.value)
const selectedBankOption = computed(
  () => bankList.value.find((item) => item.examTypeId === settingsForm.bankId) ?? null
)
const bankStage = computed(() => {
  if (settingsForm.bankId) return 4
  if (bankYear.value) return 3
  if (bankStyleId.value !== null) return 2
  if (bankUnitId.value) return 1
  return 0
})
const bankAlignment = computed(() => {
  if (!settingsForm.bankId) return { text: '未设置', cls: 'idle' }
  if (settingsForm.bankId === (bankCatalog.value?.currentBankId ?? '')) {
    return { text: '已对齐', cls: 'done' }
  }
  return { text: '执行前切换', cls: 'warn' }
})

async function openBankPicker(kind: 'unit' | 'style' | 'year' | 'bank'): Promise<void> {
  if (!hasEnabledAccount.value) {
    return
  }
  if (kind === 'unit' && !bankCatalog.value) {
    await loadBankCatalog()
    if (!bankCatalog.value) {
      return
    }
  }
  if (kind === 'style' && bankStyles.value.length === 0) return
  if (kind === 'year' && bankYears.value.length === 0) return
  if (kind === 'bank' && bankList.value.length === 0) return

  bankPicker.kind = kind
  bankPicker.query = ''
  bankPicker.title =
    kind === 'unit'
      ? '选择单位'
      : kind === 'style'
        ? '选择分类'
        : kind === 'year'
          ? '选择年份'
          : '选择题库'
  bankPicker.open = true
}

function clearBankPreset(): void {
  settingsForm.bankId = ''
  settingsForm.bankName = ''
  settingsForm.paperId = ''
  settingsForm.paperName = ''
  paperInfo.value = null
}

async function pickBankUnit(item: { unitId: string; name: string }): Promise<void> {
  bankUnitId.value = item.unitId
  bankStyleId.value = null
  bankYear.value = ''
  bankStyles.value = []
  bankYears.value = []
  bankList.value = []
  clearBankPreset()
  bankPicker.open = false
  await loadBankStyles(item.unitId)
  await wait(180)
  if (bankStyles.value.length > 0) {
    await openBankPicker('style')
  }
}

async function pickBankStyle(item: { styleId: number; name: string }): Promise<void> {
  bankStyleId.value = item.styleId
  bankYear.value = ''
  bankYears.value = []
  bankList.value = []
  clearBankPreset()
  bankPicker.open = false
  await loadBankYears(bankUnitId.value, item.styleId)
  await wait(180)
  if (bankYears.value.length > 0) {
    await openBankPicker('year')
  }
}

async function pickBankYear(item: { year: string; name: string }): Promise<void> {
  bankYear.value = item.year
  bankList.value = []
  clearBankPreset()
  bankPicker.open = false
  if (bankStyleId.value !== null) {
    await loadBankList(bankUnitId.value, bankStyleId.value, item.year)
  }
  await wait(180)
  if (bankList.value.length > 0) {
    await openBankPicker('bank')
  }
}

function pickBankOption(item: ExamBankDto): void {
  selectBank(item)
  bankPicker.open = false
}

function selectBank(bank: ExamBankDto | null): void {
  settingsForm.bankId = bank?.examTypeId ?? ''
  settingsForm.bankName = bank?.name ?? ''
  // 题库变了，旧试卷不再适用，先清空；有选题库才读取该题库的可考试卷
  settingsForm.paperId = ''
  settingsForm.paperName = ''
  paperInfo.value = null
  if (settingsForm.bankId) {
    void loadPapers(settingsForm.bankId)
  }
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

function openReadingPane(): void {
  settingsPane.value = 'reading'
  if (hasEnabledAccount.value && readingCategories.value.length === 0) {
    void loadReadingCategories()
  }
}

async function loadReadingCategories(): Promise<void> {
  if (readingLoading.value || !hasEnabledAccount.value) {
    return
  }

  readingLoading.value = true
  readingError.value = ''
  try {
    const result = await window.api.settings.readingCategories()
    if (!result.ok) {
      readingError.value = result.error.message
      return
    }

    readingCategories.value = result.data.categories
    readingAccountName.value = result.data.accountName

    if (!settingsForm.readingCategoryId) {
      return
    }

    const category = result.data.categories.find(
      (item) => item.knowledgeTypeId === settingsForm.readingCategoryId
    )
    if (!category) {
      settingsForm.readingCategoryId = ''
      settingsForm.readingCategoryName = ''
      settingsForm.readingSubCategoryId = ''
      settingsForm.readingSubCategoryName = ''
      settingsForm.readingArticleId = ''
      settingsForm.readingArticleTitle = ''
      return
    }

    settingsForm.readingCategoryName = category.name
    if (settingsForm.readingSubCategoryId) {
      const childrenResult = await window.api.settings.readingChildren(
        category.knowledgeTypeId,
        category.departmentId
      )
      readingChildrenList.value = childrenResult.ok ? childrenResult.data : []
    }
    await loadReadingArticles()
  } finally {
    readingLoading.value = false
  }
}

/** 阅读预设选择弹窗状态。 */
const readingPicker = reactive<{
  open: boolean
  kind: 'category' | 'child' | 'article'
  title: string
  query: string
}>({ open: false, kind: 'category', title: '', query: '' })

function matchesQuery(text: string): boolean {
  return text.toLowerCase().includes(readingPicker.query.trim().toLowerCase())
}

const filteredReadingCategories = computed(() =>
  readingCategories.value.filter((item) => matchesQuery(item.name || item.knowledgeTypeId))
)
const filteredReadingChildren = computed(() =>
  readingChildrenList.value.filter((item) => matchesQuery(item.name || item.knowledgeTypeId))
)
const filteredReadingArticles = computed(() =>
  readingArticlesList.value.filter((item) => matchesQuery(item.title || item.knowledgeSubjectId))
)
const pickerEmpty = computed(() => {
  if (readingPicker.kind === 'category') {
    return filteredReadingCategories.value.length === 0
  }
  if (readingPicker.kind === 'child') {
    return filteredReadingChildren.value.length === 0
  }
  return filteredReadingArticles.value.length === 0
})

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function openReadingPicker(kind: 'category' | 'child' | 'article'): Promise<void> {
  if (!hasEnabledAccount.value) {
    return
  }
  if (kind === 'category') {
    if (readingCategories.value.length === 0) {
      await loadReadingCategories()
    }
    if (readingCategories.value.length === 0) {
      return
    }
  }
  if (kind === 'child' && readingChildrenList.value.length === 0) {
    return
  }
  if (kind === 'article' && readingArticlesList.value.length === 0) {
    await loadReadingArticles()
    if (readingArticlesList.value.length === 0) {
      return
    }
  }

  readingPicker.kind = kind
  readingPicker.query = ''
  readingPicker.title =
    kind === 'category' ? '选择分类' : kind === 'child' ? '选择子分类' : '选择文章'
  readingPicker.open = true
}

async function pickReadingCategory(item: KnowledgeCategoryDto): Promise<void> {
  settingsForm.readingCategoryId = item.knowledgeTypeId
  settingsForm.readingCategoryName = item.name
  settingsForm.readingSubCategoryId = ''
  settingsForm.readingSubCategoryName = ''
  settingsForm.readingArticleId = ''
  settingsForm.readingArticleTitle = ''
  readingChildrenList.value = []
  readingArticlesList.value = []
  readingPicker.open = false

  const result = await window.api.settings.readingChildren(item.knowledgeTypeId, item.departmentId)
  readingChildrenList.value = result.ok ? result.data : []
  await wait(180)
  if (readingChildrenList.value.length > 0) {
    await openReadingPicker('child')
  } else {
    await openReadingPicker('article')
  }
}

async function pickReadingChild(item: KnowledgeCategoryDto): Promise<void> {
  settingsForm.readingSubCategoryId = item.knowledgeTypeId
  settingsForm.readingSubCategoryName = item.name
  settingsForm.readingArticleId = ''
  settingsForm.readingArticleTitle = ''
  readingPicker.open = false
  await loadReadingArticles()
  await wait(180)
  await openReadingPicker('article')
}

function pickReadingArticle(item: KnowledgeArticleDto): void {
  settingsForm.readingArticleId = item.knowledgeSubjectId
  settingsForm.readingArticleTitle = item.title
  readingPicker.open = false
}

async function loadReadingArticles(): Promise<void> {
  const categoryId = settingsForm.readingSubCategoryId || settingsForm.readingCategoryId
  readingArticlesList.value = []
  if (!categoryId) {
    return
  }

  const result = await window.api.settings.readingArticles(categoryId)
  if (!result.ok) {
    readingError.value = result.error.message
    return
  }

  readingArticlesList.value = result.data.articles
  const chosen = result.data.articles.find(
    (article) => article.knowledgeSubjectId === settingsForm.readingArticleId
  )
  if (chosen) {
    settingsForm.readingArticleTitle = chosen.title
  } else if (settingsForm.readingArticleId) {
    settingsForm.readingArticleId = ''
    settingsForm.readingArticleTitle = ''
  }
}

async function testConnection(): Promise<void> {
  const target = settingsForm.baseUrl.trim()
  if (!target) {
    connectionResult.value = { ok: false, message: '请先填写平台地址' }
    return
  }
  if (!/^https?:\/\/[^\s]+$/i.test(target)) {
    connectionResult.value = { ok: false, message: '地址必须以 http:// 或 https:// 开头' }
    return
  }

  connectionTesting.value = true
  connectionResult.value = null
  try {
    const result = await window.api.settings.testConnection(target)
    if (!result.ok) {
      connectionResult.value = { ok: false, message: result.error.message }
      return
    }

    connectionResult.value = {
      ok: result.data.ok,
      message: result.data.ok
        ? `连接成功${result.data.userName ? `（${result.data.userName}）` : ''}`
        : result.data.message
    }
  } finally {
    connectionTesting.value = false
  }
}

async function sendTestNotification(): Promise<void> {
  const result = await window.api.settings.testNotification()
  logActionMessage.value = result.ok ? '测试通知已发送' : result.error.message
}

async function openLogDirAction(): Promise<void> {
  const result = await window.api.settings.openLogDir()
  logActionMessage.value = result.ok ? '已打开日志目录' : result.error.message
}

async function saveSettings(): Promise<void> {
  if (!settingsForm.baseUrl.trim()) {
    emit('notify', '请填写平台地址')
    return
  }
  if (!/^https?:\/\/[^\s]+$/i.test(settingsForm.baseUrl.trim())) {
    emit('notify', '平台地址必须以 http:// 或 https:// 开头')
    return
  }

  settingsSaving.value = true
  try {
    const result = await window.api.settings.save({ ...settingsForm })
    if (!result.ok) {
      emit('notify', result.error.message)
      return
    }

    Object.assign(settingsForm, result.data)
    emit('saved', result.data)
  } finally {
    settingsSaving.value = false
  }
}
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <div class="modal policy">
      <header class="modal-head">
        <div>
          <h2>设置</h2>
          <p>全局设置 · 保存后对所有账号生效</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭" @click="emit('close')">✕</button>
      </header>
      <div class="policy-body">
        <nav class="policy-nav" aria-label="设置分组">
          <button
            class="pn-item"
            :class="{ active: settingsPane === 'platform' }"
            type="button"
            @click="settingsPane = 'platform'"
          >
            平台连接
          </button>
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
            :class="{ active: settingsPane === 'reading' }"
            type="button"
            @click="openReadingPane"
          >
            阅读预设
          </button>
          <button
            class="pn-item"
            :class="{ active: settingsPane === 'plan' }"
            type="button"
            @click="settingsPane = 'plan'"
          >
            运行计划
          </button>
          <button
            class="pn-item"
            :class="{ active: settingsPane === 'log' }"
            type="button"
            @click="settingsPane = 'log'"
          >
            通知与日志
          </button>
        </nav>
        <div class="policy-panes">
          <section v-if="settingsPane === 'platform'" class="pane">
            <p class="pane-lead">
              填写考试平台地址（含端口），例如
              <code>http://192.168.1.10:100</code>。保存后用于登录、任务执行与题库读取。
            </p>

            <div class="field">
              <label>平台地址</label>
              <input
                v-model="settingsForm.baseUrl"
                class="input"
                type="text"
                placeholder="http://host:port"
                spellcheck="false"
              />
              <div class="hintline">必须以 http:// 或 https:// 开头；结尾斜杠会自动去掉。</div>
            </div>

            <div class="grid-2">
              <button
                class="btn"
                type="button"
                :disabled="connectionTesting"
                @click="testConnection"
              >
                {{ connectionTesting ? '测试中…' : '测试连接' }}
              </button>
            </div>
            <div v-if="connectionResult" class="hintline" :class="{ warn: !connectionResult.ok }">
              {{ connectionResult.message }}
            </div>
            <div class="hintline">测试连接会用第一个启用账号登录一次，不执行任何任务。</div>
          </section>

          <section v-else-if="settingsPane === 'exam'" class="pane">
            <p class="pane-lead">
              按「单位 → 分类 → 年份 →
              题库」选择执行题库，再从该题库下选择一份可考试卷。运行时若平台当前题库与预设不一致，会自动切换并复核。
            </p>

            <div v-if="!hasEnabledAccount" class="pick-empty">
              请先添加并启用账号后再配置题库与可考试卷。
            </div>

            <template v-else>
              <div class="preset-card">
                <div class="preset-head">
                  <span class="k">当前题库预设</span>
                  <span class="pill" :class="bankAlignment.cls">{{ bankAlignment.text }}</span>
                </div>
                <div class="preset-title">{{ settingsForm.bankName || '还没有设置题库预设' }}</div>
                <div class="preset-sub">当前题库：{{ bankCatalog?.currentBankName || '未知' }}</div>
              </div>

              <div v-if="bankCatalog" class="pane-meta">
                <span class="k">读取账号</span>
                <b>{{ bankCatalog.accountName || '—' }}</b>
                <span class="muted">平台当前：{{ bankCatalog.currentBankName || '未选择' }}</span>
              </div>

              <div class="stepbar">
                <template v-for="(label, index) in ['单位', '分类', '年份', '题库']" :key="label">
                  <div class="step-node">
                    <span
                      class="step-dot"
                      :class="{ done: bankStage > index, active: bankStage === index }"
                    >
                      {{ bankStage > index ? '✓' : index + 1 }}
                    </span>
                    <span class="step-label" :class="{ done: bankStage > index }">{{ label }}</span>
                  </div>
                  <span
                    v-if="index < 3"
                    class="step-line"
                    :class="{ done: bankStage > index + 1 }"
                  ></span>
                </template>
              </div>

              <p class="section-label">选择题库</p>

              <button class="selector-row" type="button" @click="openBankPicker('unit')">
                <span class="sel-label">单位</span>
                <span class="sel-value" :class="{ placeholder: !bankUnitId }">{{
                  bankUnitId ? selectedUnitName : '选择单位'
                }}</span>
                <span class="sel-arrow">›</span>
              </button>

              <button
                v-if="bankUnitId"
                class="selector-row"
                type="button"
                @click="openBankPicker('style')"
              >
                <span class="sel-label">分类</span>
                <span class="sel-value" :class="{ placeholder: bankStyleId === null }">{{
                  bankStyleId !== null ? selectedStyleName : '选择分类'
                }}</span>
                <span class="sel-arrow">›</span>
              </button>

              <button
                v-if="bankStyleId !== null"
                class="selector-row"
                type="button"
                @click="openBankPicker('year')"
              >
                <span class="sel-label">年份</span>
                <span class="sel-value" :class="{ placeholder: !bankYear }">{{
                  bankYear || '选择年份'
                }}</span>
                <span class="sel-arrow">›</span>
              </button>

              <button
                v-if="bankYear"
                class="selector-row"
                type="button"
                @click="openBankPicker('bank')"
              >
                <span class="sel-label">题库</span>
                <span class="sel-value" :class="{ placeholder: !settingsForm.bankId }">{{
                  settingsForm.bankName || '选择题库'
                }}</span>
                <span class="sel-arrow">›</span>
              </button>

              <div v-if="bankError" class="pick-empty">{{ bankError }}</div>
              <div v-else-if="bankLoading" class="hintline">正在读取题库目录…</div>

              <template v-if="settingsForm.bankId">
                <p class="section-label">题库详情</p>
                <div class="preset-card">
                  <div class="preset-head">
                    <b>{{ settingsForm.bankName }}</b>
                    <span class="pill idle">
                      {{
                        selectedBankOption
                          ? `${selectedBankOption.questionCount} 题 · ${selectedBankOption.stateName || '—'}`
                          : '已选择'
                      }}
                    </span>
                  </div>
                  <div class="preset-sub">
                    {{
                      [
                        selectedUnitName,
                        selectedStyleName,
                        selectedYearName ? `${selectedYearName} 年` : ''
                      ]
                        .filter(Boolean)
                        .join(' / ') || '—'
                    }}
                  </div>
                  <div v-if="selectedBankOption" class="hintline">
                    总 {{ selectedBankOption.questionCount }} 题 · 单选
                    {{ selectedBankOption.singleCount }} · 多选
                    {{ selectedBankOption.multipleCount }} · 判断
                    {{ selectedBankOption.judgeCount }}
                  </div>

                  <p class="section-label">可考试卷</p>
                  <div class="pick-list">
                    <label
                      v-for="paper in paperInfo?.papers ?? []"
                      :key="paper.paperId"
                      class="pick"
                    >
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
                    <div v-else-if="papersLoading" class="pick-empty">正在读取可考试卷…</div>
                    <div v-else-if="paperInfo && paperInfo.papers.length === 0" class="pick-empty">
                      该题库没有可考试卷，运行时会无法开考
                    </div>
                    <div v-else-if="!paperInfo" class="pick-empty">尚未读取可考试卷</div>
                  </div>
                </div>

                <div v-if="paperInfo && paperInfo.papers.length > 1" class="hintline">
                  共 {{ paperInfo.papers.length }} 份，请选择一份。
                </div>
                <div v-else-if="settingsForm.paperId" class="hintline">
                  当前预设：{{ settingsForm.paperName || settingsForm.paperId }}
                </div>
                <div v-else class="hintline warn">请选择一份可考试卷。</div>
              </template>
              <div v-else class="hintline">请依次选择单位、分类、年份和题库。</div>
            </template>
          </section>

          <section v-else-if="settingsPane === 'plan'" class="pane">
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

          <section v-else-if="settingsPane === 'reading'" class="pane">
            <p class="pane-lead">
              按「分类 → 子分类 →
              文章」选择每天阅读的文章；文章为必选。选完一级分类会自动进入下一步。
            </p>

            <div v-if="!hasEnabledAccount" class="pick-empty">
              请先添加并启用账号后再配置阅读预设。
            </div>

            <template v-else>
              <div class="preset-card">
                <div class="preset-head">
                  <span class="k">当前阅读预设</span>
                  <span class="pill" :class="settingsForm.readingArticleId ? 'done' : 'idle'">
                    {{ settingsForm.readingArticleId ? '已设置' : '未设置' }}
                  </span>
                </div>
                <div class="preset-title">
                  {{
                    selectedReadingArticle?.title ||
                    settingsForm.readingArticleTitle ||
                    '还没有设置阅读文章'
                  }}
                </div>
                <div class="preset-sub">{{ readingPath }}</div>
              </div>

              <div class="pane-meta">
                <span class="k">读取账号</span>
                <b>{{ readingAccountName || '—' }}</b>
              </div>

              <p class="section-label">选择文章</p>

              <button class="selector-row" type="button" @click="openReadingPicker('category')">
                <span class="sel-label">分类</span>
                <span class="sel-value" :class="{ placeholder: !settingsForm.readingCategoryId }">
                  {{ settingsForm.readingCategoryName || '选择分类' }}
                </span>
                <span class="sel-arrow">›</span>
              </button>

              <button
                v-if="readingChildrenList.length > 0"
                class="selector-row"
                type="button"
                @click="openReadingPicker('child')"
              >
                <span class="sel-label">子分类</span>
                <span
                  class="sel-value"
                  :class="{ placeholder: !settingsForm.readingSubCategoryId }"
                >
                  {{ settingsForm.readingSubCategoryName || '选择子分类' }}
                </span>
                <span class="sel-arrow">›</span>
              </button>

              <button
                v-if="settingsForm.readingCategoryId"
                class="selector-row"
                type="button"
                @click="openReadingPicker('article')"
              >
                <span class="sel-label">文章</span>
                <span class="sel-value" :class="{ placeholder: !settingsForm.readingArticleId }">
                  {{ settingsForm.readingArticleTitle || '选择文章' }}
                </span>
                <span class="sel-arrow">›</span>
              </button>

              <label class="checkbox">
                <input v-model="settingsForm.readingFallback" type="checkbox" />
                预设文章失效时，自动改读首篇可用文章
              </label>

              <p class="section-label">文章预览</p>
              <div class="summary">
                <div class="sum-row">
                  <span>标题</span>
                  <b>{{
                    selectedReadingArticle?.title || settingsForm.readingArticleTitle || '未选择'
                  }}</b>
                </div>
                <div class="sum-row">
                  <span>分类路径</span>
                  <b>{{ readingPath }}</b>
                </div>
                <div class="sum-row">
                  <span>类型</span>
                  <b>{{
                    selectedReadingArticle
                      ? selectedReadingArticle.style === 0
                        ? '普通文章'
                        : 'PDF 文档'
                      : '未选择'
                  }}</b>
                </div>
                <div class="sum-row">
                  <span>可读状态</span>
                  <b>{{ selectedReadingArticle ? '可读' : '未选择' }}</b>
                </div>
              </div>

              <div v-if="readingError" class="pick-empty">{{ readingError }}</div>
            </template>
          </section>

          <section v-else-if="settingsPane === 'log'" class="pane">
            <p class="pane-lead">
              运行日志按天保存；账号失败时可发送系统通知，不打断其余账号运行。
            </p>

            <label class="checkbox">
              <input v-model="settingsForm.notifyOnFailure" type="checkbox" />
              账号失败时发送系统通知
            </label>

            <div class="field pane-field">
              <label>运行日志保留天数</label>
              <input
                v-model.number="settingsForm.logRetentionDays"
                class="input"
                type="number"
                min="1"
                max="90"
              />
              <div class="hintline">超过保留天数的日志文件会自动清理（1–90 天）。</div>
            </div>

            <div class="hintline">请求/响应报文会脱敏后单独留档，保留 7 天。</div>

            <div class="grid-2">
              <button class="btn" type="button" @click="sendTestNotification">发送测试通知</button>
              <button class="btn" type="button" @click="openLogDirAction">打开日志目录</button>
            </div>
            <div v-if="logActionMessage" class="hintline">{{ logActionMessage }}</div>
          </section>
        </div>
      </div>
      <footer class="modal-foot policy-foot">
        <span class="note" :class="{ warn: hasValidationError }">{{ validationMessage }}</span>
        <div class="acts">
          <button class="btn" type="button" @click="emit('close')">取消</button>
          <button
            class="btn primary"
            type="button"
            :disabled="settingsSaving || hasValidationError"
            @click="saveSettings"
          >
            {{ settingsSaving ? '保存中…' : '保存' }}
          </button>
        </div>
      </footer>
    </div>

    <div v-if="readingPicker.open" class="picker-overlay" @click.self="readingPicker.open = false">
      <div class="picker-modal">
        <div class="picker-head">
          <b>{{ readingPicker.title }}</b>
          <button
            class="icon-btn"
            type="button"
            aria-label="关闭"
            @click="readingPicker.open = false"
          >
            ✕
          </button>
        </div>
        <input v-model="readingPicker.query" class="input" placeholder="搜索" />
        <div class="picker-list">
          <template v-if="readingPicker.kind === 'category'">
            <button
              v-for="item in filteredReadingCategories"
              :key="item.knowledgeTypeId"
              class="picker-item"
              type="button"
              @click="pickReadingCategory(item)"
            >
              <span class="pn">{{ item.name || item.knowledgeTypeId }}</span>
            </button>
          </template>
          <template v-else-if="readingPicker.kind === 'child'">
            <button
              v-for="item in filteredReadingChildren"
              :key="item.knowledgeTypeId"
              class="picker-item"
              type="button"
              @click="pickReadingChild(item)"
            >
              <span class="pn">{{ item.name || item.knowledgeTypeId }}</span>
            </button>
          </template>
          <template v-else>
            <button
              v-for="item in filteredReadingArticles"
              :key="item.knowledgeSubjectId"
              class="picker-item"
              type="button"
              @click="pickReadingArticle(item)"
            >
              <span class="pn">{{ item.title || item.knowledgeSubjectId }}</span>
              <span v-if="item.style !== 0" class="meta">PDF 文档</span>
            </button>
          </template>
          <div v-if="pickerEmpty" class="pick-empty">无匹配项</div>
        </div>
      </div>
    </div>

    <div v-if="bankPicker.open" class="picker-overlay" @click.self="bankPicker.open = false">
      <div class="picker-modal">
        <div class="picker-head">
          <b>{{ bankPicker.title }}</b>
          <button class="icon-btn" type="button" aria-label="关闭" @click="bankPicker.open = false">
            ✕
          </button>
        </div>
        <input v-model="bankPicker.query" class="input" placeholder="搜索" />
        <div class="picker-list">
          <template v-if="bankPicker.kind === 'unit'">
            <button
              v-for="item in filteredBankUnits"
              :key="item.unitId"
              class="picker-item"
              type="button"
              @click="pickBankUnit(item)"
            >
              <span class="pn">{{ item.name || item.unitId }}</span>
            </button>
          </template>
          <template v-else-if="bankPicker.kind === 'style'">
            <button
              v-for="item in filteredBankStyles"
              :key="item.styleId"
              class="picker-item"
              type="button"
              @click="pickBankStyle(item)"
            >
              <span class="pn">{{ item.name || item.styleId }}</span>
            </button>
          </template>
          <template v-else-if="bankPicker.kind === 'year'">
            <button
              v-for="item in filteredBankYears"
              :key="item.year"
              class="picker-item"
              type="button"
              @click="pickBankYear(item)"
            >
              <span class="pn">{{ item.name || item.year }}</span>
            </button>
          </template>
          <template v-else>
            <button
              v-for="item in filteredBankOptions"
              :key="item.examTypeId"
              class="picker-item"
              type="button"
              @click="pickBankOption(item)"
            >
              <span class="pn">{{ item.name || item.examTypeId }}</span>
              <span class="meta">{{ item.questionCount }} 题</span>
            </button>
          </template>
          <div v-if="bankPickerEmpty" class="pick-empty">无匹配项</div>
        </div>
      </div>
    </div>
  </div>
</template>
