# dsh-plugins

guicaiyue 的 DeepSeek Harness 插件 monorepo。M2 重构后的现状是**一个装配包 + 模块 + 共享库 +
五个仍独立可装的旧插件包**（旧 `dsh-cockpit` / `dsh-leftpanel` / `dsh-design-system` 三个包已删除，
外壳由装配包与 `modules/shell` 提供）。

## 目录与包

**装配包、模块与共享库**（界面与公共能力的现役所在）

| 目录 | 名称 | 说明 |
| --- | --- | --- |
| [`packages/dsh-harness`](packages/dsh-harness) | `dsh-harness` | 装配包：一个 `dsh.bundle.patch` 插入所有模块宿主行，一个浏览器入口（`dsh-harness/client`）把模块页面登记进驾驶舱；补丁/exports/`src/generated/modules.ts` 由 `modules/*/module.json` 生成 |
| [`modules/shell`](modules/shell) | Nx 项目 `mod-shell` | 外壳：驾驶舱（左侧入口 `cockpit` + 标签页，双来源：模块 `pages` + 旧插件 `cockpit.page` 槽）、左侧面板（路由 `/api/left-panel/state`、数据 `$DSH_HOME/left-panel.json`）、「设计系统」陈列页（key `design-system`，order 5）与 `dsh-design` skill |
| [`modules/memory`](modules/memory) | `mod-memory` | 记忆模块（M1 装配空壳） |
| [`libs/ui`](libs/ui) | `@dsh-harness/ui` | 设计系统共享件：cosyee 规范、三套设计 stone/mist/paper、`.ds-*` kit、令牌与陈列页生成物、当前设计读写，以及作者侧规范脚本 |
| [`libs/kernel`](libs/kernel)、[`libs/dsh-api`](libs/dsh-api) | `@dsh-harness/kernel`、`@dsh-harness/dsh-api` | 共享内核（数据目录、原子写、鉴权闸、文案）与 DSH 接口类型/接口清单 |

**仍独立可装的旧插件包**（页面走旧 `cockpit.page` 槽，被驾驶舱的双来源接住）

| 目录 | npm 包 | 说明 |
| --- | --- | --- |
| [`packages/dsh-context-domains`](packages/dsh-context-domains) | `dsh-context-domains` | 会话顶部领域条 + 设置页领域管理 |
| [`packages/dsh-archify-projects`](packages/dsh-archify-projects) | `dsh-archify-projects` | 架构建模工作台 |
| [`packages/dsh-horon`](packages/dsh-horon) | `dsh-horon` | Horon 记忆图谱插件：`horon` 工具、生命周期钩子、驾驶舱页面与一键运行时 |
| [`packages/dsh-credentials-vaultwarden`](packages/dsh-credentials-vaultwarden) | `@xirizhi/dsh-credentials-vaultwarden` | Vaultwarden 凭证 provider：用私有 Vaultwarden 账号透明替换 DSH 凭证能力 |
| [`packages/dsh-plugin-updater`](packages/dsh-plugin-updater) | `@xirizhi/dsh-plugin-updater` | 插件更新管理器：在驾驶舱检查并更新其它旧插件（GitHub Releases，不走 npm） |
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

每个包单独装（profile 默认 `web`）。外壳（驾驶舱 / 左侧面板 / 设计系统页）现在来自装配包
`dsh-harness`，旧 `dsh-leftpanel`、`dsh-cockpit`、`dsh-design-system` 已删除，不用再装：

```bash
dsh plugin --profile web add dsh-context-domains
dsh plugin --profile web add dsh-archify-projects
dsh plugin --profile web add dsh-horon
dsh plugin --profile web add @xirizhi/dsh-credentials-vaultwarden
dsh plugin --profile web add @xirizhi/dsh-plugin-updater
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
# 例：https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-horon-latest/dsh-horon.tgz
```

从本仓库源码装（本地开发，link 到单个包）：

```bash
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/<包目录>
```

> 不推荐从 git 源码装带构建步骤的包（archify 的 `lib/`、`dist/` 不进仓库）。

> **`dsh-credentials-vaultwarden` 注意**：它替换 DSH 内置凭证 provider。回退必须停用/卸载**整个 bundle**，只停用 `credentials-vaultwarden` 行会没有 provider；首次启动要求 Vaultwarden 可达，`password` 明文写在 profile `cordis.patch.yml` 中且 `dsh --dump-config` 可见。详见[包内 README](packages/dsh-credentials-vaultwarden/README.md)。

