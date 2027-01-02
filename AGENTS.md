# dsh-plugins —— 给接手这个仓库的 agent

guicaiyue 的 DSH 插件 monorepo。M2 重构、M4 移出移动端后的现状是「一个装配包 + 模块 + 共享库」，
只发 `dsh-harness` 单包（移动端在旧仓，见下）；SH5 删掉旧 `packages/dsh-cockpit`、`packages/dsh-leftpanel`、
`packages/dsh-design-system` 三个外壳包；OLD3 删掉已搬进模块的 `packages/dsh-context-domains`、
`packages/dsh-archify-projects`、`packages/dsh-plugin-updater`；CR2 删掉 `packages/dsh-credentials-vaultwarden`；
ME4 删掉最后一个旧包 `packages/dsh-horon`（`packages/` 下只剩 `dsh-harness`；旧包测试随包删掉，行为测试在
对应模块里）。

**装配与模块（外壳的新家）**

- `packages/dsh-harness`（`dsh-harness`，装配包）：一个 `dsh.bundle.patch` 把所有业务模块的宿主行插进去，
  一个浏览器入口（`dsh-harness/client`）把模块页面登记进驾驶舱；补丁、exports 与 `src/generated/modules.ts`
  都由 `modules/*/module.json` 生成（`pnpm -s nx run dsh-harness:manifest:write`）。页面/行状态从根行的
  `GET /api/harness/registry` 读。
- `modules/shell`（Nx 项目 `mod-shell`）：外壳 —— 驾驶舱（左侧入口 id `cockpit` + 标签页，页面来自各模块
  `module.json` 的 `pages` 是唯一真源；旧插件 `cockpit.page` 槽只作显式兼容扩展，同 key 时注册表页优先、槽页被忽略并 warn，模块停用后槽页不残留）、左侧面板（宿主行
  `harness-leftpanel`，路由 `/api/left-panel/state`，数据 `$DSH_HOME/left-panel.json`、两个浏览器镜像键）、
  「设计系统」页（`cockpit.page` key `design-system`，order 5；顶层三标签 主题 / 组件与规范 / 设计库，
  「组件与规范」内左目录 组件浏览 / 基础规范 / 页面检查，各段常驻只切显隐）、全局主题
  （根入口 `@dsh-harness/ui/theme` + 宿主 `theme` 服务覆盖 + 设置 → 通用 `dsh-design-theme` 选择器）、
  `dsh-design` skill，以及**设计资料库**：上游 974 条只读数据在 `modules/shell/design-library/`（构建拷到
  `lib/modules/shell/assets/design-library/`），宿主路由前缀 `/api/harness/design-library`（`auth: 'required'`）、
  agent 工具 `design_library`（动态 `ctx.inject(['tools'])`）、用户数据 `$DSH_HOME/design-library/records/<id>.json`
  （只有增改删才写，记录 version+revision，读/检索不落盘；旧库 `$DSH_HOME/storages/ui-design-pro/` 可显式导入）。
  设计子 Preset `design-system`（宿主 ID `hc-design-system`，定义在 `modules/shell/src/host/design-agent.ts`）经 kernel `child-presets`
  桥由 context-domains 补缺播种为全局子 Preset，向所有可用 `preset_subagent` 的主会话开放；同时用 `systemPrompt.context`
  只向有该工具的主会话注入委派规则（子会话不注入防递归；`list` 不可见时降级自己做；上一轮产物的局部微调不重派新子代理）。
  子代理只出方案与原型代码、不改业务源码，查组件契约/props 用 `design_library` 的 `action="contracts"`（随包资产在
  `lib/modules/shell/assets/ui-react/`，由 `EXTRA_MODULE_ASSETS` 从 `libs/ui-react` 拷入，不依赖 cwd 相对路径）。
- `modules/context-domains`（`mod-context-domains`）：环境调控模块 —— Profile 环境管理、插件启停、历史技能名单迁移、压缩预算与自定义 Preset。
  页面 key `context-domains` / `context-domains-presets` / `context-domains-agents` / `session-observe`（会话观测，只读折叠已提交会话事件的六类生效内容：系统提示词 / 自动注入提示词 / 用户消息 / 工具 / MCP / Skill），路由前缀 `/context-domains/api`，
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
  stone/mist/paper）、`.ds-*` kit（`spec/kit.css`，构建期限定到 `.dsh-ds` 子树与 `dsh-ds-*` 动画名）、
  两份生成物（`@dsh-harness/ui/theme` 轻量主题入口：`DESIGN_CSS`/`HOST_TOKENS`/`THEME_ROW_CSS` 与当前设计 id 读写；
  `@dsh-harness/ui/gallery` 按需的陈列 HTML/PAGE_CSS）、唯一持久化键 `dsh-design-system:design`，以及作者侧脚本
  （`scripts/{spec,kit-types,syntax-check,scoped-kit}.mjs`、`build.mjs`）。`tools/design` 的 `DESIGN_SYSTEM_DIR` 指它。
