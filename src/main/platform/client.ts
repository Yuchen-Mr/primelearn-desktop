import { esdt } from './esdt'
import {
  parseCurrentExamBank,
  parseExamBanks,
  parseExamStyles,
  parseExamUnits,
  parseExamYears
} from './bank-parsers'
import {
  buildExamAnswer,
  parseAccumulateRecords,
  parseAchievements,
  parseCreatedKsmxid,
  parseExamPage,
  parseExamSubmit,
  parsePapers,
  parseSettlement
} from './exam-parsers'
import { PlatformHttp, PlatformRequestError } from './http'
import { createMobileSettlementPayload } from './mobile-settlement'
import type { WriteGate } from './write-gate'
import type { ExamBankDto, ExamStyleDto, ExamUnitDto, ExamYearDto } from '../../shared/ipc'
import {
  parseCheckIn,
  parseCoursewareCategories,
  parseCoursewareDetails,
  parseCoursewareList,
  parseFirstIndex,
  parseKnowledgeArticles,
  parseKnowledgeCategories,
  parseLogin,
  parseOperation,
  parseSignInInfo,
  parseStudyTimeStat,
  parseTaskBoard
} from './parsers'
import type {
  AccumulateRecord,
  Courseware,
  CoursewareCategory,
  CoursewareDetail,
  ExamAchievement,
  ExamPageInfo,
  ExamPaper,
  ExamRunResult,
  ExamSettlementResult,
  FirstIndexInfo,
  KnowledgeArticle,
  KnowledgeCategory,
  LoginResult,
  SignInInfo,
  StudyTimeStat,
  TaskBoard,
  TaskOutcome
} from './types'

export interface PlatformCredentials {
  baseUrl: string
  idCard: string
  password: string
  /** 写操作闸门；多账号并行时串行化写请求。 */
  gate?: WriteGate
}

const MAX_CATEGORIES_TO_SCAN = 5
const MAX_COURSEWARE_TO_SCAN = 10
const VIDEO_STUDY_SECONDS = 300
const MAX_CREATE_EXAM_ATTEMPTS = 3

/** 每次读取任务板后的快照；供界面展示进度。 */
export interface TaskBoardSnapshot {
  board: TaskBoard
  todayPoints: number | null
}

/** 平台规定的视频学习时段：21:00–08:00（网页弹窗：因系统带宽不足，早 8 点至 21 点不开放）。 */
export function isVideoWindowOpen(date = new Date()): boolean {
  const hour = date.getHours()
  return hour >= 21 || hour < 8
}

/**
 * 是否按平台时段拦截视频学习。
 * 默认开启；如需临时放开（仅测试用）设 PRIMELEARN_VIDEO_WINDOW_STRICT=0。
 */
export function isVideoWindowEnforced(): boolean {
  return process.env.PRIMELEARN_VIDEO_WINDOW_STRICT !== '0'
}

/** 视频被平台时段规则挡住时的统一文案（不含任务名前缀）。 */
export const VIDEO_WINDOW_SKIP_MESSAGE =
  '本次未执行因平台规则限制（因系统带宽不足，早 8 点至 21 点不开放），将在开放时段自动补做'

/** 当前是否应跳过视频：仅当开启严格模式且不在建议时段。 */
export function shouldSkipVideoByWindow(date = new Date()): boolean {
  return isVideoWindowEnforced() && !isVideoWindowOpen(date)
}

function formatDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** 本周一至周日，平台学习时长排行要求的日期范围。 */
function currentWeekRange(): { begin: string; end: string } {
  const now = new Date()
  const weekday = (now.getDay() + 6) % 7
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - weekday)
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)
  return { begin: formatDate(monday), end: formatDate(sunday) }
}

/** 平台协议最小闭环：登录、任务板、签到、知识、视频。 */
export interface UnfinishedExam {
  examDetailId: string
  paperId: string
  examType: string
  mark: number
  startTime: string
  endTime: string
}

export class PlatformClient {
  private readonly http: PlatformHttp
  private readonly idCard: string
  private readonly password: string
  private readonly gate?: WriteGate
  private loginResult: LoginResult | null = null
  private firstIndex: FirstIndexInfo | null = null
  private boardObserver: ((snapshot: TaskBoardSnapshot) => void) | null = null

  constructor(credentials: PlatformCredentials) {
    this.http = new PlatformHttp(credentials.baseUrl)
    this.idCard = credentials.idCard
    this.password = credentials.password
    this.gate = credentials.gate
  }

