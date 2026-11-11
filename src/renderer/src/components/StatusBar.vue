<script setup lang="ts">
import type { SchedulerStatusDto } from '../../../shared/ipc'

defineProps<{
  accountCount: number
  enabledCount: number
  message: string
  schedulerState: SchedulerStatusDto
}>()

const emit = defineEmits<{
  openSettings: []
  toggleRun: []
}>()
</script>

<template>
  <footer class="statusbar">
    <span class="item"
      >本地账号 <b>{{ accountCount }}</b> · 启用 <b>{{ enabledCount }}</b></span
    >
    <span class="right">
      <span class="msg">{{ message }}</span>
      <button
        class="icon-btn"
        type="button"
        title="设置"
        aria-label="设置"
        @click.stop="emit('openSettings')"
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3"></circle>
          <path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
          ></path>
        </svg>
      </button>
      <button
        class="btn sm"
        :class="schedulerState.paused ? 'primary' : 'stop'"
        type="button"
        :disabled="!schedulerState.available"
        :title="schedulerState.available ? '' : '未配置平台地址'"
        @click.stop="emit('toggleRun')"
      >
        {{ schedulerState.paused ? '开始运行' : '停止运行' }}
      </button>
    </span>
  </footer>
</template>
