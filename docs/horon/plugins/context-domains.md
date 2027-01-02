---
paths:
  - modules/context-domains
  - libs/kernel/src/context-limits.ts
---

# 环境调控：技能可见性、Preset 与压缩

## 概要
`modules/context-domains/module.json` 声明环境管理、旧技能名单迁移、Preset 与会话观测四页；会话头技能弹窗插槽在 `src/client/install.ts:70-81` 注册。接口前缀 `/context-domains/api`。以下源码相对 `modules/context-domains/src/host/`。

先用 `catalog.ts` 判定来源，再查对应入口。

「Preset」页「定制」标签页顶部显示模块内置组合与子代理卡片：`service.ts` 的 `catalog()` 调 `agents/module-cards.ts` 的 `buildModulePresetCards`，把 kernel `preset-owners` 里 `internal:true` 且带 `summary` 的内部组合（如 Archify 两个组合）列成只读卡（查看 persona/工具白名单/上下文与插件行），同时按 `listChildPresetContributions` 把落在 `agents.json` 里的模块子 Preset（如 `design-system`）映射成实时卡片并提供「编辑配置」按钮（切回 `my` 并调 `detailAction('edit')` 打开编辑器，组件在 `client/agents/ModulePresetCards.tsx`）。这不动 `agentPresets` 注册表，不影响新建会话下拉。

「查看组成」与会话观测共用 `client/observe/ObserveView.tsx`（改观测菜单或分区页面，两处同时生效），另加「插件」（`compositionInventory`，含 `disabled` 行）和「子 Preset」分区，容器是 `client/agents/PresetComponents.tsx`。六个观测分区走 `GET /agents/session-snapshot?presetId=&sessionId=`（仅宿主所有者，`agents/session-snapshot.ts`），返回的 `detail` 与 `/observe/session` 同形。候选先取 `sessionController.list`（退回 `sessionQuery.listSessions` 或在线 `agents.list`），只预读少量事件，用 `foldPresetEvents` 的 `currentPreset`（不是 `header.agentPreset`）匹配、要求有 `request/header`，选最后请求时间最新的一条后复用 `foldSessionEvents`。不调用 `systemPrompt.assemble`，也不用 `acquireScope` 推断工具技能（租约作用域拿不到 `web_fetch`、`preset_subagent`，还会混入 hidden 技能）。

- 用户级开关 `/skills/toggle` 在用户根和 `$DSH_HOME/context-domains/disabled/<rootKey>/<name>` 之间移动目录。用户根为 `$DSH_HOME/skills` 和 `~/.agents/skills`（`skills.ts:29-38`）。
- 插件开关 `/plugins/toggle` 调用 `pluginManager.setPluginEnabled`。拒绝或被更高优先级配置覆盖时返回 409，检查错误码 `plugin-toggle-failed`、`plugin-toggle-overridden` 或 `legacy-shell-conflict`（`http/skills.ts:108-138`）。
- 预设级全局隐藏名单只遮预设级 skill。会话的历史技能绑定按 `keep` 保留名单筛选用户、插件、预设、项目四级。两组隐藏目标取并集，`shadowSkill` 在 agent 作用域重投同名定义，仅关闭模型调用，保留正文与原用户调用设置（`preset-hide.ts:38-120,198-219,242-249`）。
- `GET /agents/prompts?presetId=`（仅宿主所有者，`agents/prompt-injections.ts`）路由仍在，当前没有页面调用。运行检查只返回注入来源名，不返回正文。`Session.readEvents` 在 0.3 同步返回数组、0.4.0-rc.1 起返回 Promise，读取端一律 `await` 后判数组。

