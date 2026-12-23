# dsh-plugins

guicaiyue 的 DeepSeek Harness 插件 monorepo。M2 重构后的现状是**一个装配包 + 模块 + 共享库 + 手机宿主插件**：
八个旧插件包全部删除、能力并入 `dsh-harness` 的模块 —— `dsh-cockpit` / `dsh-leftpanel` /
`dsh-design-system` 在 SH5 删除（外壳由装配包与 `modules/shell` 提供）；`dsh-context-domains` /
`dsh-archify-projects` / `dsh-plugin-updater` 在 OLD3 删除；`dsh-credentials-vaultwarden` 在 CR2 删除；
最后一个旧包 `dsh-horon` 在 ME4 删除（宿主与六页在 `modules/memory`）。

## 目录与包

**装配包、模块与共享库**（界面与公共能力的现役所在）

| 目录 | 名称 | 说明 |
| --- | --- | --- |
| [`packages/dsh-harness`](packages/dsh-harness) | `dsh-harness` | 装配包：一个 `dsh.bundle.patch` 插入所有模块宿主行，一个浏览器入口（`dsh-harness/client`）把模块页面登记进驾驶舱；补丁/exports/`src/generated/modules.ts` 由 `modules/*/module.json` 生成 |
| [`modules/shell`](modules/shell) | Nx 项目 `mod-shell` | 外壳：驾驶舱（左侧入口 `cockpit` + 标签页，双来源：模块 `pages` + 旧插件 `cockpit.page` 槽）、左侧面板（路由 `/api/left-panel/state`、数据 `$DSH_HOME/left-panel.json`）、「设计系统」陈列页（key `design-system`，order 5）与 `dsh-design` skill |
| [`modules/context-domains`](modules/context-domains) | `mod-context-domains` | 环境调控：技能目录/级别、插件启停、技能预设与会话选择、压缩阈值；页面 key `context-domains` / `context-domains-presets`，路由前缀 `/context-domains/api` |
| [`modules/archify`](modules/archify) | `mod-archify` | 架构建模：代码库项目台账、Git 感知、archify agent 出图；页面 key `archify-projects`，路由前缀 `/dsh-archify-projects` |
| [`modules/distribution`](modules/distribution) | `mod-distribution` | 分发：驾驶舱「插件更新」页（key `plugin-updater`）+ `harness-distribution` 宿主行；只做自更新（受管清单只有 `dsh-harness`） |
| [`modules/credentials`](modules/credentials) | `mod-credentials` | 凭证：常开门面行 `harness-credentials` 按行配置切后端（默认 `local` 用 DSH 内置 provider；`backend: vaultwarden` 且配齐 `serverUrl`/`account`/`password` 才切 Vaultwarden；bundle 补丁用 `disableRows` 停用内置 `credentials` 行）+ 驾驶舱「凭证库」页（key `credentials-vaultwarden`，order 30），路由前缀 `/api/credentials-vaultwarden` |
| [`modules/memory`](modules/memory) | `mod-memory` | 记忆模块（原 `dsh-horon` 的宿主与全部页面）：`horon` 工具、生命周期钩子与记忆策略、`horon-cli` / `horon-project` 两个 skill、本地无服务运行时（uv + Python 3.12 + 内置 Horon 源码）、路由前缀 `/dsh-horon`、数据目录 `~/.horon`；六页 `dsh-horon`（20）/ `horon-graph`（22）/ `horon-settings`（25）/ `horon-maintenance`（30）/ `horon-review`（31）/ `horon-dissection`（32） |
| [`libs/ui`](libs/ui) | `@dsh-harness/ui` | 设计系统共享件：cosyee 规范、三套设计 stone/mist/paper、`.ds-*` kit、令牌与陈列页生成物、当前设计读写，以及作者侧规范脚本 |
| [`libs/kernel`](libs/kernel)、[`libs/dsh-api`](libs/dsh-api) | `@dsh-harness/kernel`、`@dsh-harness/dsh-api` | 共享内核（数据目录、原子写、鉴权闸、文案）与 DSH 接口类型/接口清单 |

**手机宿主插件**（独立可装；页面走旧 `cockpit.page` 槽，被驾驶舱的双来源接住）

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

仍要独立发一个插件包时：在 `packages/<目录>` 放独立可安装的 npm 包（`dsh.bundle.patch`、`engines.dsh`、
包名、版本各自独立；运行时不要依赖 `workspace:*`），加 `packages/<目录>/project.json`（`name` 用目录名、
`tags` 至少写 `type:plugin` 和 `stack:*`，加 `pack-check` target），市场条目写成
`docs/market/guicaiyue__dsh-plugins--packages-<目录>.yml`，发版推 `<目录>-v<version>` 标签。

## 安装

每个包单独装（profile 默认 `web`）。外壳（驾驶舱 / 左侧面板 / 设计系统页）与架构建模、技能、
插件更新、凭证库、记忆（Horon）各页现在都来自装配包 `dsh-harness`；旧 `dsh-leftpanel`、`dsh-cockpit`、
`dsh-design-system`、`dsh-context-domains`、`dsh-archify-projects`、`dsh-plugin-updater`、
`dsh-credentials-vaultwarden`、`dsh-horon` 都已删除，不用再装：

