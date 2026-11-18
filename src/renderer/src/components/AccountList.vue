<script setup lang="ts">
import { computed } from 'vue'
import type { AccountDto } from '../../../shared/ipc'
import type { AccountRow, BoardSummary, PlanRow, TaskColumn } from '../view-types'

const props = defineProps<{
  rows: AccountRow[]
  selectedId: string
  planRows: PlanRow[]
  planMore: number
  boardSummary: BoardSummary
  taskColumns: readonly TaskColumn[]
}>()

const emit = defineEmits<{
  select: [accountId: string]
  menu: [event: MouseEvent, account: AccountDto]
  add: []
}>()

/** 授权异常时在账号名后显示小标签；正常授权不打扰。 */
const licenseTagCache = new WeakMap<AccountDto, { text: string; cls: string } | null>()
function licenseTag(account: AccountDto): { text: string; cls: string } | null {
  if (licenseTagCache.has(account)) {
    return licenseTagCache.get(account) ?? null
  }
  const result = computeLicenseTag(account)
  licenseTagCache.set(account, result)
  return result
}

const progressCache = new WeakMap<AccountRow, ReturnType<typeof computeProgressOf>>()
function progressOf(row: AccountRow): ReturnType<typeof computeProgressOf> {
  const cached = progressCache.get(row)
  if (cached) {
    return cached
  }
  const result = computeProgressOf(row)
  progressCache.set(row, result)
  return result
}

function computeLicenseTag(account: AccountDto): { text: string; cls: string } | null {
  const license = account.license
  if (!license) {
    return null
  }

  switch (license.status) {
    case 'active':
      return license.offline ? { text: '离线授权', cls: 'info' } : null
    case 'expired':
      return { text: '已到期', cls: '' }
    case 'revoked':
      return { text: '已撤销', cls: '' }
    case 'unreachable':
      return { text: '授权不可达', cls: '' }
    case 'invalid':
      return { text: '授权异常', cls: '' }
    default:
      return { text: '未授权', cls: '' }
  }
}

function initial(row: AccountRow): string {
  const name = row.account.name?.trim()
  return name ? name.slice(0, 1) : '—'
}

/** 任务完成度：value 形如 "4/4"，相等即完成。 */
function computeProgressOf(row: AccountRow): {
  done: number
  total: number
  percent: number
  hasData: boolean
} {
  const hasData = row.tasks.some((cell) => {
    const value = cell.value.trim()
    return value !== '' && value !== '—'
  })
  let done = 0
  for (const cell of row.tasks) {
    const match = /^(\d+)\s*\/\s*(\d+)$/.exec(cell.value.trim())
    if (!match) {
      continue
    }
    const current = Number(match[1])
    const max = Number(match[2])
    // 签到按「今日得过分」判定完成，其余按达到上限
    if (cell.criterion === 'CheckIn' ? current > 0 : current >= max) {
      done += 1
    }
  }
  const total = row.tasks.length || 0
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100), hasData }
}

/** 账号状态样式统一映射到 status.* 系列。 */
function statusClass(cls: string): string {
  if (cls === 'done' || cls === 'ok') return 'ok'
  if (cls === 'run' || cls === 'warn') return 'warn'
  if (cls === 'error' || cls === 'bad') return 'bad'
  return 'idle'
}

const total = computed(() => props.rows.length)
</script>

<template>
  <section class="panel" aria-label="账号列表">
    <div class="panel-head">
      <span class="panel-title">账号</span>
      <span class="count-chip">{{ total }} 个</span>
    </div>

    <div class="acct-list">
      <button
        v-for="row in rows"
        :key="row.account.id"
        class="acct-row"
        type="button"
        :aria-selected="row.account.id === selectedId"
        :title="row.account.license?.message || ''"
        :class="{ 'is-dead': !row.account.enabled }"
        @click="emit('select', row.account.id)"
        @keydown.enter.prevent="emit('select', row.account.id)"
        @contextmenu.prevent.stop="emit('menu', $event, row.account)"
      >
        <span class="avatar">{{ initial(row) }}</span>
        <span class="acct-main">
          <span class="acct-name">
            {{ row.account.name || '未登录' }}
            <span
              v-if="licenseTag(row.account)"
              class="lic-tag"
              :class="licenseTag(row.account)?.cls"
              :title="row.account.license?.message || ''"
            >
              {{ licenseTag(row.account)?.text }}
            </span>
          </span>
          <span class="acct-meta">
            <template v-if="progressOf(row).hasData">
              已完成 {{ progressOf(row).done }} / {{ progressOf(row).total }} · 今日
              {{ row.score }} 分
            </template>
            <template v-else>今日暂无数据 · 运行后显示</template>
          </span>
          <span class="progress"><i :style="{ width: `${progressOf(row).percent}%` }"></i></span>
        </span>
        <span class="status" :class="statusClass(row.status.cls)">
          <span class="dot"></span>{{ row.status.text }}
        </span>
      </button>

      <div v-if="rows.length === 0" class="empty">
        <h3>还没有添加账号</h3>
        <p>先添加账号（身份证 + 平台密码），再到设置里选择题库、试卷与阅读文章。</p>
        <p>其余设置可保持默认；点击「开始运行」后，程序会按每日任务自动执行。</p>
      </div>

      <button class="acct-add" type="button" @click.stop="emit('add')">
        <span aria-hidden="true">＋</span>添加账号
      </button>
    </div>
  </section>
</template>
