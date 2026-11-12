<script setup lang="ts">
import type { LicenseStatusInfoDto, SchedulerStatusDto } from '../../../shared/ipc'

defineProps<{
  accountCount: number
  enabledCount: number
  message: string
  schedulerState: SchedulerStatusDto
  licenseState: LicenseStatusInfoDto | null
}>()

const emit = defineEmits<{
  openSettings: []
  toggleRun: []
}>()

/** 授权通道名称。 */
function channelLabel(state: LicenseStatusInfoDto | null): string {
  if (!state) {
    return '未检测'
  }
  return state.channel === 'db' ? '数据库直连' : 'Edge 函数'
}

/** 通道连通状态：绿=最近一次校验通过，红=失败，灰=未校验。 */
function channelClass(state: LicenseStatusInfoDto | null): string {
  if (!state || state.ok === null) {
    return 'idle'
  }
  return state.ok ? 'ok' : 'bad'
}

function channelTitle(state: LicenseStatusInfoDto | null): string {
  if (!state) {
    return '尚未进行授权校验'
  }
  const time = state.checkedAt
    ? new Date(state.checkedAt).toLocaleTimeString('zh-CN', { hour12: false })
    : '未校验'
  return `${state.message || '未校验'}（${time}）`
}
</script>

<template>
  <footer class="statusbar">
    <span class="item"
      >本地账号 <b>{{ accountCount }}</b> · 启用 <b>{{ enabledCount }}</b></span
    >
    <span class="item lic" :class="channelClass(licenseState)" :title="channelTitle(licenseState)">
      <span class="lic-dot"></span>授权 <b>{{ channelLabel(licenseState) }}</b>
    </span>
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
        :title="schedulerState.available ? '' : '请先在设置中填写平台地址'"
        @click.stop="emit('toggleRun')"
      >
        {{ schedulerState.paused ? '开始运行' : '停止运行' }}
      </button>
    </span>
  </footer>
</template>
