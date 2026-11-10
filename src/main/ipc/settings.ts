import { ipcMain } from 'electron'
import {
  SCHEDULER_CHANNELS,
  SETTINGS_CHANNELS,
  type BankCatalogDto,
  type ExamBankDto,
  type ExamSettingsDto,
  type ExamStyleDto,
  type ExamYearDto,
  type IpcResult,
  type PaperPresetInfoDto,
  type SchedulerStatusDto
} from '../../shared/ipc'
import type { DailyScheduler } from '../automation/daily-scheduler'
import type { SettingsStore } from '../storage/settings-store'

/** 题库链路读取器；每一步都复用第一个启用账号登录。 */
export interface BankReader {
  units(): Promise<BankCatalogDto>
  styles(unitId: string): Promise<ExamStyleDto[]>
  years(unitId: string, styleId: number, departmentId: string): Promise<ExamYearDto[]>
  banks(unitId: string, styleId: number, year: string, departmentId: string): Promise<ExamBankDto[]>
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

function statusOf(scheduler: DailyScheduler | null): SchedulerStatusDto {
  if (!scheduler) {
    return { available: false, running: false, paused: false }
  }

  return { available: true, ...scheduler.status() }
}

/** 注册设置读写与手动开始/停止 IPC。 */
export function registerSettingsIpc(
  settings: SettingsStore,
  getScheduler: () => DailyScheduler | null,
  readPapers: (bankId?: string) => Promise<PaperPresetInfoDto>,
  banks: BankReader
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
        return success(settings.save(input))
      } catch (error) {
        return failure('STORE_ERROR', error instanceof Error ? error.message : String(error))
      }
    }
  )

  ipcMain.handle(SCHEDULER_CHANNELS.status, () => success(statusOf(getScheduler())))

  ipcMain.handle(SCHEDULER_CHANNELS.start, () => {
    const scheduler = getScheduler()
    if (!scheduler) {
      return failure('NO_SCHEDULER', '未配置平台地址')
    }

    scheduler.start()
    return success(statusOf(scheduler))
  })

  ipcMain.handle(SCHEDULER_CHANNELS.stop, () => {
    const scheduler = getScheduler()
    if (!scheduler) {
      return failure('NO_SCHEDULER', '未配置平台地址')
    }

    scheduler.stop()
    return success(statusOf(scheduler))
  })
}