  /** 平台写操作统一走闸门，避免多账号并发写。 */
  private write<T>(task: () => Promise<T>): Promise<T> {
    return this.gate ? this.gate.run(task) : task()
  }

  /** 注册任务板快照回调；用于把最新进度落盘给界面。 */
  setBoardObserver(observer: (snapshot: TaskBoardSnapshot) => void): void {
    this.boardObserver = observer
  }

  /** 登录并读取首页信息。 */
  async login(): Promise<{ login: LoginResult; firstIndex: FirstIndexInfo }> {
    await this.http.get('/Home/GetValidateCode', { ajax: false })

    const body = await this.http.postForm('/PersonWap/GetPersonInfo', {
      idcard: this.encrypt(this.idCard),
      pwd: this.encrypt(this.password),
      yzm: 'auto',
      openid: '',
      style: '0',
      auto: 'true'
    })

    const login = parseLogin(body)
    const firstBody = await this.http.postForm('/PersonWap/FirstIndexOne', {
      pid: login.userId
    })
    const firstIndex = parseFirstIndex(firstBody)

    this.loginResult = login
    this.firstIndex = firstIndex
    return { login, firstIndex }
  }

  /** 当前题库名称；登录信息未读取时为空串。 */
  getBankName(): string {
    return this.firstIndex?.bankName ?? ''
  }

  /** 当前题库 GUID；登录信息未读取时为空串。 */
  getExamTypeId(): string {
    return this.firstIndex?.examTypeId ?? ''
  }

  /** 读取今日任务板。 */
  async getTaskBoard(): Promise<TaskBoard> {
    const userId = this.requireUserId()
    const body = await this.http.get(
      `/AccumulateManger/S_Accumulate/GetPersonTodayAccumulateOne?pid=${this.encryptedParam(userId)}`
    )
    const board = parseTaskBoard(body)

    try {
      this.boardObserver?.({ board, todayPoints: this.firstIndex?.todayPoints ?? null })
    } catch (error) {
      console.warn('[进度] 保存任务板快照失败', error)
    }

    return board
  }

  /** 重新读取首页信息；用于刷新今日积分。 */
  async refreshFirstIndex(): Promise<FirstIndexInfo> {
    const userId = this.requireUserId()
    const body = await this.http.postForm('/PersonWap/FirstIndexOne', { pid: userId })
    const firstIndex = parseFirstIndex(body)
    this.firstIndex = firstIndex
    return firstIndex
  }

  /** 读取签到页信息。 */
  async getSignInInfo(): Promise<SignInInfo> {
    const userId = this.requireUserId()
    const body = await this.http.get(
      `/ArchiveManger/D_PersonAccumulate/GetSignInInfoOne?pid=${this.encryptedParam(userId)}`
    )
    return parseSignInInfo(body)
  }

  /** 签到；直接调平台接口，题数不足等限制由平台判定。 */
  async checkIn(board?: TaskBoard): Promise<TaskOutcome> {
    const userId = this.requireUserId()
    const currentBoard = board ?? (await this.getTaskBoard())
    const checkInItem = currentBoard.items.find((item) => item.criterion === 'CheckIn')
    if (checkInItem && checkInItem.curAccumulate > 0) {
      return { task: '签到', status: 'skipped', message: '今日已签到' }
    }

    const info = await this.getSignInInfo()
    if (info.isSignedIn) {
      return { task: '签到', status: 'skipped', message: '今日已签到' }
    }

    const body = await this.write(() =>
      this.http.get(
        `/ArchiveManger/D_PersonAccumulate/CheckInOne?pid=${this.encryptedParam(userId)}`
      )
    )
    const result = parseCheckIn(body)

    if (result.success) {
      return { task: '签到', status: 'completed', message: result.message || '签到成功' }
    }

    const blockedByQuestions = /练习|题数|题后/.test(result.message)
    return {
      task: '签到',
      status: blockedByQuestions ? 'blocked' : 'failed',
      message: result.message || '签到失败'
    }
  }

  /** 读取阅读一级分类（设置页与知识学习共用）。 */
  async getKnowledgeTopCategories(): Promise<KnowledgeCategory[]> {
    return parseKnowledgeCategories(
      await this.http.get('/LearnManger/L_KnowledgeType/GetAllTypeOne')
    )
  }

