# Preset 页：工具来源识别与自定义 Preset 勾选第三方工具

状态：方案第 2 版。第 4 节（适配 0.4.0-rc.1）已完成并在容器里实测，第 5 节未实现。2026-12-28 记录。
目标宿主：DSH `0.4.0-rc.1`（dsh-dev 容器已升级）。第 1 版草案留在
`/home/xirizhi/work/tmp/2026-12-28/preset-tool-research/preset-tool-inventory.draft-v1.md`（临时目录）。

## 1. 问题

会话 `session-d2a41e3c-5d6f-4f9a-83f5-41aa30d9b1ea`（宿主机，`standard` Preset）实际发给模型 102 个工具，
其中 niuma-broker 的 `career_broker_*` 13 个、`mcp__*` 39 个（gitnexus 17、open-design 22）。
驾驶舱 Preset 页的「插件」里只有 36 项，看不到 niuma-broker 和 open-design。

原因：

- 「插件」页列的是 Preset 自己声明的插件行。niuma-broker 和 open-design 在 Profile 宿主层装载，工具进全局层，由 Preset 继承。
- 原生插件工具认不出来源：`tool-inventory.ts` 的 `observedSource` 靠固定名单匹配，其余标「来源未确认」。
- MCP 服务器认不出来：来源靠 `mcpManager.list()`，它只列 `mcpManager` 自己的 `servers` 配置和 `register()` 进来的条目。
  宿主机的 open-design、gitnexus、rea 都是直接写在补丁里的 `@deepseek-ai/dsh-mcp-client` 行（rea 在 `~/.dsh/cordis.patch.yml`），不在其中。

## 2. 目标

1. 知道当前 DSH 装了哪些插件。
2. 插件装上后能知道它注册了哪些工具。
3. 区分 DSH 自带工具、插件工具、MCP 工具。
4. 看得出哪些插件影响模型。
5. 自定义 Preset 能按单个工具、单个技能决定是否提供给模型。

## 3. 范围

| 项 | 决定 |
| --- | --- |
| 目标宿主 | 只按 `0.4.0-rc.1` 设计。`0.3.0-rc.1` 上保持现有 `scoped-restrict` 行为，不为它加第三方工具勾选 |
| DSH 自带 Preset、外部插件带的 Preset | 只展示，不限制 |
| 自定义 Preset | 限制只做在这里（现有的工具允许名单和技能挑选） |
| 会话级禁用开关 | 不做。想改就出 Preset 新版本 |
| 插件启停（整个 Profile） | 沿用现状 |
| 别人的插件 | 不改代码，只读它们的注册结果和配置 |

## 4. 前置：让 dsh-harness 在 0.4.0-rc.1 上可用（已完成）

0.4.0 按 `engines.dsh` 拒绝不兼容的插件，`packages/dsh-harness/package.json` 的范围改成了 `^0.3.0-rc.1 || 0.4.0-rc.1`。
升级后 Preset 功能一度关闭（`toolPolicy: "unavailable"`），下面的改动做完后恢复。改动未提交。

| 改了什么 | 位置 |
| --- | --- |
| 已审核宿主改成集合，`0.4.0-rc.1` 走 `native-allow`；内置 Preset 能否作子会话共用这份定义 | `modules/context-domains/src/host/agents/catalog.ts`、`service.ts` |
| 工作区目录按宿主提供的接口读取（0.4 用 `environments.mainDirectory`，旧宿主用 `status()` / `path`） | 新文件 `agents/workspace-dir.ts`，`access.ts`、`catalog.ts` 改用它 |
| Archify 找已登记工作区改用 `resolveByPath`，其次 `environments.mainDirectory`，最后 `path` | `modules/archify/src/host/workspace.ts` |
| 压缩预算换算拆成纯函数，按两套公式分别算；套别先看引擎配置的字段，再看包版本 | 新文件 `compaction-policy.ts`，`compaction.ts` |
| 兼容检查默认目标加入 `0.4.0-rc.1`，新增 `Workspace.path` / `status()` 的无保护访问规则 | `tools/check-dsh-compat.mjs`、`tools/rules/dsh-compat/` |
| 类型包升到 `0.4.0-rc.1`（cordis 4.3.0、schemastery 3.21.0） | `libs/dsh-api/package.json`、`libs/ui-react/package.json`、`pnpm-lock.yaml` |

验证：

