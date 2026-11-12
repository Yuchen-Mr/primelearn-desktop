import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

interface PaperMetaFile {
  version: 1
  /** paperId → 实测每场题数 */
  papers: Record<string, number>
}

/**
 * 记住每份试卷的实测题数。
 *
 * 开考前拿不到试卷题量，只能等开考后从试卷页读取；
 * 这里把结果落盘，下次排程直接用，避免每轮都按默认值估算。
 */
export class PaperMetaStore {
  private readonly filePath: string
  private cache: PaperMetaFile | null = null

  constructor(filePath: string) {
    this.filePath = filePath
  }

  get(paperId: string): number | null {
    if (!paperId) {
      return null
    }
    const file = this.read()
    const value = file.papers[paperId]
    return typeof value === 'number' && value > 0 ? value : null
  }

  set(paperId: string, questionCount: number): void {
    if (!paperId || !Number.isFinite(questionCount) || questionCount <= 0) {
      return
    }
    const file = this.read()
    if (file.papers[paperId] === questionCount) {
      return
    }
    file.papers[paperId] = questionCount
    this.write(file)
  }

  private read(): PaperMetaFile {
    if (this.cache) {
      return this.cache
    }
    if (!existsSync(this.filePath)) {
      this.cache = { version: 1, papers: {} }
      return this.cache
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as PaperMetaFile
      this.cache =
        parsed?.version === 1 && parsed.papers && typeof parsed.papers === 'object'
          ? parsed
          : { version: 1, papers: {} }
    } catch {
      this.cache = { version: 1, papers: {} }
    }
    return this.cache
  }

  private write(file: PaperMetaFile): void {
    this.cache = file
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, JSON.stringify(file, null, 2), 'utf8')
    renameSync(tmp, this.filePath)
  }
}
