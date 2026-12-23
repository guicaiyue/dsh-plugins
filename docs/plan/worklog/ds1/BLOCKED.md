# DS1 · BLOCKED

无阻塞（所有验收命令 exit 0；隔离 DSH 实测通过；端口 13206 已释放）。

以下是需要主会话知道的**边界/替换与裁决项**（不是失败，但超出或偏离了任务书字面）：

## 1. 只读边界：改了 `packages/dsh-harness/test/entry.test.mjs`（2 处，按 M2-RULES 同步）

DS1 任务书把 `packages/dsh-harness/test/*` 列为只读（「要动写 BLOCKED」）；M2-RULES 明确写
「每加一个模块/页面，要同步 `packages/dsh-harness/test/kernel.test.mjs` 里写死的模块集合与
`tools/harness-manifest/test/bundle.test.mjs` 里「每个块必须 require("react")」的断言（改它们不算放宽，
但要在 RESULT 里写清改了什么）」。加 `modules/distribution` 后 `dsh-harness:test` 红了 2 条，
都在 `entry.test.mjs`（不是 M2-RULES 点名的 kernel/bundle 两个文件），改法都是「把写死的模块集合同步到
清单推导」，不放宽断言：

1. 「关掉模块行：它的页面不被登记、块不被请求；其它模块照常」：
   期望原来是 `pagesOf(ALL_MODULES.find((id) => id !== 'shell'))`（假设除 shell 外只有一个模块）；
   现在有三个模块（distribution/memory/shell），改成
   `ALL_PAGES.filter((page) => page.moduleId !== 'shell')`，仍断言「只剩其它模块的页面」。
2. 「双来源：模块页与旧插件槽页同时进标签栏」：
   expected 的排序原来是 `order → key`，漏了驾驶舱实际排序 `order → label → key`；
   新页面 `plugin-updater`（order 40，标签「插件更新」）与测试里旧插件页 `legacy-plugin`（order 40，标签「旧插件页」）
   撞了 order，实际顺序按 label 排是 `plugin-updater` 在前。expected 补上 label 二级排序
   （与 `modules/shell/src/client/cockpit/pages.ts` 的排序同口径）。

其它只读文件（`packages/dsh-plugin-updater/**`、`tools/**`、`libs/kernel/**`、`libs/ui/**`、
`packages/dsh-harness/test/*` 其余、`tools/harness-manifest/test/*`、`tools/baseline/**`）未改。

## 2. 旧包 34 条里 3 条的「实现细节被新设计取代」→ 替换断言（不是删除）

旧包 `packages/dsh-plugin-updater/test/*` 未被改动（仍 34/0/0）；新模块 `modules/distribution/test/`
里 31 条行为逐条重测（断言只加不减），另 3 条被新架构取代，替代断言如下：

| 旧测试（34 条中的） | 为什么不再适用 | 替代断言（新文件） |
| --- | --- | --- |
| `pack.test.mjs`「npm pack includes every runtime entry」 | 模块不再是独立 npm 包（由 `dsh-harness` 统一打包；模块没有 `package.json`） | `pack.test.mjs`：构建产物里宿主行入口 `lib/modules/distribution/distribution.js`、页面块 `dist/client.PluginUpdaterPage.js`、`package.json` exports `./distribution`、冻结标识都齐全 |
| `client-selfcheck.test.mjs` 2 条（旧 client bundle 用 `window.__ModuleLoader__.load` + `props.install`） | 新架构页面由 `dsh-harness` 浏览器入口按需拆块；页面组件没有 props，安装走 Host 路由 | `client-selfcheck.test.mjs` 7 条：模块约束、文案键恰好 50、视图/API 行为，以及 **node:vm 真跑页面产物**（加载壳/只 require react/首屏/样式注入与清理/5 分钟定时/可见性刷新，2 条） |
| `update-actions.test.mjs`「不更新自己：默认托管清单与状态都不含本插件」 | 本包要求删「不更新自己」并把受管清单削到本包 | `update-actions.test.mjs`「只做自更新：默认受管清单只有 dsh-harness；旧 managed 配置塞不回别包；自身可检查可更新」 |

## 3. locale 注册：`ctx.locale.register('pluginUpdater', …)` 未能保留（请裁决是否需要）

旧包 client 在 `apply` 里 `ctx.locale.register('pluginUpdater', { zh, en })`，页面通过插槽 `t` 取词。
新架构的模块页面组件拿不到 ctx（页面宿主只 `<Component />`）；若加 `src/client/install.ts`
（模块的非页面浏览器贡献）把同一份 `shared/messages.ts` 注册进 locale，则**入口块与页面块共享
`shared/messages.ts`**，rolldown 抽出共享块 `client.messages.js`。

**事实口径（检查方实测）**：**DSH 的浏览器模块表支持共享块**（产物带 `deps`，共享块在隔离 DSH 里照常加载、
页面照常 PASS）。真正不允许共享块的是**我们自己的 harness 测试**（不在 DS1 地界）：

- `tools/harness-manifest/test/bundle.test.mjs:85-86` 要求**每个**产物（含共享块）都
  `require("react" | "react/jsx-runtime")`；纯共享块（如 `client.messages.js`）不 require react → 红；
- `packages/dsh-harness/test/entry.test.mjs:297-306` 的假加载器只认 `react` / `react/jsx-runtime`，
  遇到 `require('./client.messages.js')` 抛 `unexpected require('./client.messages.js')` → 整批红。

