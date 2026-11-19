import {
  app,
  shell,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  nativeImage,
  net,
  safeStorage,
  session,
  screen
} from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import iconTray from '../../resources/icon.png?asset'
import { DailyOrchestrator } from './automation/daily-orchestrator'
import { formatError } from './platform/format'
import { DailyRunStore } from './automation/daily-run-store'
import { DailyScheduler } from './automation/daily-scheduler'
import { RuntimeRegistry } from './automation/runtime-registry'
import { TelemetryWriter } from './logging/telemetry'
import { computeRunDeadline } from './automation/run-window'
import { registerAccountIpc } from './ipc/accounts'
import { LicenseCache } from './license/license-cache'
import {
  LicenseClient,
  isSameLocalDay,
  type LicenseChecker,
  type LicenseVerdict
} from './license/license-client'
import { DEFAULT_LICENSE_ENDPOINT, LICENSE_PUBLIC_KEY_BASE64 } from './license/license-config'
import { LicenseService, isLicenseAllowed } from './license/license-service'
import { registerLicenseIpc } from './ipc/license'
import { registerPlatformIpc } from './ipc/platform'
import { registerLogsIpc } from './ipc/logs'
import { registerSettingsIpc, type BankReader, type ReadingReader } from './ipc/settings'
import { ensureExamBank } from './platform/bank-switch'
import {
  LICENSE_STATE_CHANNEL,
  PLATFORM_STATE_CHANNEL,
  DAILY_EVENT_CHANNEL,
  RUNTIME_CHANNEL,
  SCHEDULER_STATE_CHANNEL,
  type DailyLogDto,
  type PaperPresetInfoDto
} from '../shared/ipc'
import { classifyLogLevel, RunLogStore } from './logging/run-log-store'
import { redactSensitive } from './logging/redact'
import { HttpArchiveStore } from './logging/http-archive'
import { setHttpArchiveSink } from './platform/http'
import { PlatformClient } from './platform/client'
import { quicOriginFor } from './license/license-quic'
import { tcpPing } from './platform/ping'
import { PlatformHealth } from './platform/platform-health'
import { WriteGate } from './platform/write-gate'
import { ExamSessionStore, storeFileKey, todayKey } from './platform/exam-session-store'
import { ProgressStore, createProgressSnapshot } from './platform/progress-store'
import { PaperMetaStore } from './platform/paper-meta-store'
import { AccountStore, type SecretCipher } from './storage/account-store'
import { SettingsStore } from './storage/settings-store'

/**
 * 授权服务走 HTTP/3：目标网络的 TCP 握手会被重置，而 Cloudflare 的 DNS 记录已声明
 * alpn="h3,h2"。必须在 app ready 之前设置，故放在模块顶层。
 */
const licenseQuicOrigin = quicOriginFor(DEFAULT_LICENSE_ENDPOINT)
if (licenseQuicOrigin) {
  app.commandLine.appendSwitch('enable-quic')
  app.commandLine.appendSwitch('origin-to-force-quic-on', licenseQuicOrigin)
}

process.on('unhandledRejection', (reason) => {
  console.warn('[未处理异常]', reason)
})

let scheduler: DailyScheduler | null = null
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
/** 关闭到托盘的一次性提示标记（每次启动提示一次）。 */
let trayHintShown = false

/** 每日整轮截止时间：默认 05:30；已过则按「现在 + 90 分钟」计算（手动运行）。 */

/** 系统通知（通知开关开启时才发）。 */
function showAppNotification(title: string, body: string): void {
  try {
    const settings = settingsRef
    if (!settings || !settings.get().notifyOnFailure) {
      return
    }
    if (Notification.isSupported()) {
      new Notification({ title, body }).show()
    }
  } catch {
    // 通知失败不影响运行
  }
}

/** settings 模块级引用；在 app.ready 时赋值。 */
let settingsRef: SettingsStore | null = null

/** Electron App 附加字段：标记是否正在退出（关闭窗口时据此决定隐藏还是关闭）。 */
interface AppWithQuitFlag {
  isQuitting?: boolean
}

function markQuitting(): void {
  ;(app as typeof app & AppWithQuitFlag).isQuitting = true
}

function isQuitting(): boolean {
  return (app as typeof app & AppWithQuitFlag).isQuitting === true
}

/** 联调参数：按需覆盖挂机秒数/场次/签到重试，不设置时用默认值。 */
function envNumber(name: string, fallback?: number): number | undefined {
  const raw = process.env[name]?.trim()
  if (!raw) {
    return fallback
  }

  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

/** 开发环境读取项目根目录 .env；已存在的环境变量优先。 */
function loadDevEnv(): void {
  const candidates = [join(app.getAppPath(), '.env'), join(process.cwd(), '.env')]
  const envPath = candidates.find((path) => existsSync(path))
  if (!envPath) {
    return
  }

  const content = readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '')
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }

    const separator = trimmed.indexOf('=')
    if (separator <= 0) {
      continue
    }

    const key = trimmed.slice(0, separator).trim()
    const value = trimmed.slice(separator + 1).trim()
    if (process.env[key] === undefined) {
      process.env[key] = value
    }
  }
}

