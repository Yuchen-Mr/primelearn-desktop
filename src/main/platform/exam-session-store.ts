import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ExamRoundPlan } from './exam-planner'
import type { ExamAchievement, ExamSettlementResult, TaskBoard } from './types'

/** 场次执行阶段；用于重启后从上次完成的步骤继续。 */
export type PersistedSessionStage = 'opened' | 'submitted' | 'settled' | 'verified'

/** 已开考并需要跟进的考试场次。 */
export interface PersistedExamSession {
  label: string
  ksmxid: string
  type: 1 | 2
  style: 0 | 1
  /** points=为积分开考；filler=补题数/时长的补位场。旧数据可能缺省。 */
  purpose?: 'points' | 'filler'
  /** 本场考试时长上限（分钟，来自考试页 ExamLength）；缺失表示未知。 */
  examLengthMinutes?: number
  /** 结算尝试次数（用于重试与审计）。 */
  settleAttempts?: number
  /** 已确认到账的积分（幂等重放依据）。 */
  pointsCredited?: number
  /** 作废原因；有值即视为终态，不再重试。 */
  voidReason?: string | null
  answer: string
  rsaPublicKeyXml: string
  openedAt: number
  questionCount: number
  stage: PersistedSessionStage
  submitAt: number | null
  settledAt: number | null
  verifiedAt: number | null
  submitSuccess: boolean
  settlement: ExamSettlementResult | null
  achievement: ExamAchievement | null
  points: number
  repaired: number
  saturated: boolean
  ledgerAvailable: boolean
  message: string
}

/** 一轮考试的快照；activeRound 存在即表示该轮未收尾。 */
export interface PersistedExamRound {
  round: number
  paperId: string
  plan: ExamRoundPlan
  before: TaskBoard
  sessions: PersistedExamSession[]
  lastSubmitAt: number
  reviewFinishedAt: number
  /** 本轮开始时的今日学习秒数；旧状态文件没有该字段。 */
  studyBeforeSeconds?: number | null
}

/** 单账号当天的考试运行状态。 */
export interface PersistedExamRun {
  version: 1
  accountKey: string
  dateKey: string
  updatedAt: number
  activeRound: PersistedExamRound | null
  /** 轮次结束后仍未结算成功的场次，供后续扫描/重启继续恢复。 */
  pendingSessions?: PersistedExamSession[]
  complete: boolean
}

/** 本地日期键，跨天自动丢弃旧状态。 */
export function todayKey(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** 把账号标识收敛成安全文件名。 */
export function storeFileKey(accountKey: string): string {
  return accountKey.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default'
}

/**
 * 考试场次状态文件。
 * 只保存 ksmxid、答案、结算信息等运行数据，不保存账号凭据。
 */
export class ExamSessionStore {
  private readonly filePath: string

  constructor(filePath: string) {
    this.filePath = filePath
  }

  load(): PersistedExamRun | null {
    if (!existsSync(this.filePath)) {
      return null
    }

    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as PersistedExamRun
      if (parsed?.version !== 1 || !Array.isArray(parsed.activeRound?.sessions ?? [])) {
        return null
      }

      return parsed
    } catch {
      return null
    }
  }

  save(state: PersistedExamRun): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const temporaryPath = `${this.filePath}.tmp`
    writeFileSync(temporaryPath, JSON.stringify(state, null, 2), 'utf8')
    renameSync(temporaryPath, this.filePath)
  }

  clear(): void {
    if (existsSync(this.filePath)) {
      unlinkSync(this.filePath)
    }
  }
}
