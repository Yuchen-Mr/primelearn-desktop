# 授权（Licensing）方案

> 状态：设计定稿，**尚未实现**。实现前请先核对 Supabase 官方文档的当前用法（Edge Functions / Secrets / RLS）。
> 本文只描述契约与行为，不含实现代码。

## 1. 目标

- 只有**管理员授权过的身份证号**才能添加账号并使用自动化功能。
- 授权带**有效期**，可**远程吊销**，立即对"下次运行"生效。
- 管理成本极低：管理员在 Supabase 表格里**只填两列**（身份证号、有效期）。

## 2. 非目标 / 已知边界

- **不防逆向**：本地 Electron 客户端里的校验代码可被删除或绕过。本方案能挡住"未授权用户直接使用"、"伪造授权服务"，但挡不住"有人改客户端"。
- 若需要更强防护，只能把关键动作（提交/结算）搬到服务端代发，成本与风险都显著更高，本期不做。
- **吊销延迟**：因存在"当天兜底"（见 §6.3），当天已成功校验的账号在断网时仍可运行，吊销最迟**次日**生效。

## 3. 角色与名词

| 名词 | 含义 |
|---|---|
| 管理员 | 你。在 Supabase 表格里维护授权行 |
| 客户端 | PrimeLearn Electron 应用 |
| 授权服务 | Supabase Edge Function `license-check` |
| 授权键 | **身份证号**（明文入库，仅管理员可见） |
| 平台 userId | 平台登录返回的用户 ID，首次校验时自动回填 |

## 4. 数据模型

### 4.1 表 `licenses`

```sql
create table if not exists public.licenses (
  id_card      text primary key,
  expires_at   timestamptz not null,
  name         text,
  user_id      text,
  status       text not null default 'active',
  note         text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

comment on column public.licenses.id_card    is '身份证号（明文，仅管理员可见）';
comment on column public.licenses.expires_at is '授权到期时间';
comment on column public.licenses.name       is '姓名，首次校验自动回填';
comment on column public.licenses.user_id    is '平台 userId，首次校验自动回填';
comment on column public.licenses.status     is 'active / revoked';
```

### 4.2 管理员日常操作

| 操作 | 做法 |
|---|---|
| 新增授权 | 加一行：填 `id_card` + `expires_at`（其余留空） |
| 续期 | 改 `expires_at` |
| 吊销 | 把 `status` 改成 `revoked` |
| 恢复 | 把 `status` 改回 `active` |

`name`、`user_id` 由客户端首次校验时自动回填，管理员不用填。

### 4.3 访问控制

- **开启 RLS，且不建任何 anon 策略**：匿名/客户端无法直连数据库。
- Edge Function 使用 `service_role` key 读表（该 key 只存在于 Supabase Secrets）。
- 客户端**只**调用 Edge Function，不持有任何数据库密钥。

## 5. 接口契约

### 5.1 请求

```
POST {SUPABASE_URL}/functions/v1/license-check
Content-Type: application/json

{
  "idCard": "6125**********3311",
  "userId": "d0d71c52-48b9-4fc4-968c-35efac3261ce",
  "userName": "曹书鹏",
  "appVersion": "1.0.0"
}
```

### 5.2 响应（HTTP 200）

```json
{
  "status": "active",
  "expiresAt": "2027-06-30T00:00:00.000Z",
  "issuedAt": 1762900000000,
  "signature": "base64(Ed25519 签名)"
}
```

`status` 取值：

| 值 | 含义 | 客户端行为 |
|---|---|---|
| `active` | 已授权且未过期 | 允许 |
| `expired` | 已过有效期 | 拒绝 |
| `revoked` | 已吊销 | 拒绝 |
| `unknown` | 表中没有该身份证号 | 拒绝（提示"未授权"） |

### 5.3 签名

- 算法：**Ed25519**。
- 被签名字符串（UTF-8，字段顺序固定）：

```
v1|{userId}|{status}|{expiresAt}|{issuedAt}
```

