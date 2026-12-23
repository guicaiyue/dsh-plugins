# DSH 接口清单

> 本文件由 `libs/dsh-api/scripts/inventory.mjs` 生成，**不要手改**。
> 生成：`node libs/dsh-api/scripts/inventory.mjs --write`；
> 校验：`node libs/dsh-api/scripts/inventory.mjs --check`。
> 机器可读版本是同目录 `api-inventory.json`（每条 `kind` / `name` / `file` / `line`）。

## 概览

- 扫描根：`packages/`、`modules/`、`libs/`
- 不存在的根（跳过）：无
- 使用处总数：**104**（service 32 · inject 28 · event 21 · slot 18 · page 5）
- 去重后名字数：**44**（service 16 · inject 9 · event 9 · slot 5 · page 5；按 kind 分别去重，同名跨 kind 各算一次）

## 判定规则

| kind | 来源 | 说明 |
| --- | --- | --- |
| `service` | service（`ctx.get('…')` / `serviceOf(ctx, '…')`） | 按名读取一个 DSH 服务：`ctx.get('…')`（含可选调用 `ctx.get?.('…')` / `ctx?.get?.('…')`），以及本仓库的服务 helper `serviceOf(ctx, '…')`——函数体里用参数查 `ctx.get(param)` 的函数会被识别为 helper，按调用处的字面量记。 |
| `inject` | inject（`ctx.inject([...])` 与插件 `inject` 声明） | 声明依赖的 DSH 服务：`ctx.inject(['…'], …)`、`inject: ['…']`、`export const inject = ['…']`。 |
| `event` | event（`ctx.on('…')` / 注入子 ctx 的 `.on('…')`） | 监听的 DSH 事件：`ctx.on('…')`（含 `ctx.on?.('…')`），以及注入回调里子 ctx 上的 `.on` / `.once`（如 `ctx.inject([...], (scope) => scope.on('…')`）。子进程/流/进程等非 ctx 接收者（`child.on('data')`、`process.on('SIGTERM')`）不算。 |
| `slot` | slot（`ctx.slots.inject\|register\|subscribe\|entriesOfSlot('…')`） | 用到的插槽名：`ctx.slots.inject('…')`、`ctx.slots.register({ name: '…' })`、`ctx.slots.subscribe('…')`、`ctx.slots.entriesOfSlot('…')`。参数是简单常量时按同文件 `const` 解析。 |
| `page` | page（注册到 `cockpit.page` 的 key） | `ctx.slots.register({ name: 'cockpit.page', key: '…' })` 的 `key`；常量按同文件 `const` 解析。 |

同一个接口可能在多处出现；每处都单独记 `file:line`，不合并。

**口径**：上面的数字是「使用处」不是「接口数」。同一个名字出现多次就记多条（如 `agents` 在 `serviceOf` 里出现 5 处、`skills` 出现 3 处）；**一次 `cockpit.page` 页面注册会产生 3 条使用**（`slots.inject('cockpit.page')` + `slots.register({ name: 'cockpit.page', key })` 的 2 条 slot + 1 条 page），所以 10 个页面 key 对应 30 条使用。要回答「我们依赖多少个 DSH 接口」看「去重后名字数」。

实参是同文件常量时（如 `const SLOT = 'sidebar.panellist'`、`PANEL_ID`），`name` 记解析后的值，`via` 记常量名；表里用「（via `常量名`）」标出，对应那一行显示的是常量名而不是字面量。

## 范围

- 排除的路径：`packages/dsh-mobile-plugin`、`packages/dsh-harness/lib`、`packages/dsh-harness/dist`、`**/.git`、`**/.nx`、`**/__tests__`、`**/coverage`、`**/design`、`**/dist`、`**/docs`、`**/locale`、`**/node_modules`、`**/scripts`、`**/skills`、`**/test`、`**/tests`、`**/*.test.*`、`**/*.spec.*`、`**/*.d.ts`
- `packages/dsh-mobile-plugin`：不在八个合包目标里（M4 搬走），不进主清单。
- `packages/dsh-harness/lib`：K6 的 tsdown 构建产物（源码在 src/ 与 modules/，照扫）。
- `packages/dsh-harness/dist`：K6 的浏览器端构建产物（源码在 src/client/，照扫）。
- 测试、脚本、技能、文案、设计数据、文档里的接口调用不算插件运行时使用，不扫。

