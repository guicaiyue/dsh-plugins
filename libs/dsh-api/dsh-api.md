# DSH 接口清单

> 本文件由 `libs/dsh-api/scripts/inventory.mjs` 生成，**不要手改**。
> 生成：`node libs/dsh-api/scripts/inventory.mjs --write`；
> 校验：`node libs/dsh-api/scripts/inventory.mjs --check`。
> 校验先比语义投影（忽略行号）：只插了注释/空行导致的行号漂移打印 `line-drift` 提示并放行，加 `--strict-lines` 才把行号漂移判红；新增/删除/改名/换文件仍退出 1 并点名。
> 机器可读版本是同目录 `api-inventory.json`（每条 `kind` / `name` / `file` / `line`）。

## 概览

- 扫描根：`packages/`、`modules/`、`libs/`
- 不存在的根（跳过）：无
- 使用处总数：**151**（service 84 · inject 28 · event 28 · slot 11 · page 0）
- 去重后名字数：**63**（service 26 · inject 16 · event 16 · slot 5 · page 0；按 kind 分别去重，同名跨 kind 各算一次）

## 判定规则

| kind | 来源 | 说明 |
| --- | --- | --- |
| `service` | service（`ctx.get('…')` / `serviceOf(ctx, '…')`） | 按名读取一个 DSH 服务：`ctx.get('…')`（含可选调用 `ctx.get?.('…')` / `ctx?.get?.('…')`），以及本仓库的服务 helper `serviceOf(ctx, '…')`——函数体里用参数查 `ctx.get(param)` 的函数会被识别为 helper，按调用处的字面量记。 |
| `inject` | inject（`ctx.inject([...])` 与插件 `inject` 声明） | 声明依赖的 DSH 服务：`ctx.inject(['…'], …)`、`inject: ['…']`、`export const inject = ['…']`。 |
| `event` | event（`ctx.on('…')` / 注入子 ctx 的 `.on('…')`） | 监听的 DSH 事件：`ctx.on('…')`（含 `ctx.on?.('…')`），以及注入回调里子 ctx 上的 `.on` / `.once`（如 `ctx.inject([...], (scope) => scope.on('…')`）。子进程/流/进程等非 ctx 接收者（`child.on('data')`、`process.on('SIGTERM')`）不算。 |
| `slot` | slot（`ctx.slots.inject\|register\|subscribe\|entriesOfSlot('…')`） | 用到的插槽名：`ctx.slots.inject('…')`、`ctx.slots.register({ name: '…' })`、`ctx.slots.subscribe('…')`、`ctx.slots.entriesOfSlot('…')`。参数是简单常量时按同文件 `const` 解析。 |
| `page` | page（注册到 `cockpit.page` 的 key） | `ctx.slots.register({ name: 'cockpit.page', key: '…' })` 的 `key`；常量按同文件 `const` 解析。 |

同一个接口可能在多处出现；每处都单独记 `file:line`，不合并。

**口径**：上面的数字是「使用处」不是「接口数」。同一个名字出现多次就记多条（如 `agents` 在 `serviceOf` 里出现 5 处、`skills` 出现 3 处）；**一次显式的 `cockpit.page` 页面注册会产生 3 条使用**（`slots.inject('cockpit.page')` + `slots.register({ name: 'cockpit.page', key })` 的 2 条 slot + 1 条 page）。ME2 起页面登记在装配包入口按 `module.json` 清单遍历（`packages/dsh-harness/src/client/entry/`，没有字面量 key 的注册），所以本仓库的 `page` 计数是 0；页面 key 的真源在各模块 `module.json` 的 `pages`（对外契约见 `tools/contract-guard/identifiers.json` 的 `cockpit.page.*`）。要回答「我们依赖多少个 DSH 接口」看「去重后名字数」。

实参是同文件常量时（如 `const SLOT = 'sidebar.panellist'`、`PANEL_ID`），`name` 记解析后的值，`via` 记常量名；表里用「（via `常量名`）」标出，对应那一行显示的是常量名而不是字面量。

## 范围

- 排除的路径：`packages/dsh-harness/lib`、`packages/dsh-harness/dist`、`**/.git`、`**/.nx`、`**/__tests__`、`**/coverage`、`**/design`、`**/dist`、`**/docs`、`**/locale`、`**/node_modules`、`**/scripts`、`**/skills`、`**/test`、`**/tests`、`**/*.test.*`、`**/*.spec.*`、`**/*.d.ts`
- `packages/dsh-harness/lib`：K6 的 tsdown 构建产物（源码在 src/ 与 modules/，照扫）。
- `packages/dsh-harness/dist`：K6 的浏览器端构建产物（源码在 src/client/，照扫）。
- 测试、脚本、技能、文案、设计数据、文档里的接口调用不算插件运行时使用，不扫。

