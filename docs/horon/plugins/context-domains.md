---
paths:
  - modules/context-domains
---

# 环境调控：技能可见性、Preset 与压缩

## 概要
`modules/context-domains/module.json` 声明环境管理、旧技能名单迁移、Preset 与会话观测四页；会话头技能弹窗插槽在 `src/client/install.ts:70-81` 注册。接口前缀 `/context-domains/api`。以下源码相对 `modules/context-domains/src/host/`。

先用 `catalog.ts` 判定来源，再查对应入口。

「查看组成 → 提示词注入」分两部分：`staticSources` 是无需运行的来源线索，不能当作某次请求的实际正文。下文的空列表、`complete` 与截断限制说的是会话观测部分。观测按名称保留最新条目，条目数不是累计注入次数（`agents/prompt-injections.ts` 的 `scan`）。

- 用户级开关 `/skills/toggle` 在用户根和 `$DSH_HOME/context-domains/disabled/<rootKey>/<name>` 之间移动目录。用户根为 `$DSH_HOME/skills` 和 `~/.agents/skills`（`skills.ts:29-38`）。
- 插件开关 `/plugins/toggle` 调用 `pluginManager.setPluginEnabled`。拒绝或被更高优先级配置覆盖时返回 409，检查错误码 `plugin-toggle-failed`、`plugin-toggle-overridden` 或 `legacy-shell-conflict`（`http/skills.ts:108-138`）。
- 预设级全局隐藏名单只遮预设级 skill。会话的历史技能绑定按 `keep` 保留名单筛选用户、插件、预设、项目四级。两组隐藏目标取并集，`shadowSkill` 在 agent 作用域重投同名定义，仅关闭模型调用，保留正文与原用户调用设置（`preset-hide.ts:38-120,198-219,242-249`）。
- 提示词注入：`GET /agents/prompts?presetId=&sessionId=`（仅宿主所有者）由 `agents/prompt-injections.ts` 读该 Preset 运行中会话的已提交事件——`system/message` 的 `system-prompt` 段落（按 `contentIndex` 取正文，`reset` 清空、`retired` 标注）与 `user/message` 的注入来源（`skill-catalog`、`time-context`、`horon`、`runtime-context`、`agent-instructions`、`skill-invocation`）。不调用 `systemPrompt.assemble`（会触发宿主 waterfall 副作用）；单条 16 KiB 截断、最多 80 项；没有运行会话返回 `complete: false` 与空列表。`Session.readEvents` 在 0.3 同步返回数组、0.4.0-rc.1 起返回 Promise，读取端 `await` 后按数组判定（3080 的 0.4 容器里实测过，见提交 `fix(context-domains): 兼容 0.4 异步 readEvents`）。页面入口在「查看组成」左侧菜单（`src/client/agents/PromptInjections.tsx`）。运行检查仍只返回注入来源名，不返回正文。