- 仓库根 `pnpm run verify` 退出码 0；`pnpm -s run check:dsh-compat` 接受 0.3.0-rc.1、rc.3、rc.4、0.4.0-rc.1。
- 压缩换算用三个版本的真实 `compaction-basic` 对照：108 组（窗口、输出预留、预算）组合，阈值无不一致，无抛错。
  旧写法在 0.4.0-rc.1 上 18 组里有 9 组抛 `TargetPressureConfigError`。
- dsh-dev 容器（0.4.0-rc.1）：`toolPolicy: native-allow`；保存、预览、启用一个三工具的 Preset，按工作区启动会话，发一条消息，
  模型收到的工具是 `glob, grep, preset_subagent, read, skill`；压缩读数 `scheme: modern`、阈值 500000 等于预算。

没验证的：

- `chat` 在 0.4.0-rc.1 上是否真的不能作子会话。代码沿用了 0.3.0-rc.4 的结论。
- 改动后的代码没有在 0.3.0-rc.1 实例上跑过，只有单元测试覆盖旧宿主的接口形状。
- 压缩在真实会话里触发一次的全过程。

### 4.1 空会话会被首页改回默认 Preset，但首轮之前可以选回来

在 Preset 页「新建会话 → 创建空会话」后，如果发首条消息前重新加载了 DSH 首页，这个空白会话的 Preset 会变成 `standard`。
2026-12-28 实测复现三次，行为如下：

- 首页加载时复用工作区里最新的空白会话，发 `session/create`，只带 `workspaceId` 和 `sessionId`，不带 `agentPreset`。
- 这是宿主的设计：复用空白会话时，省略的 Preset 用配置的默认值，并替换会话记录的 Preset。日志多一条 `agent-preset/selected: {"agentPreset":"standard"}`。
- 首轮开始之前，会话的 Preset 还能改。首页 Preset 芯片（显示「标准模式」的下拉）的选项里列出可选的 Preset，包括自定义的
  `hc-<id>-v<版本>`。选回自定义 Preset 走 `agentPresets/select`（`agentId` + `agentPreset`），返回 `ok: true` 和新 Preset 名。
- 实测：把被改成 `standard` 的空会话重新选为 `hc-switch-check-v1` 后再发一条消息，模型收到的工具是 `glob, grep, preset_subagent, read, skill`，与 Preset 的允许名单一致。
- 首轮开始后 Preset 锁定：再调 `agentPresets/select` 返回 `agent-preset/locked`（「This session has already started」）。

这不是必须修的功能缺陷：界面会显示当前 Preset（芯片名称），首轮之前也能选回去。风险只在于用户没注意芯片已经变成「标准模式」就发了首条消息，之后这个会话就固定在默认 Preset 上。
2026-12-28 用户选定方案 A：由 4.2 的「工作区默认 Preset」按工作区显式配置并在首轮前自动切回；未配置默认的工作区保持全局默认（`standard`），仍按上面手动选回。

### 4.2 工作区默认 Preset（2026-12-28 定，方案 A，已实现并实测）

宿主没有「工作区默认 Preset」的位置：`Workspace` 实体没有预设字段（`dsh-workspace/src/types.ts:180-212`），
默认 Preset 是全局一个值（`agentPresets` 的 `default` / 设置里的 `selectedDefault`）。所以由本模块按工作区显式配置：

