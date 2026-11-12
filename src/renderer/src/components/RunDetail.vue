<script setup lang="ts">
import { computed } from 'vue'
import type { DailyLogDto } from '../../../shared/ipc'
import type { BoardSummary, DetailView, TaskCell, TaskColumn } from '../view-types'

const props = defineProps<{
  view: DetailView | null
  tasks: TaskCell[]
  columns: readonly TaskColumn[]
  logs: DailyLogDto[]
  boardSummary: BoardSummary
}>()

const emit = defineEmits<{ openLogs: [] }>()

/** criterion → 中文名；缺失时回退 criterion。 */
const labelOf = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const column of props.columns) {
    map[column.criterion] = column.label
  }
  return map
})

/** 最近 3 条日志（其余点「查看全部」）。 */
const recentLogs = computed(() => props.logs.slice(-3).reverse())

/** 任务状态：ok=完成，warn/run=进行中，其余待执行。 */
function taskState(cell: TaskCell): 'done' | 'active' | 'pending' {
  if (cell.cls.includes('ok')) {
    return 'done'
  }
  if (cell.cls.includes('warn') || cell.cls.includes('run')) {
    return 'active'
  }
  return 'pending'
}

function statusClass(cls: string): string {
  if (cls === 'done' || cls === 'ok') return 'ok'
  if (cls === 'run' || cls === 'warn') return 'warn'
  if (cls === 'error' || cls === 'bad') return 'bad'
  return 'idle'
}

function logTime(at: number): string {
  return new Date(at).toLocaleTimeString('zh-CN', { hour12: false })
}
</script>

<template>
  <section class="panel" aria-label="运行详情">
    <div v-if="view" class="detail-body">
      <div class="detail-head">
        <div>
          <h1 class="detail-name">{{ view.name }}</h1>
          <div class="detail-sub">{{ view.idCardMasked }} · 最后运行 {{ view.lastLoginText }}</div>
        </div>
        <span class="status" :class="statusClass(view.status.cls)" style="margin-left: auto">
          <span class="dot"></span>{{ view.status.text }}
        </span>
      </div>

      <div class="metrics">
        <div class="metric">
          <div class="metric-k">应得</div>
          <div class="metric-v">{{ boardSummary.should || '—' }}</div>
        </div>
        <div class="metric">
          <div class="metric-k">已到账</div>
          <div class="metric-v">{{ boardSummary.received }}</div>
        </div>
        <div class="metric">
          <div class="metric-k">缺口</div>
          <div class="metric-v" :class="{ warn: boardSummary.gap > 0 }">
            {{ boardSummary.should ? boardSummary.gap : '—' }}
          </div>
        </div>
        <div class="metric">
          <div class="metric-k">有缺口账号</div>
          <div class="metric-v">{{ boardSummary.gapAccounts }}</div>
        </div>
      </div>

      <div v-if="props.tasks.length">
        <div class="section-label">今日 {{ props.tasks.length }} 项任务</div>
        <div class="tasks">
          <div
            v-for="cell in props.tasks"
            :key="cell.criterion"
            class="task"
            :data-state="taskState(cell)"
            :title="cell.title"
          >
            <span class="task-icon">
              <svg
                v-if="taskState(cell) === 'done'"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M20 6 9 17l-5-5"></path>
              </svg>
              <svg
                v-else
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="8"></circle>
              </svg>
            </span>
            <span class="task-name">{{ labelOf[cell.criterion] || cell.criterion }}</span>
            <span class="task-val">{{ cell.value }}</span>
          </div>
        </div>
      </div>

      <div class="now">
        <div>
          <div class="now-label">{{ view.hasRuntime ? '本场剩余挂机' : '当前状态' }}</div>
          <div class="now-value">
            {{ view.hasRuntime ? view.stageLine : view.lastResult || '等待开始' }}
          </div>
        </div>
        <div class="now-timer">
          {{ view.hasRuntime ? view.countdownText : `${view.barPercent}%` }}
        </div>
      </div>

      <template v-if="view.hasRuntime">
        <div class="progress" style="height: 4px">
          <i :style="{ width: `${view.barPercent}%` }"></i>
        </div>
        <div class="stages">
          <span
            v-for="(step, index) in view.steps"
            :key="step.key"
            class="stage"
            :data-state="
              step.cls === 'done' ? 'done' : step.cls === 'active' ? 'active' : 'pending'
            "
            :title="step.title"
          >
            <span class="node">{{ step.node }}</span
            >{{ step.label }}
            <span v-if="index < view.steps.length - 1" class="stage-sep"></span>
          </span>
        </div>
      </template>

      <div v-else>
        <dl class="kv">
          <dt>最后校验</dt>
          <dd>{{ view.lastLoginText }}</dd>
          <dt>最近结果</dt>
          <dd>{{ view.lastResult }}</dd>
          <dt>平台 ID</dt>
          <dd>{{ view.userId }}</dd>
          <dt>进度更新</dt>
          <dd>{{ view.progressTime }}</dd>
        </dl>
      </div>

      <div>
        <div class="log-head">
          <span class="section-label">最近日志（仅本次启动）</span>
          <button class="log-toggle" type="button" @click="emit('openLogs')">
            查看全部
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path d="m9 18 6-6-6-6" stroke-linecap="round" stroke-linejoin="round"></path>
            </svg>
          </button>
        </div>
        <div class="log-list">
          <div
            v-for="(entry, index) in recentLogs"
            :key="index"
            class="log-row"
            :data-level="entry.level"
          >
            <span class="log-time">{{ logTime(entry.at) }}</span>
            <span class="log-msg">{{ entry.message }}</span>
          </div>
          <div v-if="recentLogs.length === 0" class="log-row">
            <span class="log-time">—</span>
            <span class="log-msg">本次启动还没有日志</span>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="empty">选择左侧账号查看详情</div>
  </section>
</template>