## 会话观测（session-observe）
- 页面：`module.json:37`（order 38，顶层标签）；根标记见 `src/client/observe/SessionObservePage.tsx:163`。目录为页面自有 `<nav aria-label="观测分区">`；`.cdx-so-root` 固定 `overflow: hidden; height: 100%`（v4 起不再整页滚动），标题/工具条/会话信息卡与左侧导航常驻不滚，每个 `<section class="cdx-so-pane">`（常驻切 `hidden`）内由 `.cdx-so-pane-scroll`（`overflow-y: auto`、隐藏原生滚动条）作为唯一滚动容器，右侧配独立 18px `ObserveRail.tsx` 轨道列。请求经 `src/client/observe/api.ts` 调 `__dshContextDomainsKit.call`。
- 路由：`http/observe.ts:21,24`（`/observe/sessions`、`/observe/session`）与 `http/observe.ts:37`（`GET /observe/skill?name=&cwd=`）三条只读 `GET /observe/*`，`isAgentOwner` 非所有者 403；`sessionId` 非法 400、找不到 404；skill `name` 不匹配 `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$` 或 `cwd` 超 4096 返 400，宿主 `skills` 缺失/找不到/`skills.get` 抛错返 `{ available:false, reason }`（`readObserveSkillContent` 在 `observe/read.ts:346`（共用 `src/host/skill-content.ts` 的 `resolveSkillContent`：与 `/skill/read` 同一解析支持 preset scopes/path/skills.get））。
- 折叠（`observe/fold.ts:54` `foldSessionEvents`）：分类只看 `origin`（`observe/fold.ts:11`：subagent/side/rewind/其余 main，`isSeeded` 单独徽标），不按 `parentSession` 判子会话。系统段 `observe/fold-prompts.ts:77`：非退役 `contentIndex` 越界标 `incomplete`（v2 UI 不并入连续正文、无段按钮，由分区级 `IncompleteNote` 的 `reasons` 说明原因）并 `complete:false`；无 `sections` 折成 `system:unsectioned`（并入正文且上方聚合提示说明）；来源只认前缀规则，其余一律「来源未确认」。注入 `observe/fold-prompts.ts:175` `foldInjections`：返回扁平 `messages`（按时间升序、同刻稳定排序、带 `sectionName?`，不截 20 条），`unrecognizedCount` 非 0 则 `complete:false`，`groupMessageCounts` 计各分类消息条数（UI 连续正文每条 `formatDate(time)`/`时间未记录` + `\n` + 原文）。MCP `nameBasis` 分 host 反查 / tool-prefix 推定（仅此标「按名称推定」且必有工具）/ prompt 段落或资源列表（`observe/fold-capabilities.ts:164`），prompt 行不叠「资源服务器」重复徽标。工具只标 MCP 服务器名徽标并给顶部 MCP 工具统计。系统提示词与自动注入两区都是 `.cdx-so-flow` 连续正文（系统提示词段间一个 `\n`、上方聚合 `unsectioned`/退役/截断三提示，`empty`/`incomplete` 不并入；退役 `.cdx-so-seg-retired` 用 `--text-3` 灰 + `line-through`），正文 `.cdx-so-seg` 不再带 `data-tip`/`tabIndex` 也无悬停下划线（退役 `.cdx-so-seg-retired` 灰色删除线保留），提示移到右侧轨道节点上：五个分区各自经 `ObservePaneBody`（`src/client/observe/ObserveRail.tsx:37`）渲染 4px 底轨+品牌填充（0.16s ease-out）+ 圆球节点（节点位置按 `[data-so-item]` DOM 实测中心占比经 `computeNodeLayout`/`relaxNodePositions` 重排保证相邻中心距 ≥ 命中高度（空间够时 +2px）不重叠且按轨道高自适应缩小命中框/圆球（100 项 700px 时约 5px/间距 7px，最小 4px）），rAF 节流推进纯函数 `stepRail`（`src/client/observe/rail-state.ts:31`：当前节点 = 最后中心 ≤ 视口中心，进 45%–55% 区间脉冲一次 420ms 环+260ms 回弹，离开 25%–75% 复位区后滚回再滚下重新触发，reduce-motion 只换色不脉冲）；节点为精确圆球命中区 `role="button"`+`tabIndex=0`（Enter/Space 可触发点击，无大按钮框重叠遮挡）配 `TipButton`（`src/client/observe/ObserveTip.tsx:32`，设计库 `dmw7y89qghvh3` 气泡、`position: fixed` 不引 `react-dom`、悬停 400ms/移开即收/focus/blur/window Escape/resize/滚动收起、`role="tooltip"`+`aria-describedby`+`data-tip` 无原生 `title`），点击节点滚到对应条目，滚动区支持上下键/PageUp/PageDown；MCP 分区保持 `Fold` 折叠不变。下拉选项末尾附 `cwd` 最后一级目录名（`optionLabel`），详情骨架屏附大会话耗时提示。

- 读取与性能：`observe/read.ts:72` 清单先走 `list-controller.ts` 的 `sessionController.list`：冷会话缺 `sessionListMetadata` 的空白核实走 `blank-check.ts`（`filterBlankColdSessions` 在 `observe/blank-check.ts:180`）的模块内 LRU `BlankVerificationCache`（默认 2000 条，`apply` 创建、`ctx.effect` 清空、不落盘）+ 单次 400ms 预算/并发 4。`sessionHasTurn`（`observe/blank-check.ts:122`）优先 `observeSession(projectionMode:'none')` 的 `data.readEvents` 分段早停（释放租约），退 `readSession`。「有轮次」单调永久缓存；「确认空白」记 `checkedAt`，30 秒 TTL（`CONFIRMED_BLANK_TTL_MS`），过期优先排前重读，没轮到沿用旧结论不列不计未核实（宿主 `blank=true` 冷会话同样种入该 TTL 缓存防宿主旧元数据陈旧）。**读取失败**（`undefined`）也写同一 LRU 缓存记时间（`setFailed` 在 `observe/blank-check.ts:81`），`BLANK_READ_FAILED_TTL_MS`（10 分钟，单位毫秒）内不重试，到期重试排队列最后（`observe/blank-check.ts:259`），重试成功恢复正常；失败项照常列出标 `blankReadFailed: true`（不共用 `blankUnverified`），单独 warning「有 N 个会话的日志读取失败，无法确认是否为空白，照常列出。」（`observe/list-controller.ts:75`）。只有失败没有未核实时前端 `StatusAlert` 用 `info` 档（`src/client/observe/SessionObservePage.tsx:212` 附近状态条），只有未核实时才带「再次刷新会继续核实」。详情 `observe/read.ts:239` 先 `sessionQuery.readSession` 退 `observe/read.ts:292` 的 `readEvents()`。

