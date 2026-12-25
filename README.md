# dsh-plugins

guicaiyue 的 DeepSeek Harness 插件 monorepo。M2 重构后的现状是**一个装配包 + 模块 + 共享库 + 手机宿主插件**：
八个旧插件包全部删除、能力并入 `dsh-harness` 的模块 —— `dsh-cockpit` / `dsh-leftpanel` /
`dsh-design-system` 在 SH5 删除（外壳由装配包与 `modules/shell` 提供）；`dsh-context-domains` /
`dsh-archify-projects` / `dsh-plugin-updater` 在 OLD3 删除；`dsh-credentials-vaultwarden` 在 CR2 删除；
最后一个旧包 `dsh-horon` 在 ME4 删除（宿主与六页在 `modules/memory`）。

> 已经装过旧八个插件？照 [`docs/migration-from-eight-plugins.md`](docs/migration-from-eight-plugins.md)
> 做「卸掉旧的八个，装上这一个」：数据同路径不搬，凭证旧行配置改到 `harness-credentials`。

## 目录与包

**装配包、模块与共享库**（界面与公共能力的现役所在）

| 目录 | 名称 | 说明 |
| --- | --- | --- |
| [`packages/dsh-harness`](packages/dsh-harness) | `dsh-harness` | 装配包：一个 `dsh.bundle.patch` 插入所有模块宿主行，一个浏览器入口（`dsh-harness/client`）把模块页面登记进驾驶舱；补丁/exports/`src/generated/modules.ts` 由 `modules/*/module.json` 生成 |
| [`modules/shell`](modules/shell) | Nx 项目 `mod-shell` | 外壳：驾驶舱（左侧入口 `cockpit` + 标签页；模块 `pages` 是唯一真源，旧插件 `cockpit.page` 槽只作兼容扩展，同 key 注册表优先）、左侧面板（路由 `/api/left-panel/state`、数据 `$DSH_HOME/left-panel.json`）、「设计系统」陈列页（key `design-system`，order 5）与 `dsh-design` skill |
| [`modules/context-domains`](modules/context-domains) | `mod-context-domains` | 环境调控：技能目录/级别、插件启停、技能预设与会话选择、压缩阈值；页面 key `context-domains` / `context-domains-presets`，路由前缀 `/context-domains/api` |
| [`modules/archify`](modules/archify) | `mod-archify` | 架构建模：代码库项目台账、Git 感知、archify agent 出图；页面 key `archify-projects`，路由前缀 `/dsh-archify-projects` |
| [`modules/distribution`](modules/distribution) | `mod-distribution` | 分发：驾驶舱「插件更新」页（key `plugin-updater`）+ `harness-distribution` 宿主行；只做自更新（受管清单只有 `dsh-harness`） |
| [`modules/credentials`](modules/credentials) | `mod-credentials` | 凭证：常开门面行 `harness-credentials` 按行配置切后端（默认 `local` 用 DSH 内置 provider；`backend: vaultwarden` 且配齐 `serverUrl`/`account`/`password` 才切 Vaultwarden；bundle 补丁用 `disableRows` 停用内置 `credentials` 行）+ 驾驶舱「凭证库」页（key `credentials-vaultwarden`，order 30），路由前缀 `/api/credentials-vaultwarden` |
| [`modules/memory`](modules/memory) | `mod-memory` | 记忆模块（原 `dsh-horon` 的宿主与全部页面）：`horon` 工具、生命周期钩子与记忆策略、`horon-cli` / `horon-project` 两个 skill、本地无服务运行时（uv + Python 3.12 + 内置 Horon 源码）、路由前缀 `/dsh-horon`、数据目录 `~/.horon`；六页 `dsh-horon`（20）/ `horon-graph`（22）/ `horon-settings`（25）/ `horon-maintenance`（30）/ `horon-review`（31）/ `horon-dissection`（32） |
| [`libs/ui`](libs/ui) | `@dsh-harness/ui` | 设计系统共享件：cosyee 规范、三套设计 stone/mist/paper、`.ds-*` kit、令牌与陈列页生成物、当前设计读写，以及作者侧规范脚本 |
| [`libs/kernel`](libs/kernel)、[`libs/dsh-api`](libs/dsh-api) | `@dsh-harness/kernel`、`@dsh-harness/dsh-api` | 共享内核（数据目录、原子写、鉴权闸、文案）与 DSH 接口类型/接口清单 |

