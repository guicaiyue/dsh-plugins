# dsh-harness

DeepSeek Harness 的合包（M1 骨架）：**只做装配**。

- 版本：`0.1.6`（`package.json`；发布标签 `dsh-harness-v<version>`）。
- 安装形态：`dsh plugin --profile web add <tarball | 目录>`；发布只走 GitHub Release
  （`dsh-harness-<version>.tgz` 更新安装目标 + `dsh-harness.tgz` 稳定别名 + `SHA256SUMS.txt`），
  不做市场条目、不发 npm。
- `files`：`lib`、`dist`、`cordis.patch.yml`、`README.md`。`lib` 里除了模块宿主入口，还带
  **模块资产** `lib/modules/<id>/assets/**`（见下「模块资产」）。
- `cordis.patch.yml`：根行 `dsh-harness`（带唯一的浏览器模块）加上各业务模块的宿主行
  （行名统一 `dsh-harness/<子路径>`，见图 `modules/<id>/module.json` 的 `hostRows`）。
- `package.json` 的 `exports` / `files`：把根入口、模块宿主入口、`./client` 与产物目录暴露出去。
- 三份东西（`cordis.patch.yml`、`package.json` 的 `exports`/`files`、`src/generated/modules.ts`）
  都由 `tools/harness-manifest/generate.mjs` 从模块清单生成，**不要手改**。

## 目录

| 路径 | 作用 |
| --- | --- |
| `src/index.ts` | 根行宿主入口：提供最小内核（`ctx.provide('harness', kernel)`）并注册匿名注册表路由 `GET /api/harness/registry` |
| `src/kernel.ts` | 最小内核：读 `ctx.get('loader').entries()` 的行状态，算 `getActiveModules()` / 注册表快照 |
| `src/client/entry.tsx` | 唯一的浏览器模块：按注册表把各模块页面登记进驾驶舱的 `cockpit.page` 插槽；页面各拆一个按需块 |
| `src/client/entry/` | 入口实现：`pages.ts`（选页纯逻辑）、`page-host.tsx`（按需块宿主）、`apply.ts`（初始化）、`labels.ts`（标签 thunk）。注册表载荷解析、活跃判定与「活跃模块 → 页面」的遍历在共享内核 `@dsh-harness/kernel/browser`（`libs/kernel/src/registry-payload.ts`），入口与驾驶舱共用 |
| `src/generated/modules.ts` | 生成物：模块元数据（宿主与浏览器共用） |
| `tsdown.host.config.mjs` | 宿主构建：`src/index.ts → lib/index.js`、`modules/<id>/<subpath> → lib/modules/<id>/<subpath>.js` |
| `tsdown.client.config.mjs` | 浏览器构建：DSH 加载壳、块名 `client.<名字>.js`、`require.async` 改写、React 等外部化 |
| `cordis.patch.yml` | 生成物：根行 + 模块宿主行 |

## 模块清单 → 生成物

单一真源是 `modules/<id>/module.json`（字段见 `tools/harness-manifest/module.schema.json`）：

```json
{
  "id": "shell",
  "name": "Shell",
  "hostRows": [{ "subpath": "shell", "id": "harness-shell", "entry": "src/host/index.ts", "config": {} }],
  "pages": [{ "key": "harness-shell", "label": "Shell", "order": 90, "component": "src/client/ShellPage.tsx", "export": "ShellPage" }],
  "client": { "slot": "cockpit.page", "inject": ["slots"] }
}
```

约束（生成器会校验并报错）：

- 行名只能是 `dsh-harness/<subpath>`；`subpath`、行 `id`、页面 `key` 全仓唯一；行 `id` 不能占用根行 `dsh-harness`。
- `entry` / `component` 是模块内的相对路径（存在、不得越界）；页面组件文件名全仓唯一
  （浏览器块按组件文件名命名 `client.<名字>.js`）。
- 每个模块至少一行宿主；`pages` 可以为空。
- 清单有任何未知识别字段都报错，避免写了不生效。

```bash
pnpm -s nx run dsh-harness:manifest:write   # 重写三份生成物
pnpm -s nx run dsh-harness:manifest:check   # 不一致就退出 1 并指出文件
pnpm -s nx run dsh-harness:build            # 先 check，再构建宿主 + 浏览器，并检查产物
pnpm -s nx run dsh-harness:verify           # manifest:check + build + typecheck + test + 工作区门禁
```