- `libs/ui-react`（`@dsh-harness/ui-react`，Nx 项目 `ui-react`）：共享生产组件库 —— 包装 `ui-spec.json` 的 51 项
  组件契约（`src/contracts.json`，43 ready + 8 planned），外观走 `.ds-*` kit，行为复用宿主
  `@deepseek-ai/dsh-client-ui-primitives`（`useModalLayer` 等）；`@dsh-harness/ui-react/styles` 是限域到
  `.dsh-ds` 的补充 CSS（由根入口并入常驻基础样式）。业务页只 import 根入口，不要自己重造按钮/弹窗/表单。
- `libs/kernel`（`@dsh-harness/kernel`）与 `libs/dsh-api`（`@dsh-harness/dsh-api`）：共享内核（数据目录、原子写、
  鉴权闸、文案）与 DSH 接口类型 / 接口清单。

**移动端已移出（M4）**：`packages/dsh-mobile-plugin`、`apps/mobile`、`apps/panel`、`tailcat-host`、
`packages/{protocol,remote-engine,test-fixtures,devtools}`、`tools/mobile`、`tools/build-tailcat-helper.mjs`
与相关 workflow/文档已从本仓移除；旧仓 [`guicaiyue/dsh-mobile-plugin`](https://github.com/guicaiyue/dsh-mobile-plugin)
（本地 `~/Projects/dsh-mobile-plugin`，`main` @ `870edc60`）保存合并前快照的移动端代码。M4 曾把当前版本搬回旧仓
本地分支 `m4/mobile-back` 并清理已砍功能，该分支未推 origin，2026-12-26 按用户决定删除（当时源码可从本仓历史
`a2a7f58` 取）。本仓库只发 `dsh-harness` 单包。APK、内嵌 runtime、Tailscale/tailcat 的说明与流程看旧仓。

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

## 移动端（M4 已移出）

- 旧仓 `~/Projects/dsh-mobile-plugin` 现停在 `main` @ `870edc60`（合并前快照，工作区干净、无额外分支/未提交残留）：
  宿主插件在旧仓仓库根（`lib/`、`host.js` 等）、`apps/mobile`、`apps/panel`、`tailcat-host/`、
  `packages/{protocol,remote-engine,test-fixtures,devtools}` 与 `tools/mobile`、`tools/build-tailcat-helper.mjs`。
- M4 的迁移分支 `m4/mobile-back`（20 提交，含已砍功能清理）未推 origin，2026-12-26 按用户决定连同本地残留
  （旧仓未提交改动与 `P2`、旧仓 `mb1` 工作树、本仓主工作区 21 项未提交）一并删除；删除前备份在
  `/home/xirizhi/work/tmp/2026-12-26/cleanup-backup/`（临时目录）。需要当时版本时从本仓历史 `a2a7f58` 取。
- 本仓库不再有 `apps/`、`tailcat-host/`、`workspace-tools:mobile-runtime` target、`build:tailcat-helper`
  脚本与移动端 workflow（`release-app.yml` / `extension-registry-*.yml` / `model-meta-sync.yml`）；
  `pnpm-workspace.yaml` 的 `apps/*`、`eslint-plugin-react-hooks` 等 RN 专属设置已删，
  `nodeLinker: hoisted` 保留（`modules/*` 没有 `package.json`，`@dsh-harness/*` 等靠根 `node_modules`
  扁平树解析，已不是 RN 理由），`autoInstallPeers: false`。
- 移动端文档（`docs/mobile/`、`docs/horon/mobile/`）随移动端移出，需要时从本仓历史 `a2a7f58` 取。
- 先读：根 `README.md` 的「现状（2026-12-25 发布收尾后）」与 `docs/plan/checks/{g3,m4}/CHECK.md` 记录了
  G3 首版发布（`dsh-harness-v0.1.0`，tag 在 `a2a7f58`）与 M4 验收数字；本仓 main 当前是 M4 之后的代码。

## 规则

1. **改某个包前先读该包的 `AGENTS.md` 与 `README.md`**；行为约束、回归基线以包内文档为准。
2. 依赖安装用根目录 `pnpm install`（工作区一份 `pnpm-lock.yaml`）。验证与缓存走 Nx：`pnpm run verify`
   （全部包）、`pnpm run verify:affected`（相对 main 受影响）、`pnpm nx run <目录>:verify`（单包）。
   这些是开发自检。提交前用 `pnpm check:generated`，机械漂移可 `pnpm sync:generated` 后审阅 diff；有 API 语义变化先人工审核。
   合入走链接 worktree 的 `pnpm integrate`（只允许干净候选基于最新 main，运行 `verify:candidate` 并复查，快进 main 再同步 3080）；
   需要验证可运行的页面时用隔离 `pnpm verify:smoke`，不把共享 3080 当成候选构建的验收证据。
   不要删各包 `project.json`（Nx 项目名 = 目录名，根 CI 与缓存依赖它），也不要手改 Nx 缓存。
   Nx 缓存在 `~/.nx/`，所有 worktree 共享，不要给 `nx.json` 加回 `cacheDirectory`（CI 用 `NX_CACHE_DIRECTORY` 指到
   `.nx/cache`）。任务读了项目目录外的文件要写进 `inputs`，漏写会让别的 worktree 命中错误缓存。
   新 worktree 建好直接 `pnpm run verify`（pnpm 自动装依赖）；不要软链 `node_modules` 到别的检出。
   模块边界由 `pnpm run lint:boundaries` 守：`type:plugin` 只能依赖 `type:shared`，插件包之间不能互相 import；运行时依赖里的 `workspace:` 协议也由它拒绝（devDependencies 例外）。共享脚本/配置放 `tools/`。
   不要在运行时使用 `workspace:*` 依赖——市场/用户从 git 子目录安装时无法解析 workspace 协议；要共享代码就先发布成独立 npm 包或构建时内联。
3. **发版只推 `dsh-harness-v<version>` 标签**（根 `.github/workflows/release.yml` 只认它，且校验
   `packages/dsh-harness/package.json` 的 version 一致；`*-latest` 不再是发版标签）。
   不要删标签重建（GitHub Release 会变 untagged draft）；发坏了 bump 下一个版本再发。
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
8. **开发联调 → 发版 → 宿主机上线的快速通道**（2027-01 确认「本地包先上、CI 异步发」）：
   - **开发联调**：3080（`dsh-dev` 容器）是 main 统一联调环境，在主检出合入 main 后跑 **`pnpm dev:3080`**
     （约 5 秒；纯前端用 `-- --no-restart` 约 1 秒不重启容器）。worktree 代码不进 3080；3080 只作开发联调，不当候选验收证据。
   - **worktree 独立容器**：宿主（`dsh.service`）自动给每个 DSH worktree（`enter_worktree` 工具或 UI 创建）拉起独立的
     `dsh-dev` 容器（随机回环端口、独立 `DSH_HOME`、link 该 worktree 构建的 `dsh-harness`），worktree 真删除时同步
     `docker rm -f` 并清掉它的状态目录；闲置 60 分钟自动 `docker stop`（保留数据，再次 `up` 数秒唤醒）。手动 git worktree
     用 **`pnpm worktree:dev`**（`create` / `remove` / `up` / `open` / `down` / `stop` / `list` / `reconcile`）。
     **在 worktree 分支上验证页面请用该容器**：根目录 `pnpm worktree:dev open --check` 无头验证；用户看页面用 `pnpm worktree:dev open`。
     自动化用 `modules/context-domains/worktree-dev/browser.mjs` 的 `openWorktreeBrowser()` 返回的 page，用完调用 `close()`；
     自动唤醒、隔离登录。不要直接访问裸地址、读取或转贴登录凭据。会话只注入状态与操作指引。
     （改完代码 `pnpm worktree:dev up <path>`，纯前端 `--no-restart` 不重启容器），不要刷共享 3080；
     `pnpm dev:3080` 只在**合并进 main 之后**用来同步 3080。
     安全约定：`down` 在 worktree 目录还在时一律拒删（退出码 2）；`remove` 默认有未提交修改也拒删（需显式 `--force`）；
     关闭自动桥接用 `DSH_WORKTREE_DEV_ENABLED=0`。
   - **正式上线**：得到发版授权后，仅在干净主检出 main 执行 **`pnpm ship`**，不再手动 bump、拼接 push 和安装。
     自动核对生成物、复用精确合入回执（无回执补跑全项目验证）、提交 patch 版本并预检、原子推送 main 与单个标签，
     离线装本地包，异步跟踪对应 CI 与资产。默认独立 user unit，命令受理不代表上线成功！用 `pnpm ship:status` 查看
     宿主和 GitHub 两份结果；`pnpm ship:resume` 续办同一提交。`pnpm ship --dry-run` 只做本地计划和生成物检查。
   - **单独预检**：已 bump 时可跑 `pnpm release:preflight`（含生成物、Git/tag、pack、probe 和 Horon 资产），
     加 `--verify` 按 CI 范围跑 `agent:verify --all-projects`。本地 `release:tarball-check` 属重型全量验收且含环境相关断言，
     日常发版不必本地重复跑。本地 `release:pack` 与 CI Release tarball 字节一致（同 commit 可重现打包）。
   - **宿主机上线**：用 **`pnpm ship:host`** 代替直接 `dsh plugin add <本地 tgz>`。它离线装本地 tarball（不受本机
     pnpm 下不动 `github.com` 影响），同时把 profile 依赖恢复成版本化 Release URL 并补 pnpm store URL 索引（
     直接装 `file:` 会让 Updater 判 `status: local` 并拒绝自更新！）；需要重启时通过 `systemd-run --user` 独立 unit
     重启 `dsh.service`、核对运行版本（Updater `installedVersion` + `sourceKind: release`），失败自动回滚备份再重启，
     只改标准浏览器产物、README 或版本且旧服务健康时默认不重启，刷新页面；宿主、补丁、资产或无法确认时重启。
     `pnpm ship:host --dry-run --tgz <包>` 预览；`--no-restart` 在需要重启时拒绝安装，`--restart` 强制重启。