  /**
   * 知识学习：优先阅读预设文章；预设失效且允许回退时，再扫描首篇可用文章。
   */
  async studyKnowledge(preset?: {
    articleId?: string
    articleTitle?: string
    fallback?: boolean
  }): Promise<TaskOutcome> {
    if (preset?.articleId) {
      const direct = await this.readKnowledgeArticle(
        preset.articleId,
        preset.articleTitle || preset.articleId
      )
      if (direct.status === 'completed') {
        return direct
      }
      if (!preset.fallback) {
        return {
          task: '知识学习',
          status: 'failed',
          message: `预设文章不可用：${direct.message}`
        }
      }
    }

    // 未指定预设，或预设失效且允许回退：扫描首篇可用文章
    const topCategories = await this.getKnowledgeTopCategories()
    for (const category of topCategories.slice(0, MAX_CATEGORIES_TO_SCAN)) {
      const children = await this.getKnowledgeChildren(category)
      const candidates = children.length > 0 ? children : [category]

      for (const candidate of candidates) {
        const articles = await this.getKnowledgeArticles(candidate)
        const article = articles[0]
        if (!article) {
          continue
        }

        return this.readKnowledgeArticle(
          article.knowledgeSubjectId,
          article.title || article.knowledgeSubjectId
        )
      }
    }

    return { task: '知识学习', status: 'failed', message: '未找到可用文章' }
  }

  /** 完成指定文章的阅读。 */
  private async readKnowledgeArticle(zsid: string, title: string): Promise<TaskOutcome> {
    const userId = this.requireUserId()
    const result = parseOperation(
      await this.write(() =>
        this.http.get(
          `/ArchiveManger/D_PersonAccumulate/StudyKnowledgeOne?pid=${this.encryptedParam(userId)}&zsid=${this.encryptedParam(zsid)}`
        )
      )
    )

    if (result.success) {
      return { task: '知识学习', status: 'completed', message: `已阅读《${title}》` }
    }

    return { task: '知识学习', status: 'failed', message: result.message || '完成阅读失败' }
  }

  /** 视频学习：窗口内读取分类/课件/章节并上报时长。 */
  async studyVideo(): Promise<TaskOutcome> {
    if (shouldSkipVideoByWindow()) {
      return {
        task: '视频学习',
        status: 'skipped',
        message: VIDEO_WINDOW_SKIP_MESSAGE
      }
    }

    const userId = this.requireUserId()
    const examTypeId = this.firstIndex?.examTypeId ?? ''
    if (!examTypeId) {
      return {
        task: '视频学习',
        status: 'failed',
        message: '未读取到当前题库 ID，无法上报视频学习'
      }
    }

    const topCategories = parseCoursewareCategories(
      await this.http.get(
        `/LearnManger/L_CoursewareType/GetAllTypeOne?pid=${this.encryptedParam(userId)}`
      )
    )

    for (const category of topCategories.slice(0, MAX_CATEGORIES_TO_SCAN)) {
      const children = await this.getCoursewareChildren(category)
      const candidates = children.length > 0 ? children : [category]

      for (const candidate of candidates) {
        const items = await this.getCoursewareList(candidate)
        if (items.length === 0) {
          continue
        }

        const target = await this.findPlayableDetail(items)
        if (!target) {
          continue
        }

        const seconds = Math.min(VIDEO_STUDY_SECONDS, Math.max(target.detail.videoTime, 1))
        const result = parseOperation(
          await this.write(() =>
            this.http.postForm('/ArchiveManger/D_PersonStuday/SetCourseStudyTimeOne', {
              CoursewareDetailId: target.detail.id,
              pid: userId,
              studytime: String(seconds),
              examtypeid: examTypeId,
              CourseAccumulate: '1',
              CourseOneMaxAccumulate: '300',
              CourseMaxAccumulate: '1',
              CourseAccumulateId: 'spxxid',
              Position: '0'
            })
          )
        )

        if (result.success) {
          return {
            task: '视频学习',
            status: 'completed',
            message: `已上报 ${seconds} 秒：${target.detail.name || target.detail.id}`
          }
        }

        return {
          task: '视频学习',
          status: 'failed',
          message: result.message || '视频学习上报失败'
        }
      }
    }

    return { task: '视频学习', status: 'failed', message: '未找到可播放的视频章节' }
  }

  async getKnowledgeChildren(category: KnowledgeCategory): Promise<KnowledgeCategory[]> {
    const body = await this.http.get(
      `/LearnManger/L_KnowledgeType/GetAllChildTypeOne?pid=${this.encryptedParam(category.knowledgeTypeId)}&did=${this.encryptedParam(category.departmentId)}`
    )
    return parseKnowledgeCategories(body)
  }

