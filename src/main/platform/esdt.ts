/**
 * 平台 Esdt v1：charCode 串联 + 每字符位数表（对应网页 login.js 的 Esdt）。
 * 2026-11-23 平台升级（login.js ver=1.208）后，登录与 pid 等参数必须使用该算法；
 * 旧的 Esdt v2 会被服务端解密为乱码，表现为“用户名或密码错误”。
 */
export function esdt(value: string): string {
  let digits = ''
  const lengths: number[] = []
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    const text = String(code)
    lengths.push(text.length)
    digits += text
  }
  return escape(`${digits}^${lengths.join(',')}`)
}