## service（`ctx.get('…')` / `serviceOf(ctx, '…')`）

共 26 个名字、84 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `agentDefaultModel` | `modules/archify/src/host/runner.ts:1303`<br>`modules/context-domains/src/host/agents/catalog.ts:271` |
| `agentPresets` | `modules/context-domains/src/host/agents/native.ts:70`<br>`modules/context-domains/src/host/agents/session-state.ts:42`<br>`modules/context-domains/src/host/catalog.ts:123` |
| `agents` | `modules/archify/src/host/index.ts:85`<br>`modules/archify/src/host/runner.ts:381`<br>`modules/archify/src/host/runner.ts:421`<br>`modules/archify/src/host/runner.ts:861`<br>`modules/archify/src/host/runner.ts:1275`<br>`modules/context-domains/src/host/agents/catalog.ts:230`<br>`modules/context-domains/src/host/agents/catalog.ts:232`<br>`modules/context-domains/src/host/agents/native.ts:75`<br>`modules/context-domains/src/host/agents/session-state.ts:15`<br>`modules/context-domains/src/host/preset-hide.ts:307`<br>`modules/context-domains/src/host/projects.ts:42` |
| `configEditor` | `modules/memory/src/host/config.ts:181` |
| `connection` | `modules/archify/src/host/http.ts:146`<br>`modules/context-domains/src/host/http/router.ts:43` |
| `fs` | `modules/context-domains/src/host/agents/tool-inventory.ts:223` |
| `harness` | `modules/shell/src/host/harness-self-check.ts:55` |
| `layout` | `modules/shell/src/client/leftpanel/mount.ts:78`<br>`modules/shell/src/client/notifications/install.tsx:90` |
| `llm` | `modules/context-domains/src/host/agents/native.ts:71`<br>`modules/context-domains/src/host/compaction.ts:160` |
| `loader` | `modules/archify/src/host/composition.ts:71`<br>`packages/dsh-harness/src/kernel.ts:130` |
| `locale` | `modules/shell/src/client/leftpanel/mount.ts:77` |
| `mcpManager` | `modules/context-domains/src/host/agents/tool-inventory.ts:77`<br>`modules/context-domains/src/host/observe/read.ts:53` |
| `modelController` | `modules/archify/src/host/models.ts:35` |
| `pluginManager` | `modules/context-domains/src/host/plugins.ts:86`<br>`modules/context-domains/src/host/plugins.ts:106` |
| `profileContext` | `modules/context-domains/src/host/agents/catalog.ts:51`<br>`modules/context-domains/src/host/agents/profiles.ts:43`<br>`modules/context-domains/src/host/host-packages.ts:14` |
| `sessionController` | `modules/archify/src/host/index.ts:85`<br>`modules/archify/src/host/models.ts:54`<br>`modules/archify/src/host/runner.ts:351`<br>`modules/context-domains/src/host/agents/native.ts:113`<br>`modules/context-domains/src/host/agents/session-snapshot.ts:86`<br>`modules/context-domains/src/host/observe/list-controller.ts:26` |
| `sessionProjections` | `modules/archify/src/host/runner.ts:1025`<br>`modules/archify/src/host/runner.ts:1052`<br>`modules/context-domains/src/host/agents/catalog.ts:232` |
| `sessionQuery` | `modules/context-domains/src/host/agents/inspect.ts:31`<br>`modules/context-domains/src/host/agents/session-snapshot.ts:118`<br>`modules/context-domains/src/host/agents/session-snapshot.ts:170`<br>`modules/context-domains/src/host/observe/blank-check.ts:126`<br>`modules/context-domains/src/host/observe/list-controller.ts:110`<br>`modules/context-domains/src/host/observe/preset-check.ts:45`<br>`modules/context-domains/src/host/observe/read.ts:105`<br>`modules/context-domains/src/host/observe/read.ts:266`<br>`modules/context-domains/src/host/observe/title-fill.ts:89` |
| `skills` | `modules/context-domains/src/host/agents/catalog.ts:214`<br>`modules/context-domains/src/host/catalog.ts:74`<br>`modules/context-domains/src/host/observe/read.ts:368`<br>`modules/context-domains/src/host/preset-hide.ts:206`<br>`modules/context-domains/src/host/skill-content.ts:101` |
| `slots` | `modules/shell/src/client/leftpanel/mount.ts:76` |
| `subagents` | `modules/context-domains/src/host/agents/catalog.ts:226`<br>`modules/context-domains/src/host/agents/native.ts:100` |
| `subprocess` | `modules/context-domains/src/host/agents/tool-inventory.ts:224` |
| `systemPrompt` | `modules/context-domains/src/host/agents/catalog.ts:66`<br>`modules/context-domains/src/host/agents/context-sources.ts:22`<br>`modules/context-domains/src/host/agents/tool-inventory.ts:221`<br>`modules/context-domains/src/host/worktree-dev/bridge.ts:268`<br>`modules/shell/src/host/design-agent.ts:158` |
| `tools` | `modules/context-domains/src/host/agents/bindings.ts:46`<br>`modules/context-domains/src/host/agents/catalog.ts:65`<br>`modules/context-domains/src/host/agents/native.ts:81`<br>`modules/context-domains/src/host/agents/tool.ts:28`<br>`modules/shell/src/host/gitnexus.ts:15` |
| `workingDirectory` | `modules/context-domains/src/host/agents/catalog.ts:230`<br>`modules/context-domains/src/host/agents/inspect.ts:134`<br>`modules/context-domains/src/host/agents/tool-inventory.ts:221`<br>`modules/context-domains/src/host/preset-hide.ts:221`<br>`modules/context-domains/src/host/worktree-dev/bridge.ts:280` |
| `workspaceRegistry` | `modules/archify/src/host/workspace-projects.ts:11`<br>`modules/archify/src/host/workspace.ts:34`<br>`modules/context-domains/src/host/agents/access.ts:47`<br>`modules/context-domains/src/host/agents/catalog.ts:149`<br>`modules/context-domains/src/host/agents/save.ts:48`<br>`modules/context-domains/src/host/agents/workspace-presets.ts:76` |

