<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type {
  BankCatalogDto,
  ExamBankDto,
  ExamPaperDto,
  ExamSettingsDto,
  ExamStyleDto,
  ExamYearDto,
  PaperPresetInfoDto
} from '../../../shared/ipc'

const props = defineProps<{ open: boolean }>()

const emit = defineEmits<{
  close: []
  saved: [settings: ExamSettingsDto]
  notify: [message: string]
}>()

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

/** 选了题库但该题库没有可考卷：禁止保存，避免运行时开不了考。 */
const bankWithoutPapers = computed(
  () => !!settingsForm.bankId && !!paperInfo.value && paperInfo.value.papers.length === 0
)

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
  settingsPane.value = 'exam'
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
      emit('notify', papersError.value)
      return
    }

    if (!paperInfo.value || paperInfo.value.papers.length === 0) {
      emit('notify', '该题库没有可考卷，请换一个题库再保存')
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
                    <option v-for="style in bankStyles" :key="style.styleId" :value="style.styleId">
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
            bankWithoutPapers ? '该题库没有可考卷，请先更换题库' : '配置完整 · 保存后对所有账号生效'
          }}
        </span>
        <div class="acts">
          <button class="btn" type="button" @click="emit('close')">取消</button>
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
</template>