## 装配链（为什么这样能跑）

- M0 V1：一个包可以多行，但浏览器模块只挂在**包根行**（`name: dsh-harness`）；子路径行
  （`dsh-harness/<subpath>`）不会被当成浏览器模块来源。所以 `dsh.client` 只在包根；
  同包第二种写法会让 DSH 启动失败。
- 根行是浏览器侧的总开关；根行关掉时整个浏览器模块消失且不报错。
- 浏览器端要判断各模块行开没开，只能问根行的匿名路由：`ctx.get('loader').entries()` 的
  `disabled` / `fiber.state`。响应带 `Cache-Control: no-store`，客户端每次加载重新取，
  不缓存旧状态。
- M0 V3：tsdown 自带的产物不符合 DSH 加载约定，`tsdown.client.config.mjs` 自带
  `renderChunk` 插件做三件事：块名 `client.[name].js` 且与入口同目录、动态块引用改写成
  `require.async`（守卫按「某个动态块一次都没被改写」才报错，避免同一页面多处 import 误报）、
  每个产物套 `window.__ModuleLoader__.load({id, chunk?, deps?, factory})` 壳。
- 页面组件各占一个按需块；驾驶舱打开后默认激活的页面才会请求它的块。
- 模块宿主行的匿名信息路由（`/api/harness/<module>/info`）用来证明行真的被 Loader 激活。

## 模块资产（随包发布）

模块运行时/页面会读、但不进 TS 构建的文件由 `tools/harness-manifest/assets.mjs` 盘点；构建（`build.mjs`）
把它们拷到 `lib/modules/<id>/assets/...`，`files: ["lib", ...]` 让它们随 `npm pack` 进 tarball。
宿主代码的定位候选是「源码树 → 仓库内构建产物 → **安装包内 `lib/modules/<id>/assets/`**」，
安装形态（`node_modules/dsh-harness/`）没有仓库根可回退。

| 模块 | `assets/` 下相对路径 | 定位代码 |
| --- | --- | --- |
| `memory` | `console_api.py`、`graph.py`、`dsh_gateway.py`、`horon.lock.json`、`requirements.lock.txt`、`env.example`、`tag_plugins/`、`horon-project/`；发布生成物 `horon-src/`、`skills/` | `modules/memory/src/host/paths.ts`（`moduleDirCandidates()`） |
| `archify` | `skills/archify/**`（内置 Archify v3.5.0，614 个文件；参与构建与测试的 Nx 缓存键） | `modules/archify/src/host/archify-skill.ts`（`bundledSkillRootCandidates()`） |
| `shell` | `skills/dsh-design/**` | `modules/shell/src/host/skill.ts`（`skillCandidates()`） |

**不收 `locale/{en,zh}.json`**：旧包形态的包级元数据在安装形态下按包 `exports` 读不到
（`ERR_PACKAGE_PATH_NOT_EXPORTED`），运行时文案是构建内联字典（`src/client/messages-*.ts`），
打进包只会增加死资产（源树里仍保留这两个文件）。`context-domains` / `credentials` / `distribution`
没有磁盘资产（页面在 `dist/` 的按需块，宿主只读 `$DSH_HOME` 与 DSH 安装目录）。
`horon-src/` 与 `skills/` 由 `tools/harness-manifest/assemble-horon.mjs` 从 `modules/memory/horon.lock.json`
锁定的上游 commit 生成（gitignore 的发布生成物，release 流水线在 pack 前生成）；干净 checkout 没有它们时先跑
assemble（见根 README「记忆模块的发布状态」）。`npm pack` 的 tarball 就是 `package/` 下的 `package.json`、
`cordis.patch.yml`、`README.md`、`lib/**`（含资产）、`dist/**`（`release:pack` 会逐项比对，多一个少一个都红）。

## 安装与发布

```bash
# 从 GitHub Release 装（版本化标签下的稳定别名；只走 Release，不走 npm / 市场）
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.6/dsh-harness.tgz
# 或本地 tarball（只想把本机已有 dsh 换上新代码时推荐用仓库根目录的 `pnpm ship:host`：离线装本地包并保留 Release URL 身份；
# 直接 `dsh plugin add <本地 tgz>` 会把依赖写成 file:，导致「插件更新」拒绝自更新）
pnpm -s release:pack
dsh plugin --profile web add "$PWD/build/release/dsh-harness-0.1.6.tgz"
# 源码 link（本地开发；先构建 lib/ 与 dist/）
pnpm -s nx run dsh-harness:build
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/dsh-harness
```

