#!/usr/bin/env node
/**
 * 启动器：清除 ELECTRON_RUN_AS_NODE 后再执行 Electron 相关命令。
 *
 * 背景：若父进程把 ELECTRON_RUN_AS_NODE=1 传下来（例如某些 IDE / Agent 宿主），
 * electron 可执行文件会退化成纯 Node，表现为「启动即静默退出」且没有可读报错。
 * 这里在派生子进程前删掉该变量，保证 dev / preview 正常拉起界面。
 *
 * 用法：node scripts/electron-env.mjs <command> [...args]
 */
import { spawn } from 'node:child_process'

const [command, ...args] = process.argv.slice(2)
if (!command) {
  console.error('用法：node scripts/electron-env.mjs <command> [...args]')
  process.exit(2)
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(command, args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env
})

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
