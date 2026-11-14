# AGENTS.md

本文件写给后续接手本项目的编码代理/开发者，说明“怎么干活”。功能范围以 `docs/features.md` 为准，不在这里重复。

## 项目定位

- PrimeLearn Electron 版，替代原 WPF 应用。
- 核心能力：多账号管理、每日 7 项任务、考试开考/挂机/交卷、运行日志；托盘常驻、开机自启暂未实现。
- 业务代码已落地：主进程（`platform` / `automation` / `storage` / `logging` / `ipc`）、`preload` 桥、Vue 渲染界面均已完成主体功能，现状见 `docs/progress.md`。

## 技术栈

- Electron 44 + Vue 3 + TypeScript + electron-vite。
- 包管理器：npm。
- 不要更换桌面框架或前端框架；不要引入第二套构建链。

## 常用命令

```bash
npm run dev          # 开发
npm run build        # 类型检查 + 构建
npm run typecheck    # 主进程 + 渲染进程类型检查
npm run lint         # ESLint
npm run test         # 单元测试（node:test + tsx）
npm run format       # Prettier
```

改完代码至少跑一次 `npm run typecheck`。

## 打包约定

- **不要主动打包。** 只有用户明确说"打包 / 出安装包 / 给我个包"时才执行 `npm run build:win`。
- 日常改代码只需 `npm run build`（生成 `out/`，供 `electron.exe .` 直接运行）或 `npm run dev`。
- 打包前先清理旧的 `dist/`（一次约 1 GB），打完把产物路径告诉用户。
- 不要为了"顺手验证"而打包——验证用 `out/` 跑起来看即可。
- **产物形态（2026-11-14 起）**：只出 **绿色目录版 `dist/win-unpacked/`** 和 **NSIS 安装包 `dist/PrimeLearn-x.y.z-setup.exe`**；**不再打 portable 单文件**（每次启动自解压，10~20 秒，体验差）。

## 进程边界

- `src/main`：Electron 壳、平台 HTTP、本地存储、调度、自动化、托盘。
- `src/preload`：只做白名单 IPC 桥，不写业务逻辑。
- `src/renderer`：只做界面与交互，不访问 Node、文件系统、平台接口、明文凭据。
- `src/main/platform`、`storage`、`automation`、`logging` 这些层不得 import `electron`，保证可测试、可被 CLI 复用；只有 `src/main/index.ts` 与 `ipc/` 允许直接使用 Electron API。

## 安全约束

- 凭据只用 Electron `safeStorage` 加密保存；渲染层只拿脱敏信息。
- 日志、审计、错误信息必须脱敏，不记录密码、完整证件号、Cookie。
- IPC 只传纯 JSON DTO，不传类实例、Buffer、函数。
- 不加载远程页面，不执行远程脚本。

## 平台约束

- 平台交互是纯 HTTP 协议层，不使用浏览器自动化。
- 每个账号独立 Cookie 会话，禁止共享。
- 请求编码、字段顺序、Esdt/Esdt v2、AES/RSA 结算参数必须按平台原行为复刻。
- 签到门槛、视频时间窗、积分到账判定等平台规则，以 `docs/features.md` 为准。

## UI 约束

- 结构与文案参考 `docs/exam-automation-ui.html`；**视觉/配色以 `src/renderer/src/assets/theme.css` 为准**（第一版青绿：`#0D9488` / `#F0FDFA` / `#EA580C`）。
- 主窗口最小 1180×620；保持左账号列表、右运行详情、底部日志、底部状态栏的结构。
- 界面为 Vue 单文件组件 + 自定义 CSS，未引入第三方组件库；未讨论前不要擅自引入重型 UI 库。
- 文案不要自行改写；需要改时先确认。

## 代码约定

- TypeScript strict；避免 `any`，跨进程 DTO 放共享类型文件。
- IPC 统一返回 `{ ok, data }` 或 `{ ok: false, error: { code, message } }`。
- 长任务用事件流，不要用一个 `invoke` 阻塞等待。
- 平台请求、数据库访问只能在主进程；渲染层通过 IPC 取数据。
- 代码标识符用英文；注释和界面文案用中文。
- 提交信息用 `type: 中文描述`，例如 `feat: 添加账号列表`。

## Git 与文件

- `.vscode/`、`node_modules/`、`out/`、`dist/` 已被 `.gitignore` 排除。
- `docs/` 随私有仓库提交，供内部查阅；**提交前必须脱敏**（真实身份证号、连接串、密钥、Token 一律不得入库）。
- 不要提交构建产物、截图、临时脚本、日志、数据库文件或签名密钥。
- 没有配置远程仓库；不要自行 push。
- 不要新增设计文档；需要记录时先讨论。

## 当前不要做

- 未确认 Supabase 授权契约前，不要自行接入授权服务。
- 不要把平台请求、Cookie、明文凭据放到渲染进程。
- 不要在未讨论前引入 ORM 或状态同步方案。
- 测试统一用 Node 内置 `node:test` + 已安装的 `tsx`（`npm test`），不要引入第二套测试框架；测试文件放 `src/main/**/*.test.ts`，优先覆盖 `platform` 里的纯逻辑（解析、排程、加密、切换）。
- 不要为“以后可能用到”提前抽象；先完成当前功能。