  async getKnowledgeArticles(category: KnowledgeCategory): Promise<KnowledgeArticle[]> {
    const userId = this.requireUserId()
    const rows = 100
    const all: KnowledgeArticle[] = []
    const seen = new Set<string>()

    for (let page = 1; page <= 20; page += 1) {
      const body = await this.http.get(
        `/LearnManger/L_KnowledgeSubject/GetStudyOne?typeid=${encodeURIComponent(category.knowledgeTypeId)}&pid=${encodeURIComponent(userId)}&page=${page}&rows=${rows}`
      )
      const list = parseKnowledgeArticles(body)
      let added = 0
      for (const article of list) {
        if (!seen.has(article.knowledgeSubjectId)) {
          seen.add(article.knowledgeSubjectId)
          all.push(article)
          added += 1
        }
      }
      // 空页或没有新增（平台忽略分页参数）时停止
      if (list.length === 0 || (page > 1 && added === 0)) {
        break
      }
    }

    return all
  }

  /** 读取文章接口原始响应（只读，联调取证用）。 */
  async fetchKnowledgeArticlesRaw(
    category: KnowledgeCategory,
    page = 1,
    rows = 20
  ): Promise<string> {
    const userId = this.requireUserId()
    return this.http.get(
      `/LearnManger/L_KnowledgeSubject/GetStudyOne?typeid=${encodeURIComponent(category.knowledgeTypeId)}&pid=${encodeURIComponent(userId)}&page=${page}&rows=${rows}`
    )
  }

  async getCoursewareTopCategories(): Promise<CoursewareCategory[]> {
    const userId = this.requireUserId()
    return parseCoursewareCategories(
      await this.http.get(
        `/LearnManger/L_CoursewareType/GetAllTypeOne?pid=${this.encryptedParam(userId)}`
      )
    )
  }

  async fetchMainCoursewareHtml(): Promise<string> {
    const userId = this.requireUserId()
    return this.http.postForm('/PersonWap/MainCourseware', { pid: userId, style: '-1' })
  }

  async getCoursewareChildren(category: CoursewareCategory): Promise<CoursewareCategory[]> {
    const body = await this.http.get(
      `/LearnManger/L_CoursewareType/GetAllChildTypeOne?pid=${this.encryptedParam(category.id)}&did=${this.encryptedParam(category.parentId)}`
    )
    return parseCoursewareCategories(body)
  }

  async getCoursewareList(category: CoursewareCategory): Promise<Courseware[]> {
    const userId = this.requireUserId()
    const body = await this.http.postForm('/LearnOnline/Courseware/GetCoursewareOne', {
      pid: this.encrypt(userId),
      typeid: this.encrypt(category.id),
      cname: this.encrypt(''),
      style: String(category.style),
      page: '1',
      rows: '20'
    })
    return parseCoursewareList(body)
  }

  /** 读取课件章节原始响应（只读，联调取证用）。 */
  async fetchCoursewareDetailRaw(item: Courseware): Promise<string> {
    return this.http.get(
      `/LearnOnline/Courseware/GetCoursewareDetailOne?id=${this.encryptedParam(item.id)}`
    )
  }

  async getCoursewareDetails(item: Courseware): Promise<CoursewareDetail[]> {
    return parseCoursewareDetails(await this.fetchCoursewareDetailRaw(item))
  }

  private async findPlayableDetail(
    items: Courseware[]
  ): Promise<{ courseware: Courseware; detail: CoursewareDetail } | null> {
    let fallback: { courseware: Courseware; detail: CoursewareDetail } | null = null

    for (const item of items.slice(0, MAX_COURSEWARE_TO_SCAN)) {
      const details = parseCoursewareDetails(
        await this.http.get(
          `/LearnOnline/Courseware/GetCoursewareDetailOne?id=${this.encryptedParam(item.id)}`
        )
      )
      const playable = details.find((detail) => detail.fileStyle === 0 || detail.fileStyle === 1)
      if (!playable) {
        continue
      }

      if (playable.videoTime >= VIDEO_STUDY_SECONDS) {
        return { courseware: item, detail: playable }
      }

      fallback ??= { courseware: item, detail: playable }
    }

    return fallback
  }