- `signature` = Base64(Ed25519(sign, canonical))。
- 客户端用**内置公钥**验签；验签失败一律按"授权服务异常"处理（拒绝）。
- 客户端拒绝 `issuedAt` 与本地时间相差超过 **10 分钟**的响应（防重放/缓存穿透）。

### 5.4 异常

| 情况 | HTTP | 客户端处理 |
|---|---|---|
| 参数缺失 | 400 | 视为校验失败，提示参数错误 |
| 函数内部错误 | 500 | 视为 `unreachable` |
| 网络不可达 / 超时（15s，自动重试 1 次） | — | 视为 `unreachable`，走 §6.3 兜底 |

## 6. 客户端行为

### 6.1 校验点

| 时机 | 说明 |
|---|---|
| 添加账号 | 平台登录探测成功（拿到 `userId`、`userName`）→ 查授权 → 通过才落库 |
| 点击「开始运行」前 | 对全部启用账号逐个校验，过滤掉不可用的 |
| 运行中每轮开考前 | 复查一次；失败则**当前已开考场次正常交卷后**停止，不再开新场 |
| 每 6 小时 | 兜底刷新（防止长时间运行期间授权被改） |

### 6.2 行为矩阵

| 校验结果 | 添加账号 | 开始运行 | 运行中 |
|---|---|---|---|
| `active` | 允许保存 | 允许 | 继续 |
| `expired` | 拒绝保存，提示"授权已过期" | 过滤该账号 | 本轮收尾后停止 |
| `revoked` | 拒绝保存，提示"授权已撤销" | 过滤该账号 | 本轮收尾后停止 |
| `unknown` | 拒绝保存，提示"未授权，请联系管理员" | 过滤该账号 | 本轮收尾后停止 |
| 签名/格式非法 | 拒绝，提示"授权服务异常" | 全部禁止 | 本轮收尾后停止 |
| `unreachable` | 拒绝（新账号无历史记录） | 见 §6.3 | 继续当前轮，下次复查再判 |

### 6.3 当天兜底（断网可运行）

客户端本地缓存每个账号**最近一次成功校验**的结果：

```json
{
  "accountId": "…",
  "userId": "…",
  "status": "active",
  "expiresAt": "2027-06-30T00:00:00.000Z",
  "verifiedAt": 1762900000000,
  "signature": "…"
}
```

`unreachable` 时允许运行的条件（**全部满足**）：

1. 有缓存，且 `status === 'active'`；
2. `now < expiresAt`（未过期）；
3. `dateKey(verifiedAt) === dateKey(now)`（**同一天**内校验成功过）。

否则一律禁止，并提示"无法连接授权服务，请检查网络后重试"。

**次日必须重新联网校验**：跨天后缓存不再满足条件 3，自动失效。

### 6.4 本地存储

| 文件 | 内容 |
|---|---|
| `data/license-cache.json` | 按账号缓存最近一次校验结果（不含身份证号明文） |

缓存**不写入身份证号**，只存 `accountId` / `userId` / 状态 / 有效期 / 校验时间 / 签名。

## 7. UI 呈现

### 7.1 账号列表状态

在现有状态之外增加：

| 状态 | 触发 |
|---|---|
| 未授权 | `unknown` |
| 已过期 | `expired` |
| 已撤销 | `revoked` |
| 授权异常 | 签名失败 / 服务异常 |

### 7.2 提示文案

- 未授权：`该身份证号未获得授权，请联系管理员`
- 已过期：`授权已于 {date} 到期，请联系管理员续期`
- 已撤销：`授权已被撤销`
- 连不上：`无法连接授权服务，请检查网络后重试`
- 兜底生效：日志记一条 `授权服务不可达，使用今日已验证的授权继续运行`

### 7.3 到期提醒

授权剩余 ≤ 3 天时，在账号列表与托盘提示续期。

## 8. 部署步骤（Supabase，已核对官方文档）

