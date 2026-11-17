import type {
  AccountRuntimeDto,
  ExamRuntimeDto,
  RuntimeStepDto,
  RuntimeStepStatus
} from '../../shared/ipc'
import type { TaskBoard } from '../platform/types'
import { todayKey } from '../platform/exam-session-store'

/** 界面阶段条：准备（登录+题库）+ 7 项任务。 */
const DEFAULT_STEPS: Array<{ key: string; label: string }> = [
  { key: 'prepare', label: '准备' },
  { key: 'video', label: '视频学习' },
  { key: 'knowledge', label: '知识学习' },
  { key: 'mockExam', label: '模拟考试' },
  { key: 'mobileExam', label: '手机考试' },
  { key: 'studyTime', label: '练习时长' },
  { key: 'mobileExercises', label: '手机练习' },
  { key: 'checkin', label: '签到' }
]

/** 任务步骤与任务板条目的对应关系。 */
const TASK_STEPS: Array<{ key: string; criterion: string }> = [
  { key: 'video', criterion: 'Course' },
  { key: 'knowledge', criterion: 'StudyKnowledge' },
  { key: 'mockExam', criterion: 'MockExam' },
  { key: 'mobileExam', criterion: 'MobileExam' },
  { key: 'studyTime', criterion: 'StudyTime' },
  { key: 'mobileExercises', criterion: 'MobileExercises' },
  { key: 'checkin', criterion: 'CheckIn' }
]

/** 考试类任务：开始考试时统一置为“当前”。 */
const EXAM_TASK_KEYS = ['mockExam', 'mobileExam', 'studyTime', 'mobileExercises']

/** 旧阶段名到新步骤名的映射（准备=登录+题库；exams 特殊处理）。 */
const LEGACY_KEYS: Record<string, string> = {
  login: 'prepare',
  bank: 'prepare'
}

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

    let steps: RuntimeStepDto[]
    const phaseKey = LEGACY_KEYS[key] ?? key

    if (key === 'exams') {
      // 开始考试：把四个考试类任务标为“当前”（已完成的不动）；结束时交给任务板刷新
      steps =
        status === 'active'
          ? state.steps.map((step) =>
              EXAM_TASK_KEYS.includes(step.key) && step.status !== 'done'
                ? { ...step, status: 'active' as const }
                : step
            )
          : state.steps
    } else {
      steps = state.steps.map((step) =>
        step.key === phaseKey ? { ...step, status, message } : step
      )
    }

    this.write({
      ...state,
      // 只有正在执行的阶段才占据 phase，结束后保留最后一个阶段名便于展示。
      phase: status === 'active' ? phaseKey : state.phase,
      message: message || state.message,
      steps
    })
  }

  /**
   * 按任务板刷新 7 个任务步骤：达到上限记完成，正在做的保持“当前”，其余待执行。
   * 每场考试复核后都会调用，从而实现界面实时更新。
   */
  applyBoard(accountId: string, board: Pick<TaskBoard, 'items'>): void {
    const state = this.ensure(accountId)
    const byCriterion = new Map(board.items.map((item) => [item.criterion, item]))

    const steps = state.steps.map((step) => {
      const task = TASK_STEPS.find((entry) => entry.key === step.key)
      if (!task) {
        return step
      }

      const item = byCriterion.get(task.criterion)
      if (!item) {
        return step
      }

      const done =
        task.criterion === 'CheckIn'
          ? item.curAccumulate > 0
          : item.curAccumulate >= item.maxAccumulate
      const status: RuntimeStepStatus = done
        ? 'done'
        : step.status === 'failed' || step.status === 'blocked'
          ? step.status
          : step.status === 'active'
            ? 'active'
            : 'pending'
      const message =
        task.criterion === 'CheckIn'
          ? done
            ? '已签到'
            : '未签到'
          : `${item.curAccumulate}/${item.maxAccumulate}`

      return { ...step, status, message }
    })

    this.write({ ...state, steps })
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