**手机宿主插件**（独立可装；页面走旧 `cockpit.page` 槽，被驾驶舱的兼容扩展接住，与注册表页同 key 时注册表优先）

| 目录 | npm 包 | 说明 |
| --- | --- | --- |
| [`packages/dsh-mobile-plugin`](packages/dsh-mobile-plugin) | `@xirizhi/dsh-mobile-plugin` | 移动端宿主插件（`/api/mobile/v1`、Tailscale 节点、中继）+ `apps/mobile` RN 客户端与 `apps/panel` 面板 |

每个包/模块自己的约束、开发与验证细节以包内 `AGENTS.md` / `README.md` 为准。对外标识契约
（storage 键、路由、数据文件、页面 key、skill 名）冻结在
[`tools/contract-guard/identifiers.json`](tools/contract-guard/identifiers.json)。

## 新增模块 / 页面（新架构）与新增插件

新功能优先做成 `modules/<id>`（宿主行 + 页面登记在 `modules/<id>/module.json`，补丁/exports 由生成器写）：

```bash
pnpm nx g tools:add-module <id>                   # 建模块骨架并重生成三份装配产物
pnpm nx g tools:add-page <module> <page-id>       # 加一页（生成器不代改 K13 页面基线）
pnpm -s nx run dsh-harness:manifest:write         # 手改 module.json 后重生成
```

发版只发 `dsh-harness` 一个包（只走 GitHub Release、不做市场条目、不发 npm，2026-12 决定）；
`packages/dsh-mobile-plugin` 与 `apps/mobile` 走各自的 `release.yml` / `release-app.yml` 流程。

## 安装

每个包单独装（profile 默认 `web`）。外壳（驾驶舱 / 左侧面板 / 设计系统页）与架构建模、技能、
插件更新、凭证库、记忆（Horon）各页现在都来自装配包 `dsh-harness`；旧 `dsh-leftpanel`、`dsh-cockpit`、
`dsh-design-system`、`dsh-context-domains`、`dsh-archify-projects`、`dsh-plugin-updater`、
`dsh-credentials-vaultwarden`、`dsh-horon` 都已删除，不用再装：

```bash
dsh plugin --profile web add @xirizhi/dsh-mobile-plugin
```

装配包 `packages/dsh-harness` 目前是仓库内私有包（`private: true`，不发 npm），从本地构建产物或
GitHub Release 的 tarball 装：

```bash
pnpm -s nx run dsh-harness:build                         # 先构建 lib/ 与 dist/（不入库）
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/dsh-harness
```

从 GitHub Release 装（标签 `dsh-harness-v<version>` 下的稳定别名 `dsh-harness.tgz`；不走 npm / 市场）：

```bash
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.0/dsh-harness.tgz
```

从旧八插件迁过来的完整步骤（卸旧包、改 profile 用户层补丁、装新包、验证、回退）见
[`docs/migration-from-eight-plugins.md`](docs/migration-from-eight-plugins.md)。

从本仓库源码装（本地开发，link 到单个包）：

```bash
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/<包目录>
```

> 不推荐从 git 源码装带构建步骤的包（`dsh-harness` 的 `lib/`、`dist/` 不进仓库，先 `nx run dsh-harness:build`）。

> **凭证（`modules/credentials`）注意**：Vaultwarden 后端**默认关**——装配包里的常开行 `harness-credentials` 默认 `backend: local`，用 DSH 内置 `LocalCredentialProvider`（`$DSH_HOME/.credentials.yaml`）；只有把 `backend` 配成 `vaultwarden` **并**配齐 `serverUrl`/`account`/`password` 才切到 Vaultwarden（状态目录 `$DSH_HOME/state/credentials-vaultwarden/`）。这行占住 `credentials` 服务名，bundle 补丁（模块清单 `disableRows`）停用了内置 `credentials` 行。回退：改 `backend: local`（或删字段）立刻回内置 local 凭证；卸载/移除整个装配包则 bundle 补丁失效、DSH 内置 `credentials` 行恢复启用（回到内置 local credentials）；**停用 `harness-credentials` 这一行**（补丁仍在停内置行）才会没有任何凭证 provider。`password` 明文写在 profile `cordis.patch.yml` 中且 `dsh --dump-config` 可见。详见[模块 README](modules/credentials/README.md)。