## inject（`ctx.inject([...])` 与插件 `inject` 声明）

共 16 个名字、28 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `agentPresets` | `modules/context-domains/src/host/agents/service.ts:158` |
| `connection` | `modules/credentials/src/host/lib/http.ts:326`<br>`modules/distribution/src/host/http.ts:126`<br>`modules/memory/src/host/index.ts:89` |
| `credentials` | `modules/memory/src/host/index.ts:173` |
| `harness` | `libs/kernel/src/self-check.ts:283` |
| `layout` | `packages/dsh-harness/src/client/entry/architecture-tab.tsx:22` |
| `mcpManager` | `modules/shell/src/host/gitnexus-mcp.ts:37` |
| `pluginManager` | `modules/distribution/src/host/index.ts:46` |
| `sidebarRightTabs` | `packages/dsh-harness/src/client/entry/architecture-tab.tsx:22` |
| `skills` | `modules/memory/src/host/skills.ts:268`<br>`modules/shell/src/host/gitnexus-skills.ts:66` |
| `slots` | `packages/dsh-harness/src/client/entry/architecture-tab.tsx:22` |
| `systemPrompt` | `modules/memory/src/host/harness.ts:16` |
| `theme` | `modules/shell/src/client/theme/state.ts:374` |
| `tools` | `modules/distribution/src/host/index.ts:91`<br>`modules/memory/src/host/harness.ts:15`<br>`packages/dsh-harness/src/index.ts:138` |
| `uiWorkspace` | `modules/context-domains/src/client/install.ts:43` |
| `webServer` | `modules/archify/src/host/index.ts:39`<br>`modules/archify/src/host/index.ts:109`<br>`modules/context-domains/src/host/index.ts:29`<br>`modules/memory/src/host/index.ts:34`<br>`modules/memory/src/host/index.ts:89`<br>`modules/shell/src/host/index.ts:35`<br>`modules/shell/src/host/leftpanel.ts:17`<br>`packages/dsh-harness/src/index.ts:36` |
| `workspaces` | `modules/context-domains/src/client/install.ts:49` |

## event（`ctx.on('…')` / 注入子 ctx 的 `.on('…')`）