## service（`ctx.get('…')` / `serviceOf(ctx, '…')`）

共 16 个名字、32 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `agentDefaultModel` | `modules/archify/src/host/runner.ts:1237` |
| `agentPresets` | `modules/archify/src/host/runner.ts:383`<br>`modules/archify/src/host/runner.ts:1208`<br>`modules/context-domains/src/host/catalog.ts:123` |
| `agents` | `modules/archify/src/host/index.ts:53`<br>`modules/archify/src/host/runner.ts:342`<br>`modules/archify/src/host/runner.ts:382`<br>`modules/archify/src/host/runner.ts:818`<br>`modules/archify/src/host/runner.ts:1207`<br>`modules/context-domains/src/host/preset-hide.ts:270`<br>`modules/context-domains/src/host/projects.ts:42` |
| `configEditor` | `modules/memory/src/host/config.ts:147`<br>`packages/dsh-horon/index.js:259` |
| `connection` | `modules/archify/src/host/http.ts:146`<br>`modules/context-domains/src/host/http/router.ts:33` |
| `credentials` | `packages/dsh-horon/index.js:1210` |
| `layout` | `modules/shell/src/client/leftpanel/mount.ts:78` |
| `llm` | `modules/context-domains/src/host/compaction.ts:144` |
| `loader` | `packages/dsh-harness/src/kernel.ts:107` |
| `locale` | `modules/shell/src/client/leftpanel/mount.ts:77` |
| `pluginManager` | `modules/context-domains/src/host/plugins.ts:86`<br>`modules/context-domains/src/host/plugins.ts:106` |
| `sessionController` | `modules/archify/src/host/index.ts:53`<br>`modules/archify/src/host/models.ts:34`<br>`modules/archify/src/host/runner.ts:314` |
| `sessionProjections` | `modules/archify/src/host/runner.ts:979`<br>`modules/archify/src/host/runner.ts:1006` |
| `skills` | `modules/context-domains/src/host/catalog.ts:74`<br>`modules/context-domains/src/host/http/skills.ts:59`<br>`modules/context-domains/src/host/preset-hide.ts:200` |
| `slots` | `modules/shell/src/client/leftpanel/mount.ts:76` |
| `workspaceRegistry` | `modules/archify/src/host/workspace.ts:34` |

## inject（`ctx.inject([...])` 与插件 `inject` 声明）

共 9 个名字、28 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `connection` | `modules/credentials/src/host/lib/http.ts:326`<br>`modules/distribution/src/host/http.ts:126`<br>`modules/memory/src/host/index.ts:66`<br>`packages/dsh-credentials-vaultwarden/lib/http.js:324`<br>`packages/dsh-horon/index.js:1137` |
| `credentials` | `modules/memory/src/host/index.ts:135`<br>`packages/dsh-horon/index.js:1204` |
| `locale` | `packages/dsh-credentials-vaultwarden/client/client.js:1734`<br>`packages/dsh-horon/client.js:3109` |
| `pluginManager` | `modules/distribution/src/host/index.ts:44` |
| `skills` | `modules/memory/src/host/skills.ts:276`<br>`packages/dsh-horon/index.js:1008` |
| `slots` | `packages/dsh-credentials-vaultwarden/client/client.js:1734`<br>`packages/dsh-horon/client.js:3109` |
| `systemPrompt` | `modules/memory/src/host/harness.ts:16`<br>`packages/dsh-horon/harness.js:595` |
| `tools` | `modules/distribution/src/host/index.ts:76`<br>`modules/memory/src/host/harness.ts:15`<br>`packages/dsh-horon/harness.js:594` |
| `webServer` | `modules/archify/src/host/index.ts:30`<br>`modules/archify/src/host/index.ts:77`<br>`modules/context-domains/src/host/index.ts:24`<br>`modules/memory/src/host/index.ts:31`<br>`modules/memory/src/host/index.ts:66`<br>`modules/shell/src/host/index.ts:21`<br>`modules/shell/src/host/leftpanel.ts:17`<br>`packages/dsh-harness/src/index.ts:19`<br>`packages/dsh-horon/index.js:1137` |

## event（`ctx.on('…')` / 注入子 ctx 的 `.on('…')`）