> 核对时间：2026-11-12。依据：
> - Edge Functions 配置（`verify_jwt`）：<https://supabase.com/docs/guides/functions/function-configuration>
> - 环境变量/Secrets：<https://supabase.com/docs/guides/functions/secrets>
> - 部署到生产：<https://supabase.com/docs/guides/functions/deploy>
> - 快速开始（TypeScript + Deno）：<https://supabase.com/docs/guides/functions/quickstart>
> - 定价与免费额度：<https://supabase.com/pricing>
> - HTTP 状态码（540 = 项目已暂停）：<https://supabase.com/kb/troubleshooting/http-status-codes>

### 8.1 官方确认的关键事实

| 事实 | 说明 |
|---|---|
| 运行时 | Edge Functions **只支持 TypeScript + Deno** |
| 部署方式 | **Dashboard 网页编辑器**（免 CLI、免 Docker）或 CLI；Dashboard 可创建、测试、部署 |
| JWT 校验 | 默认开启；Dashboard 创建时可关，或 `config.toml` 写 `[functions.license-check] verify_jwt = false`，或 CLI `--no-verify-jwt` |
| 生产 Secrets | `supabase secrets set NAME=value`（本地开发用 `supabase/functions/.env`） |
| 调用地址 | `https://<project-ref>.supabase.co/functions/v1/license-check`（部署后 CLI 会打印） |
| 免费额度 | 2 个活跃项目、500MB 数据库、5GB 出网、**闲置 1 周会被暂停** |
| 暂停时的响应 | HTTP **540**（`project paused`），恢复前所有请求都失败 |

### 8.1.1 ⚠️ 不要用「前端直连数据库」的模板

Supabase 首页的 Quickstart 会给这段代码：

```ts
// ❌ 不适用于本项目
const supabase = createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY)
const { data } = await supabase.from('licenses').select()
```

问题：

1. **没有签名**：客户端自己判断是否授权，改代码即可绕过，等于没有授权；
2. **泄露名单**：客户端能直接查 `licenses`，一旦 RLS 放行，任何人都能读到全部身份证号；
3. **跑不通**：本方案要求 RLS 开启且不建策略，publishable key 查表会被拒绝。

**正确做法**：客户端只用 `fetch` 调 Edge Function；表只由函数用 `service_role` 读；授权结果由函数签名，客户端验签。

因此客户端**不需要** `@supabase/supabase-js` 依赖，也不需要任何 `VITE_SUPABASE_*` 变量。

### 8.1.2 本项目使用的项目信息

| 项 | 值 |
|---|---|
| Project ref | `ojzzglqnoywtfycikhtv` |
| 函数地址 | `https://ojzzglqnoywtfycikhtv.supabase.co/functions/v1/license-check` |
| 客户端持有 | 仅函数地址 + 验签公钥（无数据库密钥） |
| Supabase 侧持有 | `service_role` key、`LICENSE_PRIVATE_KEY` |

> publishable key（`sb_publishable_...`）可公开，但本项目客户端**用不到**；
> `secret` / `service_role` key **绝不能**出现在客户端或聊天记录里。

### 8.2 命令序列（一次性）

```bash
# 1) 安装并登录 CLI
npm i -g supabase
supabase login

# 2) 在项目根目录初始化并关联远端项目
supabase init
supabase link --project-ref <project-ref>

# 3) 建函数骨架
supabase functions new license-check

# 4) 关闭 JWT 校验（客户端不带 Supabase 身份）
#    supabase/config.toml 追加：
#    [functions.license-check]
#    verify_jwt = false

# 5) 写入私钥（只在 Supabase 侧，不写进仓库）
supabase secrets set LICENSE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----..."

# 6) 部署
supabase functions deploy license-check
```

### 8.3 表与访问控制

1. SQL Editor 执行 §4.1 建表语句。
2. 对 `public.licenses` **开启 RLS，且不建任何策略** → 匿名/客户端一律无法读写。
3. Edge Function 内用 `SUPABASE_SERVICE_ROLE_KEY`（Supabase 自动注入）访问表。

### 8.4 ⚠️ 免费额度的现实风险（必须决策）