## 会话观测（session-observe）
- 页面：`module.json:37`（order 38，顶层标签）；`src/client/observe/SessionObservePage.tsx` 进入时打开 `ObserveSessionPicker.tsx` 的共享 `Dialog`。筛选只缩小下拉候选，点击「查看会话」才请求详情；取消不改变已选会话。页面顶部只保留模型、工作区目录、会话类型、最后事件时间与切换入口。带 SVG 的六分区目录常驻不滚，六个 `<section class="cdx-so-pane">` 常驻切 `hidden`（顺序 system → injections → user → tools → mcp → skills，`ObserveView.tsx:11-17,122-139`）；正文由 `.cdx-so-pane-scroll` 独立滚动，右侧配无节点进度轨道（`ObserveRail.tsx`）。请求经 `src/client/observe/api.ts` 调 `__dshContextDomainsKit.call`。
- 路由：`http/observe.ts:21,24`（`/observe/sessions`、`/observe/session`）、`http/observe.ts:37`（`GET /observe/skill?name=&cwd=`）与`http/observe.ts:50` 的 `GET /observe/preset?sessionId=`（动态 import `observe/preset-check.ts`，不挪动 `contract-guard` 锁定的第 21、24 行），只读 `GET /observe/*`，`isAgentOwner` 非所有者 403；`sessionId` 非法 400、找不到 404；skill `name` 不匹配 `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$` 或 `cwd` 超 4096 返 400，宿主 `skills` 缺失/找不到/`skills.get` 抛错返 `{ available:false, reason }`（`readObserveSkillContent` 在 `observe/read.ts`（共用 `src/host/skill-content.ts` 的 `resolveSkillContent`：与 `/skill/read` 同一解析支持 preset scopes/path/skills.get））。
- Preset 预设检查：`ObserveSessionDetail.session.preset` 来自 `header.agentPreset`（上游冻结语义：只记创建时初始预设，后续切换不改它）。当前记录预设须折叠子会话自有事件（从 `inheritedEventCount` 起，继承前缀属父会话、单独计 `inheritedSelectionCount`）里的 `agent-preset/selected`，与宿主 `agentPresetProjectionDefinition` 同规则；`turn/start` 后预设锁定，首轮后的选择事件单独标 `beforeFirstTurn:false`（恢复/子代理补记路径会产生）。纯折叠在 `observe/fold-preset.ts` `foldPresetEvents`，宿主交叉核对在 `observe/preset-check.ts:126` `readObservePresetCheck`：取 `headerPreset ?? 首条选择事件` 为 `initialPreset`，对照宿主 `agentPresets.list()`（注册名/broken）、`compositionInventory()`（isDefault/声明行启停数）、`resolve()`（全局默认）、运行会话 `presetForSession`/`composedPreset`（`livePreset`）与每次新读的 `agents.json`（`createAgentStore(agentsFile()).view(hostProfile(ctx))` + `currentPresets`/`resolveWorkspaceId`，把 `hc-*-vN` 旧别名映到稳定 `hc-*` 并标 `custom.inStore`）。结论数组 `findings`（ok/info/warn/danger）+ 降级原因 `reasons`（事件不可读退 `listSessions` 会话头时 `readSource:'listSessions.header-only'`、`complete:false`）。前端入口在 `SessionObservePage.tsx` 工具栏 `cdx-so-toolbar-actions`（`切换会话` 旁的 `预设检查` 按钮，未选会话禁用，点击才请求 `/observe/preset`），弹窗 `src/client/observe/ObservePresetCheck.tsx`（`Dialog`+`Card`+`StatusAlert`），选择时间线最多返回 50 条。模块内部组合（kernel `preset-owners.ts:40` `registeredPresetOwnerInfo` 返回 `internal: true`）由 `preset-check.ts:217,305` 识别：填组合显示名、发「内部执行组合不占全局 Preset 列表」的 `info` 并给 `ok` 收尾，不报「未在注册表」`danger` 或历史预设已删 `warn`。
- 折叠（`observe/fold.ts:54` `foldSessionEvents`）：分类只看 `origin`（`observe/fold.ts:11`：subagent/side/rewind/其余 main，`isSeeded` 在响应中单独记录），不按 `parentSession` 判子会话。系统段 `observe/fold-prompts.ts:77`：非退役 `contentIndex` 越界标 `incomplete`（v2 UI 不并入连续正文、无段按钮，由分区级 `IncompleteNote` 的 `reasons` 说明原因）并 `complete:false`；没有 `sections` 的旧格式整段 `system/message` 清空已提交段、标未读全并忽略，不再回退展示（历史会话文件保留）；来源只认前缀规则，其余一律「来源未确认」。注入 `observe/fold-prompts.ts:175` `foldInjections`：返回扁平 `messages`（按时间升序、同刻稳定排序、带 `sectionName?`，不截 20 条），`unrecognizedCount` 非 0 则 `complete:false`，`groupMessageCounts` 计各分类消息条数（UI 连续正文每条 `formatDate(time)`/`时间未记录` + `\n` + 原文）。用户消息 `observe/fold-user-messages.ts:28` 折叠 `user/message` 中 `source` 缺省或 `source.kind==='user'` 的条目（含 Archify 等任务 prompt），与 `foldInjections`（跳过这两类）严格互斥，标 `user`（用户输入）/ `unlabeled`（任务输入）标签，UI 是 `client/observe/ObserveUserMessagesPane.tsx:13` 的逐条卡片（序号、徽标、时间、轮次、字节、复制这条/复制全部）；`read.ts` 的 `markAllIncomplete` 一并标记 `userMessages`。MCP `nameBasis` 分 host 反查 / tool-prefix 推定（仅此标「按名称推定」且必有工具）/ prompt 段落或资源列表（`observe/fold-capabilities.ts:164`），prompt 行不叠「资源服务器」重复徽标。工具只标 MCP 服务器名徽标并给顶部 MCP 工具统计。系统提示词与自动注入两区都是 `.cdx-so-flow` 连续正文（系统提示词段间一个 `\n`、上方聚合 退役/截断 两提示，`empty`/`incomplete` 不并入；退役 `.cdx-so-seg-retired` 用 `--text-3` 灰 + `line-through`），正文 `.cdx-so-seg` 无 `data-tip`/`title`/`tabIndex` 也无 hover 下划线（退役灰删除线保留）；两区各自从 1 起给已显示段落编号，段前为强调色圆形段号 `SegmentExplain`（`src/client/observe/ObserveExplainBubble.tsx:28`，`role="button"`+`tabIndex=0`、`aria-label` 含段号与原标题、`aria-haspopup="dialog"`+`aria-expanded`），按设计库 `dmw6udp7ku4pt` 出 `role="dialog"` 说明气泡（`var(--bg-elev)` 底、1px `var(--border)`、圆角、`var(--shadow)`、9px 45° 箭头、宽 212px、`var(--fs-2xs)` 文字、下方 8px、left 夹视口、上方放不下翻上方、0.18s ease-out 打开动画且 reduce-motion 无动画），悬停/聚焦显示、移开/失焦收、点击切换钉住、点外部/Esc 关闭，不进「复制全部」拼接文本；右侧 `.cdx-so-rail` 只保留 4px 底轨与按 `scrollTop/(scrollHeight-clientHeight)` 进度填充（0.16s ease-out，`computeScrollProgress` `src/client/observe/ObserveRail.tsx:4`，无圆球节点/脉冲，`rail-state.ts` 与旧 `ObserveTip.tsx` 已删），`ObservePaneBody`（`src/client/observe/ObserveRail.tsx:16`）滚动区键盘可滚；工具/MCP/Skill 列表改为设计库 `lay3b-auto-card-grid` 自适应卡片网格 `.cdx-so-tile-grid`（`repeat(auto-fill, minmax(12rem,1fr))`、MCP 16rem，窄屏 1 列），工具/Skill 卡片点开原抽屉（`ToolsPane` `src/client/observe/ObserveInventoryPanes.tsx:22`），MCP 卡片列服务器名+徽标（列表无 `Fold`），点开共享 Drawer `McpServerDetailDrawer`（`src/client/observe/ObserveDetailDrawer.tsx:21`）展示名称依据、工具名列表、`mcp:server` 段落 `PreBlock`、资源服务器归属与宿主状态，资源服务器一节与 `mcp-resource-servers` 原文折叠保留（`McpPane` `src/client/observe/ObserveInventoryPanes.tsx:75`）。下拉选项末尾附 `cwd` 最后一级目录名，并在 `updatedAt` 有限时追加 `最后修改 <formatDate>`（`optionLabel`），选中信息块也显示 `最后修改` 行（缺失时 `未读取`），详情骨架屏附大会话耗时提示。