共 9 个名字、21 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `agent/created` | `modules/context-domains/src/host/projects.ts:37`<br>`modules/context-domains/src/host/runtime.ts:36`<br>`modules/memory/src/host/hooks.ts:109`<br>`packages/dsh-horon/harness.js:441` |
| `agent/disposed` | `modules/context-domains/src/host/projects.ts:38`<br>`modules/context-domains/src/host/runtime.ts:40`<br>`modules/memory/src/host/hooks.ts:129`<br>`packages/dsh-horon/harness.js:461` |
| `agent/pre-step` | `modules/memory/src/host/hooks.ts:139`<br>`packages/dsh-horon/harness.js:467` |
| `agent/turn-stopping` | `modules/memory/src/host/hooks.ts:240`<br>`packages/dsh-horon/harness.js:550` |
| `credentials/reference-updated` | `modules/memory/src/host/index.ts:139`<br>`packages/dsh-horon/index.js:1206` |
| `loader/volatile-update` | `modules/credentials/src/host/index.ts:73` |
| `session/event` | `modules/memory/src/host/hooks.ts:116`<br>`packages/dsh-horon/harness.js:448` |
| `tools/post-execute` | `modules/memory/src/host/hooks.ts:209`<br>`packages/dsh-horon/harness.js:526` |
| `tools/pre-execute` | `modules/memory/src/host/hooks.ts:175`<br>`packages/dsh-horon/harness.js:499` |

## slot（`ctx.slots.inject|register|subscribe|entriesOfSlot('…')`）

共 5 个名字、18 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `cockpit.page` | `packages/dsh-credentials-vaultwarden/client/client.js:1747`<br>`packages/dsh-credentials-vaultwarden/client/client.js:1750`<br>`packages/dsh-horon/client.js:3114`<br>`packages/dsh-horon/client.js:3117`<br>`packages/dsh-horon/client.js:3128`<br>`packages/dsh-horon/client.js:3131`<br>`packages/dsh-horon/client.js:3142`<br>`packages/dsh-horon/client.js:3145`<br>`packages/dsh-horon/client.js:3156`<br>`packages/dsh-horon/client.js:3159` |
| `conversation.hero.options` | `modules/context-domains/src/client/install.ts:63`<br>`modules/context-domains/src/client/install.ts:65` |
| `conversation.session.header.utilities` | `modules/context-domains/src/client/install.ts:76`<br>`modules/context-domains/src/client/install.ts:78` |
| `main` | `modules/shell/src/client/cockpit/install.ts:132`<br>`modules/shell/src/client/cockpit/install.ts:135` |
| `sidebar.panellist` | `modules/shell/src/client/cockpit/install.ts:115`<br>`modules/shell/src/client/cockpit/install.ts:118` |

## page（注册到 `cockpit.page` 的 key）

共 5 个名字、5 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `credentials-vaultwarden` | `packages/dsh-credentials-vaultwarden/client/client.js:1751`（via `PANEL_ID`） |
| `dsh-horon` | `packages/dsh-horon/client.js:3118`（via `PANEL_ID`） |
| `horon-graph` | `packages/dsh-horon/client.js:3132` |
| `horon-maintenance` | `packages/dsh-horon/client.js:3160` |
| `horon-settings` | `packages/dsh-horon/client.js:3146` |

## DSH 包版本钉（`libs/dsh-api/package.json` 的 `devDependencies`）

| 包 | 版本 |
| --- | --- |
| `@deepseek-ai/cordis` | `4.2.0` |
| `@deepseek-ai/dsh-api-remotes` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-attachment` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-locale` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-store` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-dockkit` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-layout` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-plugin-manager` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-primitives` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-settings` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-sidebar` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-slots` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-theme` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-credentials` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-home-paths` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-launch-environment` | `0.3.0-rc.1` |
| `@deepseek-ai/dsh-tools` | `0.3.0-rc.1` |
| `@deepseek-ai/schemastery` | `3.20.0` |

`@deepseek-ai/dsh-invariants` 未钉：registry 上没有 `0.3.0-rc.1`（最高 `0.2.0-rc.2`），DSH 0.3.0-rc.1 的依赖闭包里也没有它；证据见 `docs/plan/worklog/k3/BLOCKED.md`。
`@deepseek-ai/dsh-attachment` 是 `dsh-llm` 的 `.d.ts` 间接 import 的包；根 `node_modules` 里 mobile 旧线占着 `0.1.1-rc.2`，所以这里直接钉 `0.3.0-rc.1` 让类型解析落到 0.3 线。