本地打包与验收（不连 GitHub、不打标签）：

```bash
pnpm release:preflight            # 快速预检：check-tag + pack + probe + 与 CI 同脚本的 Horon 资产检查
pnpm -s release:pack              # 构建 → 资产校验 → npm pack → build/release/{dsh-harness-0.1.6,dsh-harness}.tgz
pnpm -s release:probe             # tarball 解到临时 node_modules/dsh-harness/ 跑 npm 布局探针
node tools/release/check-tag.mjs dsh-harness-v0.1.6   # 标签/版本校验（一致绿，不一致红）
pnpm -s release:tarball-check     # tarball 真实装进隔离 DSH（13233 / iso-r1）
pnpm -s release:migration-check   # 旧八包 → dsh-harness 迁移演练（13245 / iso-r2/migration）
pnpm -s release:drill             # 发布演练 A+B（桩只在 127.0.0.1；13245–13247）
```

从旧八插件迁移的完整步骤、数据路径与回退见
[`docs/migration-from-eight-plugins.md`](../../docs/migration-from-eight-plugins.md)。

## 版本与健康检查

- 装配包版本看 `packages/dsh-harness/package.json`（git 标签 `dsh-harness-v<version>`，Release 资产
  `dsh-harness-<version>.tgz` 与稳定别名 `dsh-harness.tgz`）。
- 对外可查的版本路由是 `GET /context-domains/api/health`（`/health.version` 读的是最近 `package.json`
  的 version）；DSH 自身没有 `/health`。更新器的 `installedVersion` 从 pluginManager 的 bundle 行读，
  安装形态实测同为 `0.1.6`。

## 诊断面：自检、匿名路由、owner 工具、本地 span

根行 `apply()`（`src/index.ts`）把 `libs/kernel` 的 self-check / diagnostics / tracing 接进真实装配：

| 面 | 位置 | 给谁 | 内容 |
| --- | --- | --- | --- |
| 匿名诊断路由 | `GET /api/harness/diagnostics`（`auth: 'anonymous'`） | 浏览器 / 任何本机客户端 | **脱敏摘要**：`ok`、生成时间、模块数、每模块 `{ id, name, ok }` + **检查项名与 ok**（+ `skipped`）、tracer 计数与文件名、span 文件行数。**没有**绝对路径、环境变量、堆栈、`detail` 原文、span 记录、数据内容 |
| 诊断工具 | `harness_diagnostics`（`ctx.tools.register`，owner 侧） | 模型 | 完整快照：每项 `detail`、失败原因、最后 N 条 span（含 attributes）、**span 文件绝对路径**、告警原文。参数只有 `spanTail`（默认 20，0 = 全部） |
| 自检 | 六模块各 1～3 条 + 根行 `kernel` / `tracing` | 上面两处 | 见下表；行没启用时该模块报一条 `skipped` 占位（**不冒充查过、也不算失败**） |
| 本地 span | `$DSH_HOME/harness-spans/spans.jsonl` | 本机文件 | 根行两条路由、`harness_diagnostics` 工具、`/dsh-horon/api/*`、`/context-domains/api/*`；字段 `http.route` / `http.request.method` / `http.response.status_code` / `harness.tool.name` / `harness.tool.ok` / `harness.module`。**不记参数值**；单文件 4 MiB 上限 + 保留 3 个轮转文件（`libs/kernel` 的 `span-file.ts`） |

模块自检（`modules/<id>/src/host/` 里的自检文件，行 `apply()` 用
`registerHarnessSelfCheck(ctx, { id, name, check })` 登记）：

| 模块 | 检查项 |
| --- | --- |
| `memory` | Horon 源码可解析、本地运行时/venv 状态、`~/.horon/horon.db` 可读 |
| `credentials` | 门面行 ACTIVE、`backend` 值、后端 ready / 不可用原因（脱敏，不含 serverUrl / account / password） |
| `context-domains` | state 文件可读写（临时写探针写完即删）、catalog 可读 |
| `archify` | 数据目录可写（探针写删）、项目清单可读 |
| `distribution` | 受管条目 = 本包（`dsh-harness`）、`apiBase` 主机名（不含 token / 完整 URL） |
| `shell` | 根行 ACTIVE、驾驶舱页面注册数 |