共 16 个名字、28 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `agent-preset/selected` | `modules/context-domains/src/host/agents/service.ts:178` |
| `agent/created` | `modules/context-domains/src/host/agents/service.ts:167`<br>`modules/context-domains/src/host/projects.ts:37`<br>`modules/context-domains/src/host/runtime.ts:41`<br>`modules/memory/src/host/hooks.ts:141` |
| `agent/disposed` | `modules/context-domains/src/host/agents/service.ts:171`<br>`modules/context-domains/src/host/projects.ts:38`<br>`modules/context-domains/src/host/runtime.ts:45`<br>`modules/memory/src/host/hooks.ts:161` |
| `agent/pre-step` | `libs/kernel/src/context-limits.ts:102`<br>`modules/context-domains/src/host/agents/service.ts:200`<br>`modules/memory/src/host/hooks.ts:171` |
| `agent/turn-stopping` | `modules/memory/src/host/hooks.ts:272` |
| `credentials/reference-updated` | `modules/memory/src/host/index.ts:177` |
| `loader/volatile-update` | `modules/credentials/src/host/index.ts:77` |
| `session/event` | `modules/context-domains/src/host/agents/bindings.ts:76`<br>`modules/context-domains/src/host/worktree-dev/bridge.ts:242`<br>`modules/memory/src/host/hooks.ts:148` |
| `subagent/provider-added` | `modules/context-domains/src/host/agents/service.ts:189` |
| `subagent/provider-removed` | `modules/context-domains/src/host/agents/service.ts:190` |
| `system-prompt/assemble` | `libs/kernel/src/context-limits.ts:105`<br>`modules/context-domains/src/host/agents/bindings.ts:67`<br>`modules/context-domains/src/host/agents/service.ts:195` |
| `theme/change` | `modules/shell/src/client/theme/state.ts:211` |
| `tools/change` | `modules/archify/src/host/policy.ts:289` |
| `tools/post-execute` | `modules/memory/src/host/hooks.ts:241` |
| `tools/pre-execute` | `modules/memory/src/host/hooks.ts:207` |
| `worktree/cleanup` | `modules/context-domains/src/host/worktree-dev/bridge.ts:252` |

## slot（`ctx.slots.inject|register|subscribe|entriesOfSlot('…')`）

共 5 个名字、11 处使用：

| 名字 | 出现位置 |
| --- | --- |
| `conversation.session.header.utilities` | `modules/context-domains/src/client/install.ts:73`<br>`modules/context-domains/src/client/install.ts:75`<br>`modules/shell/src/client/notifications/install.tsx:94`（via `header`）<br>`modules/shell/src/client/notifications/install.tsx:95`（via `header`） |
| `main` | `modules/shell/src/client/cockpit/install.ts:141`<br>`modules/shell/src/client/cockpit/install.ts:144` |
| `shell.overlay` | `modules/shell/src/client/notifications/install.tsx:96`<br>`modules/shell/src/client/notifications/install.tsx:97` |
| `sidebar.panellist` | `modules/shell/src/client/cockpit/install.ts:124`<br>`modules/shell/src/client/cockpit/install.ts:127` |
| `sidebar.right.pane.tab` | `packages/dsh-harness/src/client/entry/architecture-tab.tsx:35`（via `slot`） |

## page（注册到 `cockpit.page` 的 key）

（无）

## DSH 包版本钉（`libs/dsh-api/package.json` 的 `devDependencies`）

| 包 | 版本 |
| --- | --- |
| `@deepseek-ai/cordis` | `4.3.0` |
| `@deepseek-ai/dsh-api-remotes` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-attachment` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-locale` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-store` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-dockkit` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-layout` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-plugin-manager` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-primitives` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-settings` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-sidebar` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-slots` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-client-ui-theme` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-credentials` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-home-paths` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-launch-environment` | `0.4.0-rc.1` |
| `@deepseek-ai/dsh-tools` | `0.4.0-rc.1` |
| `@deepseek-ai/schemastery` | `3.21.0` |

`@deepseek-ai/dsh-invariants` 未钉：registry 上没有 `0.4.0-rc.1`（最高 `0.2.0-rc.2`），DSH 0.4.0-rc.1 的依赖闭包里也没有它；证据见 `docs/plan/worklog/k3/BLOCKED.md`。
`@deepseek-ai/dsh-attachment` 是 `dsh-llm` 的 `.d.ts` 间接 import 的包；根 `node_modules` 里 它没被声明成 dependency，所以这里直接钉 `0.4.0-rc.1` 让类型解析不靠 hoist 兜底（M4 移出 mobile 后根里已没有旧线，但显式钉住的理由不变）。