- 读取与性能：`observe/read.ts` 的 `listObserveSessions` 清单先走 `list-controller.ts` 的 `sessionController.list`：冷会话缺 `sessionListMetadata` 的空白核实走 `blank-check.ts`（`filterBlankColdSessions` 在 `observe/blank-check.ts:180`）的模块内 LRU `BlankVerificationCache`（默认 2000 条，`apply` 创建、`ctx.effect` 清空、不落盘）+ 单次 400ms 预算/并发 4。`sessionHasTurn`（`observe/blank-check.ts:122`）优先 `observeSession(projectionMode:'none')` 的 `data.readEvents` 分段早停（释放租约），退 `readSession`。「有轮次」单调永久缓存；「确认空白」记 `checkedAt`，30 秒 TTL（`CONFIRMED_BLANK_TTL_MS`），过期优先排前重读，没轮到沿用旧结论不列不计未核实（宿主 `blank=true` 冷会话同样种入该 TTL 缓存防宿主旧元数据陈旧）。**读取失败**（`undefined`）也写同一 LRU 缓存记时间（`setFailed` 在 `observe/blank-check.ts:81`），`BLANK_READ_FAILED_TTL_MS`（10 分钟，单位毫秒）内不重试，到期重试排队列最后（`observe/blank-check.ts:259`），重试成功恢复正常；失败项照常列出标 `blankReadFailed: true`（不共用 `blankUnverified`），单独 warning「有 N 个会话的日志读取失败，无法确认是否为空白，照常列出。」（`observe/list-controller.ts`）。只有失败没有未核实时前端 `StatusAlert` 用 `info` 档（`src/client/observe/ObserveSessionPicker.tsx` 内状态条），只有未核实时才带「再次刷新列表会继续核实」。详情 `observe/read.ts` 的 `readObserveSession` 先 `sessionQuery.readSession`，退到在线会话的 `readEvents()`。