- 官方明确：**免费项目闲置 1 周会被暂停**，暂停期间请求返回 **540**。
- 我们的规则是「连不上授权服务 → 禁止运行」，因此**免费项目一旦被暂停，所有用户当天都无法运行**。
- 项目是否"闲置"取决于是否有请求；只要每天有客户端校验，通常不会暂停，但**不能依赖**（例如春节全员放假两周）。

可选应对：

| 方案 | 成本 | 说明 |
|---|---|---|
| **升级 Pro** | $25/月起 | 不会因闲置暂停，最省心 |
| 定时保活 | $0 | 用 GitHub Actions / 云函数每天访问一次函数；仍受免费额度其他限制 |
| 自建小服务 | 一台 VPS | 完全可控，但要自己运维和证书 |

**建议**：正式对外发布前先升 Pro，或至少在发布说明里告知"授权服务不可用时无法运行"。

### 8.5 客户端要配的两处

1. **授权服务地址**：`https://<project-ref>.supabase.co/functions/v1/license-check`（内置默认值或放进设置）。
2. **验签公钥**：Ed25519 公钥（Base64/SPKI），内置进客户端。

### 8.6 密钥管理

- 生成：本地用 `openssl genpkey -algorithm ed25519` 或 Node `crypto.generateKeyPairSync('ed25519')`。
- **私钥**：只放 Supabase Secrets（`LICENSE_PRIVATE_KEY`），不进仓库、不进客户端。
- **公钥**：内置客户端。
- 泄露处置：重新生成密钥对 → 更新 Secret → 发布新版客户端（旧版会因验签失败而拒绝，符合预期）。

## 8.7 实测记录（2026-11-12，项目 `ojzzglqnoywtfycikhtv`）

### 已部署并通过端到端验证

| 项 | 状态 |
|---|---|
| 表 `public.licenses` | 已建，RLS 已开启（无策略） |
| 函数 `license-check` | `ACTIVE`，`version 2`，`verify_jwt = false` |
| Secret `LICENSE_PRIVATE_KEY` | 已写入（base64 DER PKCS8） |
| 公钥（客户端内置） | `MCowBQYDK2VwAyEAQ94ytzrrwqPJROKtn2uqkq9GYZRlERHUa/qCphT3irM=` |

实测结果：

| 用例 | 返回 | 验签 |
|---|---|---|
| 已登记身份证（有效期 2027-12-31） | `status: active` | ✅ 通过 |
| 未登记身份证 | `status: unknown` | ✅ 通过 |

### 踩过的两个坑

**坑 1：Edge Runtime 里 `Buffer` 不是全局变量**

```ts
// ❌ 报 ReferenceError: Buffer is not defined
signature = sign(null, Buffer.from(canonical), key).toString('base64')

// ✅ 必须显式导入
import { Buffer } from 'node:buffer'
```

**坑 2：`*.supabase.co` 在大陆裸网（无代理）被 SNI 级封锁**

| 测试 | 结果 |
|---|---|
| 同一 IP（104.18.38.10），SNI = `www.cloudflare.com` | 200 |
| 同一 IP，SNI = 随机域名 | 530（TLS 握手成功） |
| 同一 IP，SNI = `*.supabase.co` | 000（握手被重置） |
| 换端口 8443 / 2053 / 2083 / 2087 / 2096 | 全部 000 |
| HTTP 走 8080 等非标端口 | 403（能到 Cloudflare，但被要求 HTTPS） |
| 走本地 Clash 代理（127.0.0.1:7897） | ✅ 函数正常返回 |

**结论**：封锁在 TLS ClientHello 的 SNI 字段，与端口、IP 无关；开代理即可访问。

### 网络可达性实测（2026-11-12，大陆裸网，无代理）

| 目标 | 结果 | 判断 |
|---|---|---|
| `supabase.com` / `api.supabase.com` | 200 / 401 | 通 |
| **`*.supabase.co`** | 000（**时通时不通**，SNI 级拦截） | 不可靠 |
| `github.com` | 000 → 后变 200 | 不稳定 |
| `discord.com` | 000 | 不通 |
| `vercel.com` / `cloudflare.com` | 200 / 301 | 通 |
| **`*.workers.dev`** | 000，DNS 解析到 `192.133.77.197`（黑洞） | 被 DNS 污染，不可用 |
| `cloud.tencent.com` / `fc.console.aliyun.com` | 200 / 302 | 通 |

