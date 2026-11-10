/** 题库切换只依赖这两个方法，单独抽出便于测试。 */
export interface BankSwitchClient {
  refreshFirstIndex(): Promise<{ examTypeId: string; bankName: string }>
  saveExamBank(examTypeId: string): Promise<{ success: boolean; message: string }>
}

export interface BankSwitchOptions {
  signal?: AbortSignal
  attempts?: number
  delayMs?: number
}

const DEFAULT_ATTEMPTS = 3
const DEFAULT_DELAY_MS = 2_000

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}

/**
 * 预设题库与平台当前题库不一致时自动切换，切换后重新读取首页信息复核。
 * 复核不通过会继续重试，达到次数上限仍不一致则返回 false。
 */
export async function ensureExamBank(
  client: BankSwitchClient,
  bankId: string,
  log: (message: string) => void,
  options: BankSwitchOptions = {}
): Promise<boolean> {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS)
  const delayMs = Math.max(0, options.delayMs ?? DEFAULT_DELAY_MS)

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (options.signal?.aborted) {
      return false
    }

    const current = await client.refreshFirstIndex()
    if (current.examTypeId === bankId) {
      return true
    }

    log(`题库不一致（当前：${current.bankName || '未知'}），保存预设题库（${attempt}/${attempts}）`)
    const saved = await client.saveExamBank(bankId)
    if (!saved.success) {
      log(`保存题库失败：${saved.message || '平台未返回原因'}`)
    }
    await delay(delayMs)
  }

  const final = await client.refreshFirstIndex()
  if (final.examTypeId === bankId) {
    return true
  }

  log(`题库校验失败（当前：${final.bankName || '未知'}）`)
  return false
}