/** 进程启动时间，用于打印首屏耗时。 */
const appStartedAt = Date.now()

function createWindow(): BrowserWindow {
  // 按设计原型 1440×900 打开；屏幕装不下时缩到可用区域内
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const width = Math.max(1180, Math.min(1440, workArea.width - 40))
  const height = Math.max(620, Math.min(900, workArea.height - 40))

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 1180,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    title: 'PrimeLearn',
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      sandbox: true
    }
  })

  win.on('ready-to-show', () => {
    win.show()
    console.log(`[启动] 窗口显示（${Date.now() - appStartedAt} ms）`)
  })

  // 关闭隐藏到托盘：常驻后台继续调度
  win.on('close', (event) => {
    if (!isQuitting()) {
      event.preventDefault()
      win.hide()
      showTrayHintOnce()
    }
  })

  win.webContents.setWindowOpenHandler((details) => {
    // 只允许打开 http/https 外链，拒绝 file:// 与自定义协议
    if (/^https?:\/\//i.test(details.url)) {
      shell.openExternal(details.url).catch(() => undefined)
    }
    return { action: 'deny' }
  })

  // 阻止窗口内导航到非应用页面（本地文件或开发服务器除外）
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const rendererRoot = pathToFileURL(join(__dirname, '../renderer/')).toString()
  const isAllowedNavigation = (target: string): boolean => {
    if (target.startsWith(rendererRoot)) {
      return true
    }
    return !!devUrl && target.startsWith(devUrl)
  }
  const guardNavigation = (event: Electron.Event, url: string): void => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault()
    }
  }
  win.webContents.on('will-navigate', guardNavigation)
  win.webContents.on('will-redirect', guardNavigation)

  // HMR for renderer base on electron-vite usage
  // see https://github.com/alex8088/electron-vite
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

/** 创建托盘：左键显示窗口，右键菜单含 开始/停止 与退出。 */
/** 关闭到托盘时提示一次：程序仍在后台运行。 */
function showTrayHintOnce(): void {
  if (trayHintShown || !tray) {
    return
  }
  trayHintShown = true
  try {
    const running = scheduler?.status().paused === false
    tray.displayBalloon({
      icon: nativeImage.createFromPath(iconTray),
      title: running ? 'PrimeLearn 仍在后台运行' : '已最小化到托盘',
      content: running
        ? '任务会继续执行。点击托盘图标恢复窗口，右键可退出。'
        : '当前未开始运行。点击托盘图标打开窗口，点「开始运行」后才会自动执行。'
    })
  } catch {
    // 气泡通知失败不影响运行
  }
}

function createTray(): void {
  tray = new Tray(iconTray)
  tray.setToolTip('PrimeLearn')

  tray.on('click', () => showMainWindow())
  tray.on('right-click', () => refreshTrayMenu())
  refreshTrayMenu()
}

/** 按当前调度状态刷新托盘菜单。 */
function refreshTrayMenu(): void {
  if (!tray) {
    return
  }

  const running = scheduler?.status().running ?? false
  const paused = scheduler?.status().paused ?? false
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主窗口', click: () => showMainWindow() },
      { type: 'separator' },
      {
        label: running && !paused ? '停止运行' : '开始运行',
        enabled: !!scheduler,
        click: () => {
          if (!scheduler) {
            return
          }
          if (running && !paused) {
            scheduler.stop()
          } else {
            scheduler.start()
          }
        }
      },
      { type: 'separator' },
      { label: '退出', click: () => quitApp() }
    ])
  )
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow()
    return
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }
  mainWindow.show()
  mainWindow.focus()
}

/** 从托盘退出：置位退出标记后关闭窗口。 */
function quitApp(): void {
  markQuitting()
  app.quit()
}