  /** 查询可开考试卷；不传题库 ID 时用平台当前题库。 */
  async getPapers(examTypeId?: string): Promise<ExamPaper[]> {
    const userId = this.requireUserId()
    const bankId = examTypeId?.trim() || this.firstIndex?.examTypeId || ''
    if (!bankId) {
      throw new Error('未读取到题库 ID，无法查询试卷')
    }

    const body = await this.http.get(
      `/ExamManger/P_Paper/SelectCanRunListOne?rows=20&page=1&pid=${encodeURIComponent(userId)}&examtypeid=${encodeURIComponent(bankId)}`
    )
    return parsePapers(body)
  }

  /** 选题库：可选单位列表（页面内联 vData.Units）。 */
  async getExamUnits(): Promise<ExamUnitDto[]> {
    const userId = this.requireUserId()
    const html = await this.http.get(
      `/PersonWap/SelectExamType?pid=${encodeURIComponent(userId)}&style=0`,
      { ajax: false }
    )
    return parseExamUnits(html)
  }

  /** 选题库：单位下的一级分类。 */
  async getExamStyles(unitId: string): Promise<ExamStyleDto[]> {
    const body = await this.http.postForm('/ExamManger/P_ExamTypeStyle/GetAllTypeEx', {
      pid: this.encrypt(this.requireUserId()),
      unitid: this.encrypt(unitId)
    })
    return parseExamStyles(body)
  }

  /** 选题库：分类下的年份。 */
  async getExamYears(
    unitIds: string,
    styleId: number,
    departmentId: string
  ): Promise<ExamYearDto[]> {
    const body = await this.http.postForm('/ExamManger/P_ExamTypeStyle/GetAllChildTypeEx', {
      Style: this.encrypt(String(styleId)),
      Code: this.encrypt('0008'),
      DepartmentId: this.encrypt(departmentId || '1'),
      unitids: this.encrypt(unitIds)
    })
    return parseExamYears(body)
  }

  /** 选题库：年份下的题库列表（Year/Style 必须明文）。 */
  async getExamBanks(
    unitIds: string,
    styleId: number,
    year: string,
    departmentId: string
  ): Promise<ExamBankDto[]> {
    const body = await this.fetchExamBanksRaw(unitIds, styleId, year, departmentId)
    return parseExamBanks(body)
  }

  /** 题库列表原始响应（只读，联调取证用）。 */
  async fetchExamBanksRaw(
    unitIds: string,
    styleId: number,
    year: string,
    departmentId: string
  ): Promise<string> {
    return this.http.postForm('/ExamManger/P_ExamType/GetExamTypeListExOne', {
      Year: year,
      Style: String(styleId),
      page: '1',
      rows: '50',
      DepartmentId: this.encrypt(departmentId || '1'),
      unitids: this.encrypt(unitIds),
      cname: this.encrypt('')
    })
  }

  /** 保存题库（写入账号当前学习题库）。 */
  async saveExamBank(examTypeId: string): Promise<{ success: boolean; message: string }> {
    const body = await this.write(() =>
      this.http.postForm('/ArchiveManger/D_PersonManager/SaveExamTypeIdsOne', {
        pid: this.encrypt(this.requireUserId()),
        ExamTypeIds: this.encrypt(examTypeId)
      })
    )
    return parseOperation(body)
  }

  /** 读取当前正在学习的题库/试卷。 */
  async getCurrentExamBank(): Promise<{ type: string; name: string }> {
    const body = await this.http.postForm('/ArchiveManger/D_Person/GetCurExamTypeOne', {
      pid: this.encrypt(this.requireUserId())
    })
    return parseCurrentExamBank(body)
  }

  /** 创建考试；模拟 type=1，手机 type=2。平台组卷较慢，单独放宽超时。 */
  async createExam(paperId: string, type: 1 | 2): Promise<string> {
    const userId = this.requireUserId()

    for (let attempt = 1; ; attempt += 1) {
      try {
        const body = await this.write(() =>
          this.http.postForm(
            '/Home/CreateTempExamOne',
            {
              PaperId: paperId,
              PersonId: userId,
              IDNumber: '',
              type: String(type)
            },
            { timeoutMs: 90_000 }
          )
        )
        return parseCreatedKsmxid(body)
      } catch (error) {
        const retryable = error instanceof PlatformRequestError && error.retryable
        if (!retryable || attempt >= MAX_CREATE_EXAM_ATTEMPTS) {
          const message = error instanceof Error ? error.message : String(error)
          throw new Error(attempt > 1 ? `${message}（已尝试 ${attempt} 次）` : message, {
            cause: error
          })
        }

        await delay(attempt * 5000)
      }
    }
  }

