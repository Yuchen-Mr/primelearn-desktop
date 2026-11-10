import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync } from 'node:fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { DailyOrchestrator, isDayComplete } from './automation/daily-orchestrator'
import { DailyRunStore } from './automation/daily-run-store'
import { DailyScheduler } from './automation/daily-scheduler'
import { PlatformClient } from './platform/client'
import { ExamSessionStore, storeFileKey } from './platform/exam-session-store'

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

/** 账号存储未接入前，先用环境变量启动单账号的无人值守调度。 */
function createDailyScheduler(mainWindow: BrowserWindow): DailyScheduler | null {
  loadDevEnv()

  const baseUrl = process.env.PRIMELEARN_BASE_URL?.trim()
  const idCard = process.env.PRIMELEARN_IDCARD?.trim()
  const password = process.env.PRIMELEARN_PASSWORD?.trim()
  if (!baseUrl || !idCard || !password) {
    console.log('[调度] 未配置 PRIMELEARN_* 环境变量，跳过无人值守调度')
    return null
  }

  const client = new PlatformClient({ baseUrl, idCard, password })
  const dataDir = process.env.PRIMELEARN_DATA_DIR?.trim() || join(app.getPath('userData'), 'data')
  const send = (message: string): void => {
    console.log(`[每日] ${message}`)
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send('daily:event', message)
    }
  }

  const dailyScheduler = new DailyScheduler({
    isComplete: async () => {
      await client.login()
      return isDayComplete(await client.getTaskBoard())
    },
    run: async () => {
      const { login } = await client.login()
      const accountKey = login.userId
      const orchestrator = new DailyOrchestrator(
        client,
        {
          accountKey,
          store: new DailyRunStore(join(dataDir, 'daily-runs', `${storeFileKey(accountKey)}.json`)),
          examStore: new ExamSessionStore(
            join(dataDir, 'exam-runs', `${storeFileKey(accountKey)}.json`)
          ),
          examOptions: { maxSessions: 8 },
          skipLogin: true
        },
        send
      )
      await orchestrator.run()
    },
    onLog: send
  })

  dailyScheduler.start()
  return dailyScheduler
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.electron')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  ipcMain.on('ping', () => console.log('pong'))

  const mainWindow = createWindow()
  scheduler = createDailyScheduler(mainWindow)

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