```bash
dsh plugin --profile web add @xirizhi/dsh-mobile-plugin
```

装配包 `packages/dsh-harness` 目前是仓库内私有包（`private: true`），从源码 link 装：

```bash
pnpm -s nx run dsh-harness:build                         # 先构建 lib/ 与 dist/（不入库）
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/dsh-harness
```

从 GitHub Release 稳定别名装（不经过 npm）：

```bash
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/<包目录>-latest/<alias>.tgz
# 例：https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-latest/dsh-harness.tgz
```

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
# 首次安装装配包（稳定别名；dsh-harness 目前是仓库内私有包，从源码 link 见上）
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-latest/dsh-harness.tgz
```

打开 **驾驶舱 → 插件更新**：打开时检查一次、之后每 5 分钟自动检查，切回页面或插件状态变化
也会刷新；也可以点「检查更新」强制查询 GitHub API。本地 `link:` / `file:` 安装不会被覆盖。
README、配置与限制见 [`modules/distribution/README.md`](modules/distribution/README.md)。

## 开发

需要 Node 24（见 `.nvmrc`）和 pnpm 12（根 `package.json` 的 `packageManager` 锁定）。任务编排、项目图与缓存用 Nx（`nx.json` + 每包 `project.json`，项目名即包目录名）；共享脚本与配置放 `tools/`。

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

Nx 缓存键包含各包源码、根锁文件、Nx 配置、各包 `project.json` 与 `tools/project.json`；`modules/archify` 的 `verify` 拆成 `typecheck` / `test` / `lint` 等可缓存子任务（`dist/`、`coverage/` 随缓存恢复）；`verify` 默认依赖 `workspace-tools:boundaries` 与 `workspace-tools:dsh-compat`，`pack-check` 依赖 `verify`。CI 在 PR 上跑 `nx affected -t verify pack-check`，main 与手动触发跑全部包；每次都显式跑 `workspace-tools:boundaries` 与 `workspace-tools:dsh-compat`（覆盖只改 `tools/*` 的 PR）。

## 发版

推**包级标签**，标签名必须是 `<包目录>-v<版本>`，且与 `packages/<包目录>/package.json` 的 version 一致：

```bash
cd packages/<包目录>
npm version patch --no-git-tag-version   # 或手工改该包 package.json 的 version
git commit -am "chore: release <包目录> vX.Y.Z"
git tag <包目录>-vX.Y.Z && git push origin main --tags
```

仓库根目录的 `.github/workflows/release.yml` 只发标签对应的那个包：
`verify`（不绿不发）→ 校验标签与包内 version 一致 → `pnpm pack` →
建版本化 Release `<包目录>-vX.Y.Z`（`<pack>-<version>.tgz` + `<pack>.tgz` + `SHA256SUMS.txt`）→
更新固定标签 `<包目录>-latest` 的 Release（安装器用的稳定别名地址）→
有 `NPM_TOKEN` secret 才 `npm publish`（幂等；没配就跳过）→ 自检稳定别名 200。

> 多包共仓时 `releases/latest/download/...` 会指向最近发布的那个包，不要用它；
> 统一用 `releases/download/<包目录>-latest/<alias>.tgz`。

演练发布（不建 Release、不发布 npm、不检查下载地址，只跑 Install / Verify / Pack）：

```bash
gh workflow run release.yml -f tag=<包目录>-v<version> -f dry_run=true
```

市场条目**停更**（2026-12 决定「不做市场条目、只走 GitHub Release」）：旧的
`guicaiyue__dsh-plugins--packages-<包目录>.yml` 与 `scripts/market-submit.sh` 随旧包删除，不再同步
awesome-dsh-plugin。

### 记忆模块（原 `dsh-horon`）的发布 TODO

`horon.lock.json`（现居 `modules/memory/`）只锁定上游 Horon commit。旧 `dsh-horon` 的 `scripts/assemble.mjs`
（从锁定 commit 生成 `skills/` 与 `horon-src/`）随旧包删除，**还没搬进 `dsh-harness` 的发布流程**：
`dsh-harness` 的 `files` 目前只有 `lib` / `dist` / `cordis.patch.yml` / `README.md`，所以发布包里没有
`horon-src/`（工作树里也没有，记忆各页按降级状态渲染）。要做「带运行时的发布包」，需在
`tools/harness-manifest` 的地界里补组装步骤（见 `docs/plan/worklog/me1/BLOCKED.md` 第 2/3 条与
`docs/plan/worklog/me4/BLOCKED.md`）。

## DSH 升级清单

1. 在单仓库内一次改完受影响的包：`engines.dsh` 与 DSH API 适配。
2. 根目录 `pnpm install && pnpm run verify`。
3. 哪个包需要发布，就推哪个包的 `<包目录>-v<版本>` 标签（可一次推多个）。

## 从旧仓库迁移

原独立仓库（`guicaiyue/dsh-leftpanel`、`guicaiyue/dsh-context-domains`、`guicaiyue/dsh-archify-projects`）
保留作历史与旧 Release 资产；新版本只从本仓库发布。各包提交历史已用 git subtree 保留在本仓库。
本仓库需要在 Settings → Secrets 配 `NPM_TOKEN` 才能自动 `npm publish`；`dsh-plugin` topic 供插件市场校验。
