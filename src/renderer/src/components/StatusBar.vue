<script setup lang="ts">
import type {
  LicenseStatusInfoDto,
  PlatformStatusInfoDto,
  SchedulerStatusDto
} from '../../../shared/ipc'

defineProps<{
  accountCount: number
  enabledCount: number
  message: string
  schedulerState: SchedulerStatusDto
  licenseState: LicenseStatusInfoDto | null
  platformState: PlatformStatusInfoDto | null
}>()

const emit = defineEmits<{
  openSettings: []
  toggleRun: []
}>()

/** 通道名称。 */
function channelLabel(state: LicenseStatusInfoDto | null): string {
  if (!state) {
    return '授权'
  }
  return state.channel === 'db' ? '数据库' : 'Edge 函数'
}

/** 连接状态：绿=已连接（显示速率），灰=未连接。 */
function connectedClass(connected: boolean | undefined): string {
  return connected ? 'ok' : 'idle'
}

/** 速率文案：已连接显示往返耗时，未连接显示「未连接」。 */
function rateText(latencyMs: number | null | undefined, connected: boolean | undefined): string {
  if (!connected || latencyMs === null || latencyMs === undefined) {
    return '未连接'
  }
  return latencyMs >= 1000 ? `${(latencyMs / 1000).toFixed(1)} s` : `${latencyMs} ms`
}

function channelTitle(state: LicenseStatusInfoDto | null): string {
  if (!state) {
    return '正在检测授权服务'
  }
  const parts = [state.channel === 'db' ? '数据库直连' : 'Edge 函数']
  if (state.connected && state.latencyMs !== null && state.latencyMs !== undefined) {
    parts.push(
      `延迟 ${state.latencyMs >= 1000 ? `${(state.latencyMs / 1000).toFixed(1)} s` : `${state.latencyMs} ms`}`
    )
  }
  if (state.checkedAt) {
    const time = new Date(state.checkedAt).toLocaleTimeString('zh-CN', { hour12: false })
    parts.push(`最近校验 ${time}`)
    if (state.ok === false && state.message) {
      parts.push(state.message)
    }
  } else {
    parts.push('尚未校验（开始运行或添加账号时自动校验）')
  }
  return parts.join(' · ')
}

function platformTitle(state: PlatformStatusInfoDto | null): string {
  if (!state || !state.url) {
    return '尚未配置平台地址'
  }
  return state.connected ? `平台连通：${state.url}` : `平台不可达：${state.url}`
}
</script>

<template>
  <footer class="statusbar">
    <span
      class="conn"
      :class="connectedClass(platformState?.connected)"
      :title="platformTitle(platformState)"
    >
      <span class="dot"></span><b>平台</b>
      <span class="rate">{{ rateText(platformState?.latencyMs, platformState?.connected) }}</span>
    </span>
    <span
      class="conn"
      :class="connectedClass(licenseState?.connected)"
      :title="channelTitle(licenseState)"
    >
      <span class="dot"></span><b>{{ channelLabel(licenseState) }}</b>
      <span class="rate">{{ rateText(licenseState?.latencyMs, licenseState?.connected) }}</span>
    </span>
    <span>账号 {{ accountCount }} · 启用 {{ enabledCount }}</span>
    <span class="spacer"></span>
    <span v-if="message" style="margin-right: 8px">{{ message }}</span>
    <button
      class="icon-btn"
      type="button"
      title="设置"
      aria-label="设置"
      @click.stop="emit('openSettings')"
    >
      <svg
        width="11"
        height="11"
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
      class="btn"
      :class="schedulerState.paused ? 'primary' : 'ghost'"
      type="button"
      :title="schedulerState.available ? '' : '请先在设置中填写平台地址'"
      @click.stop="emit('toggleRun')"
    >
      {{ schedulerState.paused ? '开始运行' : '停止运行' }}
    </button>
  </footer>
</template>
