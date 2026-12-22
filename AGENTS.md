# dsh-plugins —— 给接手这个仓库的 agent

guicaiyue 的 DSH 插件 monorepo，包在 `packages/*` 下：

- `packages/dsh-leftpanel`（`@xirizhi/dsh-leftpanel`）
- `packages/dsh-context-domains`（`dsh-context-domains`）
- `packages/dsh-archify-projects`（`dsh-archify-projects`）
- `packages/dsh-horon`（`dsh-horon`；只提供无服务本地运行时，`horon.lock.json` 只锁定上游 commit，发 npm 用 `dsh-horon-v<version>` 标签）
- `packages/dsh-cockpit`（`dsh-cockpit`；统一驾驶舱：一个左侧入口 + 标签页，收集其它插件通过 `cockpit.page` 插槽登记的页面；无 Host 服务）
- `packages/dsh-credentials-vaultwarden`（`@xirizhi/dsh-credentials-vaultwarden`；用私有 Vaultwarden 账号替换 DSH 凭证 provider。配置只有 `serverUrl`/`account`/`password`，`password` 明文随 profile 配置且 `dsh --dump-config` 可见；回退必须停用/卸载整个 bundle，只停用 `credentials-vaultwarden` 行会没有 provider；首次启动要求 Vaultwarden 可达）
- `packages/dsh-design-system`（`dsh-design-system`；把 cosyee 的设计系统搬进 DSH 插件页面：`.dsh-ds` 作用域、三套设计 stone/mist/paper、`.ds-*` 组件、驾驶舱「设计系统」陈列页与 `dsh-design` skill）
- `packages/dsh-plugin-updater`（`@xirizhi/dsh-plugin-updater`；驾驶舱「插件更新」页 + `plugin_updater` 工具：检查/更新其它八个插件，更新走 GitHub Release 版本化 tarball，不走 npm；仅支持 DSH 0.3）
- `packages/dsh-mobile-plugin`（`@xirizhi/dsh-mobile-plugin`；移动端宿主插件：`/api/mobile/v1/*` 路由、内置 Tailscale 节点、中继与面板；配套 `apps/mobile`（RN 客户端，`dsh-mobile-app`）、`apps/panel`（Vite 面板，产物进包内 `lib/panel/index.html`）、`tailcat-host/`（Go 模块，Tailscale 助手）与 `packages/{protocol,remote-engine,test-fixtures,devtools}` 共享包）

## apps/ 与 tailcat-host/

- `apps/mobile`：React Native 客户端，`pnpm --filter dsh-mobile-app ...`；Android 构建产物不入库。
- `apps/panel`：Vite 面板源码，`pnpm --filter dsh-mobile-plugin-panel build` 重建 `packages/dsh-mobile-plugin/lib/panel/index.html`（提交物）。
- `tailcat-host/`：Go 模块，留在仓库根（宿主 `lib/tailcat/host-process.cjs` / `lib/remote/tunnel-helper.cjs` 按仓库根找 `tailcat-host/`）。改它之后跑 `node tools/build-tailcat-helper.mjs <平台>` 重编本机助手（产物落 `build/tailcat-runtime/<平台>/` 并刷新 `tailcat-host/source.sha256`）；发布时 `node tools/build-tailcat-helper.mjs --all --native` 把各平台助手 + `manifest.json` 放进主包 `packages/dsh-mobile-plugin/native/`（随 npm 包分发，不再依赖上游 `dsh-mobile-tailcat-*` 平台包）；协议/命令有变化时抬 `tailcat-host/runtime-version.json`。`pnpm run quality` 里的 `check:tailcat` 会拦住源码/版本/本机构建/native 清单不一致。

## 移动 runtime

