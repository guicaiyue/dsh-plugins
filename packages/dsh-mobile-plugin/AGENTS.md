# AGENTS.md

本仓库是 `dsh-mobile-plugin`（可发布的宿主插件 + 内嵌桌面面板 + React Native 客户端 `apps/mobile/`）。动手前先读三份地图：

1. 根 [README.md](README.md) 的「仓库地图」与「开发」——按领域定位文件，别从仓库根一路翻。
2. [docs/monorepo-maintenance-plan.md](docs/monorepo-maintenance-plan.md)——包边界、协议单一真源与分阶段维护约束。
3. [docs/app-scope.md](docs/app-scope.md)——App 当前产品范围（2026-12-19 收敛）：已砍功能、Tailscale 信任入口与 App 直连页、旧代码仍在裁剪。

## 目录速览

- `host.js` / `lib/`：宿主插件运行时与 `/api/mobile/v1/*` 路由。
- `apps/panel/`：桌面面板 Vite 源码；产物 `lib/panel/index.html` 是提交物，改源码后必须重建并一起提交。
- `apps/mobile/`：React Native + TypeScript 客户端源码（Android/iOS、Jest、mock-host、parity）。依赖与构建产物不入库。
- `test/`：宿主 `node --test` 测试；`packages/*` 是 workspace 共享包；`dsh-mobile-credentials/` 是随插件内嵌的凭据包；`tailcat-host/` 是独立 Go 模块。
- `packages/devtools/`：开发工具包（`@dsh-mobile/devtools`）：仓库根解析与版本号抬升的实现；根 `scripts/lib/repo-root.mjs`、`scripts/lib/version-bump.mjs` 只是兼容 re-export，改实现去包内 `src/`。

## 常用入口

- 根：`pnpm test`、`pnpm run test:packages`、`pnpm run test:app`、`pnpm run verify`（另有 `pnpm run release:check`、`pnpm run check:author-docs`）。
- App：`pnpm run test:app`（typecheck + Jest + ESLint + parity；Jest 已用动态端口，可并行）。
- 面板：`pnpm run panel:build`（重建 `lib/panel/index.html`）。

## 工程约束

- 不入库：`node_modules/`、`build/`、`.gradle/`、`.cxx/`、`Pods/`、`local.properties`、`*.apk`/`*.aab`、真实 keystore（仅保留模板 `apps/mobile/android/app/debug.keystore`）、`reverse/`、`apps/mobile/.bundle/`。唯一 JS 锁文件是根 `pnpm-lock.yaml`（workspace 包不再各自带锁）；`apps/mobile/docs/screenshots/` 保留。
- 改协议、路由、错误码或客户端方法名：宿主与 App 两侧同时改（必要时含 `packages/remote-engine`），更新契约文档，并跑 `pnpm --filter dsh-mobile-app test:parity`。
- 不修改 `apps/mobile/scripts/check-parity.cjs` 的门禁行为来绕过检查；结构搬移与行为变更分开提交。
- 共享包版本走 Changesets（`pnpm run changeset` / `pnpm run version-packages`），插件与 App 版本仍只用 `scripts/bump-version.mjs` 写回；tag 前缀隔离：`v*` 插件、`app-v*` App、`protocol-v*` / `remote-engine-v*` 共享包。
- 未经用户明确要求，不执行 `git commit` / `git push`。
- Android 运行验收可使用本机官方 emulator（AVD `story-34`）或已连接的 adb 真机；按 `docs/mobile-api-contract.md` 与项目脚本做安装、启动、截图/日志检查。
- App 范围以 `docs/app-scope.md` 为准：账号/订阅/赞助、配对/E2EE/多宿主、Git/Forge、技能/插件市场/扩展、语音已砍；手机端本机 Agent 是暂缓项，用户明确手机也要用 DSH，但本轮先不做，不是永久砍掉。Tailscale 通道已落地信任入口（`x-dsh-via: tailscale` + 进程内 token），App 走 `authMode: 'tailscale'` 明文直连；App 侧旧配对/E2EE 与已砍域代码已删除；宿主旧 `/pair`/E2EE 兼容路由与相关信封/模块也已删除（仅保留 remote computer / mirror 需要的共享加密原语）。