  /** 进入考试；模拟 style=1，手机 style=0，参数全部 Esdt v2。 */
  async enterExam(ksmxid: string, style: 0 | 1): Promise<{ success: boolean; message: string }> {
    const userId = this.requireUserId()
    const body = await this.write(() =>
      this.http.postForm('/P_ExamDetail/SetOnlineTestOne', {
        ksmxid: this.encrypt(ksmxid),
        showBZDA: this.encrypt('0'),
        style: this.encrypt(String(style)),
        vErr: this.encrypt('-1'),
        nc: this.encrypt(''),
        r: this.encrypt(''),
        e: this.encrypt(''),
        b: this.encrypt(''),
        pid: this.encrypt(userId)
      })
    )
    const result = parseOperation(body)
    // 2026-11-23 平台该接口改为 success:false + message="操作成功"（实际已进入考试）
    if (!result.success && /操作成功/.test(result.message)) {
      return { success: true, message: result.message }
    }
    return result
  }

  /** 读取考试页并解析 vData。 */
  async getExamPage(): Promise<ExamPageInfo> {
    const html = await this.http.getPage('/P_ExamDetail/OnlineTestOne')
    return parseExamPage(html)
  }

  /** 提交整卷答案。 */
  async submitAnswers(
    answer: string,
    ksmxid: string,
    type: 1 | 2 = 1
  ): Promise<{ success: boolean; message: string }> {
    // 网页手机考试 main.js：l_isOne 为 true 时使用 DoWriteAnswerAllOne；
    // 模拟考试使用 DoWriteAnswerAll。
    const path = type === 2 ? '/Home/DoWriteAnswerAllOne' : '/Home/DoWriteAnswerAll'
    const body = await this.write(() =>
      this.http.postForm(path, {
        answer,
        ksmxid
      })
    )
    // 2026-11-23 平台 DoWriteAnswerAllOne 正常提交时返回空 body（网页 JS 也不看返回值）
    if (!body.trim()) {
      return { success: true, message: '已提交' }
    }
    return parseExamSubmit(body)
  }

  /** 模拟考试结算：使用网页真实的 /Home/CEndTime + AES/RSA 参数。 */
  async settleMockExam(ksmxid: string, rsaPublicKeyXml: string): Promise<ExamSettlementResult> {
    const payload = createMobileSettlementPayload(ksmxid, rsaPublicKeyXml)
    const body = await this.write(() =>
      this.http.postForm(
        '/Home/CEndTimeMobil',
        { ksmxid, mxid2: payload.mxid2, mxid3: payload.mxid3 },
        { timeoutMs: 60_000 }
      )
    )
    return this.parseCEndTimeSettlement(body)
  }

  /** 手机考试结算：使用网页真实的 /Home/CEndTime + AES/RSA 参数。 */
  async settleMobileExam(ksmxid: string, rsaPublicKeyXml: string): Promise<ExamSettlementResult> {
    const payload = createMobileSettlementPayload(ksmxid, rsaPublicKeyXml)
    const body = await this.write(() =>
      this.http.postForm(
        '/Home/CEndTimeOne',
        { ksmxid, mxid2: payload.mxid2, mxid3: payload.mxid3 },
        { timeoutMs: 60_000 }
      )
    )
    return this.parseCEndTimeSettlement(body)
  }

  private parseCEndTimeSettlement(body: string): ExamSettlementResult {
    try {
      const root = JSON.parse(body) as { data?: Array<{ Result?: unknown }> }
      const resultText = root.data?.[0]?.Result
      if (typeof resultText === 'string') {
        return parseSettlement(resultText)
      }
    } catch {
      // fall through to raw parser
    }
    return parseSettlement(body)
  }

  /** 读取学习统计中的考试记录。
   * 平台「个人考试成绩」的 tab 使用中文 type（手机考试/手机自测/手机模拟）；
   * 空 type 返回的是理论考试记录，不能当作全部记录使用。
   */
  async getAchievements(type = '手机模拟'): Promise<ExamAchievement[]> {
    const userId = this.requireUserId()
    const body = await this.http.get(
      `/ExamManger/P_ExamDetail/GetPersonExamAchievementListOne?rows=20&page=1&pid=${encodeURIComponent(userId)}&type=${encodeURIComponent(type)}`
    )
    return parseAchievements(body)
  }

