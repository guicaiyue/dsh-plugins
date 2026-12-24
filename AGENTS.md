# dsh-plugins —— 给接手这个仓库的 agent

guicaiyue 的 DSH 插件 monorepo。M2 重构后的现状是「一个装配包 + 模块 + 共享库 + 手机宿主插件」；
SH5 删掉旧 `packages/dsh-cockpit`、`packages/dsh-leftpanel`、`packages/dsh-design-system` 三个外壳包；
OLD3 删掉已搬进模块的 `packages/dsh-context-domains`、`packages/dsh-archify-projects`、
`packages/dsh-plugin-updater`；CR2 删掉 `packages/dsh-credentials-vaultwarden`；ME4 删掉最后一个旧包
`packages/dsh-horon`（`packages/` 下只剩 `dsh-harness` 与移动端相关包；旧包测试随包删掉，行为测试在对应模块里）。

**装配与模块（外壳的新家）**

- `packages/dsh-harness`（`dsh-harness`，装配包）：一个 `dsh.bundle.patch` 把所有业务模块的宿主行插进去，
  一个浏览器入口（`dsh-harness/client`）把模块页面登记进驾驶舱；补丁、exports 与 `src/generated/modules.ts`
  都由 `modules/*/module.json` 生成（`pnpm -s nx run dsh-harness:manifest:write`）。页面/行状态从根行的
  `GET /api/harness/registry` 读。
- `modules/shell`（Nx 项目 `mod-shell`）：外壳 —— 驾驶舱（左侧入口 id `cockpit` + 标签页，页面来自各模块
  `module.json` 的 `pages` 是唯一真源；旧插件 `cockpit.page` 槽只作显式兼容扩展，同 key 时注册表页优先、槽页被忽略并 warn，模块停用后槽页不残留）、左侧面板（宿主行
  `harness-leftpanel`，路由 `/api/left-panel/state`，数据 `$DSH_HOME/left-panel.json`、两个浏览器镜像键）、
  「设计系统」陈列页（`cockpit.page` key `design-system`，order 5）与 `dsh-design` skill。
- `modules/context-domains`（`mod-context-domains`）：环境调控模块 —— 技能目录与级别、插件启停、技能预设与会话
  选择、压缩阈值计数；页面 key `context-domains` / `context-domains-presets`，路由前缀 `/context-domains/api`，
  数据目录 `$DSH_HOME/context-domains/`。
- `modules/archify`（`mod-archify`）：架构建模模块 —— 代码库项目台账、Git 感知、受限 archify agent 出图；
  页面 key `archify-projects`，路由前缀 `/dsh-archify-projects`，数据目录 `$DSH_HOME/dsh-archify-projects/`。
- `modules/distribution`（`mod-distribution`）：分发模块 —— 驾驶舱「插件更新」页（key `plugin-updater`）+
  宿主行 `harness-distribution`（`/api/plugin-updater/state`、`/api/plugin-updater/update`、`plugin_updater` 工具）；
  只做自更新（受管清单只有 `dsh-harness`）；`installBundle` 把可预期拒绝折成结果
  （`application: 'failed'` + `error`），更新链路必须按结果判失败（不能只看 resolve）。
- `modules/memory`（`mod-memory`）：记忆模块（原 `dsh-horon` 的宿主与全部页面）—— `harness-memory` 宿主行
  （`horon` 工具、生命周期钩子与记忆策略、`horon-cli` / `horon-project` 两个 skill、本地无服务运行时、
  `/dsh-horon/_dsh/*` 与 `/dsh-horon/api/*` 路由、`/dsh-horon/` 控制台页面），数据目录 `~/.horon`；
  六页 `dsh-horon`（20）/ `horon-graph`（22）/ `horon-settings`（25）/ `horon-maintenance`（30）/
  `horon-review`（31）/ `horon-dissection`（32）。
- `modules/credentials`（`mod-credentials`）：凭证模块（旧 `dsh-credentials-vaultwarden` 的宿主与页面）——
  常开门面行 `harness-credentials` 占住 `credentials` 服务名，按行配置切后端：默认 `local`（DSH 内置
  `LocalCredentialProvider`，`$DSH_HOME/.credentials.yaml`），**`backend` 默认 `local`；显式 `backend: vaultwarden`
  且 `serverUrl`/`account`/`password` 三字段齐全才切**
  Vaultwarden（数据目录 `$DSH_HOME/state/credentials-vaultwarden/`）；驾驶舱「凭证库」页 key
  `credentials-vaultwarden`（order 30），路由前缀 `/api/credentials-vaultwarden`。