**结论**：Supabase 与 Cloudflare Workers 都不适合作为国内用户的授权服务；**国内云（腾讯云/阿里云）可达性最稳**。

同一 IP（104.18.38.10）换 SNI 的对照实验：

| SNI | 结果 |
|---|---|
| `www.cloudflare.com` | 200 |
| 随机域名 | 530（TLS 成功） |
| `*.supabase.co` | 000（握手重置） |

说明拦截点在 TLS ClientHello 的 SNI 字段，与 IP、端口无关。

### Electron `net.fetch` 对照实验（同一进程，唯一变量=代理）

| 方式 | 结果 |
|---|---|
| `net.fetch` 直连 | `net::ERR_CONNECTION_RESET`（3/3 失败） |
| `net.fetch` + `--proxy-server=http://127.0.0.1:7897` | **HTTP 200，返回 `active` + 有效签名**（3/3 成功） |

结论：
- 函数与签名链路完全正常；
- 只要走代理就能通，**不走代理必失败**；
- 浏览器能打开，是因为浏览器装了代理插件（浏览器级代理），**不写入系统代理**，因此 Electron/Node/curl 都享受不到。

### HTTP/3（QUIC）**已采用**（2026-11-12 决策）

> 项目决定：客户端启用 HTTP/3。理由：目标网络对 `*.supabase.co` 的 TCP 握手 100% 被重置，
> 而 Cloudflare 的 DNS 记录已公开声明 `alpn="h3,h2"`，走 h3 属于遵循标准协议协商，不是绕过检测。

排查中发现：拦截只作用于 **TCP/TLS**；Cloudflare 同时提供 **HTTP/3（QUIC over UDP 443）**，走 UDP 不受影响。

Electron 实测（同一台机器、无代理、无 VPN）：

| 启动参数 | 结果 |
|---|---|
| 默认（TCP） | ❌ `ERR_CONNECTION_RESET`（3/3 失败） |
| `--enable-quic` | ✅ HTTP 200（10/10 成功） |
| `--enable-quic --origin-to-force-quic-on=<host>:443` | ✅ HTTP 200（10/10 成功） |
| `--proxy-server=http://127.0.0.1:7897` | ✅ HTTP 200（3/3 成功） |

DNS 记录（DoH 查询 `type=65`）：

```
1 . alpn="h3,h2" ipv4hint="104.18.38.10,172.64.149.246"
```

这解释了为什么**浏览器能打开、脚本不能**：Chromium 读到 h3 提示后走 UDP；curl / Node fetch 只走 TCP。

### 实现方式（已落地）

```ts
// 主进程模块顶层，必须在 app ready 之前
const origin = quicOriginFor(DEFAULT_LICENSE_ENDPOINT) // "ojzzglqnoywtfycikhtv.supabase.co:443"
if (origin) {
  app.commandLine.appendSwitch('enable-quic')
  app.commandLine.appendSwitch('origin-to-force-quic-on', origin)
}
```

**关键坑**：`LicenseClient` 默认用全局 `fetch`（Node/undici 栈），**不读 QUIC 参数、也不走系统代理**，
必须注入 Electron 的网络栈：

```ts
new LicenseClient({ ..., fetchImpl: (input, init) => net.fetch(input as string, init) })
```

实测验证（打包版，真实账号）：

| 账号 | 表中状态 | 结果 |
|---|---|---|
| 聂伟 | 已授权（有效期 2026-11-28） | ✅ 正常登录并开考 |
| 曹书鹏 | 未登记 | ✅ `未授权，请联系管理员`，已跳过 |

### 对客户端的硬性要求

1. **必须走系统代理**：用 Electron 的 `net.fetch`（走系统代理），**不要**用 Node 的 `fetch`（不走代理）。
2. 用户若完全不开代理，则授权校验必定失败 → 按规则禁止运行。
3. 若目标用户普遍不开代理，应改走**国内云函数**方案（见 §12）。