- **存储**：`$DSH_HOME/context-domains/state.json` 新增 `workspacePresets: Record<workspaceId, presetId>`（存宿主注册的 Preset id，如 `standard`、`hc-<id>-v<版本>`），状态文件版本 7 升 8（旧文档照常读入，高于 8 只读）。
- **配置入口**：环境管理新增「工作区 Preset」分组（在「上下文注入」与「压缩预算」之间），列出宿主工作区与各自的默认 Preset；下拉选项是 DSH 内置/插件 Preset 和自定义 Preset 的当前启用版本（已归档或未启用的版本不列出）；不设置即沿用全局默认。宿主工作区或 Preset 服务不可读时页面显示降级原因。
- **接口**：`GET /context-domains/api/agents/workspaces`（`available`、`reason?`、`workspaces[{workspaceId,title,directory?}]`、`defaults`、`presets[{presetId,name,group:'custom'|'system',ready}]`）；`POST /context-domains/api/agents/workspace-preset`（`{ workspaceId, presetId: string|null }`，`null`/空串清除）。错误码：`400 bad-request`、`404 workspace-not-found`、`422 preset-unavailable`、`409 read-only`、`409 state-store-busy`、`503 host-unavailable`，沿用 `/agents/` 的 owner 与同源校验。
- **自动切换**：宿主 `agentPresets.select(agent, presetId)` 在首轮开始前可用（首轮后返回 `agent-preset/locked`，见 4.1）。模块在 `agent/created` 与 `agent-preset/selected` 事件里判断：
  - 会话在某个工作区（`header.cwd` 与工作区主目录比较；cwd 对不上时才用 `workspace.sessionIds` 兜底），且该工作区配置了默认 Preset；
  - 会话是首轮未开始的普通顶层会话（跳过子会话、侧会话、已开始会话；用 `agents.turnBoundaryOf` 判定，缺失时退回 `session.ownEvents()` 无 `turn/start`）；
  - `agent/created`：只有会话头的 Preset 等于全局默认（或没有记录）时才切；明确指定了非默认 Preset 的会话（例如从 Preset 页启动）不覆盖；
  - `agent-preset/selected`：只有新选值等于全局默认时才纠正。首页每次复用空白会话都会把 Preset 选回全局默认，所以**每次都会纠正**（不是一次性）；用户手动选非全局默认的 Preset 不抢；我们自己的 `select` 发的是工作区默认（不是全局默认），不会递归；
  - 在已设置默认的工作区里，空白会话手动选回全局默认（如标准模式）也会被切回这里的默认；要临时用别的模式，请选其他非默认 Preset 或清除该工作区的默认；
  - `select` 抛错（如 `locked`）只记日志，不阻断；没有配置默认 Preset 的工作区不做任何事，保持全局默认；
  - 重置/重新启用同名 Preset 时，状态里存的是宿主注册 id（`hc-<id>-v<版本>`），版本变更后旧 id 若已不可用则自动切换失败只记日志，页面会显示「当前值不可用」，需要重新选择。
- **代码**：`src/host/agents/workspace-presets.ts`（describe / set / 自动切换 / 事件接线）、`workspace-dir.ts`（工作区清单与主目录）、`store.ts`（v8 字段）、`native.ts`（`resolve(id?)`、`select`）、`service.ts`（创建与事件监听）、`http/agents.ts`（两条路由）；页面 `src/client/WorkspacePresets.tsx`、`EnvironmentInventory.tsx`（新分组标签）、`SkillsPage.tsx`（渲染）。
- **实测（dsh-dev，0.4.0-rc.1，2026-12-28/29）**：
  - 状态 v7 文件在首次写入后变 v8，`workspacePresets` 写入正确；
  - 设工作区默认 `hc-ws-check-v1`（3 个工具的自定义 Preset）后新建空白会话：`/api/session/create` 返回 `agentPreset: standard`，随后会话日志出现 `agent-preset/selected → hc-ws-check-v1`，`agentPresets/composed` 返回 `hc-ws-check-v1`；发消息后 `request/header` 声明的工具为 `glob, grep, preset_subagent, read, skill`（5 个）；
  - 复用已存在的空白会话（首页加载路径）两次：日志依次出现 `standard → hc-ws-check-v1`（修正逻辑生效，刷新不会落回标准模式）；
  - 在环境管理「工作区 Preset」分组里选中/清除均即时保存（`state.json` 的 `workspacePresets` 变 `{}` 或映射）；清除后再新建空白会话保持 `standard`；
  - 页面在宿主服务不可读时显示 `warn` 降级提示（单测覆盖），内置 Preset 显示为「标准模式 / 聊天模式 / PTC 模式 / 极简模式 / 创造模式」。
  - 全量 `pnpm run verify` 通过（13 个项目的 verify 与 lint:design；`mod-context-domains` 测试 247 条；`dsh-api` 接口清单已重新生成）。

## 5. 做法

### 5.1 限制机制：根注册表允许名单，加一层拒绝名单

`@deepseek-ai/dsh-tool-registry-native` 的 `config.allow` 在根注册表按名字过滤。
`compiler.ts:93-95` 已经把名单写进 Preset 行，不用新增机制。在 0.4.0-rc.1 上实测的行为：

- 名单里有当前不存在的名字不报错。工具晚注册（MCP 晚连上、插件热重载）后下一个模型步自动出现，消失后自动不见。
- 直接注册在会话作用域的工具，不在名单里就不提供，也无法调用。
- 所以不需要快照核对，不需要停轮次，也没有「绑定失败」。