### 自更新（GitHub Releases，不走 npm）

分发模块（`modules/distribution`，旧 `dsh-plugin-updater` 合入）在驾驶舱提供「插件更新」页面，
**只更新本合包**：受管清单只有 `dsh-harness`（`config.managed` 的归一化钉死，`SELF_ENTRY` 唯一的
受管对象）。它读取本仓库的 GitHub Releases，把版本化 tarball（`dsh-harness-<version>.tgz`）交给
DSH 自带的 `pluginManager.installBundle`，profile 依赖会切换到 Release 地址；之后从面板更新不再
经过 npm。

```bash
# 首次安装装配包（版本化标签下的稳定别名；dsh-harness 目前是仓库内私有包，从源码 link 见上）
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.0/dsh-harness.tgz
```

打开 **驾驶舱 → 插件更新**：打开时检查一次、之后每 5 分钟自动检查，切回页面或插件状态变化
也会刷新；也可以点「检查更新」强制查询 GitHub API。本地 `link:` / `file:` 安装不会被覆盖。
README、配置与限制见 [`modules/distribution/README.md`](modules/distribution/README.md)。

## 已知测试 flake（与合包无关）

- `dsh-mobile-plugin` 的 `mirror-push-recovery` 用例偶发红（2026-12-24 G2 验收实测 5 次真跑 2 次红、
  红的用例还不一样）；合包分支没有改过它。整仓 `pnpm run verify` 偶尔会因它红一次，重跑即可；
  要根治得让那组用例不依赖并发时序。

## 开发

需要 Node 26.15.1+（见 `.nvmrc`）和 pnpm 12（根 `package.json` 的 `packageManager` 锁定）。任务编排、项目图与缓存用 Nx（`nx.json` + 每包 `project.json`，项目名即包目录名）；共享脚本与配置放 `tools/`。

```bash
pnpm install                                          # 根目录安装全部包依赖（一份 pnpm-lock.yaml）
pnpm run verify                                       # 所有包 verify + 模块边界（命中 .nx/cache 时秒回）
pnpm run verify:all                                   # 所有包 verify + pack dry-run + 模块边界
pnpm run verify:affected                              # 只跑相对 main 受影响的包（PR 同款）
pnpm run lint:boundaries                              # 模块边界（type:plugin 只能依赖 type:shared）+ 禁用运行时 workspace: 协议
pnpm run check:dsh-compat                             # engines.dsh/node 范围 + DSH 0.3 移除 API 静态扫描
pnpm nx show projects                                 # 看 Nx 认到的项目
pnpm nx graph                                         # 项目图
pnpm nx run dsh-harness:verify                        # 只跑一个包
pnpm nx reset                                         # 清 .nx/cache
```

DSH 0.3 适配范围、逐包改动与实机验证记录见 [`docs/dsh-0.3-compat.md`](docs/dsh-0.3-compat.md)。

> **门禁口径（worktree / CI）**：整仓 `pnpm run verify` 需要**检出目录名以 `dsh-plugins` 结尾**
> （`packages/devtools/test/devtools.test.mjs` 的 pre-existing 断言 `paths.root.endsWith('dsh-plugins')`；
> CI clone 就是 `dsh-plugins`）。在 `…/dsh-plugins/<worktree>`（如 `…/dsh-plugins/r1`）里跑会在
> `devtools` 这一包红，属环境口径、与代码无关；worktree 里按包跑（`nx run-many -t verify -p …`）即可。
> 另：整仓 `eslint … tools` 会命中 `tools/selftest/fixtures/eslint/floating.ts` 这个**故意造错**的
> selftest 夹具（`tools/selftest/README.md` 说明日常 lint 不扫 fixture），验收口径是
> `eslint modules libs packages/dsh-harness` + `eslint tools/release tools/harness-manifest`。
> 另：`dsh-mobile-plugin` 的测试会写 `$DSH_HOME`（回执 / 更新器状态）。本机跑整仓 verify 前先把
> `DSH_HOME` 指到临时目录（CI 两个 workflow 已用 `Isolate DSH_HOME` 步骤钉到 `$RUNNER_TEMP`），
> 不要让它落到真实 `~/.dsh`；`packages/dsh-mobile-plugin/test/send-idempotency.test.cjs` 与
> `scripts/run-tests.mjs` 也已各自钉住隔离目录。

