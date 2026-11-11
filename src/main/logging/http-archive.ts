import { appendFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { HttpArchiveEntry } from '../platform/http'
import { todayKey } from '../platform/exam-session-store'
import { redactSensitive } from './redact'

const MAX_BODY_CHARS = 800

/** 留档前统一脱敏并截断，避免凭据/证件号/Cookie 落入报文文件。 */
export function sanitizeArchiveEntry(entry: HttpArchiveEntry): HttpArchiveEntry {
  return {
    at: entry.at,
    method: entry.method,
    path: entry.path,
    requestBody: entry.requestBody
      ? redactSensitive(entry.requestBody).slice(0, MAX_BODY_CHARS)
      : undefined,
    status: entry.status,
    responseBody: entry.responseBody
      ? redactSensitive(entry.responseBody).slice(0, MAX_BODY_CHARS)
      : undefined,
    error: entry.error ? redactSensitive(entry.error).slice(0, 300) : undefined,
    elapsedMs: entry.elapsedMs
  }
}

/** 请求/响应报文留档：按天 JSONL 单独存放，默认保留 7 天。 */
export class HttpArchiveStore {
  private readonly dir: string

  constructor(dir: string) {
    this.dir = dir
  }

  append(entry: HttpArchiveEntry): void {
    const safe = sanitizeArchiveEntry(entry)
    mkdirSync(this.dir, { recursive: true })
    appendFileSync(join(this.dir, `${todayKey()}.jsonl`), `${JSON.stringify(safe)}\n`, 'utf8')
  }

  /** 清理超过保留天数的报文文件。 */
  prune(days = 7): void {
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
