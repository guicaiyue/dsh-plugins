# dsh-plugins

guicaiyue 的 DeepSeek Harness 插件 monorepo。M2 重构、M4 移出移动端后的现状是**一个装配包 + 模块 + 共享库**：
八个旧插件包全部删除、能力并入 `dsh-harness` 的模块 —— `dsh-cockpit` / `dsh-leftpanel` /
`dsh-design-system` 在 SH5 删除（外壳由装配包与 `modules/shell` 提供）；`dsh-context-domains` /
`dsh-archify-projects` / `dsh-plugin-updater` 在 OLD3 删除；`dsh-credentials-vaultwarden` 在 CR2 删除；
最后一个旧包 `dsh-horon` 在 ME4 删除（宿主与六页在 `modules/memory`）。
移动端（宿主插件、`apps/mobile`、`apps/panel`、`tailcat-host`、四个移动端共享包与相关工具/流程）已在
M4 从本仓移出。旧仓 [`guicaiyue/dsh-mobile-plugin`](https://github.com/guicaiyue/dsh-mobile-plugin)
（本地 `~/Projects/dsh-mobile-plugin`）停在合并前快照 `870edc60`；M4 在本地分支 `m4/mobile-back` 上做的
搬回与已砍功能清理未推 origin，2026-12-26 按用户决定连同本地残留一并删除（当时源码可从本仓历史 `a2a7f58` 取）。
本仓库只发 `dsh-harness` 单包。

> 已经装过旧八个插件？照 [`docs/migration-from-eight-plugins.md`](docs/migration-from-eight-plugins.md)
> 做「卸掉旧的八个，装上这一个」：数据同路径不搬，凭证旧行配置改到 `harness-credentials`。

## 目录与包

**装配包、模块与共享库**（界面与公共能力的现役所在）

| 目录 | 名称 | 说明 |
| --- | --- | --- |
| [`packages/dsh-harness`](packages/dsh-harness) | `dsh-harness` | 装配包：一个 `dsh.bundle.patch` 插入所有模块宿主行，一个浏览器入口（`dsh-harness/client`）把模块页面登记进驾驶舱；补丁/exports/`src/generated/modules.ts` 由 `modules/*/module.json` 生成 |
| [`modules/shell`](modules/shell) | Nx 项目 `mod-shell` | 外壳：驾驶舱（左侧入口 `cockpit` + 标签页；模块 `pages` 是唯一真源，旧插件 `cockpit.page` 槽只作兼容扩展，同 key 注册表优先）、左侧面板（路由 `/api/left-panel/state`、数据 `$DSH_HOME/left-panel.json`）、「设计系统」页（key `design-system`，order 5；主题 / 组件与规范 / 设计库三个顶层标签，「组件与规范」内左目录 组件浏览 / 基础规范 / 页面检查）与 `dsh-design` skill |
| [`modules/context-domains`](modules/context-domains) | `mod-context-domains` | 环境调控：驾驶舱「Preset」管理当前 DSH Profile 下的会话预设，「环境管理」查看和配置 Profile、技能、插件、工作区默认 Preset 和压缩预算等。旧技能名单保留供迁移。路由前缀 `/context-domains/api` |
| [`modules/archify`](modules/archify) | `mod-archify` | 架构建模：代码库项目台账、Git 感知、archify agent 出图；页面 key `archify-projects`，路由前缀 `/dsh-archify-projects` |
| [`modules/distribution`](modules/distribution) | `mod-distribution` | 分发：驾驶舱「插件更新」页（key `plugin-updater`）+ `harness-distribution` 宿主行；只做自更新（受管清单只有 `dsh-harness`） |
| [`modules/credentials`](modules/credentials) | `mod-credentials` | 凭证：常开门面行 `harness-credentials` 按行配置切后端（默认 `local` 用 DSH 内置 provider；`backend: vaultwarden` 且配齐 `serverUrl`/`account`/`password` 才切 Vaultwarden；bundle 补丁用 `disableRows` 停用内置 `credentials` 行）+ 驾驶舱「凭证库」页（key `credentials-vaultwarden`，order 30），路由前缀 `/api/credentials-vaultwarden` |
| [`modules/memory`](modules/memory) | `mod-memory` | 记忆模块（原 `dsh-horon` 的宿主与全部页面）：`horon` 工具、生命周期钩子与记忆策略、`horon-cli` / `horon-project` 两个 skill、本地无服务运行时（uv + Python 3.12 + 内置 Horon 源码）、路由前缀 `/dsh-horon`、数据目录 `~/.horon`；六页 `dsh-horon`（20）/ `horon-graph`（22）/ `horon-settings`（25）/ `horon-maintenance`（30）/ `horon-review`（31）/ `horon-dissection`（32） |
| [`libs/ui`](libs/ui) | `@dsh-harness/ui` | 设计系统共享件：cosyee 规范、三套设计 stone/mist/paper、`.ds-*` kit、令牌与陈列页生成物、当前设计读写，以及作者侧规范脚本 |
| [`libs/kernel`](libs/kernel)、[`libs/dsh-api`](libs/dsh-api) | `@dsh-harness/kernel`、`@dsh-harness/dsh-api` | 共享内核（数据目录、原子写、鉴权闸、文案）与 DSH 接口类型/接口清单 |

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

发版只发 `dsh-harness` 一个包（只走 GitHub Release、不做市场条目、不发 npm，2026-12 决定）。

## 安装

每个包单独装（profile 默认 `web`）。外壳（驾驶舱 / 左侧面板 / 设计系统页）与架构建模、技能、
插件更新、凭证库、记忆（Horon）各页现在都来自装配包 `dsh-harness`；旧 `dsh-leftpanel`、`dsh-cockpit`、
`dsh-design-system`、`dsh-context-domains`、`dsh-archify-projects`、`dsh-plugin-updater`、
`dsh-credentials-vaultwarden`、`dsh-horon` 都已删除，不用再装。装配包 `packages/dsh-harness` 目前是仓库内
私有包（`private: true`，不发 npm），从本地构建产物或
GitHub Release 的 tarball 装：

```bash
pnpm -s nx run dsh-harness:build                         # 先构建 lib/ 与 dist/（不入库）
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/dsh-harness
```

从 GitHub Release 装（标签 `dsh-harness-v<version>` 下的稳定别名 `dsh-harness.tgz`；不走 npm / 市场）：

```bash
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.9/dsh-harness.tgz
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
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.9/dsh-harness.tgz
```

打开 **驾驶舱 → 插件更新**：打开时检查一次、之后每 5 分钟自动检查，切回页面或插件状态变化
也会刷新；也可以点「检查更新」强制查询 GitHub API。本地 `link:` / `file:` 安装不会被覆盖。
README、配置与限制见 [`modules/distribution/README.md`](modules/distribution/README.md)。

## 开发

需要 Node 26.15.1+（见 `.nvmrc`）和 pnpm 12（根 `package.json` 的 `packageManager` 锁定）。任务编排、项目图与缓存用 Nx（`nx.json` + 每包 `project.json`，项目名即包目录名）；共享脚本与配置放 `tools/`。

```bash
pnpm install                                          # 根目录安装全部包依赖（一份 pnpm-lock.yaml）
pnpm run verify                                       # 所有包 verify + 模块边界（命中 Nx 缓存时秒回）
pnpm run verify:all                                   # 所有包 verify + pack dry-run + 模块边界
pnpm run verify:affected                              # 只跑相对 main 受影响的包（PR 同款）
pnpm run lint:boundaries                              # 模块边界（type:plugin 只能依赖 type:shared）+ 禁用运行时 workspace: 协议
pnpm run check:dsh-compat                             # engines.dsh/node 范围 + DSH 0.3 移除 API 静态扫描
pnpm nx show projects                                 # 看 Nx 认到的项目
pnpm nx graph                                         # 项目图
pnpm nx run dsh-harness:verify                        # 只跑一个包
pnpm nx reset                                         # 清 Nx 缓存（本机缓存由所有 worktree 共享，会一起清掉）
```

Nx 缓存在 `~/.nx/`，同一仓库的所有 worktree 共用；不要在 `nx.json` 里加回 `cacheDirectory`，那会关掉共享。新 worktree
`git worktree add` 之后直接 `pnpm run verify` 即可，pnpm 会先自动装依赖。不要把 `node_modules` 软链到别的检出：
`@dsh-harness/*` 会解析到那个检出的源码。

DSH 0.3 适配范围、逐包改动与实机验证记录见 [`docs/dsh-0.3-compat.md`](docs/dsh-0.3-compat.md)。

> **门禁口径（worktree / CI）**：整仓 `eslint … tools` 会命中 `tools/selftest/fixtures/eslint/floating.ts` 这个**故意造错**的
> selftest 夹具（`tools/selftest/README.md` 说明日常 lint 不扫 fixture），验收口径是
> `eslint modules libs packages/dsh-harness` + `eslint tools/release tools/harness-manifest`。
> 另：部分测试会写 `$DSH_HOME`（更新器状态、Horon 临时数据等）。本机跑整仓 verify 前先把
> `DSH_HOME` 指到临时目录（CI 两个 workflow 已用 `Isolate DSH_HOME` 步骤钉到 `$RUNNER_TEMP`），
> 不要让它落到真实 `~/.dsh`。

Nx 缓存键包含各包源码、根锁文件、Nx 配置、各包 `project.json` 与 `tools/project.json`；`modules/archify` 的 `verify` 拆成 `typecheck` / `test` / `lint` 等可缓存子任务（`dist/`、`coverage/` 随缓存恢复）；`verify` 默认依赖 `workspace-tools:boundaries` 与 `workspace-tools:dsh-compat`，`pack-check` 依赖 `verify`。CI 在 PR 上跑 `nx affected -t verify pack-check`，main 与手动触发跑全部包；每次都显式跑 `workspace-tools:boundaries` 与 `workspace-tools:dsh-compat`（覆盖只改 `tools/*` 的 PR）。

## 发版

只发 `dsh-harness` 一个包，只走 GitHub Release（2026-12 决定：不做插件市场条目、不发 npm）。
推荐入口（Linux、`flock`、systemd 用户会话、可用的 GitHub CLI 和 origin 推送权限；预先按锁定提交组装 Horon 资产）：

```bash
pnpm check:generated       # 提交前只读汇总；机械漂移用 pnpm sync:generated，再审阅并提交变更
pnpm integrate             # 链接工作树：检查并验证、复查回执、快进 main、同步 3080；--skip-dev 不刷容器
# 以下在主检出 main 执行，正式上线前先确认业务效果
pnpm ship --dry-run        # 只检查本地条件与生成物，不改版本、不推送、不安装
pnpm ship                  # 独立 user unit：验证、patch 版本提交、预检、原子推送、安装与发布监控
pnpm ship --defer-restart  # 与上一行二选一：纯前端照常安装；需要重启则只发 GitHub，保留旧宿主
pnpm ship:status           # 最近一次的宿主和正式发布结果（可加 --json）
pnpm ship:resume           # 续办原任务，须仍为同一提交；不会重发已推送标签或重装已成功的宿主
pnpm ship:resume --restart # awaiting-restart 后，确认可以中断会话时再切换宿主
```

仓库根目录的 `.github/workflows/release.yml` 只发布 `dsh-harness-v<version>` 标签：
校验标签/版本一致（`tools/release/check-tag.mjs`，不一致红）→
`pnpm -s release:pack`（构建 + 模块资产校验 + `npm pack`）→ `pnpm -s release:probe`（npm 布局探针）→
实包浏览器冒烟 → 核对同提交主线全量验证 → 建版本化 Release `dsh-harness-vX.Y.Z`，挂 `dsh-harness-<version>.tgz`（更新安装目标）+ `dsh-harness.tgz`
（稳定别名）+ `SHA256SUMS.txt` → 自检两个下载地址 200。没有 npm publish / 市场步骤。

标签推送只复用同仓 `main` push、同 SHA、同一次成功运行中的全量检查。主线失败不发布；手动运行、证据缺失或等不到结果则由 Release 自跑 `pnpm agent:verify --all-projects`。PR 与实包验收不跳过。
延后重启时保留当前 main 和构建包；普通续办不会授权切换，明确重启前复核远端标签与本地包摘要。不检测会话是否空闲，也不自动恢复被中断的任务。

> 不用 `releases/latest/download/...`（多包共仓会串包）；安装地址统一用
> `releases/download/dsh-harness-v<version>/dsh-harness.tgz`。

本地打包与验收（不连 GitHub、不打标签）：

```bash
pnpm release:preflight            # 版本已 bump 后检查生成物、标签、打包、布局和资产；--verify 加跑全部项目
pnpm -s release:pack              # → build/release/dsh-harness-0.1.9.tgz + dsh-harness.tgz
pnpm -s release:probe             # tarball 解到临时 node_modules/dsh-harness/ 的 npm 布局探针（32 PASS）
node tools/release/check-tag.mjs dsh-harness-v0.1.9   # 标签/版本校验（一致绿，不一致红）
node tools/release/check-horon-assets.mjs   # Horon 关键文件在 tarball 内（CI 与本地共用）
pnpm -s release:tarball-check     # 重型全量验收：tarball 装进隔离 DSH 跑全页面冒烟（含本机环境相关断言，日常发版不必跑）
pnpm -s release:migration-check   # 旧八包 → dsh-harness 迁移演练（13245 / iso-r2/migration）
pnpm -s release:drill             # 发布演练 A+B：按 Release 地址装 + K13 全过；mock GitHub API 升 0.2.0
```

日常开发联调与宿主机上线（本机 3080 容器 / 13080 `dsh.service`）：

```bash
pnpm dev:3080                     # 主检出构建 + 重启 dsh-dev 容器 + 健康/前端冒烟（约 5s；3080 只跟 main 主检出）
pnpm dev:3080 -- --no-restart     # 纯前端改动：只构建不重启容器，刷新浏览器即可（约 1s）
pnpm worktree:dev list            # 查看各 worktree 独立开发容器（worktree 自动拉起/删除联动回收，闲置 60 分钟自动停）
pnpm worktree:dev open            # 在链接 worktree 根目录：自动唤醒并打开已登录的隔离浏览器；关页面后命令退出
pnpm worktree:dev open --check    # 无头验证登录和受保护接口，验证后关闭，不输出登录链接
pnpm worktree:dev create <branch> # 手动建 worktree 并配独立 DSH 开发容器；remove <path> 一起删除
pnpm ship:host --dry-run          # 对比已安装包和本地 tgz，只报告重启需求；可指定 --tgz <路径>
pnpm ship:host                    # 单独安装现成包，保留 Release URL，自动决定是否重启
pnpm ship:host --no-restart       # 若确实要重启，安装前拒绝；--restart 强制重启
```

`pnpm ship` 只复用与 main 提交、树和实际差异匹配的合入回执，否则补跑全项目验证。受理不代表发布完成；用
`journalctl --user -u dsh-harness-ship` 看日志。只有 `published` 且宿主 `live` 才是两边都完成。
`pnpm ship --no-restart` 在推送前检查，若被拒绝，确认可以重启后用 `pnpm ship:resume --restart`。正式 CI 失败需要修复源码时，
合入修复后另发新版本，不重建旧标签。不要用 `dsh plugin --profile web add <本地 tgz>` 直接往宿主 profile 装本地包——
依赖会变成 `file:`，导致「插件更新」拒绝自更新。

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
3. 需要发布就推 `dsh-harness-v<版本>` 标签。

## 从旧仓库迁移

原独立仓库（`guicaiyue/dsh-leftpanel`、`guicaiyue/dsh-context-domains`、`guicaiyue/dsh-archify-projects`）
保留作历史与旧 Release 资产；新版本只从本仓库发布。各包提交历史已用 git subtree 保留在本仓库。
本仓库不再自动 `npm publish`（只走 GitHub Release，不需要 `NPM_TOKEN`）；旧市场条目不再维护。

## 现状（2026-12-25 发布收尾后）

- **G3 已完成**：`dsh-harness-v0.1.0` 于 2026-12-25 发布（标签打在 `a2a7f58`，release workflow run
  51719938458 成功）。Release `dsh-harness-v0.1.0` 挂 `dsh-harness-0.1.0.tgz`、`dsh-harness.tgz`（各
  3,651,843 B）与 `SHA256SUMS.txt`；真实下载校验与下载后实装隔离 DSH 90 PASS 的记录在
  `docs/plan/checks/g3/CHECK.md`。
- **M4 已完成**：移动端已从本仓移除；旧仓停在合并前快照 `870edc60`。M4 的迁移分支 `m4/mobile-back`
  （20 提交）与本地残留于 2026-12-26 按用户决定删除（未推 origin；删除前备份在
  `/home/xirizhi/work/tmp/2026-12-26/cleanup-backup/`，临时目录）。本仓 main 已含 M4 移除（verify 11/11、
  9 包 1367、全仓 12 projects / 30 tasks 绿），记录在 `docs/plan/checks/m4/CHECK.md`。本仓提交在 main 上
  继续演进时，发版仍按上面的标签流程。
- 本地可复跑的演练（不连真 GitHub）：
  - 迁移演练：`pnpm -s release:migration-check`（旧八包 → 卸旧 → 装 `dsh-harness`；断言数据都在、12 页全开；
    反向验证 `--reverse left-panel`；46 PASS）。
  - 发布演练：`pnpm -s release:drill`（本地桩提供 Release 地址 → 真 `plugin add <url>` → K13 整包页面测试；
    再让更新器走 mock GitHub API 从 0.1.0 升到 0.2.0，含 500 降级 / 资产版本坏 / 资产 404 的反向验证；57 PASS）。
  - 文档：迁移步骤在 [`docs/migration-from-eight-plugins.md`](docs/migration-from-eight-plugins.md)。