发现一个缺口：**被根名单过滤掉的工具，它自带的使用说明段落仍会进系统提示词**。
原因是段落按 `tools.getRegistration` 判断是否渲染，而根名单只过滤 `get` / `getAll`。
同样的工具用 `tools.restrict` 过滤时段落会变空。

处理：在会话作用域再加一条 `tools.restrict({ deny })`，列出当前可见但不在允许名单里的工具名。
`deny` 接受不存在的名字，不会抛错。`bindings.ts:61` 现在已经在这条路径上调用 `restrict({ deny })`，只是名单里只有子 Preset 工具。
监听 `tools/change`，可见工具集变化时重算 `deny`（监听器里不能抛错，否则会让那次工具注册回滚）。

这只是工具列表过滤，不拦截调用，不违反 `modules/context-domains/AGENTS.md` 的「不要再引入工具拦截」。

随之删除或停用的旧逻辑：`enforceSnapshot` 的严格相等核对在 `native-allow` 下本来就不运行，保持不运行。
「运行检查」改为只读报告，见 5.7。

### 5.2 工具来源识别

DSH 到 0.4.0-rc.1 都没有来源接口：工具定义上没有来源字段，`tools/change` 不带参数，`pluginManager.listPlugins()` 不含工具清单。
注册表内部也不保存注册方，事后查不到，只能在注册发生时记录。

做法：包住 `tools` 服务的 `register` 和 `include`。Cordis 把 `this.ctx` 绑成调用方的上下文，
包装函数里 `this.ctx.fiber.entry` 就是发起注册的那一行，能读到行 id、模块名和行配置。记下「工具定义对象 → 行 + 作用域」。
查询时用 `tools.getRegistration(name, scope)` 取当前生效的定义对象再查表。包装函数自身绝不抛错。

在隔离的 0.4.0-rc.1 实例上实测（全局 18 个工具、`standard` 层 44 个、一个新建会话 47 个，
另装了一个模拟第三方插件和一个直连 MCP 行，每种放法重启 3 次，结果一致）：

| 怎么装 | 认不出的工具数 |
| --- | --- |
| 等 `tools` 服务就绪再包（行上 `inject: ['tools']` 或 `ctx.inject(['tools'])`，放最前或最后都一样） | 7 |
| 不等服务，监听 `internal/service`，`tools` 一出现就同步包住实例 | 0 |
| 模块加载时改 `ToolsService.prototype` | 0 |

采用第二种，它只改实例方法。前提是这一行不声明 `inject: ['tools']`，并且早于 `tools` 服务出现就开始监听。
实测用的是启动补丁最前面的一行。**`dsh-harness` 包里的行能不能早到这个程度还没测**，实现时先测；
赶不上时，启动那一刻已存在的工具标「在来源记录启用前已注册」。

认不出或认不准的情况：

| 情况 | 实测到的工具 | 处理 |
| --- | --- | --- |
| 记录启用前已注册。用「等服务就绪」的装法时稳定出现 7 个 | `plugin_updater`、`list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource`，和模拟第三方插件的 3 个 | 用上面的装法避免。仍漏掉的标明原因，可勾选 |
| 代注册：插件在会话自己的上下文上注册工具，记录指向创建会话作用域的 `@deepseek-ai/dsh-agent-loop` | 模拟第三方的 `prov_d_agent`；我们自己的 `preset_subagent` 也是这样注册的（`children.ts:164`） | 注册在会话作用域的工具一律标「会话内注册，注册方未确认」，不显示成 DSH 自带。自己的工具按固定名单认 |
| 整表引入：通过 `tools.include` 进来的工具不逐个经过 `register` | `team_task_create/get/list/update`、`web_fetch` | 能按「名字 + 引入方」认出行。同名被多个作用域引入时要带作用域匹配 |
| 同名遮蔽 | 全局与 Preset 层各有一个 `bash` | 按定义对象查表能认对。按名字建表会错 |

「注册方的 fiber 没有 entry」在这个实例里没有出现（509 个 fiber 里 3 个没有 entry，都不注册工具），代码保留这个分支。

MCP 服务器重连失败后工具会注销，记录表里的旧条目要在查询时以当前注册为准，不能只看记录表。

不用调用栈做主路径：Node 默认只保留 10 帧，插件帧不在栈内。代注册的真正注册方理论上能从栈里看出，这一点只在 0.3 的独立脚本里验证过。

