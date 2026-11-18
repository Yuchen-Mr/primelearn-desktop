<script setup lang="ts">
import { computed } from 'vue'
import type { BoardSummary, DetailView, TaskCell, TaskColumn } from '../view-types'

const props = defineProps<{
  view: DetailView | null
  tasks: TaskCell[]
  columns: readonly TaskColumn[]
  boardSummary: BoardSummary
}>()

/** criterion → 中文名；缺失时回退 criterion。 */
const labelOf = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const column of props.columns) {
    map[column.criterion] = column.label
  }
  return map
})

/** 任务状态：ok=完成，warn/run=进行中，其余待执行。 */
const taskStateCache = new WeakMap<TaskCell, 'done' | 'active' | 'pending'>()
function taskState(cell: TaskCell): 'done' | 'active' | 'pending' {
  const cached = taskStateCache.get(cell)
  if (cached) {
    return cached
  }
  const result = computeTaskState(cell)
  taskStateCache.set(cell, result)
  return result
}

function computeTaskState(cell: TaskCell): 'done' | 'active' | 'pending' {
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
          <div class="metric-v">{{ boardSummary.hasData ? boardSummary.should : '—' }}</div>
        </div>
        <div class="metric">
          <div class="metric-k">已到账</div>
          <div class="metric-v">{{ boardSummary.hasData ? boardSummary.received : '—' }}</div>
        </div>
        <div class="metric">
          <div class="metric-k">缺口</div>
          <div class="metric-v" :class="{ warn: boardSummary.gap > 0 }">
            {{ boardSummary.hasData ? boardSummary.gap : '—' }}
          </div>
        </div>
        <div class="metric">
          <div class="metric-k">待补任务</div>
          <div class="metric-v">
            {{ boardSummary.hasData ? (boardSummary.pendingTasks ?? 0) : '—' }}
          </div>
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
            {{
              view.hasRuntime
                ? view.stageLine
                : boardSummary.hasData
                  ? view.lastResult || '等待开始'
                  : '等待开始'
            }}
          </div>
        </div>
        <div class="now-timer">
          {{
            view.hasRuntime
              ? view.countdownText
              : boardSummary.hasData
                ? `${view.barPercent}%`
                : '—'
          }}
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

      <div>
        <dl class="kv">
          <dt>最后校验</dt>
          <dd>{{ view.lastLoginText }}</dd>
          <dt>上次结果</dt>
          <dd>{{ view.lastResultText }}</dd>
          <dt>授权</dt>
          <dd>{{ view.licenseText }}</dd>
          <dt>平台 ID</dt>
          <dd>{{ view.userId }}</dd>
          <dt>进度更新</dt>
          <dd>{{ view.progressTime }}</dd>
        </dl>
      </div>
    </div>

    <div v-else class="empty">选择左侧账号查看详情</div>
  </section>
</template>