  /**
   * 读取「我的未完成考试」列表。type: 2=手机自测, 3=手机模拟
   * 页面 /PersonWap/MyNotFinish 的列表接口；用于继续交卷，不依赖成绩记录。
   */
  async getUnfinishedExams(type: 2 | 3): Promise<UnfinishedExam[]> {
    const userId = this.requireUserId()
    const body = await this.http.get(
      `/ExamManger/P_ExamDetail/GetMyNotExamListOne?type=${type}&rows=50&page=1&pid=${encodeURIComponent(userId)}`
    )
    const root = JSON.parse(body) as { data?: Array<Record<string, unknown>> }
    return (root.data ?? []).map((item) => ({
      examDetailId: String(item.ExamDetailId ?? item.examDetailId ?? ''),
      paperId: String(item.PaperId ?? item.paperId ?? ''),
      examType: String(item.ExamType ?? item.examType ?? ''),
      mark: Number(item.Mark ?? item.mark ?? 0),
      startTime: String(item.StartTime ?? item.startTime ?? ''),
      endTime: String(item.EndTime ?? item.endTime ?? '')
    }))
  }

  /**
   * 平台是否存在同卷同类型的「未完成考试」（0=无，非 0=有）。
   * 只读守卫，用于开考前提示；失败时调用方按 0 处理（fail-open）。
   */
  async existsNoFinish(paperId: string, type: 1 | 2): Promise<number> {
    const userId = this.requireUserId()
    const body = await this.http.postForm('/ExamManger/P_ExamDetail/ExistsNoFinish', {
      PaperId: paperId,
      pid: userId,
      type: String(type)
    })
    const root = JSON.parse(body) as { data?: unknown }
    const value = Number.parseInt(String(root.data ?? ''), 10)
    return Number.isFinite(value) ? value : 0
  }

  /** 考试心跳；网页版考试期间每 60 秒调用一次，返回「时间到 / 已收卷」等提示。 */
  async heartbeatExam(ksmxid: string, type: 1 | 2): Promise<string> {
    // 网页手机考试 main.js：手机考试 l_isOne=true 用 ExamClockOne；模拟用 ExamClockMobil。
    return this.http.postForm(type === 2 ? '/Home/ExamClockOne' : '/Home/ExamClockMobil', {
      ksmxid
    })
  }

  /** 读取最近积分流水。 */
  async getRecentAccumulate(rows = 20, page = 1): Promise<AccumulateRecord[]> {
    const userId = this.requireUserId()
    const body = await this.http.get(
      `/ArchiveManger/D_PersonAccumulate/GetMyAccumulateListOne?rows=${rows}&page=${page}&pid=${this.encryptedParam(userId)}`
    )
    return parseAccumulateRecords(body)
  }

  /** 读取学习统计里的个人学习时长；type=1 本单位，type=0 集团。 */
  async getStudyTimeStat(type: 0 | 1 = 1): Promise<StudyTimeStat> {
    const userId = this.requireUserId()
    const { begin, end } = currentWeekRange()
    const body = await this.http.postForm(
      '/ArchiveManger/D_PersonStudyLog/GetStudyTimeRankingListOne',
      {
        pid: this.encrypt(userId),
        type: String(type),
        page: '1',
        rows: '10',
        begin,
        end
      }
    )
    return parseStudyTimeStat(body)
  }

  /** 单账号模拟考试完整链路（type=1/style=1）。 */
  runMockExam(options: {
    holdSeconds: number
    paperId?: string
    heartbeatIntervalSeconds?: number
    onProgress?: (message: string) => void
  }): Promise<ExamRunResult> {
    return this.runExam({
      type: 1,
      style: 1,
      achievementType: '手机模拟',
      ...options
    })
  }

  /** 单账号手机考试完整链路（type=2/style=0/加密结算）。 */
  runMobileExam(options: {
    holdSeconds: number
    paperId?: string
    heartbeatIntervalSeconds?: number
    onProgress?: (message: string) => void
  }): Promise<ExamRunResult> {
    return this.runExam({
      type: 2,
      style: 0,
      achievementType: '手机自测',
      ...options
    })
  }