/** 多账号无人值守调度：账号来自 accounts.json，凭据用 safeStorage 加解密。 */
function createDailyScheduler(
  getWindow: () => BrowserWindow | null,
  accounts: AccountStore,
  getBaseUrl: () => string,
  dataDir: string,
  runtime: RuntimeRegistry,
  settings: SettingsStore,
  logStore: RunLogStore,
  license: LicenseService
): DailyScheduler {
  const send = (message: string, account = ''): void => {
    const safeMessage = redactSensitive(message)
    const safeAccount = redactSensitive(account)
    console.log(`[每日]${safeAccount ? `[${safeAccount}]` : ''} ${safeMessage}`)
    const entry: DailyLogDto = {
      at: Date.now(),
      level: classifyLogLevel(safeMessage),
      account: safeAccount,
      message: safeMessage
    }
    logStore.append(entry)
    const win = getWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(DAILY_EVENT_CHANNEL, entry)
    }
  }

  /** 授权不可用提示按「账号+日期」去重，避免每 30 分钟刷屏 */
  const licenseSkipNotified = new Set<string>()

  runtime.setListener((state) => {
    const win = getWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(RUNTIME_CHANNEL, state)
    }
  })

  /** 授权校验：并发 + 8 秒整体超时；超时用本地缓存（仅同日、未过期）兜底；60 秒内复用。 */
  let recentLicenseVerdicts: Map<string, LicenseVerdict> | null = null
  let recentLicenseAt = 0
  const readLicenseVerdicts = async (): Promise<Map<string, LicenseVerdict>> => {
    const now = Date.now()
    if (recentLicenseVerdicts && now - recentLicenseAt < 15_000) {
      return recentLicenseVerdicts
    }

    const raced = await Promise.race([
      license.checkAll(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8_000))
    ])
    if (raced) {
      for (const [id, verdict] of raced) {
        if (verdict.status === 'active' && verdict.expiresAt && verdict.expiresAt <= Date.now()) {
          raced.set(id, { ...verdict, status: 'expired', message: '授权已到期' })
        }
      }
      recentLicenseVerdicts = raced
      recentLicenseAt = Date.now()
      return raced
    }

    const enabled = accounts.list().filter((account) => account.enabled)
    const fallback = new Map<string, LicenseVerdict>()
    for (const account of enabled) {
      const cached = license.cached(account.id)
      const usable =
        !!cached &&
        cached.status === 'active' &&
        !!cached.expiresAt &&
        cached.expiresAt > now &&
        isSameLocalDay(cached.verifiedAt, now)
      fallback.set(
        account.id,
        usable && cached
          ? { ...cached, offline: true, message: '授权校验超时，使用今日已核验的授权继续' }
          : {
              status: 'unknown',
              expiresAt: cached?.expiresAt ?? null,
              verifiedAt: now,
              offline: true,
              message: '授权校验超时，且无当日本地授权'
            }
      )
    }
    return fallback
  }

  // 联调时可临时压缩墙钟时间；不设置这些环境变量时完全走默认值。
  const holdOverrideSeconds = envNumber('PRIMELEARN_HOLD_SECONDS')
  const forcedSessions = envNumber('PRIMELEARN_FORCED_SESSIONS')
  const checkinRetries = envNumber('PRIMELEARN_CHECKIN_RETRIES', 5)
  const checkinDelaySeconds = envNumber('PRIMELEARN_CHECKIN_DELAY_SECONDS', 300)

  if (is.dev) {
    seedDevAccount(accounts)
  }

  const dailyScheduler = new DailyScheduler({
    onStateChange: (status) => {
      const win = getWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send(SCHEDULER_STATE_CHANNEL, { available: true, ...status })
      }
      refreshTrayMenu()
    },
    todayStatus: async () => {
      const dateKey = todayKey()
      const enabled = accounts.list().filter((account) => account.enabled)
      if (enabled.length === 0) {
        return 'complete' as const
      }

      let missing = false
      for (const account of enabled) {
        if (!account.userId) {
          return 'unknown' as const
        }

        const snapshot = new ProgressStore(
          join(dataDir, 'progress', `${storeFileKey(account.userId)}.json`)
        ).load()
        if (!snapshot || snapshot.accountKey !== account.userId || snapshot.dateKey !== dateKey) {
          missing = true
          continue
        }

        const incomplete = snapshot.tasks.some((task) =>
          task.criterion === 'CheckIn'
            ? task.curAccumulate <= 0
            : task.curAccumulate < task.maxAccumulate
        )
        if (incomplete) {
          return 'pending' as const
        }
      }

      return missing ? ('unknown' as const) : ('complete' as const)
    },
    run: async (_trigger, signal) => {
      const baseUrl = getBaseUrl()
      if (!baseUrl) {
        send('未配置平台地址，本次不执行；请先在设置中填写平台地址')
        // 配置缺失不算执行失败，不做退避
        return true
      }

      if (!accounts.list().some((account) => account.enabled)) {
        send('尚未添加账号，请先添加并启用账号')
        // 配置缺失不算执行失败，不做退避
        return true
      }

      const examSettings = settings.get()
      const paperMeta = new PaperMetaStore(join(dataDir, 'paper-meta.json'))
      const missing: string[] = []
      if (!examSettings.bankId) missing.push('题库')
      if (!examSettings.paperId) missing.push('可考试卷')
      if (!examSettings.readingArticleId) missing.push('阅读文章')
      if (missing.length > 0) {
        send(`预设未完成：缺少${missing.join('、')}；本次不执行，请先在设置中补全`)
        // 配置缺失不算执行失败，不做退避
        return true
      }

      // 跳过今日已完成的账号，避免周期扫描重复开考
      const dateKey = todayKey()
      const completedIds = new Set(
        accounts
          .list()
          .filter((item) => item.enabled && item.userId)
          .filter((item) => {
            const state = new DailyRunStore(
              join(dataDir, 'daily-runs', `${storeFileKey(item.userId)}.json`)
            ).load()
            return (
              !!state &&
              state.accountKey === item.userId &&
              state.dateKey === dateKey &&
              state.complete
            )
          })
          .map((item) => item.id)
      )

      const credentials = accounts
        .enabledCredentials()
        .filter((account) => !completedIds.has(account.id))
      if (credentials.length === 0) {
        send(`所有启用账号今日均已完成（${completedIds.size} 个），本次无需执行`)
        return true
      }
      if (signal.aborted) {
        send('已收到停止指令，本次未开始任何账号')
        return true
      }

      await warnIfClockSkewed(baseUrl, send)

      // 授权校验：复用近期结果（60 秒内），否则并发校验并有 8 秒上限
      const verdicts = await readLicenseVerdicts()

      const runnable: typeof credentials = []
      for (const account of credentials) {
        if (signal.aborted) {
          break
        }

        const verdict =
          verdicts.get(account.id) ??
          ({
            status: 'unknown' as const,
            expiresAt: null,
            verifiedAt: Date.now(),
            offline: true,
            message: '授权状态未知'
          } as const)
        if (isLicenseAllowed(verdict)) {
          runnable.push(account)
          if (verdict.offline) {
            send('授权服务不可达，使用今日已验证的授权继续运行', account.name)
          }
          continue
        }

        runtime.step(account.id, 'login', 'blocked', `授权不可用：${verdict.message}`)
        const noticeKey = `${todayKey()}:${account.id}`
        if (!licenseSkipNotified.has(noticeKey)) {
          licenseSkipNotified.add(noticeKey)
          send(`本次不执行：${verdict.message}`, account.name)
        }
      }

      // 被跳过的账号（授权不可用等）：仍尝试登录刷新一次任务板快照，
      // 让界面能看到“今日真实进度”，避免长期挂机显示旧数据
      for (const account of credentials) {
        if (runnable.includes(account)) {
          continue
        }
        try {
          const client = new PlatformClient({
            baseUrl,
            idCard: account.idCard,
            password: account.password
          })
          const { login } = await client.login()
          const board = await client.getTaskBoard()
          let todayPoints: number | null = null
          try {
            todayPoints = (await client.refreshFirstIndex()).todayPoints
          } catch (error) {
            console.warn('[同步] 读取今日积分失败', error)
          }
          new ProgressStore(join(dataDir, 'progress', `${storeFileKey(login.userId)}.json`)).save(
            createProgressSnapshot(login.userId, board, todayPoints, todayKey())
          )
        } catch (error) {
          console.warn('[同步] 刷新被跳过账号快照失败', error)
        }
      }

      if (runnable.length === 0) {
        const blockedNames = credentials.map((account) => account.name).join('、')
        send(
          `本次无可用账号（${blockedNames} 授权不可用），已跳过本次执行；` +
            '调度保持运行，续期后下次扫描/次日会继续，不影响其它账号'
        )
        // 不停止调度：无人值守时次日日切仍需自动执行；已完成的账号不受影响
        return true
      }

      const gate = new WriteGate(60_000, 2)
      const deadlineAt = computeRunDeadline()
      send(
        `本次截止时间：${new Date(deadlineAt).toLocaleTimeString('zh-CN', { hour12: false })}` +
          '（临近截止不再开新场）'
      )

      interface PreparedAccount {
        account: (typeof credentials)[number]
        label: string
        client: PlatformClient
        accountKey: string
        progressStore: ProgressStore
        /** 已连续签到天数，用于推算今日积分上限。 */
        signDays: number | null
      }

      const prepared: PreparedAccount[] = []

      // 第一步：串行登录 + 对齐题库；写操作密集，避免并发登录触发平台限流。
      for (const [index, account] of runnable.entries()) {
        if (signal.aborted) {
          send('已收到停止指令，剩余账号不再执行')
          break
        }

        const label = account.name || `账号${index + 1}`
        try {
          runtime.begin(account.id)
          runtime.step(account.id, 'login', 'active', '正在登录')

          const client = new PlatformClient({
            baseUrl,
            idCard: account.idCard,
            password: account.password,
            gate
          })

          // 平台用户 ID 要登录后才知道，快照路径在登录后再确定。
          let accountKey = ''
          let progressStore: ProgressStore | null = null
          /** 已连续签到天数：决定今日签到可达上限（1/2/3 分）。 */
          let signDays: number | null = null
          client.setBoardObserver(({ board, todayPoints }) => {
            if (!accountKey || !progressStore) {
              return
            }
            progressStore.save(
              createProgressSnapshot(accountKey, board, todayPoints, todayKey(), signDays)
            )
          })

          const { login, firstIndex } = await client.login()
          accounts.markLogin(account.id, login.userId, login.userName)
          accountKey = login.userId
          progressStore = new ProgressStore(
            join(dataDir, 'progress', `${storeFileKey(accountKey)}.json`)
          )
          runtime.step(account.id, 'login', 'done', `登录成功：${login.userName}`)

          try {
            signDays = (await client.getSignInInfo()).continuousDays
          } catch {
            signDays = null
          }

          const accountLabel = login.userName || label
          send(
            `登录成功（当前题库：${firstIndex.bankName || '未知'}，今日 ${firstIndex.todayPoints} 分）`,
            accountLabel
          )

          if (examSettings.bankId) {
            runtime.step(
              account.id,
              'bank',
              'active',
              `对齐题库：${examSettings.bankName || examSettings.bankId}`
            )
            const bank = await ensureExamBank(
              client,
              examSettings.bankId,
              (message) => send(message, accountLabel),
              {
                signal,
                // 复用登录时读到的首页信息，省一次请求
                current: {
                  examTypeId: firstIndex.examTypeId,
                  bankName: firstIndex.bankName
                }
              }
            )
            if (!bank.ok) {
              throw new Error(`题库切换失败，该账号今日任务不执行：${bank.message}`)
            }
            runtime.step(
              account.id,
              'bank',
              'done',
              `题库：${examSettings.bankName || examSettings.bankId}`
            )
          } else {
            runtime.step(account.id, 'bank', 'done', '未预设题库，沿用当前题库')
          }

          prepared.push({ account, label, client, accountKey, progressStore, signDays })
        } catch (error) {
          accounts.markResult(account.id, '失败')
          const detail = redactSensitive(formatError(error))
          runtime.fail(account.id, detail)
          send(`执行失败：${detail}`, label)
          showAppNotification('PrimeLearn', `${label} 执行失败：${detail}`)
        }
      }

      // 第二步：多账号并行执行；挂机等待并行，平台写请求由 gate 串行。
      let anyCompleted = false
      const telemetry = new TelemetryWriter(join(dataDir, 'telemetry'))
      const staggerMs =
        Math.max(0, Number(process.env.PRIMELEARN_ACCOUNT_STAGGER_SECONDS ?? 90)) * 1000
      await Promise.all(
        prepared.map(
          async ({ account, label, client, accountKey, progressStore, signDays }, index) => {
            if (index > 0 && staggerMs > 0) {
              // 账号错峰启动，避免多账号同秒开考/结算造成洪峰
              send(`账号错峰：延迟 ${Math.round((index * staggerMs) / 1000)} 秒后开始`, label)
              await new Promise((resolve) => setTimeout(resolve, index * staggerMs))
            }
            if (signal.aborted) {
              send('已收到停止指令，该账号未开始执行', label)
              return
            }

            try {
              const orchestrator = new DailyOrchestrator(
                client,
                {
                  accountKey,
                  store: new DailyRunStore(
                    join(dataDir, 'daily-runs', `${storeFileKey(accountKey)}.json`)
                  ),
                  examStore: new ExamSessionStore(
                    join(dataDir, 'exam-runs', `${storeFileKey(accountKey)}.json`)
                  ),
                  examOptions: {
                    createGapSeconds: examSettings.createGapMinutes * 60,
                    submitGapSeconds: examSettings.submitGapMinutes * 60,
                    reviewGapSeconds: examSettings.reviewGapMinutes * 60,
                    maxRounds: examSettings.maxRounds,
                    requiredStudySeconds: examSettings.requiredStudyMinutes * 60,
                    stopWhenNoProgress: examSettings.stopWhenNoProgress,
                    bankId: examSettings.bankId,
                    bankAlignedAt: Date.now(),
                    paperMeta,
                    paperId: examSettings.paperId || undefined,
                    deadlineAt,
                    submitGapJitterSeconds: 5,
                    ...(holdOverrideSeconds && holdOverrideSeconds > 0
                      ? { holdOverrideSeconds }
                      : {}),
                    ...(forcedSessions !== undefined ? { forcedSessions } : {}),
                    refreshProgress: async () => {
                      try {
                        const latest = await client.refreshFirstIndex()
                        const latestBoard = await client.getTaskBoard()
                        runtime.applyBoard(account.id, latestBoard)
                        progressStore.save(
                          createProgressSnapshot(
                            accountKey,
                            latestBoard,
                            latest.todayPoints,
                            todayKey(),
                            signDays
                          )
                        )
                      } catch {
                        // 刷新失败不打断运行，界面下次复核再刷新
                      }
                    },
                    onTelemetry: (event) => telemetry.write({ ...event, accountKey }),
                    onState: (state) => runtime.setExam(account.id, state),
                    signal
                  },
                  knowledgePreset: {
                    articleId: examSettings.readingArticleId || undefined,
                    articleTitle: examSettings.readingArticleTitle || undefined,
                    fallback: examSettings.readingFallback
                  },
                  skipLogin: true,
                  checkinRetries: checkinRetries ?? 5,
                  checkinRetryDelayMs: (checkinDelaySeconds ?? 300) * 1000,
                  signal,
                  onStep: (phase, status, message) =>
                    runtime.step(account.id, phase, status, message)
                },
                (message) => send(message, label)
              )
              const result = await orchestrator.run()
              runtime.applyBoard(account.id, result.board)
              if (result.complete) {
                anyCompleted = true
              }
              accounts.markResult(account.id, result.complete ? '完成' : '未完成')
              runtime.finish(
                account.id,
                result.complete ? 'completed' : 'idle',
                result.complete ? '7 项任务全部完成' : '今日任务未全部完成'
              )
              if (!result.complete) {
                send(`【今日】未完成：${describeBoardGaps(result.board)}`, label)
              }

              // 跑完补一次今日积分，界面上看到的是结算后的值。
              try {
                const firstIndex = await client.refreshFirstIndex()
                progressStore.save(
                  createProgressSnapshot(
                    accountKey,
                    result.board,
                    firstIndex.todayPoints,
                    todayKey(),
                    signDays
                  )
                )
              } catch (error) {
                console.log(
                  `[进度] 刷新今日积分失败：${error instanceof Error ? error.message : String(error)}`
                )
              }
            } catch (error) {
              accounts.markResult(account.id, '失败')
              const detail = redactSensitive(formatError(error))
              runtime.fail(account.id, detail)
              send(`执行失败：${detail}`, label)
              // 账号失败时通知，不打断其余账号运行
              showAppNotification('PrimeLearn', `${label} 执行失败：${detail}`)
            }
          }
        )
      )

      // 至少有一个账号完成才算本轮成功，用于失败退避
      return anyCompleted
    },
    preStartCheck: async () => {
      const enabled = accounts.list().filter((account) => account.enabled)
      if (enabled.length === 0) {
        return { ok: true }
      }
      // 并发 + 8 秒整体超时；超时走本地（同日、未过期）缓存兜底
      const verdicts = await readLicenseVerdicts()
      let blocked = 0
      for (const account of enabled) {
        const verdict = verdicts.get(account.id)
        if (verdict && !isLicenseAllowed(verdict)) {
          blocked += 1
        }
      }
      if (blocked === enabled.length) {
        for (const account of enabled) {
          const verdict = verdicts.get(account.id)
          if (verdict) {
            runtime.step(account.id, 'login', 'blocked', `授权不可用：${verdict.message}`)
            send(`本次不执行：${verdict.message}`, account.name)
          }
        }
        return {
          ok: false,
          message: '所有账号授权均不可用，本次跳过；调度保持运行，续期后会自动继续'
        }
      }
      return { ok: true }
    },
    onLog: send
  })

  // 不自动开始：应用打开只是待命。无启用账号时不写日志（界面已有空状态引导）
  if (accounts.list().some((account) => account.enabled)) {
    send('调度待命：点击「开始运行」后执行')
  }
  return dailyScheduler
}

