import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { todayKey } from './exam-session-store'
import type { TaskBoard, TaskItem } from './types'

/** 最近一次平台任务板快照；只用于界面展示，不参与执行判断。 */
export interface TaskProgressSnapshot {
  version: 1
  accountKey: string
  dateKey: string
  updatedAt: number
  todayPoints: number | null
  /** 已连续签到天数；用于推算今日签到可达上限（43/44/45）。 */
  consecutiveSignDays?: number | null
  tasks: TaskItem[]
}

/** 由任务板生成快照。 */
export function createProgressSnapshot(
  accountKey: string,
  board: TaskBoard,
  todayPoints: number | null,
  dateKey = todayKey(),
  consecutiveSignDays: number | null = null
): TaskProgressSnapshot {
  return {
    version: 1,
    accountKey,
    dateKey,
    updatedAt: Date.now(),
    todayPoints,
    consecutiveSignDays,
    tasks: board.items
  }
}

/** 单账号任务进度文件；跨天由读取方按 dateKey 丢弃。 */
export class ProgressStore {
  private readonly filePath: string

  constructor(filePath: string) {
    this.filePath = filePath
  }

  load(): TaskProgressSnapshot | null {
    if (!existsSync(this.filePath)) {
      return null
    }

    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as TaskProgressSnapshot
      if (parsed?.version !== 1 || !Array.isArray(parsed.tasks)) {
        return null
      }

      return parsed
    } catch {
      return null
    }
  }

  save(snapshot: TaskProgressSnapshot): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const temporaryPath = `${this.filePath}.tmp`
    writeFileSync(temporaryPath, JSON.stringify(snapshot, null, 2), 'utf8')
    renameSync(temporaryPath, this.filePath)
  }
}