## 用户路径与验收

- 驾驶舱 → 会话观测 → 选择会话 → 左侧「用户消息」：可看到 Archify 出图/提问会话的完整建模要求（任务 prompt 首行如 `# 任务：为代码库…`），与「自动注入提示词」不重复；点「预设检查」显示「Archify 图谱 / Archify 问答」为 `dsh-harness/archify` 内部执行组合（仅 ok/info，无红色未注册告警）。测试入口 `modules/context-domains/test/session-observe-user-messages.test.mjs`、`session-observe-preset.test.mjs`。
- 驾驶舱 → 会话观测 → 选择会话：清单有不同预设和无预设的会话时，预设选「其它（无预设）」只显示未记录预设的会话；同名预设补 ID 区分。可叠加标题、ID、工作目录和类型筛选；主、子、侧、回溯分别计数和分组。`observe/list-controller.ts` 优先取 `projections.values.agentPreset`，缺投影才按本页 ID 批量补会话头并提示，`observe/read.ts` 补注册名称。没有 ID 不继承父预设或默认预设。
- 父子都在清单中时，选中父会话 → 关联子会话 → 选中主会话，可跨预设往返；按 `parentSessionId` 连直属子会话，普通分叉、侧会话和回溯不算子会话。父项不在清单时只显示 ID。关联跳转只选中目标，清空搜索与不匹配的预设筛选、切到目标类型，聚焦会话框并通过 `role=status` 播报目标与筛选变化，仍需点「查看会话」确认；确认前不读取详情，Esc 保留原会话。Preset → 查看组成 → 切换会话沿用同一弹窗，只在此 Preset 的候选内关联，并说明最多 20 个、跨预设关联到会话观测；来源分类保留侧/回溯，不因 `main=false` 显示成子会话。入口见 `src/client/observe/ObserveSessionPicker.tsx`、`src/client/agents/PresetComponents.tsx`；隔离验收 `pnpm verify:smoke`，边界见 `test/session-observe-picker.test.mjs`、`test/preset-session-snapshot.test.mjs`。