/** 列出任务板未完成项，形如「签到 0/1、练习时长 3/10」。 */
function describeBoardGaps(board: {
  items: Array<{ name: string; criterion: string; curAccumulate: number; maxAccumulate: number }>
}): string {
  const gaps = board.items
    .filter((item) =>
      item.criterion === 'CheckIn'
        ? item.curAccumulate <= 0
        : item.curAccumulate < item.maxAccumulate
    )
    .map((item) => `${item.name || item.criterion} ${item.curAccumulate}/${item.maxAccumulate}`)

  return gaps.length > 0 ? gaps.join('、') : '任务板无缺口'
}

/** 时钟偏差告警阈值：超过 5 分钟提示校准。 */
const CLOCK_SKEW_WARN_MS = 5 * 60 * 1000

/** 读取平台服务器时间并与本机比对；偏差过大只告警，不阻止执行。 */
async function warnIfClockSkewed(baseUrl: string, log: (message: string) => void): Promise<void> {
  try {
    const response = await fetch(new URL('/', baseUrl + '/'), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000)
    })
    const header = response.headers.get('date')
    if (!header) {
      return
    }

    const serverTime = Date.parse(header)
    if (!Number.isFinite(serverTime)) {
      return
    }

    const skewMs = Math.abs(Date.now() - serverTime)
    if (skewMs > CLOCK_SKEW_WARN_MS) {
      const minutes = Math.round(skewMs / 60_000)
      log(`本机时间与平台相差约 ${minutes} 分钟，可能影响日切与视频窗口判断，建议校准系统时间`)
    }
  } catch {
    // 校时失败不影响执行
  }
}