Nx 缓存键包含各包源码、根锁文件、Nx 配置、各包 `project.json` 与 `tools/project.json`；`modules/archify` 的 `verify` 拆成 `typecheck` / `test` / `lint` 等可缓存子任务（`dist/`、`coverage/` 随缓存恢复）；`verify` 默认依赖 `workspace-tools:boundaries` 与 `workspace-tools:dsh-compat`，`pack-check` 依赖 `verify`。CI 在 PR 上跑 `nx affected -t verify pack-check`，main 与手动触发跑全部包；每次都显式跑 `workspace-tools:boundaries` 与 `workspace-tools:dsh-compat`（覆盖只改 `tools/*` 的 PR）。

## 发版

只发 `dsh-harness` 一个包，只走 GitHub Release（2026-12 决定：不做插件市场条目、不发 npm）。
推**版本化标签** `dsh-harness-v<版本>`，且与 `packages/dsh-harness/package.json` 的 version 一致：

```bash
cd packages/dsh-harness
npm version patch --no-git-tag-version   # 或手工改 package.json 的 version（当前 0.1.0）
git commit -am "chore: release dsh-harness vX.Y.Z"
git tag dsh-harness-vX.Y.Z && git push origin main --tags
```

仓库根目录的 `.github/workflows/release.yml`（12 步）只处理 `dsh-harness-v<version>` 标签：
校验标签/版本一致（`tools/release/check-tag.mjs`，不一致红）→ `pnpm run verify`（不绿不发）→
`pnpm -s release:pack`（构建 + 模块资产校验 + `npm pack`）→ `pnpm -s release:probe`（npm 布局探针）→
建版本化 Release `dsh-harness-vX.Y.Z`，挂 `dsh-harness-<version>.tgz`（更新安装目标）+ `dsh-harness.tgz`
（稳定别名）+ `SHA256SUMS.txt` → 自检两个下载地址 200。没有 npm publish / 市场步骤。

> 不用 `releases/latest/download/...`（多包共仓会串包）；安装地址统一用
> `releases/download/dsh-harness-v<version>/dsh-harness.tgz`。

本地打包与验收（不连 GitHub、不打标签）：

```bash
pnpm -s release:pack              # → build/release/dsh-harness-0.1.0.tgz + dsh-harness.tgz（177 文件 / 125 资产）
pnpm -s release:probe             # tarball 解到临时 node_modules/dsh-harness/ 的 npm 布局探针（22 PASS）
node tools/release/check-tag.mjs dsh-harness-v0.1.0   # 标签/版本校验（一致绿，不一致红）
pnpm -s release:tarball-check     # tarball 真实装进隔离 DSH（13233 / iso-r1）
pnpm -s release:migration-check   # 旧八包 → dsh-harness 迁移演练（13245 / iso-r2/migration）
pnpm -s release:drill             # 发布演练 A+B：按 Release 地址装 + K13 全过；mock GitHub API 升 0.2.0
```

演练发布（不建 Release、不发布、不检查下载地址，只跑 Install / Verify / Pack / Probe）：

```bash
gh workflow run release.yml -f tag=dsh-harness-v<version> -f dry_run=true
```

市场条目**停更**、npm **不发**（2026-12 决定「不做市场条目、只走 GitHub Release」）：旧的
`guicaiyue__dsh-plugins--packages-<包目录>.yml` 与 `scripts/market-submit.sh` 随旧包删除，不再同步
awesome-dsh-plugin；也不再需要 `NPM_TOKEN`。

### 记忆模块（原 `dsh-horon`）的发布状态