## 工作区默认 Preset

- 存储：`$DSH_HOME/context-domains/state.json` v8 的 `workspacePresets`（workspaceId → 宿主注册 presetId，如 `standard`、`hc-<id>`）。旧 v7 文档照常读入。设置与接口在 `agents/workspace-presets.ts`（describe `:77`、set `:142`）与 `http/agents.ts`（`GET /agents/workspaces`、`POST /agents/workspace-preset`）。
- 自动切换：`service.ts` 在 `agent/created`（`:146`）与 `agent-preset/selected`（`:157`）里调 `workspace-presets.ts` 的 `handleCreated`（`:251`）与 `handleSelected`（`:267`）。只处理「cwd 对得上工作区且有默认值、首轮未开始、普通顶层、当前是全局默认/无记录」的会话；用户手动选其他 Preset 不抢。首页每次复用空白会话都会把 Preset 选回全局默认，所以每次都会纠正（见 `switchTo` `:234`）；已设默认的工作区里手动选回标准模式也会被切回工作区默认，要换模式需选其他 Preset 或清除默认。
- 页面：环境管理「工作区 Preset」分组（`src/client/WorkspacePresets.tsx`，标签在 `EnvironmentInventory.tsx` 的 `ENVIRONMENT_TABS`，在 `SkillsPage.tsx` 渲染）。宿主工作区/Preset 服务不可读时显示 `warn` 降级；内置 Preset 在宿主清单里没有名称，页面按 DSH 中文名显示（标准模式/聊天模式/PTC 模式/极简模式/创造模式）。
- 自定义 Preset 侧的工作区绑定：主会话用途定义可存 `definition.workspaceIds`（`agents.json`，校验在 `src/shared/agents/validation.ts`，列表摘要经 `agents/definitions.ts` `listItem` 输出），默认仍只写 `workspacePresets`，不双写。UI 共用 `src/client/agents/WorkspaceBinding.tsx`（`WorkspaceBindingPanel` + `useWorkspaceCatalog`）：编辑器「工作区」分组（`WorkspaceSection`，仅 `usage` 含 `primary` 时显示）绑定走编辑器自动保存、默认用 Switch 即时调 `workspace-preset`；列表「工作区」按钮打开 `PresetWorkspaceDialog.tsx` 草稿统一提交（默认变更串行 POST 防 `state.json` 锁冲突，再按 `expectedRevision` 调 `/agents/save`；`useRef` 记录已完成步骤供重试续传）。`LaunchDialog` 对绑定 Preset 预选第一个绑定 `workspaceId` 并标注「已绑定」。关闭主会话用途会清空 `workspaceIds`；失效工作区 ID 与列表不可读只发 warning 诊断并在页面给 `warn`/失效清理入口。
- 踩坑：工作区目录要取 `workspaceRegistry.environments.mainDirectory(defaultEnvironmentId)`（0.4 的 Workspace 没有 `path`）；会话头只有 `cwd` 没有 workspaceId；`agentPresets.select` 在首轮后抛 `agent-preset/locked`，只记日志。

### 用户路径与验收（自定义 Preset 绑定与默认）

- 驾驶舱 → Preset → 我的 Preset：主会话行点「工作区」→ 勾绑定与「设为默认」→「保存」；行内出现「绑定：… / 默认用于：…」，该工作区新建/复用空白会话自动切到 `hc-<id>`。入口 `src/client/agents/PresetWorkspaceDialog.tsx`。
- 编辑器 →「工作区」：勾选「绑定」约 300ms 后自动保存（`agents.json` 写入 `workspaceIds`），拨动「设为默认」立即更新 `state.json.workspacePresets`；点「新建会话」默认选中第一个绑定工作区。宿主 `GET /agents/workspaces` 降级时显示原因且不渲染开关。测试入口 `test/preset-workspace-binding.test.mjs`、`test/preset-workspace-binding.client.test.mjs`（含重启恢复校验、串行写入断言与空白会话自动切换断言）。