固定名单（`nativeSources`、`harnessSources`）保留作兜底。它漏了 `harness_diagnostics`，也不含任何第三方工具。

风险：依赖 Cordis 的内部约定（`this.ctx` 绑定、`fiber.entry`、`internal/service` 事件）。启动时自检，
不过就退回固定名单，并在页面显示「来源识别不可用」。

包住注册入口是在注册时旁路记录，不改变注册结果，也不碰工具调用。它是否算 `modules/context-domains/AGENTS.md`
禁止的「工具拦截」，由用户确认。

### 5.3 MCP 归属

实测：直连的 `@deepseek-ai/dsh-mcp-client` 行不在 `mcpManager.list()` 里（返回 0 个），
它的工具由这条 mcp-client 行注册，行配置里能读到 `serverName`。

- 工具归属用 5.2 的注册行，服务器名取行配置的 `serverName`。home 层补丁和 `--patch` 加的行同样覆盖，不用读 YAML。
- 服务器清单取 `mcpManager.list()` 与运行中 mcp-client 行的并集。
- 注册行认不出时才按 `mcp__<serverName>__` 前缀匹配，只在唯一匹配时采用。
- 服务器状态以 `mcpManager` 给出的为准。直连行只知道「已装载」，不标成「已连接」。
  实测关掉重连后杀掉服务器进程，工具仍留在注册表里，调用会失败。

### 5.4 哪些插件影响模型

第 1 版打算用 `fiber.getEffects()` 过滤后只显示命中的插件。调研后改为分档展示、全部可展开：

| 档 | 判据 | 数据来源 |
| --- | --- | --- |
| 提供工具 | 5.2 的记录里有它的工具 | 注册记录 |
| 提供技能 | `skills.list()` 里有它的条目 | 技能服务（已有） |
| 注入提示词或挂步骤钩子 | `getEffects()` 标签里有 `systemPrompt.*`，或 `ctx.on("agent/pre-step")`、`ctx.on("system-prompt/assemble")` 等 | 只能标「可能影响」 |
| 提供其它服务 | 标签里有 `ctx.provide(...)`（如压缩） | 只能标「可能影响」 |
| 未发现 | 以上都没有 | — |

`getEffects()` 的限制：只返回本 fiber 的顶层记录，要用 `ctx.registry.values()` 遍历全部 fiber 再按 `fiber.entry` 归并；
标签里有事件名，没有工具名、段落名、技能名；看不出监听器是只读还是改写。所以它只用于后两档。

不做「已忽略 N 个」。niuma-broker 监听 `session/event` 只是记账，压缩插件只提供服务不注册工具，
按命中折叠会一个误报、一个漏报。

### 5.5 页面

- 工具页：分「DSH 自带 / 插件 / MCP」三组，每个工具标来源行。插件带来的 MCP 服务器同时显示 MCP 服务器名和所属插件。
- 插件页：Preset 自己的插件行之外，加一组「宿主层插件（Preset 继承）」。宿主层清单用现有的 `listPluginInfos()`，
  每行按 5.4 显示档位和证据（如「工具 13 个」）。

### 5.6 自定义 Preset 勾选第三方工具

- 放开审核名单：`reviewed-profile-tools.ts` 现在只有 3 个第一方工具。改为当前可见的插件工具和 MCP 工具都可勾选，
  来源行上标「未审核，副作用由插件决定」一次，不在每个工具上重复。
- 「来源未确认」的工具单独成组列出，可以勾选（2026-12-28 用户决定）。每个工具显示认不出的原因，
  原因分类见 5.2 的表。
- 编辑器支持按来源整组勾选（如「open-design 全部」）。发布时展开成具体工具名存进版本，版本仍然不可变。
  来源之后新增的工具不会自动进入已发布的版本，在运行检查里提示。
- 名单不设上限（2026-12-28 用户决定）：去掉 `shared/agents/validation.ts:203` 的 64 项限制。
  单个工具名的格式校验和去重保留。`agents.json` 与请求体会随名单变大，保存接口若有请求体大小限制要一并核对。
- 工具名字符集 `[a-zA-Z0-9_-]{1,64}` 与 MCP 工具名规则兼容，不用改。

### 5.7 缺失与运行检查

运行检查只报告，不拦截：