`horon.lock.json`（现居 `modules/memory/`）锁定上游 Horon commit（`99ae275e`）。**Horon 运行时源码与三份手册随包发布**（H1）：
`tools/harness-manifest/assemble-horon.mjs --repo <锁定 commit 的 clone>` 把 `frontend/`、`backend/`（不含
`backend/harness/dsh-plugin`）、`run_gateway.py`、`requirements.lock.txt`、`LICENSE`/`NOTICE` 与
`.agents/skills/{horon-cli,horon-circuit,horon-plugin}` 生成到 `modules/memory/horon-src/` 与
`modules/memory/skills/`（gitignore 的生成物；release 流水线在 pack 前生成），tarball 的
`lib/modules/memory/assets/` 带 `horon-src/`、`skills/` 以及 `console_api.py`、`graph.py`、
`horon.lock.json`、`requirements.lock.txt`、`env.example`、`tag_plugins/`、`horon-project/`。首次使用需要网络
（`uv` 拉 Python 3.12 并按锁定依赖安装），之后一律本地 spawn。**旧静态控制台已删**：`/dsh-horon/` 返回 404，
审核 / 解剖 / 图谱 / 维护四页都在驾驶舱里（`/dsh-horon/api/*` 与 `/dsh-horon/_dsh/*` 是它们的接口）。
干净 checkout 没有 `horon-src/`：跑 K13 / `check-isolated` / 打包前先执行 `assemble-horon`（README 的测试节与
`tools/harness-manifest/README.md` 有命令）。

**模型服务外发默认关闭**：`harness-memory` 行的 `embeddingMode`（向量）、`namerMode`（起名）、`jevMode`（语义
判定）默认都是 `off`。off 时插件把子进程对应服务的 base URL 钉成非网络 scheme（`off://embedding.invalid`
等，上游 `urllib` 在 `unknown url type` 处立刻报错、不建 socket、不经代理）、清空对应 API key，并把
`no_proxy`/`NO_PROXY` 合并进回环地址；写 `when_to_read`、创建/读取节点、网关与维护页都不会往 OpenRouter
发请求。要真用某个服务就显式配 `*Mode: remote`（可配 `baseUrl` 指向本地服务、`apiKey` 走 DSH credentials
或配置里的 `*ApiKey`）；`GET /dsh-horon/_dsh/status` 的 `outbound`（及兼容字段 `embedding`）显示每个服务的
`{ mode, configured, degraded, lastError }` 与钩子失败原因。起名 / Jev 关闭时维护页的
`audit --concept` / `suggest_name` 会直接给出「已关闭」提示而不发送；带 Jev 题的旧传感器在 Jev 关闭时不做
语义判定、也不会被按正则单独放行（显式提示，不静默扩大触发范围）。

## DSH 升级清单

1. 在单仓库内一次改完受影响的包：`engines.dsh` 与 DSH API 适配。
2. 根目录 `pnpm install && pnpm run verify`。
3. 需要发布就推 `dsh-harness-v<版本>` 标签（`packages/dsh-mobile-plugin` 与 `apps/mobile` 走各自的 flow）。

## 从旧仓库迁移

原独立仓库（`guicaiyue/dsh-leftpanel`、`guicaiyue/dsh-context-domains`、`guicaiyue/dsh-archify-projects`）
保留作历史与旧 Release 资产；新版本只从本仓库发布。各包提交历史已用 git subtree 保留在本仓库。
本仓库不再自动 `npm publish`（只走 GitHub Release，不需要 `NPM_TOKEN`）；旧市场条目不再维护。

## 现状与 G3 待办

M3 的 R2（迁移文档 + 迁移演练）与 R3（发布演练）已完成，本地可复跑：

- 迁移演练：`pnpm -s release:migration-check`（旧八包 → 卸旧 → 装 `dsh-harness`；断言数据都在、12 页全开；
  反向验证 `--reverse left-panel`）。
- 发布演练：`pnpm -s release:drill`（本地桩提供 Release 地址 → 真 `plugin add <url>` → K13 整包页面测试；
  再让更新器走 mock GitHub API 从 0.1.0 升到 0.2.0，含 500 降级 / 资产版本坏 / 资产 404 的反向验证）。
- 文档：迁移步骤在 [`docs/migration-from-eight-plugins.md`](docs/migration-from-eight-plugins.md)。

**G3 只剩用户点头**：把 `refactor/harness`（或本工作包）合入 `main`、推送、按
`dsh-harness-v<version>` 打标签并让 `release.yml` 发 GitHub Release。本工作包不 push、不打标签、不发版。