### 插件更新（GitHub Releases，不走 npm）

`dsh-plugin-updater` 在驾驶舱新增「插件更新」页面，默认管理本仓库的其它旧插件。它读取
本仓库的 GitHub Releases，把版本化 tarball（`<pack>-<version>.tgz`）交给 DSH 自带的
`pluginManager.installBundle`，profile 依赖会切换到 Release 地址；之后从面板更新不再经过
npm。npm 发布仍保留为可选镜像，但不是升级路径。

```bash
# 首次安装管理器（稳定别名；等价的版本化地址见包 README）
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-plugin-updater-latest/dsh-plugin-updater.tgz
```

打开 **驾驶舱 → 插件更新**：打开时检查一次、之后每 5 分钟自动检查，切回页面或插件状态变化
也会刷新；也可以点「检查更新」强制查询 GitHub API。某行显示「更新到 x.y.z」时点击即可走内置
安装对话框。本地 `link:` / `file:` 安装不会被覆盖；没有发布 Release 的插件会显示「尚未发布」，
推 `<包目录>-v<version>` 标签后自动出现更新。README、配置与限制见
[`packages/dsh-plugin-updater/README.md`](packages/dsh-plugin-updater/README.md)。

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
pnpm nx run dsh-horon:verify                          # 只跑一个包
pnpm nx reset                                         # 清 .nx/cache
```

DSH 0.3 适配范围、逐包改动与实机验证记录见 [`docs/dsh-0.3-compat.md`](docs/dsh-0.3-compat.md)。

Nx 缓存键包含各包源码、根锁文件、Nx 配置、各包 `project.json` 与 `tools/project.json`；`packages/dsh-archify-projects` 的 `verify` 已拆成 `build` / `typecheck` / `lint` / `format:check` / `deps:check` / `artifact:check` / `test` 等可缓存子任务（`lib/`、`dist/`、`coverage/` 随缓存恢复）；`verify` 默认依赖 `workspace-tools:boundaries` 与 `workspace-tools:dsh-compat`，`pack-check` 依赖 `verify`。CI 在 PR 上跑 `nx affected -t verify pack-check`，main 与手动触发跑全部包；每次都显式跑 `workspace-tools:boundaries` 与 `workspace-tools:dsh-compat`（覆盖只改 `tools/*` 的 PR）。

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
更新固定标签 `<包目录>-latest` 的 Release（供市场条目的稳定别名地址使用）→
有 `NPM_TOKEN` secret 就 `npm publish`（幂等）→ 自检稳定别名 200。

> 多包共仓时 `releases/latest/download/...` 会指向最近发布的那个包，市场条目不要再用它；
> 统一用 `releases/download/<包目录>-latest/<alias>.tgz`。

演练发布（不建 Release、不发布 npm、不检查下载地址，只跑 Install / Verify / Pack）：

```bash
gh workflow run release.yml -f tag=<包目录>-v<version> -f dry_run=true
```

市场条目：`packages/<包目录>/docs/market/guicaiyue__dsh-plugins--packages-<包目录>.yml`。
改了能力描述/截图后，在包目录里跑 `scripts/market-submit.sh` 更新 awesome-dsh-plugin 的 PR。

### dsh-horon 的发布

`packages/dsh-horon` 只提供无服务本地运行时，不再构建服务镜像或预构建产物。`horon.lock.json` 只锁定上游 Horon commit；发 npm 插件推 `dsh-horon-v<version>` 标签，根 `release.yml` 会额外 checkout 锁定 commit 生成 `skills/` 与 `horon-src/`，并给 `dsh-horon` 的 `npm publish` 带上 `--provenance`。

## DSH 升级清单

1. 在单仓库内一次改完受影响的包：`engines.dsh` 与 DSH API 适配。
2. 根目录 `pnpm install && pnpm run verify`。
3. 哪个包需要发布，就推哪个包的 `<包目录>-v<版本>` 标签（可一次推多个）。

## 从旧仓库迁移

原独立仓库（`guicaiyue/dsh-leftpanel`、`guicaiyue/dsh-context-domains`、`guicaiyue/dsh-archify-projects`）
保留作历史与旧 Release 资产；新版本只从本仓库发布。各包提交历史已用 git subtree 保留在本仓库。
本仓库需要在 Settings → Secrets 配 `NPM_TOKEN` 才能自动 `npm publish`；`dsh-plugin` topic 供插件市场校验。