- `libs/ui`（`@dsh-harness/ui`）：设计系统共享件 —— cosyee 规范（`design/ui-spec.json` + 三套设计
  stone/mist/paper）、`.ds-*` kit（`spec/kit.css`）、作用域 token 与陈列页 HTML 的生成物、当前设计 id 的读写
  （唯一持久化键 `dsh-design-system:design`），以及作者侧脚本（`scripts/{spec,kit-types,syntax-check}.mjs`）。
  `tools/design` 的 `DESIGN_SYSTEM_DIR` 指它。
- `libs/kernel`（`@dsh-harness/kernel`）与 `libs/dsh-api`（`@dsh-harness/dsh-api`）：共享内核（数据目录、原子写、
  鉴权闸、文案）与 DSH 接口类型 / 接口清单。

**手机宿主插件**（独立可装；页面走旧 `cockpit.page` 槽，被驾驶舱的兼容扩展接住，与注册表页同 key 时注册表优先）

- `packages/dsh-mobile-plugin`（`@xirizhi/dsh-mobile-plugin`；移动端宿主插件：`/api/mobile/v1/*` 路由、内置 Tailscale 节点、中继与面板；配套 `apps/mobile`（RN 客户端，`dsh-mobile-app`）、`apps/panel`（Vite 面板，产物进包内 `lib/panel/index.html`）、`tailcat-host/`（Go 模块，Tailscale 助手）与 `packages/{protocol,remote-engine,test-fixtures,devtools}` 共享包）

对外标识契约（storage 键、路由、数据文件、页面 key、skill 名、侧栏 id）冻结在
`tools/contract-guard/identifiers.json`，改完跑 `pnpm -s nx run contract-guard:verify`。

## 迁移与发布演练（R2/R3）

- 从旧八插件迁移：步骤、用户层补丁对照、数据路径与回退都在
  [`docs/migration-from-eight-plugins.md`](docs/migration-from-eight-plugins.md)。
- 旧行 id → 新行 id：`dsh-cockpit` → 根行 `dsh-harness`、`left-panel` → `harness-leftpanel`、
  `dsh-design-system` → `harness-shell`、`context-domains` → `harness-context`、
  `dsh-archify-projects` → `harness-archify`、`dsh-plugin-updater` → `harness-distribution`、
  `dsh-horon` → `harness-memory`、`credentials-vaultwarden` → `harness-credentials`。
  内置 `credentials` 行由 bundle 补丁 `disableRows` 自动停用，用户层**不**写 `disabled: true`。
- 演练命令（隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-r2/`，端口 13245–13247，不连真 GitHub）：
  `pnpm -s release:migration-check`（旧八包 → 卸旧 → 装 `dsh-harness`；`--reverse <key>` 反向验证）、
  `pnpm -s release:drill`（A：按 Release 地址装 + K13 整包页面测试；B：mock GitHub API 把 0.1.0 升到 0.2.0）。
  K13 用 `K13_PACKAGE_SOURCE=<tarball 或 URL>` 覆盖装包来源，默认行为不变。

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
3. **发版只推 `dsh-harness-v<version>` 标签**（根 `.github/workflows/release.yml` 只认它，且校验
   `packages/dsh-harness/package.json` 的 version 一致；`mobile-app-v*` 走 `release-app.yml`；
   `*-latest` 不再是发版标签）。不要删标签重建（GitHub Release 会变 untagged draft）；发坏了 bump 下一个版本再发。
4. 发布只走 GitHub Release：版本化 Release（标签 `dsh-harness-v<version>`）上挂
   `dsh-harness-<version>.tgz`（更新安装目标）+ `dsh-harness.tgz`（稳定别名）+ `SHA256SUMS.txt`；
   安装地址用 `releases/download/dsh-harness-v<version>/dsh-harness.tgz`；不要用 `releases/latest/download/...`（多包共仓会串包）。
5. **不做市场条目、只走 GitHub Release**（2026-12 决定）：不再维护 awesome-dsh-plugin 的
   `guicaiyue__dsh-plugins--packages-<包目录>.yml`，也没有 `scripts/market-submit.sh` 了。
6. **不发 npm**（2026-12 决定，随市场条目一起去掉）：`release.yml` 没有 `npm publish` 步骤，不再需要
   `NPM_TOKEN`；安装器按上一条的 Release 地址装。旧独立仓库保留作历史与旧 Release 资产，不再从它们发新版本。
7. 改分发模块（原 `dsh-plugin-updater`）或发版流程时，保持 `dsh-harness` 的 Release 资产命名
   `dsh-harness-<version>.tgz`（更新安装目标）与 `dsh-harness.tgz`（稳定别名）、标签
   `dsh-harness-v<version>`，否则自更新的 GitHub Release 检查和升级会失效；本地自证用
   `pnpm -s release:pack` / `release:probe` / `release:tag-check` / `release:tarball-check`（见 `tools/release/`）。
