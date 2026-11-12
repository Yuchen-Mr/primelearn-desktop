import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface LicenseDbConfig {
  connectionString: string
}

/**
 * 读取授权数据库连接串。
 *
 * 文件放在 `resources/license.db.json`（开发）或安装包的 resources 目录（打包后），
 * 该文件含密码，已在 .gitignore 中排除，不入库。
 */
export function readLicenseDbConfig(baseDir: string): LicenseDbConfig | null {
  const file = join(baseDir, 'license.db.json')
  if (!existsSync(file)) {
    return null
  }

  try {
    const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw) as Partial<LicenseDbConfig>
    if (typeof parsed.connectionString !== 'string' || !parsed.connectionString.trim()) {
      return null
    }
    return { connectionString: parsed.connectionString.trim() }
  } catch {
    return null
  }
}
