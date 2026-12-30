# SO1 · 会话观测页（Preset 重构的第一步）

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/session-observe`，分支 `feat/session-observe`（基于 `main` @ `4e926e4`）。
只在这棵工作树里改。主检出 `/home/xirizhi/Projects/dsh-plugins` 有别的会话在跑，不要碰；不要动用户的 `~/.dsh`、
13080 的 DSH 和 3080 的 `dsh-dev` 容器。不提交、不推送，改动留在工作区。

## 为什么做

用户要重构插件里 Preset 的全部功能。重构前要先看清一个会话里模型实际收到了什么，所以先做一个只读的观测页。
它和 DSH 自带的「轨迹」页（`@deepseek-ai/dsh-client-ui-trajectory`，逐事件的流水账与耗时）的区别：这页不列事件流水，
只把一个会话**当前生效**的五样东西摆出来：

1. 系统提示词
2. 自动注入提示词
3. 工具列表
4. MCP 列表
5. Skill 列表

目前只做这五项。不做编辑、不做对比、不做 Preset 配置、不做事件时间线。页面名叫「会话观测」，文案里不要出现「检查器」。

## 先读

- 根 `AGENTS.md`、`modules/context-domains/AGENTS.md` 与 `README.md`（硬约束、冻结面、测试方式）。
- `dsh-design` skill（页面必须走设计系统）与 `libs/ui-react/src/contracts.json`、`libs/ui-react/README.md`。
- `modules/context-domains/src/host/agents/prompt-injections.ts` 与 `src/client/agents/PromptInjections.tsx`：
  已有的同类读取与展示，事件形状可以对照；本任务**不改它们**。
- `modules/context-domains/src/host/http/{router,agents,types}.ts`：路由表、所有者校验、响应信封。
- `modules/context-domains/test/{_client-harness,_http-harness}.mjs`、`prompt-injections.test.mjs`、`agents-client.test.mjs`：测试写法。

## 页面

- 驾驶舱新增一个顶层标签：`module.json` 的 `pages` 加一条
  `{ key: "session-observe", label: "会话观测", order: 38, component: "src/client/observe/SessionObservePage.tsx", export: "SessionObservePage" }`。
- 页面根：`className` 含 `dsh-ds` 与本页根类，带 `data-harness-page="context-domains:session-observe"`。
- 会话用**下拉选择**。顶部一行：`Field` + `Select`（会话）、一个 `Input` 用来按标题/ID/目录过滤下拉选项、`Button` 刷新。
  `Combobox` 在契约里还是 planned，不要自造可搜索下拉。默认选中列表第一项（最近活动的会话）；不新增浏览器存储键。
- 选项文字：`主会话|子会话 · 标题（没有标题用 ID 尾 12 位）· 运行中（仅运行时）`。
- 选中后在下拉下方显示一行会话信息：Preset、模型（provider/model）、工作目录、会话 ID（可复制）、最后事件时间、
  「运行中 / 未加载」徽标。
- 主体是左右两栏：左边五个分区的目录（每项带数量），右边是当前分区的内容。五个分区常驻、只切显隐。
  容器窄时左栏折到上方。

### 设计库取材（已选定，照这个做）

| 用途 | 设计库条目 | 落地组件 |
| --- | --- | --- |
| 左目录 + 右内容 | `dmw7j5j95dnkx` 侧边栏导航、`toggle3b-vertical-tabs` 竖排侧页签 | `ListDetail`（`sidebar` 放目录）；目录项先看 `Tabs` 有没有竖排用法，或对照 `modules/shell` 设计系统页「组件与规范」的左目录怎么做的，沿用同一种 |
| 条目列表，点开看正文 | `data3b-row-expand` 行内展开详情 | `Collapsible`（标题行放名称、来源、字节数、状态 `Badge`） |
| 提示词正文 | `dmwaabb82jt5p` 代码块（标题栏 + 一键复制） | 等宽 `pre` + 复制按钮；可复用 `agents/AgentEvidence.tsx` 的 `CopyText` 与 `cdx-agent-pre` 的做法 |
| 工具列表过滤 | `dmw7wf9jl81cs` 可搜索下拉的过滤输入 | `Input` + 列表 |
| 空态、读取失败、未读全 | — | `EmptyState`、`StatusAlert`、`Loading`/`Skeleton` |

设计库提示词里的像素、颜色、动效数值只作参考，不照抄：颜色用角色变量，尺寸用 `--fs-*`/`--r-*`/`--sp-*`/`--ctl-*`。
需要看某条的提示词用 agent 工具 `design_library`（`get`）。缺组件时停下来在回报里说明，不要在业务代码里自造控件，
也不要改 `libs/ui`、`libs/ui-react`。

### 各分区内容

- **系统提示词**：按段落顺序列出，每段一行：段落名、推定来源、顺序号、字节数、状态（生效 / 空文本 / 已退役）。展开看正文、可复制。
  分区顶部显示段数与总字节数，以及「复制全部」（按顺序拼接生效段落）。
- **自动注入提示词**：会话里所有 `source.kind` 不是 `user` 的 `user/message`。按 kind 分组（带 `sections` 的再按段名分），
  每组一行：中文名 + 原始 kind、来源插件、累计次数、最近一次时间。展开看最近一次正文，更早的最多再给 19 条（折叠）。
  分两类排：上下文注入（`skill-catalog`、`time-context`、`runtime-context`、`agent-instructions`、`skill-invocation`、`horon`、`compact-checkpoint`）
  与运行通知（`agent-message`、`subagent-settled`、`tool-jobs`、`model-selection`）。表里没有的 kind 归「未分类」照样显示原始 kind，不要丢。
- **工具列表**：最近一次请求头里声明给模型的工具。顶部显示数量、请求头是第几次（共几次）、原因（`initial`/`resume`/`series`/`change`）、时间。
  `Input` 按名称/描述过滤。每个工具一行：名称、类别徽标（MCP 工具显示服务器名）、描述首行。展开看完整描述与参数 JSON Schema（可复制）。
- **MCP 列表**：按服务器分组。每个服务器：名称、此会话声明的工具数与工具名、对应的系统提示词段落（`mcp:<server>` 的正文，可展开）。
  宿主 `mcpManager` 可读时附上当前连接状态与工具数，并写明这是「宿主当前状态」，不是会话记录；不可读时显示降级提示。
  `mcp-resource-servers` 段落里列出的资源服务器名也显示出来。
- **Skill 列表**：最近一条技能目录消息里的条目（名称 + 描述），可过滤。顶部显示数量、是否标了 `incomplete`、发布时间。
  会话里被显式调用过的技能（`skill-invocation`）在对应行标「已调用 n 次」。

所有分区在没有数据时用 `EmptyState` 说清原因（例如「此会话还没有发出过模型请求」），不要留白。

## 数据从哪来（都是已提交的会话事件，不调用 `systemPrompt.assemble`）

以下形状是从本机真实会话日志（DSH 0.3.0-rc.1，`~/.dsh/sessions/*/*/session.v4.jsonl.zstd`）和 0.4.0-rc.1 容器的日志里核对过的，
两个版本一致。实现前自己再用 `zstd -dc <文件> | head` 核一遍，以日志为准。

- 首行 `session` 头：`id`、`createdAt`、`cwd`、`agentPreset`、`delegationDepth`、`isSeeded`，子会话另有 `parentSession`、`origin: "subagent"`。
- `system/message`：`data.message.content[]` 是 text 块；`data.message.source = { kind: "system-prompt", reset?: true, sections: [{ name, order, state: "active"|"retired", contentIndex }] }`。
  折叠规则：`reset: true` 先清空再写入；同名段落后写覆盖先写；正文取 `content[contentIndex].text`。
  一个长会话里会有多条（压缩后带 `reset` 重发，也有只带一段的增量）。
  实测段落名：`tool:*`、`mcp:<server>`、`mcp-resource-servers`、`team:policy`、`horon:memory-policy`、`harness:source`、
  `app:web-surface`、`ui:deliverable-file-references`、`context:file-reference`、`deployment:persona-prefix`。
- `user/message`：`data = { role, content[], source: { kind, form, ... } }`（少数形状包在 `data.message` 里，两种都认）。
  40 个近期会话里实测到的 kind 与次数：`agent-message` 228、`time-context` 219、`horon` 123、`user` 85、`subagent-settled` 70、
  `agent-instructions` 68、`runtime-context` 52、`skill-catalog` 51、`tool-jobs` 17、`compact-checkpoint` 10、`skill-invocation` 2、`model-selection` 1。
  `runtime-context`、`time-context` 的 `source.sections` 是 `[{ name, text }]`。
- `skill-catalog`：`source = { kind, form: "catalog", update?: true, incomplete?: true, entries: [{ name, description }] }`，后一条替换前一条。
  条目直接读 `entries`，不要去解析正文里的 `<available_skills>`。
- `skill-invocation`：`source = { kind, name, form: "instructions" }`。
- `request/header`：`data = { reason, header: { config: { provider, model, maxTokens }, tools: [{ name, description, parameters }] } }`。
  一个会话可能有十几条，取最后一条。
- `request/context`：`{ provider, model, contextWindow }`，取最后一条当模型信息。
- MCP 工具名是 `mcp__<server>__<tool>`，服务器名里 `[a-zA-Z0-9_-]` 以外的字符被换成 `_`。`mcpManager.list()` 可读时用它的名字反查；
  不可读时按前缀后的第一个 `__` 切，并在结果里标「按名称推定」。

### 宿主读取路径

- 读一个会话的事件：优先 `sessionQuery.readSession(sessionId)`（返回 `{ session, inheritedEventCount, events }`，运行中和已落盘的都能读，
  0.3 与 0.4 都有）；没有这个服务时退到 `agents.get(id).session.readEvents()`。
  注意 `Session.readEvents` 在 0.3 同步返回数组、0.4 返回 Promise，一律 `await` 后再判 `Array.isArray`。
- 折叠时包含分叉继承的前缀事件（模型上下文里有它们），响应里带上 `inheritedEventCount`。
  本机能找到 `isSeeded: true` 的会话就拿它验证一下，把结果写进回报；找不到就写明没验证。
- 会话清单：先试宿主 `sessionController.list({}, signal)`（`items[]` 带 `sessionId`、`updatedAt`、`running`、`blank`、`parentSessionId`、
  `cwd`、`projections.values.title`）。它是 Remote 方法，进程内调用能不能过 `remoteAccess` 要实测；不行就用
  `sessionQuery.listSessions()`（只有头）+ 对截断后的那一批调 `readTitleSnapshots`；再不行退到 `agents.list()`（只有运行中的）。
  用了哪条路径、是否降级，写进响应并在页面上显示。
- 清单规则：按最近活动倒序，最多 300 条，超出时响应带 `truncated: true` 与总数，页面显示「只列出最近 300 条」。
  没有任何轮次的空白会话不列，除非它正在运行。
- 单条正文上限 256 KiB，超出截断并标 `truncated`；页面要说明「模型收到的原文更长」。

### 接口

新增两条只读路由，仅宿主所有者可访问（复用 `agents/access.ts` 的 `isAgentOwner`，非所有者 403）：

- `GET /context-domains/api/observe/sessions`
- `GET /context-domains/api/observe/session?sessionId=<id>`（ID 校验沿用 `/^[a-zA-Z0-9._-]{1,160}$/`；格式不对 400，找不到 404）

响应沿用模块现有信封（`ok()` / `fail()`）。任何一部分读不出来（服务缺失、事件不可读、版本不认识的形状）都返回能读到的部分，
并在对应分区带 `complete: false` 与原因，页面用 `StatusAlert` 说出来。这是模块硬约束第 4 条。

## 代码落点

本任务是 Preset 重构的起点，新代码自成一块，不要长进将被重构的 `agents/` 里：

- `modules/context-domains/src/shared/observe/types.ts`：响应形状。
- `modules/context-domains/src/host/observe/`：读取与折叠（纯函数和取服务分开，纯函数可单测）。
  只允许从 `agents/` 引 `access.ts` 的 `isAgentOwner` 和 `native.ts` 的服务取用函数。
- `modules/context-domains/src/host/http/observe.ts`：两条路由，在 `router.ts` 的 `handlers` 里并入。
- `modules/context-domains/src/client/observe/`：页面与样式。请求走 `agents/api.ts` 的 `contextRequest`（入口发布的 kit），
  页面块之间不能互相 import 值（见 `kit/index.ts` 顶部说明），不要改入口块的 `require` 面。
- 单文件 ≤ 400 行。不新增运行时依赖。不改现有路由、页面与数据文件的行为。

## 登记（新增页面与路由要同步的地方）

1. `module.json` → `pnpm -s nx run dsh-harness:manifest:write`（不要手改生成物）。
2. `packages/dsh-harness/tests/pages/page-catalog.mjs` 加一条；`matrix-targets.mjs` 的 `PAGE_ELEMENT_REQUIREMENTS` 登记本页的代表元素。
3. `node tools/design/visual/targets.mjs --write`；`node tools/design/system/inventory.mjs --write-usage modules/shell/src/client/generated/usage.ts --write-catalog modules/shell/src/client/generated/catalog.ts`。
4. `tools/contract-guard/identifiers.json` 登记页面 key `session-observe` 与两条路由，按现有条目的写法；
   `docs/contracts/external-identifiers.md` 若是生成物就重新生成。
5. `packages/dsh-harness/tests/pages/baseline.json`：顶层标签从 7 个变 8 个，要用 `K13_UPDATE_BASELINE=1` 实测重录
   （读 `packages/dsh-harness/tests/pages/README.md`）。K13 自起 13187 端口、约 6 分钟；别的工作树可能也在跑，
   先 `ss -ltn | grep 13187` 确认空闲，占用就等。
6. 文档：`modules/context-domains/README.md`、`modules/context-domains/AGENTS.md` 冻结面表、根 `AGENTS.md` 里 context-domains 的页面 key 一句、
   项目知识 `docs/horon/plugins/context-domains.md`（先加载 `horon-project` skill 看写入规范；每条结论带 `file:line`）。

## 测试与验证

- 宿主单测（新文件，`node --test`，不起 DSH）：折叠规则（`reset` 清空、同名覆盖、`retired`、空文本）、注入分组与累计次数、
  未知 kind 不丢、取最后一条请求头、MCP 分组与「按名称推定」、技能目录替换与 `incomplete`、调用次数、0.4 的 Promise 形状、
  服务缺失时的降级、256 KiB 截断、清单的 300 条截断与空白会话过滤；路由的 403 / 400 / 404。
- 浏览器单测（`_client-harness.mjs` 跑真实构建产物）：页面挂载、下拉切会话会发新请求、过滤输入生效、五个分区切换、
  空态、读取失败与未读全的提示。
- 反向验证：把一条折叠规则或一个路由判断改坏，确认对应测试变红，再改回。把过程写进回报。
- 命令（全部要过，贴出最后几行输出）：

```bash
pnpm -s nx run mod-context-domains:verify
pnpm -s nx run dsh-harness:build
pnpm -s run lint:design && node tools/design/cli.mjs baseline --check
node tools/design/cli.mjs entries --check
node tools/harness-manifest/pages-check.mjs
pnpm -s nx run contract-guard:verify
pnpm -s run lint:boundaries
pnpm run verify
```

- 真实页面验证（隔离 DSH，端口 **13398**，目录 `/home/xirizhi/work/tmp/2026-12-29/session-observe/iso-dev/`）：
  1. `pnpm -s release:pack` 打 tarball。`modules/memory/horon-src` 缺失时先 `node tools/harness-manifest/assemble-horon.mjs`；
     它要求源仓库 HEAD 等于 `modules/memory/horon.lock.json` 的 commit（`99ae275e`），用
     `git -C /home/xirizhi/work/upstream/horon worktree add --detach <临时目录> 99ae275e37b17977368e70a02809823c1fa4ca0e` 取一份再 `--repo` 指过去，
     用完 `git worktree remove`。不要 checkout 用户那棵树。
  2. `HOME=<iso>/home DSH_HOME=<iso>/data dsh plugin --profile vis add <tgz>`；然后手改 profile 的 `package.json`，
     把 `@deepseek-ai/dsh-web-app` 补进 `dsh.profile.bundles`（否则 `waiting for service: webServer`）。
  3. 隔离环境没有模型凭证，新会话不会有提示词事件。把本机 2–3 个真实会话目录**复制**（不是移动、不是软链）进隔离的会话目录，
     让页面有真实数据：挑一个长的主会话（有多次请求头和压缩重发）和一个子会话。隔离 profile 的会话根在哪以实际为准。
  4. `HOME=… DSH_HOME=… dsh --profile vis --host 127.0.0.1 --port 13398 --no-open`，token 链接在日志里。
  5. Playwright（仓库自带，`/usr/bin/google-chrome-stable --no-sandbox`）：关掉两层开屏弹窗 → 展开左侧「集合」→
     `page.evaluate(() => document.querySelector('button.lp-fly-item[data-id="cockpit"]').click())` → 点「会话观测」标签。
     参考 `packages/dsh-harness/tests/pages/pages.spec.mjs` 的 `openCockpit()`。接口要在页面上下文里 `page.evaluate(fetch)` 验（带 token 的 curl 是 401）。
  6. 截图存到 `/home/xirizhi/work/tmp/2026-12-29/session-observe/shots/`：五个分区各一张（有真实数据）、切换会话后一张、
     空态一张、窄宽度（约 720px）一张、深色一张（`document.body.dataset.dsDarkTheme = ''`）、stone/mist/paper 各一张
     （`localStorage['dsh-design-system:design']` 改值后刷新）。**自己用 `read_image` 看每一张**，确认没有溢出、重叠、空白分区、
     硬编码色块，控制台 0 error。
  7. 结束时先 `pgrep` 拿 pid 再 `kill <pid>`（不要按进程名片段杀）。

## 回报格式

最后一条消息按这个顺序写，写事实不写评价：

1. 改了哪些文件（新增 / 修改分开）。
2. 每条验证命令的结果（通过 / 失败 + 关键输出）。
3. 真实页面验证：会话清单走了哪条读取路径、截图路径清单、你在每张图里看到了什么。
4. 反向验证做了什么、哪条测试变红。
5. 没做到或没验证的事项，以及原因。
6. 实现时发现的与本任务书不符的事实（事件形状、服务行为）。
