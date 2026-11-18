<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { DailyLogDto, LogLevel } from '../../../shared/ipc'

const props = defineProps<{ logs: DailyLogDto[] }>()

const logFilter = ref<'all' | LogLevel>('all')
const logsCollapsed = ref(false)
const logBodyEl = ref<HTMLElement | null>(null)
/** 用户没往上翻时自动跟随最新日志。 */
const logFollowTail = ref(true)

const visibleLogs = computed(() =>
  props.logs.filter((entry) => logFilter.value === 'all' || entry.level === logFilter.value)
)
const warnCount = computed(() => props.logs.filter((entry) => entry.level === 'warn').length)
const errorCount = computed(() => props.logs.filter((entry) => entry.level === 'error').length)

function formatLogTime(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 距底部 24px 内视为跟随最新日志。 */
function onLogScroll(): void {
  const el = logBodyEl.value
  if (!el) {
    return
  }

  logFollowTail.value = el.scrollHeight - el.scrollTop - el.clientHeight < 24
}

async function scrollLogsToBottom(): Promise<void> {
  await nextTick()
  const el = logBodyEl.value
  if (el) {
    el.scrollTop = el.scrollHeight
  }
}

watch(
  () => props.logs[props.logs.length - 1],
  () => {
    if (logFollowTail.value && !logsCollapsed.value) {
      void scrollLogsToBottom()
    }
  }
)

watch(logsCollapsed, (collapsed) => {
  if (!collapsed && logFollowTail.value) {
    void scrollLogsToBottom()
  }
})
</script>

<template>
  <section class="logs" :class="{ collapsed: logsCollapsed }">
    <div class="logs-head">
      <span>运行日志</span>
      <span class="muted">
        {{ logs.length }} 条 · {{ warnCount }} 条告警<template v-if="errorCount">
          · {{ errorCount }} 条错误</template
        >
      </span>
      <div class="filters">
        <button
          class="chip"
          :class="{ active: logFilter === 'all' }"
          type="button"
          @click="logFilter = 'all'"
        >
          全部
        </button>
        <button
          class="chip"
          :class="{ active: logFilter === 'write' }"
          type="button"
          @click="logFilter = 'write'"
        >
          写操作
        </button>
        <button
          class="chip"
          :class="{ active: logFilter === 'warn' }"
          type="button"
          @click="logFilter = 'warn'"
        >
          告警
        </button>
        <button
          class="chip"
          :class="{ active: logFilter === 'error' }"
          type="button"
          @click="logFilter = 'error'"
        >
          错误
        </button>
      </div>
      <button
        class="logs-chev"
        type="button"
        :aria-expanded="!logsCollapsed"
        :aria-label="logsCollapsed ? '展开日志' : '收起日志'"
        @click="logsCollapsed = !logsCollapsed"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6"></path>
        </svg>
      </button>
    </div>
    <div ref="logBodyEl" class="log-body" @scroll="onLogScroll">
      <div
        v-for="entry in visibleLogs"
        :key="`${entry.at}-${entry.account}-${entry.message}`"
        class="log"
        :class="entry.level"
      >
        <span class="log-time">{{ formatLogTime(entry.at) }}</span>
        <span class="log-who">{{ entry.account }}</span>
        <span class="log-text">{{ entry.message }}</span>
      </div>
      <div v-if="visibleLogs.length === 0" class="log-empty">暂无日志</div>
    </div>
  </section>
</template>