## 9. 安全边界

| 威胁 | 是否防住 | 说明 |
|---|---|---|
| 未授权用户添加账号 | ✅ | 服务端查表 + 签名 |
| 用户伪造"已授权"响应 | ✅ | 客户端内置公钥验签 |
| 用户直连数据库改自己的授权 | ✅ | RLS 关闭 + 客户端无数据库密钥 |
| 用户反编译客户端删除校验 | ❌ | 本地应用的固有局限 |
| 管理员误删授权行 | ⚠️ | 表现为 `unknown`，账号停止运行，不丢数据 |
| 吊销延迟 | ⚠️ | 最迟次日生效（因当天兜底） |

## 10. 待办（实现进度）

1. ~~Supabase 建表 + Edge Function + Secrets 配置~~ ✅ 已完成
2. ~~客户端 `license` 模块：请求、验签、缓存、状态判定~~ ✅ 已完成
3. ~~设置项：授权服务地址（默认内置）~~ ✅ 内置常量，暂不做界面配置
4. 拦截点：添加账号 ✅、开始运行 ✅；每轮开考前/6 小时定时待补
5. 账号列表授权状态 ✅；到期前 3 天提醒待补
6. ~~单测：签名验签、兜底判定（同日/跨日/过期/吊销）、状态映射~~ ✅ 17 个用例
7. 管理端界面：后期再做（当前直接在 Supabase 表格维护）

## 11. 验收清单

- [ ] 未登记的身份证号：添加账号被拒，提示"未授权"。
- [ ] 已过期：添加账号被拒，已有账号在开始运行时被过滤。
- [ ] 吊销：改 `status=revoked` 后，下次开始运行被过滤。
- [ ] 断网：当天早些时候校验成功的账号仍可运行；**次日断网被拒**。
- [ ] 篡改响应 `signature`：被判为"授权服务异常"，拒绝。
- [ ] 首次校验后，表里 `name`、`user_id` 自动回填。
- [ ] 授权剩余 ≤3 天时出现续期提示。

## 12. 备选方案：授权服务部署到国内可达地址

### 12.1 为什么需要这个备选

客户端按官方标准方式（普通 HTTPS）调用，在**无代理的大陆网络**下实测失败（`ERR_CONNECTION_RESET`）。
若目标用户不具备代理条件，授权校验必然失败，按规则会禁止运行。

### 12.2 可选后端

| 方案 | 说明 | 迁移成本 |
|---|---|---|
| **腾讯云 CloudBase（云开发）** | 云函数 + 可视化数据库，控制台即可维护身份证/有效期 | 函数逻辑复用，改部署方式 |
| 阿里云函数计算 + RDS | 同上，需自行建库 | 中等 |
| 自建轻量服务 | 一台国内 VPS + Node + SQLite | 需运维 |

### 12.3 保持不变的部分

- 数据表结构（`id_card` / `expires_at` / `name` / `user_id` / `status`）；
- 接口契约（`POST /license/check`，入参 `{idCard, userId, userName}`）；
- 签名算法（Ed25519，签名字符串 `v1|userId|status|expiresAt|issuedAt`）；
- 客户端验签逻辑与拦截点。

**只有"部署位置"和"数据库"变化，客户端只改一个 URL。**

### 12.4 决策状态

- [x] 客户端启用 HTTP/3（`enable-quic` + `origin-to-force-quic-on`，请求走 `net.fetch`）
- [ ] 后端最终位置：Supabase / 国内云（待定）

## 13. 授权通道：数据库直连（2026-11-12）→ HTTP/3（2026-11-14 起为当前方案）

### 13.1 2026-11-12 为什么改数据库直连（已被 13.6 取代）

`*.supabase.co` 的 TCP 握手被重置，虽然 HTTP/3 可用，但依赖协议协商；
而 **Shared Pooler 走 AWS 直连**（`aws-0-ap-southeast-1.pooler.supabase.com:5432`），
域名与端口都不受影响，稳定性更好。

