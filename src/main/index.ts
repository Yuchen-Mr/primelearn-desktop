import { app, shell, BrowserWindow, ipcMain, safeStorage } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync } from 'node:fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { DailyOrchestrator } from './automation/daily-orchestrator'
import { DailyRunStore } from './automation/daily-run-store'
import { DailyScheduler } from './automation/daily-scheduler'
import { registerAccountIpc } from './ipc/accounts'
import { PlatformClient } from './platform/client'
import { ExamSessionStore, storeFileKey, todayKey } from './platform/exam-session-store'
import { AccountStore, type SecretCipher } from './storage/account-store'

let scheduler: DailyScheduler | null = null

/** 开发环境读取项目根目录 .env；已存在的环境变量优先。 */
function loadDevEnv(): void {
  if (!is.dev) {
    return
  }

  const envPath = join(app.getAppPath(), '.env')
  if (!existsSync(envPath)) {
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

function createWindow(): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite usage
  // see https://github.com/alex8088/electron-vite
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

/** 多账号无人值守调度：账号来自 accounts.json，凭据用 safeStorage 加解密。 */
function createDailyScheduler(
  mainWindow: BrowserWindow,
  accounts: AccountStore,
  baseUrl: string,
  dataDir: string
): DailyScheduler | null {
  if (!baseUrl) {
    console.log('[调度] 未配置 PRIMELEARN_BASE_URL，跳过无人值守调度')
    return null
  }

  const send = (message: string): void => {
    console.log(`[每日] ${message}`)
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send('daily:event', message)
    }
  }

  seedDevAccount(accounts)

  const dailyScheduler = new DailyScheduler({
    isComplete: async () => {
      const dateKey = todayKey()
      const enabled = accounts.list().filter((account) => account.enabled)
      if (enabled.length === 0) {
        return true
      }

      for (const account of enabled) {
        if (!account.userId) {
          return false
        }

        const state = new DailyRunStore(
          join(dataDir, 'daily-runs', `${storeFileKey(account.userId)}.json`)
        ).load()
        if (
          !state ||
          state.accountKey !== account.userId ||
          state.dateKey !== dateKey ||
          !state.complete
        ) {
          return false
        }
      }

      return true
    },
    run: async () => {
      const credentials = accounts.enabledCredentials()
      if (credentials.length === 0) {
        send('没有启用的账号')
        return
      }

      for (const [index, account] of credentials.entries()) {
        const label = account.name || `账号${index + 1}`
        try {
          const client = new PlatformClient({
            baseUrl,
            idCard: account.idCard,
            password: account.password
          })
          const { login } = await client.login()
          accounts.markLogin(account.id, login.userId, login.userName)
          const accountLabel = login.userName || label
          send(`[${accountLabel}] 登录成功`)

          const orchestrator = new DailyOrchestrator(
            client,
            {
              accountKey: login.userId,
              store: new DailyRunStore(
                join(dataDir, 'daily-runs', `${storeFileKey(login.userId)}.json`)
              ),
              examStore: new ExamSessionStore(
                join(dataDir, 'exam-runs', `${storeFileKey(login.userId)}.json`)
              ),
              examOptions: { maxSessions: 8 },
              skipLogin: true
            },
            (message) => send(`[${accountLabel}] ${message}`)
          )
          const result = await orchestrator.run()
          accounts.markResult(account.id, result.complete ? '完成' : '未完成')
          send(`[${accountLabel}] ${result.complete ? '今日完成' : '今日未完成'}`)
        } catch (error) {
          accounts.markResult(account.id, '失败')
          send(`[${label}] 执行失败：${error instanceof Error ? error.message : String(error)}`)
        }
      }
    },
    onLog: send
  })

  dailyScheduler.start()
  return dailyScheduler
}

/** 开发环境且账号库为空时，用环境变量初始化一个测试账号。 */
function seedDevAccount(accounts: AccountStore): void {
  if (!is.dev || accounts.list().length > 0) {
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

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.electron')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  ipcMain.on('ping', () => console.log('pong'))

  loadDevEnv()
  const baseUrl = process.env.PRIMELEARN_BASE_URL?.trim() ?? ''
  const dataDir = resolveDataDir()
  const accounts = new AccountStore(join(dataDir, 'accounts.json'), createSafeCipher())
  registerAccountIpc(accounts, baseUrl)

  const mainWindow = createWindow()
  scheduler = createDailyScheduler(mainWindow, accounts, baseUrl, dataDir)

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', () => {
  scheduler?.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
