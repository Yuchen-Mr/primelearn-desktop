import type { AccountLicenseDto, TaskProgressItemDto } from './ipc'

/** 任务是否算完成：签到按「今日得过分 > 0」，其余按达到上限。 */
export function isTaskComplete(
  task: Pick<TaskProgressItemDto, 'criterion' | 'cur' | 'max'>
): boolean {
  return task.criterion === 'CheckIn' ? task.cur > 0 : task.cur >= task.max
}

/** 详情顶部四格（应得 / 已到账 / 缺口 / 待补任务）。 */
export interface BoardSummary {
  should: number
  received: number
  gap: number
  hasGap: number
  pendingTasks: number
}

export interface BoardSummaryInput {
  tasks: TaskProgressItemDto[]
  /** 首页今日积分；未读到时为 null。 */
  todayPoints: number | null
  /** 连续签到天数（接口值代表「今天之前」的连续天数）。 */
  consecutiveSignDays?: number | null
}

/**
 * 根据任务板快照计算四格。
 *
 * 规则：
 * - 应得 = 其他任务满分之和 + 今日签到潜力（已签按实际得分，未签按 min(上限, 连续天数+1)，最少 1）；
 * - 已到账 = max(快照今日积分, 任务板已得合计)，避免快照滞后导致显示 0；
 * - 待补任务按完成判据算（签到 cur>0 即完成）。
 */
export function summarizeBoard(input: BoardSummaryInput): BoardSummary {
  const { tasks } = input
  const otherMax = tasks
    .filter((item) => item.criterion !== 'CheckIn')
    .reduce((sum, item) => sum + item.max, 0)
  const signTask = tasks.find((item) => item.criterion === 'CheckIn')
  const totalMax = tasks.reduce((sum, item) => sum + item.max, 0)
  const days = input.consecutiveSignDays ?? 0
  const signCur = signTask?.cur ?? 0
  const signPotential = signTask
    ? signCur > 0
      ? Math.min(signTask.max, signCur)
      : Math.min(signTask.max, Math.max(1, days + 1))
    : 0
  const should = signTask ? otherMax + signPotential : totalMax

  const boardSum = tasks.reduce((sum, item) => sum + Math.min(item.cur, item.max), 0)
  const received = Math.max(input.todayPoints ?? 0, boardSum)
  const pendingTasks = tasks.filter((item) => !isTaskComplete(item)).length
  const gap = Math.max(0, should - received)

  return { should, received, gap, hasGap: gap > 0 ? 1 : 0, pendingTasks }
}

/** 本账号授权说明（有效期按账号各自不同）。 */
export function describeLicense(license?: AccountLicenseDto | null): string {
  if (!license) {
    return '未校验'
  }
  const date = license.expiresAt ? new Date(license.expiresAt).toLocaleDateString('zh-CN') : ''
  const expired =
    license.status === 'active' && !!license.expiresAt && license.expiresAt <= Date.now()
  if (license.status === 'expired' || expired) {
    return date ? `已于 ${date} 到期` : '已到期'
  }
  switch (license.status) {
    case 'active':
      return date ? `有效至 ${date}${license.offline ? '（离线核验）' : ''}` : '已授权'
    case 'revoked':
      return '已撤销'
    case 'unreachable':
      return '授权服务不可达'
    case 'invalid':
      return '授权校验异常'
    default:
      return '未授权'
  }
}
