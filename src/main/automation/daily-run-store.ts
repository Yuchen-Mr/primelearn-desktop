import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { todayKey } from '../platform/exam-session-store'
import type { TaskOutcome } from '../platform/types'

export type DailyPhaseName = 'video' | 'knowledge' | 'exams' | 'checkin'

export interface DailyPhaseState {
  status: TaskOutcome['status']
  message: string
  /** true 表示该阶段今天不用再跑；窗口外跳过等场景为 false。 */
  done: boolean
  updatedAt: number
}

/** 单账号当天的每日编排进度；跨天自动重建。 */
export interface DailyRunState {
  version: 1
  accountKey: string
  dateKey: string
  phases: Partial<Record<DailyPhaseName, DailyPhaseState>>
  complete: boolean
  updatedAt: number
}

export function createDailyRun(accountKey: string, dateKey = todayKey()): DailyRunState {
  return {
    version: 1,
    accountKey,
    dateKey,
    phases: {},
    complete: false,
    updatedAt: Date.now()
  }
}

/** 每日编排状态文件；只记录阶段结果，不保存凭据。 */
export class DailyRunStore {
  private readonly filePath: string

  constructor(filePath: string) {
    this.filePath = filePath
  }

  load(): DailyRunState | null {
    if (!existsSync(this.filePath)) {
      return null
    }

    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as DailyRunState
      if (parsed?.version !== 1 || typeof parsed.phases !== 'object') {
        return null
      }

      return parsed
    } catch {
      return null
    }
  }

  save(state: DailyRunState): void {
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