处理：**删掉 `install.ts`**，页面用 `src/client/translate.ts` 自实现的极简译者（与 kernel `createTranslator`
同口径：中英取词、`{param}` 插值、未知 key 返回 key），语言从 `<html lang>` / `navigator.language` 读；
`src/shared/messages.ts` 保留 50 个**页面内部文案键**（旧 48 + 新 2，测试钉死），但**不再注册 locale**；
`pluginUpdater` 命名空间不再存在（README/AGENTS 的冻结面已去掉它）。
如果主会话要求保留 `ctx.locale.register`，需要允许改上面两处 harness 测试/构建（放开共享块），或者把文案表
复制一份给 install.ts（两份真源，不推荐）；**这个「DSH 能加载共享块、harness 测试不允许」的差异交 M3/R1 决定**。

另外：新页面文案改动（按任务书「文案跟着改」）：`lede`/`empty`/`updatesAvailable`/`allCurrent`/
`nothingInstalled`/`localNote`/`noReleaseNote` 改成只写 dsh-harness；删掉六个旧兄弟插件的
`pkg*`/`desc*` 文案键，新增 `pkgHarness`/`descHarness`。其余 48 个旧键一个不少（测试逐个断言）。

## 4. 新增的对外路由（非冻结面）

`POST /api/plugin-updater/update` 是本轮新增（旧包没有）：新架构页面拿不到旧包的
`remote.pluginManager`，所以「安装更新」也走 Host 认证路由，由 Host 的
`updater.updatePackage` 交给 `pluginManager.installBundle`。冻结的 `/api/plugin-updater/state` 行为
逐条不变（GET/POST、`refresh`、响应结构、401/405/400/500 语义都有测试）。这算新增对外面，
若主会话不希望多一条路由，需要另给页面一条能拿到 `remote.pluginManager` 的通道。


## 5. `contract-guard` 4 条 plugin-updater 条目的迁移表（DS2 删旧包那轮必须改）

`tools/contract-guard/identifiers.json` 里 plugin-updater 的 4 条 `source.file:line` 仍指旧包
（旧包本轮不删，`contract-guard:verify` 仍绿）。DS2 删 `packages/dsh-plugin-updater/**` 时必须把它们
改指向 `modules/distribution/**`，迁移后的行号（本轮最终代码，已核对行上确实含 `match` 正则）：

| 条目 id | 组 | 旧 source | 迁移后 source（值不变） |
| --- | --- | --- | --- |
| `route.plugin-updater.state` | immutable | `packages/dsh-plugin-updater/lib/http.js:3` | `modules/distribution/src/shared/constants.ts:16`（`export const STATE_PATH = '/api/plugin-updater/state'`；`match` 命中） |
| `cockpit.page.plugin-updater` | immutable | `packages/dsh-plugin-updater/client/client.js:735` | `modules/distribution/module.json:16`（`"key": "plugin-updater",`；`modules/distribution/src/client/PluginUpdaterPage.tsx` 里 `data-plugin-tab="plugin-updater"` 不满足「两侧带引号」的 `match`，所以指 module.json） |
| `tool.plugin_updater` | immutable | `packages/dsh-plugin-updater/lib/tool.js:20` | `modules/distribution/src/shared/constants.ts:22`（`export const TOOL_NAME = 'plugin_updater'`；`tools.register` 在 `src/host/tool.ts:35`，但该行没有裸字面量） |
| `package.dsh-plugin-updater` | mutable（只记录） | `packages/dsh-plugin-updater/package.json:2` | 模块没有独立 npm 包名，值 `@xirizhi/dsh-plugin-updater` 在 `modules/distribution/**` **不存在**（只剩测试/文档里的旧名援引）。DS2 二选一：**删掉该条目**，或把 `value` 改成 `distribution`、source 指 `modules/distribution/module.json:3`（`"id": "distribution",`） |

同时 `verification` 文案里的「注册见 …:734 / tools.register 见 …:20」也要跟着改
（`cockpit.page.plugin-updater` 的 `verification` 指向 `src/client/PluginUpdaterPage.tsx` 的注册点由清单生成，
`tool.plugin_updater` 指向 `src/host/tool.ts` 的 `tools.register`）。改完跑
`pnpm -s nx run contract-guard:verify` 与 `pnpm agent:verify`。

## 6. 本轮小修（DS1 检查意见）已处理清单

- 注释/文档与代码对齐：`messages.ts` 头（50 键=48 保留+12 删+2 新、不再注册 locale、不再引用 install.ts）、
  `translate.ts` 头（共享块事实口径）、`README.md`/`AGENTS.md`（去掉 `pluginUpdater` 冻结面、kernel
  `createTranslator` 改成实际的自实现、指向本 BLOCKED）。
- 死代码：`constants.ts` 的 `LOCALE_NAMESPACE` 删除；`messages.ts` 的 `flatDictionaries` 删除（原只在测试用）。
- 测试口子：被删文案键补全 12 个（含 `descContextDomains`/`descArchify`/`descCredentialsVaultwarden`），
  键集合钉成恰好 50 = 48 + 2；`client-selfcheck` 补 2 条 node:vm 运行时断言（样式注入/清理、定时、
  可见性刷新、失败消息、只 require react），不再只 grep 源码。
- 本轮新增 `POST /api/plugin-updater/update` 已由主会话接受（记为对外面）。
