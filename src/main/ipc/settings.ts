import { ipcMain, Notification, shell } from 'electron'
import {
  SCHEDULER_CHANNELS,
  SETTINGS_CHANNELS,
  type BankCatalogDto,
  type ConnectionTestDto,
  type ExamBankDto,
  type ExamSettingsDto,
  type ExamStyleDto,
  type ExamYearDto,
  type IpcResult,
  type KnowledgeCategoryDto,
  type PaperPresetInfoDto,
  type ReadingArticleListDto,
  type ReadingCatalogDto,
  type SchedulerStatusDto
} from '../../shared/ipc'
import type { DailyScheduler } from '../automation/daily-scheduler'
import type { RunLogStore } from '../logging/run-log-store'
import type { SettingsStore } from '../storage/settings-store'

/** 题库链路读取器；每一步都复用第一个启用账号登录。 */
export interface BankReader {
  units(): Promise<BankCatalogDto>
  styles(unitId: string): Promise<ExamStyleDto[]>
  years(unitId: string, styleId: number, departmentId: string): Promise<ExamYearDto[]>
  banks(unitId: string, styleId: number, year: string, departmentId: string): Promise<ExamBankDto[]>
}

/** 阅读预设读取器；复用第一个启用账号登录。 */
export interface ReadingReader {
  categories(): Promise<ReadingCatalogDto>
  children(categoryId: string, departmentId: string): Promise<KnowledgeCategoryDto[]>
  articles(categoryId: string): Promise<ReadingArticleListDto>
}

/** 平台连接相关能力。 */
export interface PlatformGateway {
  /** 当前生效的平台地址（设置优先，其次环境变量）。 */
  getBaseUrl(): string
  /** 用第一个启用账号测试指定地址能否登录。 */
  testConnection(baseUrl: string): Promise<ConnectionTestDto>
}

function success<T>(data: T): IpcResult<T> {
  return { ok: true, data }
}