| 情况 | 显示 |
| --- | --- |
| 名单里的工具当前不存在 | 逐条列出，并写明原因：插件已停用、MCP 未连接、工具已不存在 |
| 来源新增了名单外的工具 | 列出工具名和来源，提示可出新版本纳入 |
| 会话里出现名单外的动态工具 | 列出工具名和来源。它已被根名单挡住，不影响会话 |

名单里的工具全部不存在时，会话没有可用工具。这种情况在启动前给出警告。

## 6. 验证情况

用独立脚本在 0.4.0-rc.1 的包上验证过（不连实例）：

- 根名单：不存在的名字不报错；晚注册的工具下一步出现；会话作用域里名单外的工具不提供、不可调用；空名单不提供任何工具。
- 根名单过滤后使用说明段落仍在；加 `restrict({ deny })` 后段落变空。
- `tools.restrict({ allow })` 含不存在的名字仍然抛错，所以不用它做允许名单。

在 0.4.0-rc.1 实例上验证过：

- 第 4 节的全部项目，见该节。
- 5.2、5.3 的来源记录与 MCP 归属，见各节。报告与原始输出在
  `/home/xirizhi/work/tmp/2026-12-28/preset-tool-research/provenance-live/`。

工作区默认 Preset（4.2）：在 dsh-dev（0.4.0-rc.1）上实测了「设默认 → 新建空白会话自动切到工作区默认 → 发消息核对工具」「首页复用空白会话反复纠正」「页面选中/清除保存」「清除后保持标准模式」。全量 `pnpm run verify` 通过。未验证：真实多 Profile 并发写 state、宿主工作区服务不可读时的页面降级（仅单测假服务）、已归档 Preset 作为默认值的长期行为。

读源码得出、未运行验证：

- 插件另外用 `systemPrompt.section` 注册的段落（如 MCP 服务器说明）不受工具过滤影响。

实现时还要测：

1. `dsh-harness` 包里的行监听 `internal/service` 能否赶在 `tools` 服务出现之前。
2. MCP 服务器在会话开始后才连上时，`deny` 重算与提示词段落的变化。
3. `tools/change` 上重算 `deny` 是否会循环触发（`restrict` 本身也触发 `tools/change`）。
4. 宿主机那种规模（102 个工具，含 niuma-broker 与三个 MCP 服务器）下的认出率。实测实例只有模拟的第三方插件。

## 7. 已定

- 工具名单不设上限。
- 「来源未确认」的工具列出来，可以勾选，并显示认不出的原因。

## 8. 实施顺序

1. 第 4 节：适配 0.4.0-rc.1，Preset 功能恢复可用。已完成。
   4.1 的空会话问题由 4.2 的工作区默认 Preset 处理（已实现）；未配置工作区默认时仍按全局默认（`standard`）。
2. 5.2、5.3：来源记录与 MCP 归属，工具页分组。
3. 5.1：`deny` 名单与 `tools/change` 重算。
4. 5.6、5.7：放开勾选、整组勾选、运行检查。
5. 5.4、5.5：插件页的宿主层分组与档位。

改动在 `modules/context-domains`（第 4 节另涉及 `modules/archify`、`tools/`、`libs/dsh-api`）。改宿主代码后要重启 dsh。

## 9. 限制

- 插件通过钩子做的注入、裁剪、压缩没有按会话关闭的通用接口，只能禁插件。
- 放行第三方工具与现有审核机制相比是放宽。允许名单只管工具是否提供给模型，不约束工具的参数和副作用。
- 来源记录依赖 Cordis 内部约定，DSH 升级后可能失效。失效时退回固定名单并在页面说明。
- 宿主机仍是 `0.3.0-rc.1`。升级前，宿主机上的 Preset 页保持现状。
- 工作区默认 Preset 只在首轮开始前生效；首轮之后宿主锁定 Preset。在已设默认的工作区里，手动选回全局默认（如标准模式）也会被切回工作区默认（按设计）；要换模式需选其他 Preset 或清除该工作区默认。

## 10. 依据

调研报告与验证脚本在 `/home/xirizhi/work/tmp/2026-12-28/preset-tool-research/`（临时目录，7 天后清理）：
`provenance/`、`mcp/`、`restrict/`、`effects/`、`newer/`、`prior-art/`、`upgrade-impact/` 各有一份 `REPORT.md`。
0.4.0-rc.1 上重跑的脚本与输出在 `/home/xirizhi/work/tmp/2026-12-28/dsh-dev-trial/probes-040/`。
