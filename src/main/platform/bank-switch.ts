/** 题库切换只依赖这两个方法，单独抽出便于测试。 */
export interface BankSwitchClient {
  refreshFirstIndex(): Promise<{ examTypeId: string; bankName: string }>
  saveExamBank(examTypeId: string): Promise<{ success: boolean; message: string }>
}

export interface BankSwitchOptions {
  signal?: AbortSignal
  /** 已知的当前题库（例如登录时已读取），可省一次请求。 */
  current?: { examTypeId: string; bankName: string }
  /** 保存失败时的重试次数。 */
  attempts?: number
  /** 保存后轮询生效的间隔。 */
  pollIntervalMs?: number
  /** 单次保存后等待生效的最长时间。 */
  pollTimeoutMs?: number
}

export interface BankSwitchResult {
  ok: boolean
  /** 是否真的调用了切换接口。 */
  switched: boolean
  message: string
}

const DEFAULT_ATTEMPTS = 3
const DEFAULT_POLL_INTERVAL_MS = 1_000
const DEFAULT_POLL_TIMEOUT_MS = 10_000

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}

/**
 * 判断两个题库 ID 是否相同。
 * 平台返回的 GUID 大小写可能与保存值不同，必须忽略大小写与首尾空白比较。
 */
export function isSameBank(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

/**
 * 预设题库与平台当前题库不一致时自动切换，切换后轮询复核。
 *
 * 相比「保存后固定等 N 秒」，这里改为按间隔轮询，平台异步生效时能更快收敛，
 * 也能在保存失败时把平台文案带出来。
 */
export async function ensureExamBank(
  client: BankSwitchClient,
  bankId: string,
  log: (message: string) => void,
  options: BankSwitchOptions = {}
): Promise<BankSwitchResult> {
  const preset = bankId.trim()
  if (!preset) {
    return { ok: true, switched: false, message: '未设置预设题库' }
  }

  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS)
  const pollIntervalMs = Math.max(100, options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS)
  const pollTimeoutMs = Math.max(pollIntervalMs, options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS)

  const first = options.current ?? (await client.refreshFirstIndex())
  if (isSameBank(first.examTypeId, preset)) {
    return { ok: true, switched: false, message: `题库一致：${first.bankName || preset}` }
  }

  log(`题库不一致：当前「${first.bankName || '未知'}」，准备切换到预设题库`)

  let lastSavedMessage = ''
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (options.signal?.aborted) {
      return { ok: false, switched: false, message: '已取消，未完成切库' }
    }

    const saved = await client.saveExamBank(preset)
    if (!saved.success) {
      lastSavedMessage = saved.message || '平台未返回原因'
      log(`切换请求失败（第 ${attempt}/${attempts} 次）：${lastSavedMessage}`)
    }

    // 轮询等待生效；平台异步生效时比固定等待更快收敛
    const deadline = Date.now() + pollTimeoutMs
    while (Date.now() < deadline) {
      await delay(pollIntervalMs)
      if (options.signal?.aborted) {
        return { ok: false, switched: true, message: '已取消，切库结果未复核' }
      }

      const current = await client.refreshFirstIndex()
      if (isSameBank(current.examTypeId, preset)) {
        log(`题库已切换为「${current.bankName || preset}」`)
        return { ok: true, switched: true, message: `已切换：${current.bankName || preset}` }
      }
    }
  }

  const final = await client.refreshFirstIndex()
  if (isSameBank(final.examTypeId, preset)) {
    return { ok: true, switched: true, message: `已切换：${final.bankName || preset}` }
  }

  const detail = lastSavedMessage ? `；保存返回：${lastSavedMessage}` : ''
  log(`切换后复核仍不一致（当前「${final.bankName || '未知'}」）${detail}`)
  return {
    ok: false,
    switched: true,
    message: `切库后复核仍不一致（当前：${final.bankName || '未知'}）${detail}`
  }
}