### 13.2 安全加固（关键）

**不把超级用户密码放进客户端。** 数据库侧做了三层限制：

1. 专用角色 `license_client`（`login ... noinherit`），只有登录权限；
2. 只授予 `execute` 权限给一个 `security definer` 函数 `license_check(id_card, user_id, name)`；
3. 该角色**没有** `licenses` 表的任何权限。

实测验证：

| 操作 | 结果 |
|---|---|
| `select public.license_check('6105**********1251', ...)` | ✅ `{"status":"active","expiresAt":"2026-11-28..."}` |
| `select public.license_check('110101199001019999')` | ✅ `{"status":"unknown"}` |
| `select id_card from public.licenses limit 1` | ❌ `permission denied for table licenses` |

即：**连接串泄露也只能查"某个身份证有没有授权"，无法读全表、无法改数据。**

### 13.3 连接串存放

- 文件：`resources/license.db.json`（含密码，已加入 `.gitignore`，**不入库**）；
- 打包：随 `asarUnpack: resources/**` 进入安装包；
- 运行时：`readLicenseDbConfig(join(app.getAppPath(), 'resources'))`；
- 缺失时自动回退到 Edge Function（HTTP）模式。

### 13.4 与 HTTP 模式的区别

| 项 | 数据库直连 | Edge Function |
|---|---|---|
| 网络通道 | Postgres 5432（AWS） | HTTPS/HTTP3（Cloudflare） |
| 服务端签名 | ❌ 无（直连无法签名） | ✅ Ed25519 |
| 客户端持有 | 受限角色密码 | 只有公钥 |
| 断网兜底 | ✅ 相同规则 | ✅ 相同规则 |
| 吊销生效 | 即时 | 即时 |

> 注意：直连模式**没有服务端签名**，授权结论直接来自数据库函数。
> 安全性依赖"角色权限最小化"，而不是签名。

### 13.5 管理员日常操作不变

仍然是在 Supabase 表格里维护 `id_card` + `expires_at`；
`name` / `user_id` 由函数在首次校验时自动回填。

### 13.6 2026-11-14 起：改回 Edge Function + 强制 HTTP/3（当前方案）

13.1 的前提不完整：当时认为 HTTP/3「依赖 Alt-Svc 协商」不可靠，但**没有做启动时强制 QUIC**。

2026-11-14 实测（项目 `ojzzglqnoywtfycikhtv`）：

| 测试 | 结果 |
|---|---|
| DNS 解析 | ✅ 正常（Cloudflare A 记录） |
| TCP 443 建连 | ✅ 通 |
| 普通 HTTPS（HTTP/1.1、HTTP/2） | ❌ `Recv failure: Connection was reset`（TLS/SNI 层被重置） |
| 强制 QUIC 访问 `/auth/v1/health` | ✅ 401（到达 Supabase） |
| 强制 QUIC 访问 `license-check` | ✅ 200 + 签名（冷启动 ~0.9–1.4 秒/账号） |
| 三账号启动校验 | ✅ 全部 `active`（有效期各自不同） |

实现：

- `index.ts` 启动时执行 `app.commandLine.appendSwitch('enable-quic')` 与
  `appendSwitch('origin-to-force-quic-on', '<ref>.supabase.co:443')`（域名取自 `DEFAULT_LICENSE_ENDPOINT`）；
- 授权统一走 `LicenseClient`（Electron `net.fetch`，支持 QUIC）；`DbLicenseClient` 不再接线；
- 删除 `resources/license.db.json`，`pg` 从运行依赖移除 → **安装包内不再包含任何数据库连接串**；
- 校验结论仍由 Ed25519 签名 + 客户端公钥验签，防伪造。

风险与兜底：

- 若目标网络封 UDP 443，则 HTTP/3 不可用；当日已校验过的账号按原规则**离线宽限**，否则提示网络不支持。
- 历史数据库直连方式（13.1–13.5）仅作回退参考，代码保留但默认不启用。