- **APK 代指**：用户说 **AI-HUB APK**（也接受 `dsh-mobile APK` / `手机 App APK`）时，指 `apps/mobile` 的 Android 客户端 APK，包名 `com.dsh.mobile`，debug 产物 `app-debug.apk`；**不是** `@xirizhi/dsh-mobile-plugin` 宿主插件（它没有 APK）。需要区分时：`AI-HUB 本机 APK` = 带 arm64 runtime 的 local 包；`AI-HUB 远程 APK` = remote-only release 包。
- 引擎真源是 `apps/mobile/runtime/engine.json`（DSH/Node/pnpm/rootfs/proot 版本与哈希）；插件安装策略是 `apps/mobile/runtime/plugins.json`（只列包名，不含插件代码）。
- APK 构建不依赖任何单个插件包：插件发版/升级不重打 APK，只有引擎（DSH/Node/rootfs）变化才重打。x86_64 模拟器与 **arm64 K30 Pro 真机**均已跑通 local DSH（PRoot bionic + Ubuntu rootfs + DSH 0.3.0-rc.1 + 本地 WebView）；release APK 仍未内嵌 runtime（`engine.embedded=false`），仍是远程模式，见 `apps/mobile/runtime/README.md`。
- 宿主侧二进制（`jniLibs/<abi>/libproot.so`、`libzstd.so` 及 Termux 依赖库）必须是 **Android bionic** 构建；静态 glibc/musl 会被 Android app 的 seccomp 杀掉（SIGSYS / exit 159）。`PROOT_NO_SECCOMP` 不能设置（设了就禁用 PRoot 的 seccomp 改写，rename 会 ENOSYS）。
- 改 runtime 清单或包的 `dsh.mobile` 元数据时，跑 `pnpm nx run workspace-tools:mobile-runtime`。
- `apps/mobile/android/app/src/main/assets/runtime/` 与 `apps/mobile/android/app/src/main/jniLibs/` 下的生成物不入库。

## 规则

1. **改某个包前先读该包的 `AGENTS.md` 与 `README.md`**；行为约束、回归基线以包内文档为准。
2. 依赖安装用根目录 `pnpm install`（工作区一份 `pnpm-lock.yaml`）。验证与缓存走 Nx：`pnpm run verify`
   （全部包）、`pnpm run verify:affected`（相对 main 受影响）、`pnpm nx run <目录>:verify`（单包）。
   不要删各包 `project.json`（Nx 项目名 = 目录名，根 CI 与缓存依赖它），也不要手改 `.nx/cache`。
   模块边界由 `pnpm run lint:boundaries` 守：`type:plugin` 只能依赖 `type:shared`，插件包之间不能互相 import；运行时依赖里的 `workspace:` 协议也由它拒绝（devDependencies 例外）。共享脚本/配置放 `tools/`。
   不要在运行时使用 `workspace:*` 依赖——市场/用户从 git 子目录安装时无法解析 workspace 协议；要共享代码就先发布成独立 npm 包或构建时内联。
3. **发版只推包级标签 `<包目录>-v<version>`**（不是 `v*`；根目录 `release.yml` 只认 `*-v*` 并校验包内 version）。
   不要删标签重建（GitHub Release 会变 untagged draft）；发坏了 bump 下一个版本再发。
4. 市场条目文件名是 `guicaiyue__dsh-plugins--packages-<包目录>.yml`，`url` 带 `/tree/main/packages/<包目录>`；
   `tarball` 指向 `<包目录>-latest` Release 的稳定别名（旧 `releases/latest/download/...` 在多包共仓下会串包）。不要手写 `npm:` 字段。
5. 同步/发布不自动进行；往别人仓库开 PR（`scripts/market-submit.sh`）前先问人。
6. 发布凭据：本仓库需要在 Settings → Secrets 配 `NPM_TOKEN`（旧独立仓库的 secret 不会自动带过来）。
   旧仓库保留作历史与旧 Release 资产，不再从它们发新版本。
7. 改 `dsh-plugin-updater` 或发版流程时，保持 Release 资产命名 `<pack>-<version>.tgz`（更新安装目标）
   与 `<pack>.tgz`（稳定别名），否则管理器的 GitHub Release 检查和升级会失效。
