import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { LicenseStatus } from './license-signature'

/** 单账号最近一次成功校验结果。 */
export interface CachedLicense {
  cacheKey: string
  userId: string
  status: LicenseStatus
  expiresAt: number | null
  verifiedAt: number
  signature: string
}

interface CacheFile {
  version: 1
  entries: Record<string, CachedLicense>
}

/** 缓存的最小接口，便于测试替换实现。 */
export interface LicenseCacheLike {
  get(cacheKey: string): CachedLicense | null
  save(entry: CachedLicense): void
  remove?(cacheKey: string): void
}

/**
 * 授权缓存：只保存"最近一次成功校验"的结果，用于断网兜底。
 * 不保存身份证号明文。
 */
export class LicenseCache implements LicenseCacheLike {
  constructor(private readonly filePath: string) {}

  get(cacheKey: string): CachedLicense | null {
    const entry = this.read().entries[cacheKey]
    return entry ?? null
  }

  save(entry: CachedLicense): void {
    const file = this.read()
    file.entries[entry.cacheKey] = entry
    this.write(file)
  }

  remove(cacheKey: string): void {
    const file = this.read()
    if (!(cacheKey in file.entries)) {
      return
    }

    delete file.entries[cacheKey]
    this.write(file)
  }

  private read(): CacheFile {
    if (!existsSync(this.filePath)) {
      return { version: 1, entries: {} }
    }

    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<CacheFile>
      return {
        version: 1,
        entries: raw.entries && typeof raw.entries === 'object' ? raw.entries : {}
      }
    } catch {
      return { version: 1, entries: {} }
    }
  }

  private write(file: CacheFile): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const temporaryPath = `${this.filePath}.tmp`
    writeFileSync(temporaryPath, JSON.stringify(file, null, 2), 'utf8')
    renameSync(temporaryPath, this.filePath)
  }
}
