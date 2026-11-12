import { Pool } from 'pg'
import type { LicenseStatus } from './license-signature'

/** 数据库返回的原始结果。 */
export interface DbLicenseResult {
  status: LicenseStatus
  expiresAt: number | null
}

export interface LicenseCheckQuery {
  idCard: string
  userId: string
  userName: string
}

/**
 * 通过 Postgres 直连查询授权。
 *
 * 使用只读角色 + `security definer` 函数：客户端只能问"某个身份证有没有授权"，
 * 无法读取整表、无法修改数据。
 */
export function createPgChecker(
  connectionString: string
): (input: LicenseCheckQuery) => Promise<DbLicenseResult | null> {
  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
    max: 2,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000
  })

  return async (input: LicenseCheckQuery): Promise<DbLicenseResult | null> => {
    const result = await pool.query<{ r: { status: string; expiresAt: string | null } }>(
      'select public.license_check($1, $2, $3) as r',
      [input.idCard, input.userId, input.userName]
    )
    const row = result.rows[0]?.r
    if (!row) {
      return null
    }

    const status = row.status as LicenseStatus
    const expiresAt = row.expiresAt ? Date.parse(row.expiresAt) : null
    return { status, expiresAt: Number.isNaN(expiresAt) ? null : expiresAt }
  }
}