function failure(code: string, message: string): IpcResult<never> {
  return { ok: false, error: { code, message } }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function statusOf(scheduler: DailyScheduler | null, baseUrl: string): SchedulerStatusDto {
  if (!scheduler || !baseUrl) {
    return { available: false, running: false, paused: false }
  }

  return { available: true, ...scheduler.status() }
}

/** 注册设置读写与手动开始/停止 IPC。 */
export function registerSettingsIpc(
  settings: SettingsStore,
  getScheduler: () => DailyScheduler | null,
  readPapers: (bankId?: string) => Promise<PaperPresetInfoDto>,
  banks: BankReader,
  reading: ReadingReader,
  logStore: RunLogStore,
  logDir: string,
  platform: PlatformGateway
): void {
  ipcMain.handle(SETTINGS_CHANNELS.get, () => success(settings.get()))

  ipcMain.handle(SETTINGS_CHANNELS.bankUnits, async (): Promise<IpcResult<BankCatalogDto>> => {
    try {
      return success(await banks.units())
    } catch (error) {
      return failure('BANK_ERROR', describe(error))
    }
  })

  ipcMain.handle(
    SETTINGS_CHANNELS.bankStyles,
    async (_event, unitId: unknown): Promise<IpcResult<ExamStyleDto[]>> => {
      if (typeof unitId !== 'string' || !unitId) {
        return failure('INVALID_INPUT', '参数不正确')
      }

      try {
        return success(await banks.styles(unitId))
      } catch (error) {
        return failure('BANK_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(
    SETTINGS_CHANNELS.bankYears,
    async (
      _event,
      unitId: unknown,
      styleId: unknown,
      departmentId: unknown
    ): Promise<IpcResult<ExamYearDto[]>> => {
      if (
        typeof unitId !== 'string' ||
        !unitId ||
        typeof styleId !== 'number' ||
        typeof departmentId !== 'string'
      ) {
        return failure('INVALID_INPUT', '参数不正确')
      }

      try {
        return success(await banks.years(unitId, styleId, departmentId))
      } catch (error) {
        return failure('BANK_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(
    SETTINGS_CHANNELS.bankList,
    async (
      _event,
      unitId: unknown,
      styleId: unknown,
      year: unknown,
      departmentId: unknown
    ): Promise<IpcResult<ExamBankDto[]>> => {
      if (
        typeof unitId !== 'string' ||
        !unitId ||
        typeof styleId !== 'number' ||
        typeof year !== 'string' ||
        !year ||
        typeof departmentId !== 'string'
      ) {
        return failure('INVALID_INPUT', '参数不正确')
      }

      try {
        return success(await banks.banks(unitId, styleId, year, departmentId))
      } catch (error) {
        return failure('BANK_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(
    SETTINGS_CHANNELS.papers,
    async (_event, bankId: unknown): Promise<IpcResult<PaperPresetInfoDto>> => {
      if (bankId !== undefined && typeof bankId !== 'string') {
        return failure('INVALID_INPUT', '参数不正确')
      }

      try {
        return success(await readPapers(bankId))
      } catch (error) {
        return failure('PAPERS_ERROR', error instanceof Error ? error.message : String(error))
      }
    }
  )

  ipcMain.handle(
    SETTINGS_CHANNELS.save,
    (_event, input: Partial<ExamSettingsDto> | undefined): IpcResult<ExamSettingsDto> => {
      try {
        const saved = settings.save(input)
        // 保存后按新的保留天数立即清理一次日志
        logStore.prune(saved.logRetentionDays)
        return success(saved)
      } catch (error) {
        return failure('STORE_ERROR', error instanceof Error ? error.message : String(error))
      }
    }
  )

  ipcMain.handle(
    SETTINGS_CHANNELS.readingCategories,
    async (): Promise<IpcResult<ReadingCatalogDto>> => {
      try {
        return success(await reading.categories())
      } catch (error) {
        return failure('READING_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(
    SETTINGS_CHANNELS.readingChildren,
    async (
      _event,
      categoryId: unknown,
      departmentId: unknown
    ): Promise<IpcResult<KnowledgeCategoryDto[]>> => {
      if (typeof categoryId !== 'string' || !categoryId || typeof departmentId !== 'string') {
        return failure('INVALID_INPUT', '参数不正确')
      }

      try {
        return success(await reading.children(categoryId, departmentId))
      } catch (error) {
        return failure('READING_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(
    SETTINGS_CHANNELS.readingArticles,
    async (_event, categoryId: unknown): Promise<IpcResult<ReadingArticleListDto>> => {
      if (typeof categoryId !== 'string' || !categoryId) {
        return failure('INVALID_INPUT', '参数不正确')
      }

      try {
        return success(await reading.articles(categoryId))
      } catch (error) {
        return failure('READING_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(SETTINGS_CHANNELS.testNotification, (): IpcResult<{ shown: boolean }> => {
    if (!Notification.isSupported()) {
      return failure('NOT_SUPPORTED', '当前系统不支持通知')
    }

    new Notification({
      title: 'PrimeLearn',
      body: '这是一条测试通知'
    }).show()
    return success({ shown: true })
  })

  ipcMain.handle(
    SETTINGS_CHANNELS.openLogDir,
    async (): Promise<IpcResult<{ opened: boolean }>> => {
      const error = await shell.openPath(logDir)
      return error ? failure('OPEN_FAILED', error) : success({ opened: true })
    }
  )

  ipcMain.handle(
    SETTINGS_CHANNELS.testConnection,
    async (_event, baseUrl: unknown): Promise<IpcResult<ConnectionTestDto>> => {
      if (baseUrl !== undefined && typeof baseUrl !== 'string') {
        return failure('INVALID_INPUT', '参数不正确')
      }

      try {
        return success(await platform.testConnection(typeof baseUrl === 'string' ? baseUrl : ''))
      } catch (error) {
        return failure('CONNECTION_ERROR', describe(error))
      }
    }
  )

  ipcMain.handle(SCHEDULER_CHANNELS.status, () =>
    success(statusOf(getScheduler(), platform.getBaseUrl()))
  )

  ipcMain.handle(SCHEDULER_CHANNELS.start, () => {
    const scheduler = getScheduler()
    if (!scheduler || !platform.getBaseUrl()) {
      return failure('NO_BASE_URL', '请先在设置中填写平台地址')
    }

    const current = settings.get()
    if (!current.bankId || !current.paperId || !current.readingArticleId) {
      return failure('PRESET_INCOMPLETE', '请先在设置中完成题库、可考试卷和阅读预设后再开始运行')
    }

    scheduler.start()
    return success(statusOf(scheduler, platform.getBaseUrl()))
  })

  ipcMain.handle(SCHEDULER_CHANNELS.stop, () => {
    const scheduler = getScheduler()
    if (!scheduler) {
      return failure('NO_SCHEDULER', '未配置平台地址')
    }

    scheduler.stop()
    return success(statusOf(scheduler, platform.getBaseUrl()))
  })
}
