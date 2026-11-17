import type {
  AccountRuntimeDto,
  ExamRuntimeDto,
  RuntimeStepDto,
  RuntimeStepStatus
} from '../../shared/ipc'
import { todayKey } from '../platform/exam-session-store'

/** 每日固定阶段，界面阶段条按此顺序展示。 */
const DEFAULT_STEPS: Array<{ key: string; label: string }> = [
  { key: 'login', label: '登录平台' },
  { key: 'bank', label: '对齐题库' },
  { key: 'video', label: '视频学习' },
  { key: 'knowledge', label: '知识学习' },
  { key: 'exams', label: '考试与练习' },
  { key: 'checkin', label: '签到' }
]

function createSteps(): RuntimeStepDto[] {
  return DEFAULT_STEPS.map((step) => ({ ...step, status: 'pending', message: '' }))
}

/** 内存中的运行状态表；只存展示信息，不落盘。 */
export class RuntimeRegistry {
  private readonly states = new Map<string, AccountRuntimeDto>()
  private listener: ((state: AccountRuntimeDto) => void) | null = null

  setListener(listener: ((state: AccountRuntimeDto) => void) | null): void {
    this.listener = listener
  }

  list(): AccountRuntimeDto[] {
    return [...this.states.values()]
  }

  begin(accountId: string, dateKey = todayKey()): void {
    this.write({
      accountId,
      dateKey,
      status: 'running',
      phase: '',
      message: '准备运行',
      updatedAt: Date.now(),
      steps: createSteps(),
      exam: null
    })
  }

  step(accountId: string, key: string, status: RuntimeStepStatus, message: string): void {
    const state = this.ensure(accountId)
    const steps = state.steps.map((step) =>
      step.key === key ? { ...step, status, message } : step
    )

    this.write({
      ...state,
      // 只有正在执行的阶段才占据 phase，结束后保留最后一个阶段名便于展示。
      phase: status === 'active' ? key : state.phase,
      message: message || state.message,
      steps
    })
  }

  setExam(accountId: string, exam: ExamRuntimeDto | null): void {
    const state = this.ensure(accountId)
    this.write({ ...state, exam })
  }

  finish(accountId: string, status: 'completed' | 'idle' | 'failed', message: string): void {
    const state = this.ensure(accountId)
    this.write({
      ...state,
      status,
      phase: status === 'completed' ? 'done' : state.phase,
      message,
      exam: null
    })
  }

  fail(accountId: string, message: string): void {
    const state = this.ensure(accountId)
    const steps = state.steps.map((step) =>
      step.status === 'active' ? { ...step, status: 'failed' as const, message } : step
    )
    this.write({ ...state, status: 'failed', message, steps, exam: null })
  }

  private ensure(accountId: string): AccountRuntimeDto {
    const existing = this.states.get(accountId)
    if (existing) {
      return existing
    }

    const created: AccountRuntimeDto = {
      accountId,
      dateKey: todayKey(),
      status: 'idle',
      phase: '',
      message: '',
      updatedAt: Date.now(),
      steps: createSteps(),
      exam: null
    }
    this.states.set(accountId, created)
    return created
  }

  private write(state: AccountRuntimeDto): void {
    const next = { ...state, updatedAt: Date.now() }
    this.states.set(next.accountId, next)

    try {
      this.listener?.(next)
    } catch (error) {
      console.warn('[运行状态] 推送失败', error)
    }
  }
}
