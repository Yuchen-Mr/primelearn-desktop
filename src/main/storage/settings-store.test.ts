import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_EXAM_SETTINGS, normalizeExamSettings } from './settings-store'

test('默认设置包含阅读预设与通知日志字段', () => {
  assert.equal(DEFAULT_EXAM_SETTINGS.readingFallback, true)
  assert.equal(DEFAULT_EXAM_SETTINGS.notifyOnFailure, true)
  assert.equal(DEFAULT_EXAM_SETTINGS.logRetentionDays, 14)
  assert.equal(DEFAULT_EXAM_SETTINGS.readingArticleId, '')
})

test('normalize 保留并裁剪阅读预设字段', () => {
  const result = normalizeExamSettings({
    readingCategoryId: '  C1  ',
    readingCategoryName: ' 安全规程 ',
    readingSubCategoryId: 'S1',
    readingSubCategoryName: '子类',
    readingArticleId: ' A1 ',
    readingArticleTitle: ' 文章一 ',
    readingFallback: false
  })
  assert.equal(result.readingCategoryId, 'C1')
  assert.equal(result.readingCategoryName, '安全规程')
  assert.equal(result.readingSubCategoryId, 'S1')
  assert.equal(result.readingArticleId, 'A1')
  assert.equal(result.readingArticleTitle, '文章一')
  assert.equal(result.readingFallback, false)
})

test('normalize 收敛日志保留天数与通知开关', () => {
  assert.equal(normalizeExamSettings({ logRetentionDays: 0 }).logRetentionDays, 1)
  assert.equal(normalizeExamSettings({ logRetentionDays: 999 }).logRetentionDays, 90)
  assert.equal(normalizeExamSettings({ logRetentionDays: 30 }).logRetentionDays, 30)
  assert.equal(normalizeExamSettings({ notifyOnFailure: false }).notifyOnFailure, false)
  assert.equal(
    normalizeExamSettings({ notifyOnFailure: 'no' as unknown as boolean }).notifyOnFailure,
    true
  )
})
