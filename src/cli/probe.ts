import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DailyOrchestrator } from '../main/automation/daily-orchestrator'
import { DailyRunStore } from '../main/automation/daily-run-store'
import { PlatformClient, isVideoWindowOpen } from '../main/platform/client'
import {
  DEFAULT_EXAM_RUN_CONFIG,
  planExamRound,
  type ExamRunConfig
} from '../main/platform/exam-planner'
import { ExamRunner } from '../main/platform/exam-runner'
import { ExamSessionStore, storeFileKey } from '../main/platform/exam-session-store'
import type { TaskBoard, TaskOutcome } from '../main/platform/types'
import { redactSensitive } from '../main/logging/redact'

const COMMANDS = new Set([
  'login',
  'board',
  'papers',
  'banks',
  'study',
  'mock',
  'mobile',
  'rounds',
  'daily',
  'checkin',
  'knowledge',
  'articles',
  'courseware',
  'esdt',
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
    if (item.rule) {
      console.log(`  规则：${item.rule}`)
    }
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
  console.log(
    '命令：login | board | papers | banks | study | mock | mobile | rounds | daily | checkin | knowledge | articles | courseware | esdt | video | all'
  )
  console.log('--apply：真正执行写操作；不加时只读。')
  console.log(
    'mock/mobile 可选：--hold=60（挂机秒数）、--heartbeat=60（心跳间隔秒，0=不发）、--paper=<试卷ID>'
  )
  console.log(
    'rounds 可选：--max=2|4|8、--sessions=8（强制单轮场次）、--create-gap=120、--submit-gap=120、--review-gap=120、--max-rounds=6、--hold=60、--midnight-guard=5、--paper=<试卷ID>、--reset'
  )
  console.log(
    'daily 执行完整编排（视频→知识→考试→签到），支持 rounds 的全部参数，另加 --checkin-delay=300（秒）、--checkin-retries=5'
  )
  console.log('环境变量：PRIMELEARN_BASE_URL、PRIMELEARN_IDCARD、PRIMELEARN_PASSWORD')
}

/**
 * 验证平台是否校验 Esdt v2 时间戳新鲜度。
 * 做法：临时篡改 Date.now() 后发起只读请求，观察平台是否拒绝。
 */
async function probeEsdtTimestamps(client: PlatformClient): Promise<void> {
  const offsets = [0, 60, 300, 600, 3600, 86_400, -3600, -86_400]
  const realNow = Date.now
  console.log('\n时间戳偏移 → 只读请求结果（正数=比真实时间快）')

  for (const offsetSeconds of offsets) {
    const offsetMs = offsetSeconds * 1000
    try {
      Date.now = () => realNow() + offsetMs
      const board = await client.getTaskBoard()
      const count = board.items.length
      console.log(`  ${formatOffset(offsetSeconds)}：通过（任务板 ${count} 项）`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.log(`  ${formatOffset(offsetSeconds)}：被拒 → ${redactSensitive(message)}`)
    } finally {
      Date.now = realNow
    }
  }

  // 进入考试也是全 Esdt 参数：用不存在的 ksmxid 探测，不会真正开考。
  // 若返回业务错误（考试不存在/参数错误）说明解密与时间戳校验都通过；
  // 若返回时间戳类错误，说明平台确实校验新鲜度。
  console.log('\n进入考试（全 Esdt 参数，使用不存在的 ksmxid，零副作用）：')
  const fakeKsmxid = '00000000-0000-4000-8000-000000000000'
  for (const offsetSeconds of [0, 86_400, -86_400]) {
    const offsetMs = offsetSeconds * 1000
    try {
      Date.now = () => realNow() + offsetMs
      const result = await client.enterExam(fakeKsmxid, 1)
      console.log(
        `  ${formatOffset(offsetSeconds)}：平台已受理请求（success=${result.success}）→ ${redactSensitive(result.message || '（无文案）')}`
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.log(`  ${formatOffset(offsetSeconds)}：请求失败 → ${redactSensitive(message)}`)
    } finally {
      Date.now = realNow
    }
  }

  const currentBankId = client.getExamTypeId()
  if (!currentBankId) {
    console.log('\n未读取到当前题库 ID，跳过写接口测试。')
    return
  }

  console.log('\n写接口（把当前题库原样保存，幂等）：')
  for (const offsetSeconds of [0, 3600, 86_400]) {
    const offsetMs = offsetSeconds * 1000
    try {
      Date.now = () => realNow() + offsetMs
      const result = await client.saveExamBank(currentBankId)
      console.log(
        `  ${formatOffset(offsetSeconds)}：${result.success ? '通过' : '被拒'} → ${redactSensitive(result.message || '（无文案）')}`
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.log(`  ${formatOffset(offsetSeconds)}：被拒 → ${redactSensitive(message)}`)
    } finally {
      Date.now = realNow
    }
  }
}

function formatOffset(seconds: number): string {
  if (seconds === 0) {
    return '0 秒（基线）'
  }

  const abs = Math.abs(seconds)
  const text = abs >= 3600 ? `${abs / 3600} 小时` : `${abs} 秒`
  return seconds > 0 ? `+${text}` : `-${text}`
}

async function dumpCourseware(client: PlatformClient): Promise<void> {
  const categories = await client.getCoursewareTopCategories()
  console.log(`\n课件一级分类：${categories.length} 个`)

  try {
    const html = await client.fetchMainCoursewareHtml()
    console.log(`MainCourseware HTML 长度：${html.length}`)
    for (const term of ['FileStyle', 'pdf', '.mp4', '.pdf']) {
      const count = (html.match(new RegExp(term, 'gi')) ?? []).length
      console.log(`  ${term} 出现：${count}`)
      if (count > 0) {
        const snippets = html.match(new RegExp(`.{0,80}${term}.{0,80}`, 'gi')) ?? []
        for (const snippet of snippets.slice(0, 3)) {
          console.log(`    …${redactSensitive(snippet).replace(/\s+/g, ' ')}…`)
        }
      }
    }
  } catch (error) {
    console.log(
      `MainCourseware 页面读取失败：${error instanceof Error ? error.message : String(error)}`
    )
  }

  const fileStyles = new Map<string, number>()
  const interesting = new Map<string, Set<string>>()
  const styleSamples = new Map<string, Record<string, unknown>[]>()
  let detailsFetched = 0

  for (const category of categories.slice(0, 3)) {
    let targets = [category]
    try {
      const children = await client.getCoursewareChildren(category)
      if (children.length > 0) {
        targets = children.slice(0, 3)
      }
    } catch (error) {
      console.warn('[忽略异常]', error)
      // 读取子分类失败则用一级分类
    }

    for (const target of targets) {
      let items: Awaited<ReturnType<PlatformClient['getCoursewareList']>>
      try {
        items = await client.getCoursewareList(target)
      } catch (error) {
        console.warn('[忽略异常]', error)
        continue
      }
      console.log(`\n分类：${target.name || target.id}（${target.id}）课件数：${items.length}`)
      if (items.length === 0) {
        continue
      }

      for (const item of items.slice(0, 5)) {
        if (detailsFetched >= 30) {
          break
        }
        const raw = await client.fetchCoursewareDetailRaw(item)
        detailsFetched += 1
        try {
          const root = JSON.parse(raw) as { data?: Record<string, unknown>[] }
          const records = Array.isArray(root.data) ? root.data : []
          if (records.length > 0 && detailsFetched === 1) {
            console.log(`  首个章节字段：${Object.keys(records[0]).join(', ')}`)
          }
          for (const record of records) {
            const style = String(record.FileStyle ?? record.fileStyle ?? '(无)')
            fileStyles.set(style, (fileStyles.get(style) ?? 0) + 1)
            const samples = styleSamples.get(style) ?? []
            if (samples.length < 2) {
              samples.push(record)
              styleSamples.set(style, samples)
            }
            for (const key of Object.keys(record)) {
              if (!/(pdf|file|type|style|url|path|ext|content|attach|image)/i.test(key)) {
                continue
              }
              if (!interesting.has(key)) {
                interesting.set(key, new Set())
              }
              const value = record[key]
              if (value !== null && value !== undefined && value !== '') {
                interesting.get(key)?.add(JSON.stringify(value))
              }
            }
          }
          console.log(`  课件：${item.name || item.id}（${item.id}）章节数：${records.length}`)
        } catch (error) {
          console.warn('[忽略异常]', error)
          console.log(`  课件：${item.name || item.id} 原始响应无法解析`)
        }
      }
    }
  }

  console.log('\n=== FileStyle 取值统计 ===')
  console.log(
    Array.from(fileStyles.entries())
      .map(([k, v]) => `${k}×${v}`)
      .join('，') || '(无)'
  )
  console.log('=== FileStyle 样本 ===')
  for (const [style, samples] of styleSamples) {
    for (const sample of samples) {
      console.log(
        `  FileStyle=${style} | Name=${JSON.stringify(sample.Name)} | Video=${JSON.stringify(sample.Video)} | VideoTime=${JSON.stringify(sample.VideoTime)} | VideoSize=${JSON.stringify(sample.VideoSize)} | FilePath=${JSON.stringify(sample.FilePath)} | CoursewareTypeStyle=${JSON.stringify(sample.CoursewareTypeStyle)} | url=${JSON.stringify(sample.url)}`
      )
    }
  }
  console.log('=== file/type/style/url/path 等字段取值 ===')
  for (const [key, values] of interesting) {
    console.log(`  ${key} = ${Array.from(values).slice(0, 8).join(' | ') || '(空)'}`)
  }
}

async function dumpBanks(client: PlatformClient): Promise<void> {
  const units = await client.getExamUnits()
  console.log(`\n单位：${units.length} 个`)
  if (units.length === 0) {
    return
  }
  const unit = units[0]
  const unitIds = units.map((item) => item.unitId).join(',')
  const styles = await client.getExamStyles(unit.unitId)
  console.log(`单位「${unit.name}」分类：${styles.length} 个`)
  if (styles.length === 0) {
    return
  }
  const style = styles[0]
  const years = await client.getExamYears(unitIds, style.styleId, style.departmentId)
  console.log(`分类「${style.name}」年份：${years.length} 个`)
  if (years.length === 0) {
    return
  }
  const year = years[0]
  const raw = await client.fetchExamBanksRaw(unitIds, style.styleId, year.year, style.departmentId)
  let count = 0
  let keys: string[] = []
  let sample: Record<string, unknown> | null = null
  try {
    const root = JSON.parse(raw) as { data?: Record<string, unknown>[] }
    const records = Array.isArray(root.data) ? root.data : []
    count = records.length
    if (records.length > 0) {
      sample = records[0]
      keys = Array.from(new Set(records.flatMap((record) => Object.keys(record))))
    }
  } catch (error) {
    console.warn('[忽略异常]', error)
    // ignore
  }
  console.log(`年份「${year.name}」题库：${count} 个`)
  console.log(`字段(${keys.length})：${keys.join(', ') || '无法解析'}`)
  if (sample) {
    console.log(`首个题库：${JSON.stringify(sample)}`)
  }
}

async function dumpArticles(client: PlatformClient): Promise<void> {
  const categories = await client.getKnowledgeTopCategories()
  console.log(`\n一级分类：${categories.length} 个`)
  let dumped = 0

  for (const category of categories.slice(0, 3)) {
    let targets = [category]
    try {
      const children = await client.getKnowledgeChildren(category)
      if (children.length > 0) {
        targets = children.slice(0, 3)
      }
    } catch (error) {
      console.warn('[忽略异常]', error)
      // 子分类读取失败则直接用一级分类
    }

    for (const target of targets) {
      const raw = await client.fetchKnowledgeArticlesRaw(target, 1, 20)
      let count = 0
      const keys = new Set<string>()
      const records: Record<string, unknown>[] = []
      try {
        const root = JSON.parse(raw) as { data?: unknown[] }
        if (Array.isArray(root.data)) {
          count = root.data.length
          for (const item of root.data) {
            if (item && typeof item === 'object') {
              const record = item as Record<string, unknown>
              records.push(record)
              for (const key of Object.keys(record)) {
                keys.add(key)
              }
            }
          }
        }
      } catch (error) {
        console.warn('[忽略异常]', error)
        // 非标准 JSON 时只打印原文
      }

      const keyList = Array.from(keys)
      console.log(
        `\n分类：${target.typeName || target.knowledgeTypeId}（${target.knowledgeTypeId}）`
      )
      console.log(`文章数：${count}；字段(${keyList.length})：${keyList.join(', ') || '无法解析'}`)
      const interesting = keyList.filter((key) =>
        /(pdf|file|type|style|url|path|ext|content|attach|image|master)/i.test(key)
      )
      for (const key of interesting) {
        const values = new Set<string>()
        for (const record of records) {
          const value = record[key]
          if (value !== null && value !== undefined && value !== '') {
            values.add(JSON.stringify(value))
          }
        }
        const shown = Array.from(values).slice(0, 6).join(' | ') || '(空)'
        console.log(`  ${key} = ${shown}${values.size > 6 ? ` …共${values.size}种` : ''}`)
      }
      console.log(`样例（脱敏、截断）：${redactSensitive(raw).slice(0, 1200)}`)
      dumped += 1
      if (dumped >= 4) {
        return
      }
    }
  }
}

function printRoundPlan(plan: ReturnType<typeof planExamRound>, studyBufferSeconds: number): void {
  if (!plan) {
    console.log('考试类任务已完成或无可执行场次。')
    return
  }

  console.log(
    `\n单轮计划：${plan.sessions.length} 场，每场挂机 ${plan.holdSeconds} 秒，缺口（模拟 ${plan.mockGap} 分 / 手机 ${plan.mobileGap} 分 / 手机练习 ${plan.exercisesQuestionGap} 题 / 时长 ${plan.studyGap} 秒，另加 ${studyBufferSeconds} 秒缓冲）`
  )
  for (const session of plan.sessions) {
    console.log(`- ${session.label}：type=${session.type} style=${session.style}`)
  }
  if (plan.partial) {
    console.log('提示：单轮上限不足，需要后续轮次继续补齐。')
  }
}

/** 秒数格式化为「X小时Y分Z秒」。 */
function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  return hours > 0 ? `${hours}小时${minutes}分${rest}秒` : `${minutes}分${rest}秒`
}

/** 读取今日学习秒数；失败时返回 null，不阻塞考试。 */
async function readTodayStudySeconds(client: PlatformClient): Promise<number | null> {
  try {
    return (await client.getStudyTimeStat()).todaySeconds
  } catch (error) {
    console.warn('[忽略异常]', error)
    return null
  }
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

/** 读取 rounds 的场次与间隔参数；2/4/8 是单轮最多场次。 */
function readExamRunConfig(args: string[]): ExamRunConfig {
  const maxSessions = readNumberOption(args, 'max', DEFAULT_EXAM_RUN_CONFIG.maxSessions)
  if (maxSessions !== 2 && maxSessions !== 4 && maxSessions !== 8) {
    throw new Error('--max 只能是 2、4 或 8')
  }

  const createGapSeconds = readNumberOption(
    args,
    'create-gap',
    DEFAULT_EXAM_RUN_CONFIG.createGapSeconds
  )
  const submitGapSeconds = readNumberOption(
    args,
    'submit-gap',
    DEFAULT_EXAM_RUN_CONFIG.submitGapSeconds
  )
  const reviewGapSeconds = readNumberOption(
    args,
    'review-gap',
    DEFAULT_EXAM_RUN_CONFIG.reviewGapSeconds
  )
  const maxRounds = readNumberOption(args, 'max-rounds', DEFAULT_EXAM_RUN_CONFIG.maxRounds)

  for (const [name, value] of [
    ['create-gap', createGapSeconds],
    ['submit-gap', submitGapSeconds],
    ['review-gap', reviewGapSeconds]
  ] as const) {
    if (value < 0 || value > 3600) {
      throw new Error(`--${name} 必须在 0–3600 秒之间`)
    }
  }

  if (maxRounds < 1) {
    throw new Error('--max-rounds 必须大于等于 1')
  }

  return {
    ...DEFAULT_EXAM_RUN_CONFIG,
    maxSessions,
    createGapSeconds,
    submitGapSeconds,
    reviewGapSeconds,
    maxRounds
  }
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

  if (command === 'banks') {
    await dumpBanks(client)
    return
  }

  if (command === 'articles') {
    await dumpArticles(client)
    return
  }

  if (command === 'courseware') {
    await dumpCourseware(client)
    return
  }

  if (command === 'esdt') {
    await probeEsdtTimestamps(client)
    return
  }

  if (command === 'study') {
    const stat = await client.getStudyTimeStat()
    console.log(
      `\n学习时长：总共 ${formatDuration(stat.totalSeconds)}，今日 ${formatDuration(stat.todaySeconds)}，练习题数 ${stat.questionCount}，排名 ${stat.rank}`
    )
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

    const heartbeat = readNumberOption(args, 'heartbeat', 0)
    if (heartbeat < 0 || heartbeat > 600) {
      throw new Error('--heartbeat 必须在 0–600 秒之间')
    }

    const examOptions = {
      holdSeconds,
      paperId: readStringOption(args, 'paper'),
      heartbeatIntervalSeconds: heartbeat,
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

  if (command === 'rounds') {
    const config = readExamRunConfig(args)
    const forcedSessions = readNumberOption(args, 'sessions', 0)
    if (forcedSessions < 0 || forcedSessions > config.maxSessions) {
      throw new Error(`--sessions 必须在 0–${config.maxSessions} 之间`)
    }
    const todayStudySeconds = await readTodayStudySeconds(client)
    if (todayStudySeconds !== null) {
      console.log(`今日已学：${formatDuration(todayStudySeconds)}`)
    }
    printRoundPlan(
      planExamRound(board, config, undefined, todayStudySeconds ?? 0, forcedSessions),
      config.studyBufferSeconds
    )

    if (!apply) {
      console.log('\n只读模式：未创建考试。加 --apply 才会执行轮次循环。')
      return
    }

    const holdOption = readStringOption(args, 'hold')
    const statePath = resolve(
      process.env.PRIMELEARN_DATA_DIR?.trim() || 'data',
      'exam-runs',
      `${storeFileKey(login.userId)}.json`
    )
    const store = new ExamSessionStore(statePath)
    if (args.includes('--reset')) {
      store.clear()
      console.log('已清除本地考试场次状态。')
    }
    console.log(`场次状态文件：${statePath}`)

    const runner = new ExamRunner(
      client,
      {
        ...config,
        accountKey: login.userId,
        paperId: readStringOption(args, 'paper'),
        holdOverrideSeconds:
          holdOption === undefined ? undefined : readNumberOption(args, 'hold', 0),
        forcedSessions: forcedSessions > 0 ? forcedSessions : undefined,
        stopBeforeMidnightMinutes: readNumberOption(args, 'midnight-guard', 5),
        store
      },
      (message) => console.log(`[轮次] ${message}`)
    )
    const result = await runner.run()

    for (const roundResult of result.rounds) {
      console.log(
        `\n第 ${roundResult.round} 轮：开考 ${roundResult.opened} 场，${roundResult.progressed ? '任务板有增长' : '任务板无增长'}`
      )
      if (roundResult.studySecondsBefore !== null && roundResult.studySecondsAfter !== null) {
        console.log(
          `学习时长：${formatDuration(roundResult.studySecondsBefore)} → ${formatDuration(roundResult.studySecondsAfter)}（+${roundResult.studySecondsAfter - roundResult.studySecondsBefore} 秒）`
        )
      }
      const questionDelta = roundResult.questionsAfter - roundResult.questionsBefore
      const missed = roundResult.expectedQuestions - questionDelta
      console.log(
        `题数：${roundResult.questionsBefore} → ${roundResult.questionsAfter}（+${questionDelta}，期望 ${roundResult.expectedQuestions}${missed > 0 ? `，平台少记 ${missed} 题` : ''}）`
      )
      for (const session of roundResult.sessions) {
        console.log(
          `- ${session.label}（${session.ksmxid}）：交卷${session.submitSuccess ? '成功' : '失败'}，积分 ${session.points}，补交 ${session.repaired} 次，${session.message}`
        )
        if (session.settlement) {
          console.log(
            `  结算：${session.settlement.success ? '成功' : '失败'}，${session.settlement.score} 分，${session.settlement.passed ? '合格' : '不合格'}，${session.settlement.message}`
          )
        }
      }
    }

    printBoard(result.board)
    console.log(result.complete ? '\n考试类任务已完成。' : '\n考试类任务未完成。')
    return
  }

  if (command === 'daily') {
    if (!apply) {
      console.log('\n只读模式：加 --apply 才会执行每日编排。')
      return
    }

    const config = readExamRunConfig(args)
    const forcedSessions = readNumberOption(args, 'sessions', 0)
    if (forcedSessions < 0 || forcedSessions > config.maxSessions) {
      throw new Error(`--sessions 必须在 0–${config.maxSessions} 之间`)
    }
    const holdOption = readStringOption(args, 'hold')
    const dataDir = process.env.PRIMELEARN_DATA_DIR?.trim() || 'data'
    const accountKey = login.userId
    const dailyStore = new DailyRunStore(
      resolve(dataDir, 'daily-runs', `${storeFileKey(accountKey)}.json`)
    )
    const examStore = new ExamSessionStore(
      resolve(dataDir, 'exam-runs', `${storeFileKey(accountKey)}.json`)
    )
    if (args.includes('--reset')) {
      dailyStore.clear()
      examStore.clear()
      console.log('已清除本地每日与考试状态。')
    }

    const orchestrator = new DailyOrchestrator(
      client,
      {
        accountKey,
        store: dailyStore,
        examStore,
        examOptions: {
          ...config,
          paperId: readStringOption(args, 'paper'),
          holdOverrideSeconds:
            holdOption === undefined ? undefined : readNumberOption(args, 'hold', 0),
          forcedSessions: forcedSessions > 0 ? forcedSessions : undefined,
          stopBeforeMidnightMinutes: readNumberOption(args, 'midnight-guard', 5)
        },
        checkinRetries: readNumberOption(args, 'checkin-retries', 5),
        checkinRetryDelayMs: readNumberOption(args, 'checkin-delay', 300) * 1000,
        skipLogin: true
      },
      (message) => console.log(`[每日] ${message}`)
    )
    const result = await orchestrator.run()

    const phaseLabels: Record<string, string> = {
      video: '视频学习',
      knowledge: '知识学习',
      exams: '考试',
      checkin: '签到'
    }
    const statusLabels: Record<string, string> = {
      completed: '完成',
      skipped: '跳过',
      failed: '失败',
      blocked: '阻塞',
      pending: '待执行'
    }

    console.log('\n每日编排结果：')
    for (const phase of result.phases) {
      console.log(`- ${phaseLabels[phase.phase]}：${statusLabels[phase.status]}，${phase.message}`)
    }
    printBoard(result.board)
    console.log(result.complete ? '\n今日 7 项任务全部完成。' : '\n今日任务未完成。')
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
      console.log('提示：视频学习仅 21:00–08:00 开放（平台弹窗：早 8 点至 21 点不开放）。')
    }
    await runTask(() => client.studyVideo())
  }
}

main().catch((error) => {
  console.error(`执行失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