## Preset 即时编辑与删除

- `http/agents.ts` 的 `/agents/save` 一次完成校验与应用，`expectedRevision` 防并发覆盖；`/agents/delete` 直接删除。`agents/tool.ts` 的 `agent_config` 只允许 list、describe、preview。
- `agents/store.ts` 的 `normalizeEntry` 读取旧配置时优先取原生效项，旧归档和仅草稿项不自动注册。首次写入时 `serialized` 将所有 Profile 转成格式 2，每项只保存一份定义，不保留历史。覆盖见 `test/agent-profiles.test.mjs:108-145`（相对模块根）。
- 每个自定义 Preset 使用稳定的 `hc-<id>` 注册（`agents/compiler.ts`），原地更新无需重设工作区默认。`agents/rebind.ts` 只切换尚未开始首轮的普通顶层会话；已发首轮的会话不强切。验收脚本：`docs/plan/agent-customization/evidence/inplace-update.mjs`。
- 同 ID 的旧代际可能由运行中会话持有。检查装配要取当前代际，启动回执也要接受稳定 ID，否则启动后整个存储会被判不可读。

## Preset 上下文限制
- 过滤实现在 `libs/kernel/src/context-limits.ts`，自定义 Preset（`definition.limits`，`agents/service.ts`）与 archify 两个内部组合（`modules/archify/src/host/presets.ts` 的 `ARCHIFY_CONTEXT_LIMITS`，按内部作用域链判定命中）共用。三类规则 `sections`/`messages`/`mcp`，模式 `exclude`/`only`。
- 挡掉的系统段落要置空，删除条目会让会话里已生效的内容留下。`required` 运行时上下文由宿主补回。
- 注入来源按 `source.kind` 过滤；宿主没有清单，新来源加到 `INJECTED_MESSAGE_KINDS`。用户消息、任务回执等在 `PROTECTED_MESSAGE_KINDS`。只过滤提示词，记忆模块的工具拦截照常。
- 踩坑：时间上下文等插件也前置注册 `agent/pre-step` 且挂载更晚，会在过滤之后追加消息；过滤器在每步 `system-prompt/assemble` 时重新挪到最外层。
- 配置页选项来自无会话的 `systemPrompt.assemble`（`agents/context-sources.ts`）；按 Agent 安装的段落需列入其中的 `PER_AGENT_SECTIONS`。

## 踩坑

- 新技能限制在自定义 Preset 的「技能」中设置。旧名单可复制为快照，宿主所有者可在旧会话的项目技能弹窗确认解除历史绑定。
- 文件还在且用户可调用，模型却看不到时，先查自定义 Preset 的「技能」与 `$DSH_HOME/context-domains/agents.json`（按 Profile 存的当前配置），再查 `$DSH_HOME/context-domains/state.json` 的 `sessionPresets` 和 `skillPresets`（历史绑定）。旧字段 `hidden` 按保留名单读取（`test/store.test.mjs:66`、`test/preset-hide.test.mjs:118-127`，相对模块根）。
- 压缩预算默认 50 万，范围 20 万至 1000 万。UI 步长 10 万，`clampBudgetTokens` 按千位取整（`compaction.ts:23-39`）。自定义 Preset 另有 `context.compaction` 开关（`agents/compiler.ts:35-37`）：关闭时不装配隔离压缩组，全局预算仍作用于其他会话。阈值上限随宿主版本不同（`compaction-policy.ts:91-99`）。

## 关键变更
`220c921` 中的压缩预算随状态保存，运行时通过 `modelPolicies` 应用，避免改写各 preset 文件（`compaction.ts:1-18`）。`5de6736` 增加「环境管理 → DSH Profile」与「复制到 Profile」；`a8fea79` 增加 Preset 级压缩开关。
