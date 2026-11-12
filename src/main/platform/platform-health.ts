import { resolveTcpTarget } from './ping'

export interface PlatformHealthInfo {
  /** 当前探测的平台地址。 */
  url: string
  connected: boolean
  latencyMs: number | null
}

export interface PlatformHealthOptions {
  /** 实际探测函数；测试时可注入。 */
  probe: (host: string, port: number) => Promise<number>
  /** 当前平台地址；设置变更后自动跟随。 */
  getBaseUrl: () => string
}

/** 记录平台连通状态，供状态栏展示。 */
export class PlatformHealth {
  private readonly options: PlatformHealthOptions
  private connected = false
  private latencyMs: number | null = null
  private url = ''

  constructor(options: PlatformHealthOptions) {
    this.options = options
  }

  /** 探测一次；地址未配置或不可达时标记未连接。 */
  async ping(): Promise<void> {
    const baseUrl = this.options.getBaseUrl()
    this.url = baseUrl

    const target = resolveTcpTarget(baseUrl)
    if (!target) {
      this.connected = false
      this.latencyMs = null
      return
    }

    try {
      this.latencyMs = await this.options.probe(target.host, target.port)
      this.connected = true
    } catch {
      this.connected = false
      this.latencyMs = null
    }
  }

  statusInfo(): PlatformHealthInfo {
    return { url: this.url, connected: this.connected, latencyMs: this.latencyMs }
  }
}
