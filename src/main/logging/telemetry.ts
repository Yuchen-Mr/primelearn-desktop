import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** 结构化埋点：按天写 telemetry-YYYY-MM-DD.jsonl（一行一个事件）。 */
export class TelemetryWriter {
  constructor(private readonly dir: string) {}

  write(event: Record<string, unknown>): void {
    try {
      const now = new Date()
      const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      const file = join(this.dir, `telemetry-${key}.jsonl`)
      mkdirSync(dirname(file), { recursive: true })
      appendFileSync(file, JSON.stringify({ at: now.getTime(), ...event }) + '\n', 'utf8')
    } catch {
      // 埋点失败不影响运行
    }
  }
}
