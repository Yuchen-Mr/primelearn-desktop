# PrimeLearn

陕西煤业「素质兴安」全员考试平台的 Electron 桌面客户端，替代原 WPF 版。

核心是**多账号无人值守**：定时登录平台 → 对齐题库 → 视频学习 → 知识学习 → 模拟/手机考试（开考、挂机、交卷、结算、复核）→ 签到，并把每个账号的 7 项任务进度、今日积分、运行阶段和日志实时展示在界面上。

## 技术栈

- Electron 44 + Vue 3 + TypeScript + electron-vite
- 包管理器：npm

## 环境要求

- Node.js **22 及以上**（本项目在 Node 26 / Windows 11 上开发验证）
- Windows 10/11（打包目标为 Windows x64）
- npm 10+

```bash
npm install
npm run dev
```

## 目录结构

```
src/
├─ main/            Electron 主进程
│  ├─ platform/     平台 HTTP 协议层、解析器、Esdt 加密、考试状态机
│  ├─ automation/   每日调度、编排、考试执行、运行状态聚合
│  ├─ storage/      账号（safeStorage 加密）与设置持久化
│  ├─ logging/      JSONL 运行日志
│  ├─ ipc/          主进程 IPC 处理
│  └─ index.ts      应用入口与窗口
├─ preload/         白名单 IPC 桥
├─ renderer/        Vue 3 界面
├─ shared/          跨进程 DTO 与 IPC 通道定义
└─ cli/probe.ts     命令行联调工具
```

## 常用命令

```bash
npm run dev          # 开发（平台地址可在「设置 → 平台连接」里填，或写在 .env）
npm run build        # 类型检查 + 构建
npm run typecheck    # 主进程 + 渲染进程类型检查
npm run lint         # ESLint
npm run test         # 单元测试（node:test + tsx）
npm run format       # Prettier
npm run probe        # 命令行联调（见 src/cli/probe.ts）

npm run build:win    # 打包 Windows 产物：dist/PrimeLearn-<version>-setup.exe（NSIS 安装包）
                     #                  与 dist/win-unpacked/（绿色目录版）
```

> `npm run dev` / `npm run start` 会经 `scripts/electron-env.mjs` 启动，自动清除
> `ELECTRON_RUN_AS_NODE`，避免被宿主进程带成纯 Node 模式而静默退出。

## 配置

复制 `.env.example` 为 `.env` 并填写（`.env` 已被忽略，不会提交）：

| 变量                  | 说明                                                            |
| --------------------- | --------------------------------------------------------------- |
| `PRIMELEARN_BASE_URL` | 平台地址的**开发回退值**；正式使用请在「设置 → 平台连接」里填写 |
| `PRIMELEARN_IDCARD`   | 联调账号证件号（仅用于空库时初始化测试账号）                    |
| `PRIMELEARN_PASSWORD` | 联调账号密码                                                    |
| `PRIMELEARN_DATA_DIR` | 数据目录，默认 `userData/data`                                  |

联调可选：`PRIMELEARN_HOLD_SECONDS`、`PRIMELEARN_FORCED_SESSIONS`、`PRIMELEARN_CHECKIN_RETRIES`、`PRIMELEARN_CHECKIN_DELAY_SECONDS`。

## 本地数据

运行数据默认写在 `userData/data`（开发时可配置为仓库下 `data/`，已被忽略）：

- `accounts.json`：账号，证件号与密码经 `safeStorage` 加密
- `settings.json`：全局运行计划
- `progress/`、`daily-runs/`、`exam-runs/`：按账号隔离的进度与考试场次状态
- `logs/YYYY-MM-DD.jsonl`：运行日志，保留 14 天

## 文档

- `docs/features.md`：产品功能范围（验收依据）
- `docs/openapi.yaml`：平台接口说明
- `docs/exam-automation-ui.html`：界面视觉与文案依据
- `docs/evidence-register.md`：协议证据登记表
- `docs/progress.md`：开发进度与未完成项

> `docs/` 目前仅在本地保留（被 `.gitignore` 排除），不随仓库分发。

## 安全约定

- 凭据只用 Electron `safeStorage` 加密保存，渲染层只拿脱敏信息。
- 日志、错误信息不记录密码、完整证件号或 Cookie。
- 不加载远程页面、不执行远程脚本。
- 授权校验走 Supabase Edge Function（HTTP/3 强制 QUIC），客户端只持有可公开的公钥；
  **仓库与安装包内均不含数据库连接串**（`resources/license.db.json` 已删除并被忽略）。

## 许可

内部项目，未开源；未经授权不得对外分发。