/** 账号库为空且 .env 里有账号时，用它初始化一个测试账号。 */
function seedDevAccount(accounts: AccountStore): void {
  if (accounts.list().length > 0) {
    return
  }

  const idCard = process.env.PRIMELEARN_IDCARD?.trim()
  const password = process.env.PRIMELEARN_PASSWORD?.trim()
  if (!idCard || !password) {
    return
  }

  try {
    accounts.add({ idCard, password })
    console.log('[账号] 已用环境变量初始化测试账号')
  } catch (error) {
    console.log(`[账号] 初始化失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Electron safeStorage 适配器；不可用时会拒绝保存凭据。 */
function createSafeCipher(): SecretCipher {
  return {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
    decrypt: (encrypted) => safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
  }
}

function resolveDataDir(): string {
  return process.env.PRIMELEARN_DATA_DIR?.trim() || join(app.getPath('userData'), 'data')
}

/** 是否允许第二个实例启动；不允许时聚焦已有窗口。 */
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
app
  .whenReady()
  .then(() => {
    if (!gotSingleInstanceLock) {
      return
    }
    const startupStartedAt = Date.now()
    electronApp.setAppUserModelId('com.shaanmei.primelearn')

    // 默认拒绝所有网页权限申请（摄像头/麦克风/定位/通知等），本项目不需要
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
      callback(false)
    )
    session.defaultSession.setPermissionCheckHandler(() => false)

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    if (is.dev) {
      loadDevEnv()
    }
    const dataDir = resolveDataDir()
    const accounts = new AccountStore(join(dataDir, 'accounts.json'), createSafeCipher())
    const runtime = new RuntimeRegistry()
    const settings = new SettingsStore(join(dataDir, 'settings.json'))
    settingsRef = settings
    /** 当前生效的平台地址：设置里保存的优先，其次环境变量（开发用）。 */
    const getBaseUrl = (): string =>
      settings.get().baseUrl || (process.env.PRIMELEARN_BASE_URL?.trim() ?? '')
    const logStore = new RunLogStore(join(dataDir, 'logs'))
    // 授权校验：Edge Function over HTTP/3（强制 QUIC，包内不含数据库密码）
    const licenseCache = new LicenseCache(join(dataDir, 'license-cache.json'))
    const licenseChecker: LicenseChecker = new LicenseClient({
      endpoint: DEFAULT_LICENSE_ENDPOINT,
      publicKeyBase64: LICENSE_PUBLIC_KEY_BASE64,
      cache: licenseCache,
      // 必须用 Electron 的网络栈：才能使用 HTTP/3（QUIC）
      fetchImpl: (input, init) => net.fetch(input as string, init)
    })
    const license = new LicenseService(licenseChecker, accounts, licenseCache, 'http')
    console.log('[授权] 校验通道：Edge Function（HTTP/3 强制 QUIC）')
    // 请求/响应报文脱敏留档（单独目录，保留 7 天）
    const httpArchive = new HttpArchiveStore(join(dataDir, 'http-archive'))
    setHttpArchiveSink((entry) => httpArchive.append(entry))
    registerAccountIpc(accounts, getBaseUrl, dataDir, runtime, license)
    registerLogsIpc(logStore)
    registerLicenseIpc(license)
    // 授权服务连通性探测：启动时一次，之后每 30 秒一次；结果推给界面
    const pushLicenseStatus = (): void => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(LICENSE_STATE_CHANNEL, license.statusInfo())
      }
    }
    const pingLicense = async (): Promise<void> => {
      await license.ping()
      pushLicenseStatus()
    }
    pingLicense().catch((error) => console.warn('[授权] 状态推送失败', error))
    /** 独立日志通道（调度器外部使用）：写运行日志并推送界面。 */
    const pushDailyLog = (message: string, account = ''): void => {
      const safeMessage = redactSensitive(message)
      const safeAccount = redactSensitive(account)
      const entry: DailyLogDto = {
        at: Date.now(),
        level: classifyLogLevel(safeMessage),
        account: safeAccount,
        message: safeMessage
      }
      logStore.append(entry)
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(DAILY_EVENT_CHANNEL, entry)
      }
    }

    // 启动时做一次授权校验（刷新状态栏与过期日志），之后每 6 小时一次
    const runLicenseCheck = async (): Promise<void> => {
      try {
        const verdicts = await license.checkAll()
        for (const account of accounts.list().filter((item) => item.enabled)) {
          const verdict = verdicts.get(account.id)
          if (verdict && !isLicenseAllowed(verdict)) {
            pushDailyLog(`授权检查：${verdict.message}`, account.name)
          }
        }
      } catch (error) {
        // 校验失败不阻断启动，状态栏会显示失败原因
        console.warn('[授权] 校验失败', error)
      }
      pushLicenseStatus()
    }
    const licenseCheckTimer = setInterval(
      () => {
        runLicenseCheck().catch((error) => console.warn('[授权] 定时校验失败', error))
      },
      6 * 60 * 60 * 1000
    )
    licenseCheckTimer.unref?.()
    const licensePingTimer = setInterval(() => {
      pingLicense().catch((error) => console.warn('[授权] 状态推送失败', error))
    }, 30_000)
    licensePingTimer.unref?.()

    // 平台连通性：只做 TCP 建连测速，不调用任何业务接口
    const platformHealth = new PlatformHealth({
      probe: (host, port) => tcpPing(host, port),
      getBaseUrl
    })
    registerPlatformIpc(platformHealth)
    const pushPlatformStatus = (): void => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(PLATFORM_STATE_CHANNEL, platformHealth.statusInfo())
      }
    }
    const pingPlatform = async (): Promise<void> => {
      await platformHealth.ping()
      pushPlatformStatus()
    }
    const platformPingTimer = setInterval(() => {
      pingPlatform().catch((error) => console.warn('[平台] 状态推送失败', error))
    }, 30_000)
    platformPingTimer.unref?.()

    /** 用第一个启用账号建一个已登录客户端；设置页读取题库/试卷共用。 */
    const loginFirstAccount = async (): Promise<{
      client: PlatformClient
      accountName: string
    }> => {
      const baseUrl = getBaseUrl()
      if (!baseUrl) {
        throw new Error('未配置平台地址')
      }

      const [account] = accounts.enabledCredentials()
      if (!account) {
        throw new Error('没有启用的账号')
      }

      const client = new PlatformClient({
        baseUrl,
        idCard: account.idCard,
        password: account.password
      })
      const { login } = await client.login()
      return {
        client,
        accountName: login.userName || account.name || account.idCard.slice(-4)
      }
    }

    /** 读取可考卷；传题库 ID 时按该题库查，不传则用平台当前题库。 */
    const readPaperPreset = async (bankId?: string): Promise<PaperPresetInfoDto> => {
      const { client, accountName } = await loginFirstAccount()
      const papers = await client.getPapers(bankId)
      return {
        accountName,
        bankName: client.getBankName(),
        papers
      }
    }

    /** 题库链路读取：每步按需登录，返回结构与平台一致。 */
    const bankReader: BankReader = {
      units: async () => {
        const { client, accountName } = await loginFirstAccount()
        const units = await client.getExamUnits()
        const current = await client.getCurrentExamBank()
        return {
          accountName,
          currentBankId: client.getExamTypeId(),
          currentBankName: current.name || client.getBankName(),
          units
        }
      },
      styles: async (unitId) => {
        const { client } = await loginFirstAccount()
        return client.getExamStyles(unitId)
      },
      years: async (_unitId, styleId, departmentId) => {
        const { client } = await loginFirstAccount()
        const units = await client.getExamUnits()
        const unitIds = units.map((unit) => unit.unitId).join(',')
        return client.getExamYears(unitIds, styleId, departmentId)
      },
      banks: async (_unitId, styleId, year, departmentId) => {
        const { client } = await loginFirstAccount()
        const units = await client.getExamUnits()
        const unitIds = units.map((unit) => unit.unitId).join(',')
        return client.getExamBanks(unitIds, styleId, year, departmentId)
      }
    }

    /** 阅读预设读取：一级分类 / 子分类 / 文章，均复用第一个启用账号登录。 */
    const readingReader: ReadingReader = {
      categories: async () => {
        const { client, accountName } = await loginFirstAccount()
        const categories = await client.getKnowledgeTopCategories()
        return {
          accountName,
          categories: categories.map((category) => ({
            knowledgeTypeId: category.knowledgeTypeId,
            name: category.typeName,
            departmentId: category.departmentId
          }))
        }
      },
      children: async (categoryId, departmentId) => {
        const { client } = await loginFirstAccount()
        const list = await client.getKnowledgeChildren({
          knowledgeTypeId: categoryId,
          typeName: '',
          departmentId
        })
        return list.map((category) => ({
          knowledgeTypeId: category.knowledgeTypeId,
          name: category.typeName,
          departmentId: category.departmentId
        }))
      },
      articles: async (categoryId) => {
        const { client, accountName } = await loginFirstAccount()
        const articles = await client.getKnowledgeArticles({
          knowledgeTypeId: categoryId,
          typeName: '',
          departmentId: ''
        })
        return {
          accountName,
          articles: articles.map((article) => ({
            knowledgeSubjectId: article.knowledgeSubjectId,
            title: article.title,
            style: article.style,
            createTime: article.createTime
          }))
        }
      }
    }

    mainWindow = createWindow()
    console.log(`[启动] 窗口创建完成（${Date.now() - startupStartedAt} ms），后台任务随后执行`)
    // 窗口优先：显示后再做磁盘清理与网络探测，避免首次启动被拖慢
    logStore.prune(settings.get().logRetentionDays)
    httpArchive.prune(7)
    pingLicense().catch((error) => console.warn('[授权] 状态推送失败', error))
    runLicenseCheck().catch((error) => console.warn('[授权] 校验失败', error))
    pingPlatform().catch((error) => console.warn('[平台] 状态推送失败', error))
    /** 启动时只读同步各账号今日任务状态，便于界面与调度判断。 */
    const syncAccountProgress = async (): Promise<void> => {
      const baseUrl = getBaseUrl()
      if (!baseUrl) {
        return
      }
      for (const credential of accounts.enabledCredentials()) {
        try {
          const client = new PlatformClient({
            baseUrl,
            idCard: credential.idCard,
            password: credential.password
          })
          const { login } = await client.login()
          const board = await client.getTaskBoard()
          let todayPoints: number | null = null
          let signDays: number | null = null
          try {
            todayPoints = (await client.refreshFirstIndex()).todayPoints
          } catch (error) {
            console.warn('[同步] 读取今日积分失败', error)
          }
          try {
            signDays = (await client.getSignInInfo()).continuousDays
          } catch (error) {
            console.warn('[同步] 读取签到信息失败', error)
          }
          new ProgressStore(join(dataDir, 'progress', `${storeFileKey(login.userId)}.json`)).save(
            createProgressSnapshot(login.userId, board, todayPoints, todayKey(), signDays)
          )
        } catch (error) {
          console.warn('[同步] 账号状态失败', error)
        }
      }
    }

    scheduler = createDailyScheduler(
      () => mainWindow,
      accounts,
      getBaseUrl,
      dataDir,
      runtime,
      settings,
      logStore,
      license
    )
    registerSettingsIpc(
      settings,
      () => scheduler,
      readPaperPreset,
      bankReader,
      readingReader,
      logStore,
      join(dataDir, 'logs'),
      { getBaseUrl }
    )
    void syncAccountProgress().catch((error) => console.warn('[同步] 账号状态失败', error))
    createTray()

    app.on('activate', function () {
      showMainWindow()
    })
  })
  .catch((error) => {
    console.error('[启动] 初始化失败', error)
    app.quit()
  })

app.on('before-quit', () => {
  markQuitting()
  scheduler?.stop()
})

// 关闭窗口隐藏到托盘，不退出应用（常驻调度）
app.on('window-all-closed', () => {
  // 保持常驻：不调用 app.quit()
})
