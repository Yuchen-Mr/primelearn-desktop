<script setup lang="ts">
import type { AccountDto } from '../../../shared/ipc'
import type { AccountRow, BoardSummary, PlanRow, TaskColumn } from '../view-types'

defineProps<{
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
function licenseTag(account: AccountDto): { text: string; cls: string } | null {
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

function planPill(status: PlanRow['status']): string {
  if (status === 'active') {
    return 'run'
  }

  return status === 'waiting' ? 'warn' : 'idle'
}

function planLabel(status: PlanRow['status']): string {
  if (status === 'active') {
    return '进行中'
  }
  if (status === 'waiting') {
    return '等待'
  }

  return status === 'blocked' ? '阻塞' : '待执行'
}
</script>

<template>
  <section class="accounts" :class="{ 'is-empty': rows.length === 0 }">
    <div v-if="rows.length" class="acct-head-row">
      <div class="c-name">账号</div>
      <div class="c-id">身份证</div>
      <div class="c-status">状态</div>
      <div class="metrics">
        <div v-for="column in taskColumns" :key="column.criterion" class="metric">
          {{ column.label }}
        </div>
      </div>
      <div class="score">今日积分</div>
    </div>

    <div class="acct-list" role="grid" aria-label="账号列表" tabindex="-1">
      <div
        v-for="row in rows"
        :key="row.account.id"
        class="acct-row"
        role="row"
        tabindex="0"
        :aria-selected="row.account.id === selectedId"
        :class="{ active: row.account.id === selectedId, dead: !row.account.enabled }"
        @click="emit('select', row.account.id)"
        @keydown.enter.prevent="emit('select', row.account.id)"
        @contextmenu.prevent.stop="emit('menu', $event, row.account)"
      >
        <div class="c-name">
          {{ row.account.name || '未登录' }}
          <span
            v-if="licenseTag(row.account)"
            class="lic-tag"
            :class="licenseTag(row.account)?.cls"
            :title="row.account.license?.message || ''"
          >
            {{ licenseTag(row.account)?.text }}
          </span>
        </div>
        <div class="c-id">{{ row.account.idCardMasked }}</div>
        <span class="pill" :class="row.status.cls">
          <span class="dot"></span>{{ row.status.text }}
        </span>
        <div class="metrics">
          <div v-for="(column, index) in taskColumns" :key="column.criterion" class="metric">
            <span :class="row.tasks[index].cls" :title="row.tasks[index].title">
              {{ row.tasks[index].value }}
            </span>
          </div>
        </div>
        <div class="score">
          <div class="score-num">
            <b>{{ row.score }}</b>
          </div>
        </div>
      </div>
    </div>

    <button class="acct-add" type="button" @click.stop="emit('add')">
      <span>＋</span>添加账号
    </button>

    <div v-if="rows.length" class="plan" aria-label="本轮待执行">
      <div class="plan-head">
        本轮待执行
        <span>依赖顺序：视频学习 → 知识学习 → 考试 → 签到重试</span>
      </div>
      <div v-for="(row, index) in planRows" :key="row.key" class="plan-row">
        <span class="idx">{{ index + 1 }}</span>
        <span class="t">{{ row.text }}</span>
        <span class="pill" :class="planPill(row.status)">{{ planLabel(row.status) }}</span>
      </div>
      <div v-if="planRows.length === 0" class="plan-row">
        <span class="t">今日任务已全部完成，等待下一次调度</span>
      </div>
      <div v-if="planMore > 0" class="plan-row">
        <span class="idx">+</span>
        <span class="t">其余 {{ planMore }} 项待执行</span>
      </div>
    </div>

    <div v-if="rows.length" class="board-sum" aria-label="对账汇总">
      <div>
        <span class="k">应得</span><b>{{ boardSummary.should || '—' }}</b>
      </div>
      <div>
        <span class="k">已到账</span><b>{{ boardSummary.received }}</b>
      </div>
      <div>
        <span class="k">缺口</span>
        <b :class="{ warn: boardSummary.gap > 0 }">{{
          boardSummary.should ? boardSummary.gap : '—'
        }}</b>
      </div>
      <div>
        <span class="k">有缺口</span><b>{{ boardSummary.gapAccounts }} 个账号</b>
      </div>
      <div class="right"><span class="k">下一轮</span><b>每 30 分钟扫描</b></div>
    </div>

    <div v-if="rows.length === 0" class="empty">
      <h3>还没有账号</h3>
      <p>添加账号后，程序会自动完成每日签到、学习与考试任务。</p>
      <button class="btn primary" type="button" @click.stop="emit('add')">添加账号</button>
    </div>
  </section>
</template>
