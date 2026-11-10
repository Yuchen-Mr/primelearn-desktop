import { existsSync, readFileSync } from 'node:fs'
import { PlatformClient, isVideoWindowOpen } from '../main/platform/client'
import type { TaskBoard, TaskOutcome } from '../main/platform/types'

const COMMANDS = new Set([
  'login',
  'board',
  'papers',
  'mock',
  'mobile',
  'checkin',
  'knowledge',
  'video',
  'all'
])

/** 读取项目根目录 .env；已存在的环境变量优先。 */
function loadDotEnv(): void {
  if (!existsSync('.env')) {
    return
  }

  const content = readFileSync('.env', 'utf8').replace(/^\uFEFF/, '')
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
    let value = trimmed.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    if (process.env[key] === undefined) {
      process.env[key] = value
    }
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`缺少环境变量 ${name}`)
  }

  return value
}

function printBoard(board: TaskBoard): void {
  console.log('\n今日任务板：')
  if (board.items.length === 0) {
    console.log('- 暂无任务数据')
    return
  }

  for (const item of board.items) {
    const name = item.name || item.criterion
    const state = item.state ? `（${item.state}）` : ''
    console.log(`- ${name}：${item.curAccumulate}/${item.maxAccumulate}${state}`)
  }
}

function printOutcome(outcome: TaskOutcome): void {
  const labels: Record<TaskOutcome['status'], string> = {
    completed: '完成',
    skipped: '跳过',
    blocked: '阻塞',
    failed: '失败'
  }
  console.log(`[${outcome.task}] ${labels[outcome.status]}：${outcome.message}`)
}

async function runTask(action: () => Promise<TaskOutcome>): Promise<void> {
  try {
    printOutcome(await action())
  } catch (error) {
    console.error(`[任务失败] ${error instanceof Error ? error.message : String(error)}`)
  }
}

function printUsage(): void {
  console.log('用法：npm run probe -- <command> [--apply]')
  console.log('命令：login | board | papers | mock | mobile | checkin | knowledge | video | all')
  console.log('--apply：真正执行写操作；不加时只读。')
  console.log('mock/mobile 可选：--hold=60（挂机秒数）、--paper=<试卷ID>')
  console.log('环境变量：PRIMELEARN_BASE_URL、PRIMELEARN_IDCARD、PRIMELEARN_PASSWORD')
}

function printPapers(
  papers: Array<{
    paperId: string
    paperName: string
    totalScore: number
    passingGrade: number
  }>
): void {
  console.log('\n可考试卷：')
  if (papers.length === 0) {
    console.log('- 当前题库没有可考试卷')
    return
  }

  for (const paper of papers) {
    console.log(
      `- ${paper.paperName || '未命名'}：${paper.paperId}，总分 ${paper.totalScore}，及格 ${paper.passingGrade}`
    )
  }
}

function readNumberOption(args: string[], name: string, fallback: number): number {
  const prefix = `--${name}=`
  const value = args.find((arg) => arg.startsWith(prefix))
  if (!value) {
    return fallback
  }

  const parsed = Number.parseInt(value.slice(prefix.length), 10)
  if (!Number.isFinite(parsed)) {
    throw new Error(`参数 --${name} 不是有效数字`)
  }

  return parsed
}

function readStringOption(args: string[], name: string): string | undefined {
  const prefix = `--${name}=`
  const value = args.find((arg) => arg.startsWith(prefix))
  return value ? value.slice(prefix.length) : undefined
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const command = args.find((arg) => !arg.startsWith('--')) ?? 'all'
  const apply = args.includes('--apply')

  if (!COMMANDS.has(command)) {
    console.error(`未知命令：${command}`)
    printUsage()
    process.exitCode = 2
    return
  }

  loadDotEnv()

  const client = new PlatformClient({
    baseUrl: requiredEnv('PRIMELEARN_BASE_URL'),
    idCard: requiredEnv('PRIMELEARN_IDCARD'),
    password: requiredEnv('PRIMELEARN_PASSWORD')
  })

  const { login, firstIndex } = await client.login()
  console.log(`登录成功：${login.userName || '未返回姓名'}（${login.userId}）`)
  console.log(
    `当前题库：${firstIndex.bankName || '未返回'}（${firstIndex.examTypeId || '无'}），今日积分 ${firstIndex.todayPoints}`
  )

  if (command === 'login') {
    return
  }

  if (command === 'papers') {
    printPapers(await client.getPapers())
    return
  }

  const board = await client.getTaskBoard()
  printBoard(board)

  if (command === 'board') {
    return
  }

  if (command === 'mock' || command === 'mobile') {
    const isMobile = command === 'mobile'
    const papers = await client.getPapers()
    printPapers(papers)
    if (!apply) {
      console.log(
        `\n只读模式：未创建考试。加 --apply 才会跑完整${isMobile ? '手机' : '模拟'}考试链路。`
      )
      return
    }

    const holdSeconds = readNumberOption(args, 'hold', 60)
    if (holdSeconds < 0 || holdSeconds > 5400) {
      throw new Error('--hold 必须在 0–5400 秒之间')
    }

    const examOptions = {
      holdSeconds,
      paperId: readStringOption(args, 'paper'),
      onProgress: (message: string) => console.log(`[考试] ${message}`)
    }
    const result = isMobile
      ? await client.runMobileExam(examOptions)
      : await client.runMockExam(examOptions)

    console.log(`\n${isMobile ? '手机' : '模拟'}考试结果：`)
    console.log(`- 试卷：${result.paper.paperName || result.paper.paperId}`)
    console.log(`- 场次：${result.ksmxid}`)
    console.log(`- 题数：${result.questionCount}`)
    console.log(
      `- 交卷：${result.submit.success ? '成功' : '失败'} ${result.submit.message}`.trim()
    )
    console.log(
      `- 结算：${result.settlement.success ? '成功' : '失败'}，${result.settlement.score} 分，${result.settlement.passed ? '合格' : '不合格'}，${result.settlement.message}`
    )
    console.log(
      `- 学习统计：${result.achievement ? `${result.achievement.endTime ? '已落库' : '未交卷'}，${result.achievement.mark} 分` : '未返回该场次'}`
    )
    console.log(`- 积分流水：${result.points} 分`)
    printBoard(result.board)
    return
  }

  if (!apply) {
    console.log('\n只读模式：未执行写操作。加 --apply 才会执行签到/知识/视频。')
    return
  }

  if (command === 'checkin' || command === 'all') {
    await runTask(() => client.checkIn(board))
  }

  if (command === 'knowledge' || command === 'all') {
    await runTask(() => client.studyKnowledge())
  }

  if (command === 'video' || command === 'all') {
    if (!isVideoWindowOpen()) {
      console.log('提示：当前不在 21:00–08:00 视频窗口，视频任务会跳过。')
    }
    await runTask(() => client.studyVideo())
  }
}

main().catch((error) => {
  console.error(`执行失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
