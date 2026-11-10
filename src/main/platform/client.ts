import { EsdtV2Cipher } from './esdt-v2'
import { PlatformHttp } from './http'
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
  parseTaskBoard
} from './parsers'
import type {
  Courseware,
  CoursewareCategory,
  CoursewareDetail,
  FirstIndexInfo,
  KnowledgeArticle,
  KnowledgeCategory,
  LoginResult,
  SignInInfo,
  TaskBoard,
  TaskOutcome
} from './types'

export interface PlatformCredentials {
  baseUrl: string
  idCard: string
  password: string
}

const MAX_CATEGORIES_TO_SCAN = 5
const MAX_COURSEWARE_TO_SCAN = 10
const VIDEO_STUDY_SECONDS = 300

/** 视频学习开放时间：21:00–08:00。 */
export function isVideoWindowOpen(date = new Date()): boolean {
  const hour = date.getHours()
  return hour >= 21 || hour < 8
}

/** 平台协议最小闭环：登录、任务板、签到、知识、视频。 */
export class PlatformClient {
  private readonly http: PlatformHttp
  private readonly esdt = new EsdtV2Cipher()
  private readonly idCard: string
  private readonly password: string
  private loginResult: LoginResult | null = null
  private firstIndex: FirstIndexInfo | null = null

  constructor(credentials: PlatformCredentials) {
    this.http = new PlatformHttp(credentials.baseUrl)
    this.idCard = credentials.idCard
    this.password = credentials.password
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

  /** 读取今日任务板。 */
  async getTaskBoard(): Promise<TaskBoard> {
    const userId = this.requireUserId()
    const body = await this.http.get(
      `/AccumulateManger/S_Accumulate/GetPersonTodayAccumulateOne?pid=${this.encryptedParam(userId)}`
    )
    return parseTaskBoard(body)
  }

  /** 读取签到页信息。 */
  async getSignInInfo(): Promise<SignInInfo> {
    const userId = this.requireUserId()
    const body = await this.http.get(
      `/ArchiveManger/D_PersonAccumulate/GetSignInInfoOne?pid=${this.encryptedParam(userId)}`
    )
    return parseSignInInfo(body)
  }

  /** 签到；题数不足时返回 blocked，不调用签到接口。 */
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

    if (info.todayQuestionCount < 50) {
      return {
        task: '签到',
        status: 'blocked',
        message: `今日题数 ${info.todayQuestionCount}，签到要求至少 50 题`
      }
    }

    const body = await this.http.get(
      `/ArchiveManger/D_PersonAccumulate/CheckInOne?pid=${this.encryptedParam(userId)}`
    )
    const result = parseCheckIn(body)
    return {
      task: '签到',
      status: result.success ? 'completed' : 'failed',
      message: result.message || (result.success ? '签到成功' : '签到失败')
    }
  }

  /** 知识学习：读取一级/子分类，找到第一篇文章并完成阅读。 */
  async studyKnowledge(): Promise<TaskOutcome> {
    const userId = this.requireUserId()
    const topCategories = parseKnowledgeCategories(
      await this.http.get('/LearnManger/L_KnowledgeType/GetAllTypeOne')
    )

    for (const category of topCategories.slice(0, MAX_CATEGORIES_TO_SCAN)) {
      const children = await this.getKnowledgeChildren(category)
      const candidates = children.length > 0 ? children : [category]

      for (const candidate of candidates) {
        const articles = await this.getKnowledgeArticles(candidate)
        const article = articles[0]
        if (!article) {
          continue
        }

        const result = parseOperation(
          await this.http.get(
            `/ArchiveManger/D_PersonAccumulate/StudyKnowledgeOne?pid=${this.encryptedParam(userId)}&zsid=${this.encryptedParam(article.knowledgeSubjectId)}`
          )
        )

        if (result.success) {
          return {
            task: '知识学习',
            status: 'completed',
            message: `已阅读《${article.title || article.knowledgeSubjectId}》`
          }
        }

        return {
          task: '知识学习',
          status: 'failed',
          message: result.message || '完成阅读失败'
        }
      }
    }

    return { task: '知识学习', status: 'failed', message: '未找到可用文章' }
  }

  /** 视频学习：窗口内读取分类/课件/章节并上报时长。 */
  async studyVideo(): Promise<TaskOutcome> {
    if (!isVideoWindowOpen()) {
      return {
        task: '视频学习',
        status: 'skipped',
        message: '当前不在 21:00–08:00 视频窗口'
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
          await this.http.postForm('/ArchiveManger/D_PersonStuday/SetCourseStudyTimeOne', {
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

  private async getKnowledgeChildren(category: KnowledgeCategory): Promise<KnowledgeCategory[]> {
    const body = await this.http.get(
      `/LearnManger/L_KnowledgeType/GetAllChildTypeOne?pid=${this.encryptedParam(category.knowledgeTypeId)}&did=${this.encryptedParam(category.departmentId)}`
    )
    return parseKnowledgeCategories(body)
  }

  private async getKnowledgeArticles(category: KnowledgeCategory): Promise<KnowledgeArticle[]> {
    const userId = this.requireUserId()
    const body = await this.http.get(
      `/LearnManger/L_KnowledgeSubject/GetStudyOne?typeid=${encodeURIComponent(category.knowledgeTypeId)}&pid=${encodeURIComponent(userId)}&page=1&rows=5`
    )
    return parseKnowledgeArticles(body)
  }

  private async getCoursewareChildren(category: CoursewareCategory): Promise<CoursewareCategory[]> {
    const body = await this.http.get(
      `/LearnManger/L_CoursewareType/GetAllChildTypeOne?pid=${this.encryptedParam(category.id)}&did=${this.encryptedParam(category.parentId)}`
    )
    return parseCoursewareCategories(body)
  }

  private async getCoursewareList(category: CoursewareCategory): Promise<Courseware[]> {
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

  private encrypt(value: string): string {
    return this.esdt.encrypt(value)
  }

  private encryptedParam(value: string): string {
    return encodeURIComponent(this.esdt.encrypt(value))
  }

  private requireUserId(): string {
    if (!this.loginResult) {
      throw new Error('请先登录')
    }

    return this.loginResult.userId
  }
}