## 工作区默认 Preset

- 存储：`$DSH_HOME/context-domains/state.json` v8 的 `workspacePresets`（workspaceId → 宿主注册 presetId，如 `standard`、`hc-<id>`）。旧 v7 文档照常读入。设置与接口在 `agents/workspace-presets.ts`（describe `:77`、set `:142`）与 `http/agents.ts`（`GET /agents/workspaces`、`POST /agents/workspace-preset`）。
- 自动切换：`service.ts` 在 `agent/created`（`:146`）与 `agent-preset/selected`（`:157`）里调 `workspace-presets.ts` 的 `handleCreated`（`:251`）与 `handleSelected`（`:267`）。只处理「cwd 对得上工作区且有默认值、首轮未开始、普通顶层、当前是全局默认/无记录」的会话；用户手动选其他 Preset 不抢。首页每次复用空白会话都会把 Preset 选回全局默认，所以每次都会纠正（见 `switchTo` `:234`）；已设默认的工作区里手动选回标准模式也会被切回工作区默认，要换模式需选其他 Preset 或清除默认。
- 页面：环境管理「工作区 Preset」分组（`src/client/WorkspacePresets.tsx`，标签在 `EnvironmentInventory.tsx` 的 `ENVIRONMENT_TABS`，在 `SkillsPage.tsx` 渲染）。宿主工作区/Preset 服务不可读时显示 `warn` 降级；内置 Preset 在宿主清单里没有名称，页面按 DSH 中文名显示（标准模式/聊天模式/PTC 模式/极简模式/创造模式）。
- 踩坑：工作区目录要取 `workspaceRegistry.environments.mainDirectory(defaultEnvironmentId)`（0.4 的 Workspace 没有 `path`）；会话头只有 `cwd` 没有 workspaceId；`agentPresets.select` 在首轮后抛 `agent-preset/locked`，只记日志。

## Preset 即时编辑与删除

- `http/agents.ts` 的 `/agents/save` 一次完成校验与应用，`expectedRevision` 防并发覆盖；`/agents/delete` 直接删除。`agents/tool.ts` 的 `agent_config` 只允许 list、describe、preview。
- `agents/store.ts` 的 `normalizeEntry` 读取旧配置时优先取原生效项，旧归档和仅草稿项不自动注册。首次写入时 `serialized` 将所有 Profile 转成格式 2，每项只保存一份定义，不保留历史。覆盖见 `test/agent-profiles.test.mjs:108-145`（相对模块根）。
- 每个自定义 Preset 使用稳定的 `hc-<id>` 注册（`agents/compiler.ts`），原地更新无需重设工作区默认。`agents/rebind.ts` 只切换尚未开始首轮的普通顶层会话；已发首轮的会话不强切。验收脚本：`docs/plan/agent-customization/evidence/inplace-update.mjs`。
- 同 ID 的旧代际可能由运行中会话持有。检查装配要取当前代际，启动回执也要接受稳定 ID，否则启动后整个存储会被判不可读。

## 踩坑

- 新技能限制在自定义 Preset 的「技能」中设置。旧名单可复制为快照，宿主所有者可在旧会话的项目技能弹窗确认解除历史绑定。
- 文件还在且用户可调用，模型却看不到时，先查自定义 Preset 的「技能」与 `$DSH_HOME/context-domains/agents.json`（按 Profile 存的当前配置），再查 `$DSH_HOME/context-domains/state.json` 的 `sessionPresets` 和 `skillPresets`（历史绑定）。旧字段 `hidden` 按保留名单读取（`test/store.test.mjs:66`、`test/preset-hide.test.mjs:118-127`，相对模块根）。
- 压缩预算默认 50 万，范围 20 万至 1000 万。UI 步长 10 万，`clampBudgetTokens` 按千位取整（`compaction.ts:23-39`）。自定义 Preset 另有 `context.compaction` 开关（`agents/compiler.ts:35-37`）：关闭时不装配隔离压缩组，全局预算仍作用于其他会话。阈值上限随宿主版本不同（`compaction-policy.ts:91-99`）。

## 关键变更
`220c921` 中的压缩预算随状态保存，运行时通过 `modelPolicies` 应用，避免改写各 preset 文件（`compaction.ts:1-18`）。`5de6736` 增加「环境管理 → DSH Profile」与「复制到 Profile」；`a8fea79` 增加 Preset 级压缩开关。
