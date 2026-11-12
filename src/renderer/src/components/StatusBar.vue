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
  const time = state.checkedAt
    ? new Date(state.checkedAt).toLocaleTimeString('zh-CN', { hour12: false })
    : '未校验'
  return `${state.message || '未校验'}（${time}）`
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