规矩：自检**只读或可回滚**（写探针写完立刻删）、**永不抛错**（失败给中文原因字符串）、
不适用时用 `skipItem`（`skipped: true`）而不是 `ok: true`。行为测试在
`packages/dsh-harness/test/{kernel,diagnostics}.test.mjs`（假 ctx）与各模块 `test/*.self-check.test.mjs`；
隔离装配断言在 `tools/harness-manifest/check-isolated.mjs` 的「2b. 诊断面」段。

## 已知限制（M1 范围）

- 内核只做「读行状态 + 快照」；数据目录、原子写、鉴权闸、文案、包内定位由后续 `libs/kernel`（K4）补。
- 页面只登记到 `cockpit.page`；驾驶舱（`modules/shell`）在 SH5 起由本装配包提供，页面清单来自各模块
  `module.json`（设计系统 5、架构建模 16、memory 六页 Horon 记忆/图谱/配置/维护/审核/解剖
  20/22/25/30/31/32、凭证库 30、全局技能与插件 35、技能预设 36、Preset 37、插件更新 40）。
  驾驶舱将全局技能与插件、技能预设放在「Preset」下。旧插件的页面仍走同一个槽、由驾驶舱
  双来源接住（ME4 删掉最后一个旧包 `dsh-horon` 后没有旧插件包了，双来源留着给独立插件）。
- `package.json` 目前没有 `dependencies`/`devDependencies`：新包加依赖需要动根 `pnpm-lock.yaml`，
  不在 K6 地界（见 `docs/plan/worklog/k6/BLOCKED.md`）。构建用的 `tsdown`/`typescript`/`react`
  目前靠仓库根 hoisted `node_modules` 解析。

## 验证

> `eslint … tools` 会命中 `tools/selftest/fixtures/eslint/floating.ts`
> 这个故意造错的 selftest 夹具，验收口径是 `eslint modules libs packages/dsh-harness` +
> `eslint tools/release tools/harness-manifest`（详见根 `README.md` 的「门禁口径」）。

隔离 DSH 验证（起隔离 DSH 只装 `dsh-harness`：`--dump-config` 8 行 / 行状态 / 驾驶舱 12 页逐个打开
（每页核对标记 / 页面目录选择器 / 按需块 `client.ConsolePage.js` 等）/ 配置页「还原」交互 / 关 `harness-shell` 行反向验证（设计系统页消失、
六页 Horon 照常）/ K13 允许失败（graph / reviews / sessions 503、manual 404）放行 / 清理；期望值从模块清单与 K13 页面目录推导，
脚本会先现构建 `lib/`、`dist/`）：

```bash
# 默认坐标：端口 13189、隔离根 /home/xirizhi/work/tmp/2026-12-23/iso-k6
node tools/harness-manifest/check-isolated.mjs
# ME4 现役装配的隔离坐标（13230 + iso-me4）
HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me4 HARNESS_CHECK_PORT=13230 \
  node tools/harness-manifest/check-isolated.mjs
# 换其它坐标：HARNESS_CHECK_ISO_ROOT=... HARNESS_CHECK_PORT=... node tools/harness-manifest/check-isolated.mjs
```

整包页面测试（K13，Playwright）默认从工作树构建副本 link 安装；**发布演练**用环境变量覆盖装包来源（默认行为不变）：

```bash
K13_PACKAGE_SOURCE=/abs/path/build/release/dsh-harness-0.1.6.tgz \
  pnpm exec playwright test          # 在 packages/dsh-harness 下跑：装发布态 tarball 再跑 17 条
K13_PACKAGE_SOURCE=https://…/releases/download/dsh-harness-v0.1.6/dsh-harness-0.1.6.tgz \
  pnpm exec playwright test          # 按 Release 地址装（演练 A 用本地 127.0.0.1 桩提供同一路径形状）
```

`K13_PACKAGE_SOURCE` 设了就跳过「隔离目录现构建副本 + `plugin add <包目录>` link」，改成
`plugin add <来源>`；`pages.spec` 读 `cordis.patch.yml` 时读 profile 里装好的那一份。
K13 的用户层补丁会把 updater `apiBase` 钉到 `http://127.0.0.1:9`（测试装配，产品默认仍是
`https://api.github.com`），页面打开时不查真 GitHub。
