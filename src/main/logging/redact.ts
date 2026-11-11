/**
 * 日志脱敏：日志、审计、错误文案在落盘与推送前统一清洗。
 * 原则：不记录明文密码、完整证件号、Cookie、会话/令牌。
 * 采用「键名+值」与「裸数字形态」双重兜底，且可重复执行（幂等）。
 */

const ID_CARD_KEY_RE =
  /((?:idcard|id_card|证件号|身份证号)"?\s*[:=：]\s*)("[^"]*"|'[^']*'|[^\s&,;，。]+)/gi
const PASSWORD_KEY_RE =
  /((?:password|passwd|pwd|pass|密码)"?\s*[:=：]\s*)("[^"]*"|'[^']*'|[^\s&,;，。]+)/gi
const AUTHORIZATION_KEY_RE =
  /((?:authorization|access_token|token|sessionid|session_id|session_hash|sessionhash)"?\s*[:=：]\s*)("[^"]*"|'[^']*'|[^\s&,;，。]+)/gi
const COOKIE_RE = /(cookie)\s*[:=][^\r\n]*/gi

/** 18 位身份证：保留前 6 位与后 4 位。 */
const ID_CARD_18_RE = /\b(\d{6})\d{8}([\dXx]{4})\b/g
/** 15 位身份证：保留前 6 位与后 4 位。 */
const ID_CARD_15_RE = /\b(\d{6})\d{5}(\d{4})\b/g

/** 对单条文本做脱敏；输入为空时原样返回。 */
export function redactSensitive(input: string): string {
  if (!input) {
    return input
  }

  return input
    .replace(COOKIE_RE, '$1=***')
    .replace(PASSWORD_KEY_RE, '$1***')
    .replace(ID_CARD_KEY_RE, '$1***')
    .replace(AUTHORIZATION_KEY_RE, '$1***')
    .replace(ID_CARD_18_RE, '$1********$2')
    .replace(ID_CARD_15_RE, '$1*****$2')
}