  private async runExam(options: {
    type: 1 | 2
    style: 0 | 1
    achievementType: string
    holdSeconds: number
    paperId?: string
    /** 挂机期间每隔多少秒发一次 ExamClock 心跳；不传则不发。 */
    heartbeatIntervalSeconds?: number
    onProgress?: (message: string) => void
  }): Promise<ExamRunResult> {
    const onProgress = options.onProgress
    const papers = await this.getPapers()
    if (papers.length === 0) {
      throw new Error('当前题库没有可考试卷')
    }

    const paper = options.paperId
      ? papers.find((item) => item.paperId === options.paperId)
      : papers[0]
    if (!paper) {
      throw new Error('指定试卷不在可开考列表中')
    }

    onProgress?.(`选择试卷：${paper.paperName || paper.paperId}`)
    onProgress?.('创建考试')
    const ksmxid = await this.createExam(paper.paperId, options.type)

    onProgress?.('进入考试')
    const entered = await this.enterExam(ksmxid, options.style)
    if (!entered.success) {
      throw new Error(`进入考试失败：${entered.message || '平台未返回原因'}`)
    }

    onProgress?.('读取试卷')
    await delay(300)
    const page = await this.getExamPage()
    const answer = buildExamAnswer(page.allQuestionArray)
    const questionCount = answer.split('|').length

    const holdSeconds = Math.max(0, options.holdSeconds)
    const heartbeatSeconds = Math.max(0, options.heartbeatIntervalSeconds ?? 0)
    onProgress?.(
      `挂机 ${holdSeconds} 秒` +
        (heartbeatSeconds > 0 ? `（每 ${heartbeatSeconds} 秒心跳）` : '（不发心跳）')
    )
    if (heartbeatSeconds > 0) {
      const totalMs = holdSeconds * 1000
      const stepMs = heartbeatSeconds * 1000
      let elapsed = 0
      while (elapsed < totalMs) {
        const step = Math.min(stepMs, totalMs - elapsed)
        await delay(step)
        elapsed += step
        try {
          await this.heartbeatExam(ksmxid, options.type)
          // 网页版 ExamClock 成功后会调用 SaveDA()，把当前答案保存到平台；
          // 只发心跳不保存答案时，平台不会产生手机练习/时长记录。
          await this.submitAnswers(answer, ksmxid)
        } catch (error) {
          console.warn('[忽略异常]', error)
          // 心跳/保存失败不中断挂机，由上层决定是否放弃
        }
      }
    } else {
      await delay(holdSeconds * 1000)
    }

    onProgress?.('交卷')
    const submit = await this.submitAnswers(answer, ksmxid)
    if (!submit.success) {
      throw new Error(`提交答案失败：${submit.message || '平台未返回原因'}`)
    }

    onProgress?.('结算')
    const settlement =
      options.type === 2
        ? await this.settleMobileExam(ksmxid, page.rsaPublicKeyXml)
        : await this.settleMockExam(ksmxid, page.rsaPublicKeyXml)

    onProgress?.('核验')
    let achievement: ExamAchievement | null = null
    let points = 0
    let board = await this.getTaskBoard()

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await delay(attempt === 0 ? 1000 : 5000)
      try {
        const achievements = await this.getAchievements(options.achievementType)
        achievement =
          achievements.find((item) => item.examDetailId.toLowerCase() === ksmxid.toLowerCase()) ??
          null
      } catch (error) {
        console.warn('[忽略异常]', error)
        // 学习统计读取失败不影响流水核验。
      }

      try {
        const records = await this.getRecentAccumulate(20, 1)
        points = records
          .filter((item) => item.examDetailId.toLowerCase() === ksmxid.toLowerCase())
          .reduce((sum, item) => sum + item.accumulate, 0)
      } catch (error) {
        console.warn('[忽略异常]', error)
        // 积分流水读取失败时保留上一次结果。
      }

      try {
        board = await this.getTaskBoard()
      } catch (error) {
        console.warn('[忽略异常]', error)
        // 任务板读取失败时保留上一次快照。
      }

      // 成绩列表可能是空页；CEndTime 已成功且任务板已到账/封顶时，不再等成绩列表。
      const taskCriterion = options.type === 2 ? 'MobileExam' : 'MockExam'
      const task = board.items.find((item) => item.criterion === taskCriterion)
      const settledByBoard = !!task && task.curAccumulate >= task.maxAccumulate
      if (settlement.success && (points > 0 || settledByBoard)) {
        break
      }
      if (points > 0 && achievement?.endTime) {
        break
      }
    }

    return {
      paper,
      ksmxid,
      questionCount,
      submit,
      settlement,
      achievement,
      points,
      board
    }
  }

  private encrypt(value: string): string {
    return esdt(value)
  }

  private encryptedParam(value: string): string {
    return encodeURIComponent(esdt(value))
  }

  private requireUserId(): string {
    if (!this.loginResult) {
      throw new Error('请先登录')
    }

    return this.loginResult.userId
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}
