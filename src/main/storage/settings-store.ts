import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ExamSettingsDto } from '../../shared/ipc'

/** 平台默认地址：内置默认值，用户可在设置里修改。 */
export const DEFAULT_BASE_URL = 'http://61.150.84.25:100'

/** 默认运行计划，与 ExamRunConfig 的默认值保持一致。 */
export const DEFAULT_EXAM_SETTINGS: ExamSettingsDto = {
  baseUrl: DEFAULT_BASE_URL,
  maxSessions: 8,
  createGapMinutes: 2,
  submitGapMinutes: 2,
  reviewGapMinutes: 2,
  maxRounds: 6,
  maxRepairAttempts: 2,
  requiredQuestions: 300,
  requiredStudyMinutes: 120,
  stopWhenNoProgress: true,
  bankId: '',
  bankName: '',
  paperId: '',
  paperName: '',
  readingCategoryId: '',
  readingCategoryName: '',
  readingSubCategoryId: '',
  readingSubCategoryName: '',
  readingArticleId: '',
  readingArticleTitle: '',
  readingFallback: true,
  notifyOnFailure: true,
  logRetentionDays: 14
}

interface SettingsFile {
  version: 1
  exam: ExamSettingsDto
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) {
    return fallback
  }

  return Math.max(min, Math.min(max, Math.round(parsed)))
}

/** 平台地址规范化：去掉首尾空白与结尾斜杠；非 http(s) 视为无效并置空。 */
export function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string') {
    return ''
  }

  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) {
    return ''
  }

  return /^https?:\/\/[^\s]+$/i.test(trimmed) ? trimmed : ''
}

/** 把外部输入收敛成合法配置；越界值按上下限截断。 */
export function normalizeExamSettings(
  input: Partial<ExamSettingsDto> | undefined
): ExamSettingsDto {
  const source = input ?? {}
  const sessions = source.maxSessions

  return {
    // 旧配置里没有该字段时用默认地址，避免升级后突然不可用
    baseUrl:
      source.baseUrl === undefined
        ? DEFAULT_BASE_URL
        : normalizeBaseUrl(source.baseUrl) || DEFAULT_BASE_URL,
    maxSessions: sessions === 2 || sessions === 4 ? sessions : 8,
    createGapMinutes: clamp(source.createGapMinutes, 1, 30, DEFAULT_EXAM_SETTINGS.createGapMinutes),
    submitGapMinutes: clamp(source.submitGapMinutes, 1, 30, DEFAULT_EXAM_SETTINGS.submitGapMinutes),
    reviewGapMinutes: clamp(source.reviewGapMinutes, 1, 30, DEFAULT_EXAM_SETTINGS.reviewGapMinutes),
    maxRounds: clamp(source.maxRounds, 1, 12, DEFAULT_EXAM_SETTINGS.maxRounds),
    maxRepairAttempts: clamp(
      source.maxRepairAttempts,
      0,
      5,
      DEFAULT_EXAM_SETTINGS.maxRepairAttempts
    ),
    requiredQuestions: clamp(
      source.requiredQuestions,
      50,
      1000,
      DEFAULT_EXAM_SETTINGS.requiredQuestions
    ),
    requiredStudyMinutes: clamp(
      source.requiredStudyMinutes,
      30,
      600,
      DEFAULT_EXAM_SETTINGS.requiredStudyMinutes
    ),
    stopWhenNoProgress:
      typeof source.stopWhenNoProgress === 'boolean'
        ? source.stopWhenNoProgress
        : DEFAULT_EXAM_SETTINGS.stopWhenNoProgress,
    bankId: typeof source.bankId === 'string' ? source.bankId.trim() : '',
    bankName: typeof source.bankName === 'string' ? source.bankName.trim() : '',
    paperId: typeof source.paperId === 'string' ? source.paperId.trim() : '',
    paperName: typeof source.paperName === 'string' ? source.paperName.trim() : '',
    readingCategoryId:
      typeof source.readingCategoryId === 'string' ? source.readingCategoryId.trim() : '',
    readingCategoryName:
      typeof source.readingCategoryName === 'string' ? source.readingCategoryName.trim() : '',
    readingSubCategoryId:
      typeof source.readingSubCategoryId === 'string' ? source.readingSubCategoryId.trim() : '',
    readingSubCategoryName:
      typeof source.readingSubCategoryName === 'string' ? source.readingSubCategoryName.trim() : '',
    readingArticleId:
      typeof source.readingArticleId === 'string' ? source.readingArticleId.trim() : '',
    readingArticleTitle:
      typeof source.readingArticleTitle === 'string' ? source.readingArticleTitle.trim() : '',
    readingFallback:
      typeof source.readingFallback === 'boolean'
        ? source.readingFallback
        : DEFAULT_EXAM_SETTINGS.readingFallback,
    notifyOnFailure:
      typeof source.notifyOnFailure === 'boolean'
        ? source.notifyOnFailure
        : DEFAULT_EXAM_SETTINGS.notifyOnFailure,
    logRetentionDays: clamp(source.logRetentionDays, 1, 90, DEFAULT_EXAM_SETTINGS.logRetentionDays)
  }
}

/** 全局设置文件；只保存运行计划，不含任何账号信息。 */
export class SettingsStore {
  private readonly filePath: string

  constructor(filePath: string) {
    this.filePath = filePath
  }

  get(): ExamSettingsDto {
    if (!existsSync(this.filePath)) {
      return { ...DEFAULT_EXAM_SETTINGS }
    }

    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<SettingsFile>
      return normalizeExamSettings(parsed?.exam)
    } catch {
      return { ...DEFAULT_EXAM_SETTINGS }
    }
  }

  save(input: Partial<ExamSettingsDto> | undefined): ExamSettingsDto {
    const exam = normalizeExamSettings(input)
    const file: SettingsFile = { version: 1, exam }
    mkdirSync(dirname(this.filePath), { recursive: true })
    const temporaryPath = `${this.filePath}.tmp`
    writeFileSync(temporaryPath, JSON.stringify(file, null, 2), 'utf8')
    renameSync(temporaryPath, this.filePath)
    return exam
  }
}
