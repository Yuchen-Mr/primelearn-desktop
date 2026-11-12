import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync
} from 'node:fs'
import { join } from 'node:path'
import type { DailyLogDto } from '../../shared/ipc'
import { todayKey } from '../platform/exam-session-store'
import { redactSensitive } from './redact'

/** 只保留指定时间点之后的日志；用于"只显示本次启动的日志"。 */
export function filterLogsSince(entries: DailyLogDto[], since: number): DailyLogDto[] {
  return entries.filter((entry) => entry.at >= since)
}

/** 按文案判断日志等级；平台返回的失败信息都带“失败/错误/异常”。 */
export function classifyLogLevel(message: string): DailyLogDto['level'] {
  if (/失败|错误|异常/.test(message)) {
    return 'error'
  }

  if (/阻塞|未到账|少记|补交|重试|停止|警告|超时/.test(message)) {
    return 'warn'
  }

  // 平台写操作：签到、学习上报、开考、交卷、结算、切库等
  if (/签到|上报|交卷|结算|开考|创建考试|切换题库|题库保存|已阅读|完成阅读|入队/.test(message)) {
    return 'write'
  }

  return 'info'
}

/** 每日运行日志；按天写入 JSONL，一行一条，便于追加与读取。 */
export class RunLogStore {
  private readonly dir: string

  constructor(dir: string) {
    this.dir = dir
  }

  append(entry: DailyLogDto): void {
    // 落盘前统一脱敏，避免凭据/证件号/Cookie 进入日志文件。
    const safe: DailyLogDto = {
      ...entry,
      account: redactSensitive(entry.account),
      message: redactSensitive(entry.message)
    }
    mkdirSync(this.dir, { recursive: true })
    appendFileSync(join(this.dir, `${todayKey()}.jsonl`), `${JSON.stringify(safe)}\n`, 'utf8')
  }

  /** 读取指定日期的日志；默认今天，最多返回最近 limit 条。 */
  read(dateKey = todayKey(), limit = 1000): DailyLogDto[] {
    const filePath = join(this.dir, `${dateKey}.jsonl`)
    if (!existsSync(filePath)) {
      return []
    }

    let lines: string[]
    try {
      lines = readFileSync(filePath, 'utf8').split('\n').filter(Boolean)
    } catch {
      return []
    }

    const result: DailyLogDto[] = []
    for (const line of lines.slice(-limit)) {
      try {
        const entry = JSON.parse(line) as DailyLogDto
        result.push({
          ...entry,
          account: redactSensitive(entry.account),
          message: redactSensitive(entry.message)
        })
      } catch {
        // 单行损坏不影响其余日志
      }
    }

    return result
  }

  /** 清理超过保留天数的日志文件。 */
  prune(days = 14): void {
    if (!existsSync(this.dir)) {
      return
    }

    const keepFrom = new Date()
    keepFrom.setDate(keepFrom.getDate() - days)
    const keepKey = todayKey(keepFrom)

    for (const name of readdirSync(this.dir)) {
      const match = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)
      if (match && match[1] < keepKey) {
        try {
          unlinkSync(join(this.dir, name))
        } catch {
          // 删除失败不影响运行
        }
      }
    }
  }
}
