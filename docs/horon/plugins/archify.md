---
paths:
  - modules/archify
  - libs/kernel/src/preset-owners.ts
---

# 架构建模的七图配置、内部组合、会话权限与 Git 同步

## 概要
`modules/archify` 的路由前缀为 `/dsh-archify-projects`（`src/shared/protocol.ts:20`）。以下源码相对该模块 `src/host/`。

- `config.ts:64-76,134-145` 默认将台账放在 `$DSH_HOME/dsh-archify-projects/projects.json`，每个项目的工作区在同级 `workspace/<projectId>/`。`store.ts` 的 `ProjectStore` 用串行链（`store.ts:77` `mutate`）合并台账补丁，出图与并发提问写台账不会互相覆盖。
- 项目台账字段 `gitnexusAutoUpdate`（`src/shared/types.ts:183`，默认 `false`、旧台账归一化为 `false`）是项目级开关：开启后 `src/host/gitnexus.ts:155` 的 `GitNexusAutoUpdater` 按该项目 `repoPath` 托管一条 `gitnexus analyze <repoPath> --watch` 子进程（`gitnexus.ts:4`，watch 模式内部跳过 AGENTS/skills 注入，不传 `--index-only`）。子进程只由本模块创建/停止（关闭、删项目、`repoPath` 变化、宿主行卸载），关闭不删已有索引；二进制先查 `$DSH_HOME/gitnexus-cli/current` 再查 PATH。监听状态只表示进程是否就绪（`starting`/`watching`/`error`），不持久化，经 `GET /projects` 的 `gitnexus` 字段返回（`routes.ts:312`）。`PATCH /projects/:id` 支持 `name`（留空回落到代码库目录名、不传保留原名）、`repoPath` 与布尔 `gitnexusAutoUpdate`（`routes.ts:367-395`）；宿主启动按台账恢复监听（`index.ts:69`）。
- 出图与只读提问是两份**内部执行组合**（`presets.ts` 声明：`archify-projects` 出图、`archify-projects-ask` 问答；顺序与冻结 id 不变），**不再调用 `agentPresets.register`**（上游 `PresetDefinition` 没有隐藏开关，全局注册就会出现在新建会话下拉、设置预设卡和工作区默认 Preset 候选里）。`presets.ts:172` `registerArchifyPresets` 只做两件全局事：用 `recordPresetOwner(..., { internal: true, name, summary: presetOwnerSummary(definition) })` 登记内部归属与展示摘要（`summary` 直接从真实 `PresetDefinition`、`policy.ts` 白名单、`ARCHIFY_CONTEXT_LIMITS` 生成，供 context-domains 的 Preset「定制」页只读展示），并在 `ctx` 上安装 `ARCHIFY_CONTEXT_LIMITS` 过滤（只对内部会话生效）。
- 组合挂载在 `composition.ts`：`buildGeneration`（`composition.ts:109`）在 `hostCtx.inject(['loader'])` 的授权上下文里用 `dsh-scope` `createScope` 建**每组合一份常驻作用域**，用宿主 `EntryTree`（从 `ctx.loader` 原型链取构造器，`composition.ts:53`）逐行 `tree.root.create(row)` 挂载插件行并做 fiber 审计（失败/缺服务直接 reject）；`mountInternalComposition`（`composition.ts:266`）在会话 `setup(agentCtx)` 里用 `bindScopeParent(scopeOf(agentCtx), generation.key)` 把会话绑到该父作用域（`runner.ts:417`）。`Runner` 仍在投递前 `requireToolPolicy` 收紧 `tools.restrict` + `tools.guard`（回退普通会话路径 `runner.ts:330,367` 同样先 `attachComposition` 再收紧）。会话头 `agentPreset` 仍写冻结 id 供溯源，观测「预设检查」按 `internal` 标记显示内部归属（见 context-domains 叶子）。常驻组合由 `disposeInternalGenerations` 在宿主行卸载时统一释放。
- 并发：`Runner.busy` 只锁出图（`runner.ts:110`）；只读提问 `ask`（`runner.ts:210`）不查也不写 `busy`，单独记入 `asks`（`runner.ts:112`），所以同一项目出图进行中也能同时提问。前端 `src/client/page.tsx` 用独立的 `asking` 状态控制提问输入/按钮，不占用 `busy`，出图运行时提问按钮保持可点。
- `policy.ts` 工具面分两档：自带工具（出图 read、write、edit、glob、grep、skill、todo_write + 平台 shell；问答去掉写工具与 shell，`drawToolAllowlist` / `askToolAllowlist`）与宿主只读增强（`mcp__gitnexus__*` 只读查询，排除 `rename`/`cypher`/`group_*` 与 `repo:"@group"` 分组路由）。`tightenAgent` 用 `tools.getRegistration`（全局层探测）决定放不放只读增强，增强被 `restrict` 拒绝就退回自带工具。`horon` 不进 `allow`（会话 cwd 是运行工作目录而非被分析仓库，项目笔记用 read/glob 读仓库 `docs/horon/`）。装不上白名单或守卫就不投递模型。
- 上下文过滤：`ARCHIFY_CONTEXT_LIMITS`（`presets.ts:59`）按「只保留」置空非白名单系统段、过滤注入与 MCP 说明，只放行 `gitnexus` MCP 说明；`composition.ts` 的 `internalContextLimitsMatch` 沿 `dsh-scope` 作用域链识别内部会话（跨 `extend` 包装也能命中）。
- 模型目录：`models.ts:34` `readModelCatalog` 优先 `modelController.catalog()`（DSH 0.4 `buildModelCatalog` 的 `{ default, groups, failures }`），回退旧 `sessionController.modelCatalog()`。旧接口在 DSH 0.4 不存在曾导致 `/settings` 恒为 `unavailable`、下拉只剩「跟随宿主默认」。
- 内置七图顺序和渲染器以 `src/shared/types.ts` 的 `DIAGRAM_KINDS` 和 `DIAGRAM_DEFAULTS` 为准。`Project.enabledDiagrams` 只控制创建和批量更新：创建省略全开、`store.ts` 读旧记录缺字段全关，PATCH 省略保留，显式 `[]` 全关。`allDiagrams` 保留历史与有引用的图；`runnableDiagrams` 只含已选内置图和永久自定义图。`runner.ts` 按本轮图 ID 回收产物，重启时只补缺失项，不覆盖就绪图。
- `Runner.runQueue` 按项目串行出图：每张图单独会话、运行记录和 `concepts-<runId>.json`，首张发起后返回，后续图复用已合并的概念。`src/shared/prompt.ts` 的 `buildRunPrompt` 只接收单图，内置图使用 `src/shared/diagram-prompts.ts` 的 `DIAGRAM_PROMPTS`，自定义图只使用自身要求。索引和项目笔记只作导航，最终以源码为准。
- 内置 skill 看 `modules/archify/skills/archify/package.json`。升级用上游正式发布包整目录覆盖，只补回 `assets/template.html` 的 `Archify.theme.apply`，供 `src/client/preview-theme.ts` 读取同步明暗。组合内 skill registry 独立隔离（`isolate.skills`），只加载 `bundledSkillDir` 下的 `archify`。

## 用户路径与验收
- 生成或重画后切走建模页 → 图就绪时收到「项目 · 图名 已生成」→ 点「跳转」进入对应项目并选中该图；图或项目已删除则回图册提示。`src/client/completions.ts` 常驻读取 `GET /dsh-archify-projects/projects?view=completions`，运行中每 2.5 秒、空闲每 30 秒检查；`src/host/routes.ts` 只投影有产物与生成时间的就绪图。回归见 `tests/unit/routes.test.ts` 与 `tests/component/page.test.tsx`。
- 对话 → 右侧栏 → 新标签页 →「架构」：根装配入口 `packages/dsh-harness/src/client/entry/architecture-tab.tsx` 随活跃建模页注册。`src/client/rail.tsx` 请求 `GET /dsh-archify-projects/workspace?sessionId=…`，`src/host/workspace-projects.ts` 按 DSH 会话归属取得工作区主目录，只匹配 `repoPath` 完全相同的项目。不用临时 cwd、Git 或目录层级推断；无匹配显示空态，同路径多项目手选。展示已有就绪图，不按分支过滤，核对 master 与无分支图都可切换，支持的 SVG 可从阅读区定位节点。回归见 `tests/unit/routes.test.ts`、`tests/component/{rail,reading}.test.tsx`。
- 架构建模 → 工作台 → 选中内置图或自定义图 → 重画旁「删除」：取消不发请求；确认永久删除后该图及后代、问答、专属运行与产物移除，内置图取消勾选，刷新不再出现；最后一张删除后显示空态。出图时不可删除。入口：`src/client/page.tsx`、`src/host/purge-diagram.ts`；回归：`tests/component/page.test.tsx`、`tests/unit/routes.test.ts`。
- 驾驶舱 → 架构建模 → 项目图册卡片右上角或工作台头部「编辑项目」→ 改「项目名称」→ 保存：成功判据——`PATCH /dsh-archify-projects/projects/:id` 200，卡片与工作台标题立即显示新名字；名称留空保存时回落到代码库目录名；代码库路径在对话框里只读展示（不可改）。
- 同一「编辑项目」对话框打开「自动更新 GitNexus 索引」开关 → 保存：成功判据——`GET /dsh-archify-projects/projects` 的 `gitnexus` 出现该项目状态（`starting` → `watching`，找不到 CLI/非 Git 目录/进程退出为 `error` + `detail`），卡片显示「GitNexus 监听中/启动中/错误」；关闭开关只停监听、不删除 `.gitnexus` 索引；重启宿主后按台账恢复已开启项目的监听。需要 GitNexus CLI（`$DSH_HOME/gitnexus-cli/current` 或 PATH）。组件/路由/单测入口：`modules/archify/tests/component/dialogs.test.tsx`、`page.test.tsx`、`tests/unit/routes.test.ts`、`tests/unit/gitnexus.test.ts`、`tests/unit/store.test.ts`。
- 架构建模 → 设置 → 图表提示词：七个同级页签，点击图名或用方向键切换原文与渲染器，切回模型页保留尚未保存的选择。运行后在历史中逐图查看状态。回归：`tests/component/page.test.tsx`、`tests/unit/diagram-prompt.test.ts`、`tests/integration/runner.test.ts`。
- 驾驶舱 → 架构建模 → 新增项目：七项默认全选，取消全选可仅创建，不启动会话。图册卡片或工作台 → 编辑项目：旧项目首次七项未选，保存部分后重新打开回显；保存本身不出图，点「更新图册」只跑勾选和永久自定义图。无可更新项提示编辑，已有图可查看与单独重画。回归入口：`tests/component/page.test.tsx`、`tests/unit/{routes,store}.test.ts`、`tests/integration/runner.test.ts`。
- 驾驶舱 → 架构建模 → 新建项目（代码库绝对路径）→ 出图：成功判据——DSH 新建会话 Preset 下拉、`GET /context-domains/api/agents/catalog` 的 `presets` 与工作区默认候选都**不含** `archify-projects` / `archify-projects-ask`；新会话头 `header.agentPreset` 为 `archify-projects`；出图会话工具 = 自带 8 个加已注册的 GitNexus 只读查询（无 `horon` / `web_search` / `rename`），`archify-projects-ask` 会话无 `write/edit/bash`。隔离实测可用本 worktree 独立容器 `pnpm worktree:dev up <worktree路径>`，自动化入口见 `tests/integration/runner.test.ts`、`tests/integration/subagent.test.ts`。
- 出图运行中 → 右侧「提问」页签发问题：按钮不禁用，接口不返回 409 `RunnerBusy`（`Runner.asks` 跟踪提问，提问结束不清 `busy`）。
- 会话观测 → 选中上述会话 → 「用户消息」：显示完整建模要求 prompt（首行 `# 任务：为代码库…` 或 `# 任务：就…回答细节问题`）；「预设检查」显示 `Archify 图谱` / `Archify 问答` 为 `dsh-harness/archify` 的内部执行组合（结论仅 ok/info）。

## 踩坑
- 直挂插件树有两个上游隐性约束（都在 `composition.ts` 解决）：① `EntryGroup.create` 内部直接读 `this.ctx.loader`，Cordis 要求上下文 `inject:['loader']` 授权，否则抛 `cannot get property "loader" without inject`；而 `EntryGroup.update(rows)` 会把每行 `create` 失败吞进 logger 并从 store 删掉（不 reject、审计列表为空），因此必须走 `inject` 上下文并逐行 `await tree.root.create(row)` 收集错误 + 逐 entry 审计。② `tools.restrict({ allow })` 只认 `[global, ...父层作用域]` 继承来的工具（排除会话自身层）：把插件行直接挂在会话自身层会导致 `unknown inherited tools` 抛错；必须像上游 `agentPresets.mount` 那样在独立 generation 作用域挂行、再用 `bindScopeParent` 绑成会话父作用域。
- `PresetTree` 构造器除了改写 `entry.subtree` 还会由 `EntryGroup` 改写 `entry.subgroup`，构造后两个都要还原，`commit` 置空避免回写宿主 Loader 根树。
- `dsh-scope` 的 `kScope` 与 `scopeParents` 是模块内私有状态：`@deepseek-ai/dsh-scope` 必须经宿主 `loader.internal.import('@deepseek-ai/dsh-scope', baseUrl, {})` 加载（与 `EntryTree` 导入插件同一通道），否则会拿到另一份模块实例，`scopeOf` 全部失配。
- 查工具权限要同时看组合挂载和 `policy.ts` 的限制与守卫；白名单或守卫装不上时 Runner 不投递模型。出图读写范围和 shell 用途由 prompt 约定，不是额外的文件系统沙箱。
- `git.ts` `syncToLatest` 遇非 Git 仓库或脏工作树会跳过；切分支/快进失败返回 `checkout-failed` / `ff-failed`。Archify 会话没归到「Archify Projects」工作区时查 `workspace.ts`（依次 `resolveByPath` / `environments.mainDirectory` / `path` / `create`）。
- v3.5.0 起新图不再使用旧侧栏的两项存储键（`archify-rail-collapsed` / `archify-rail-placement`）；升级模板不重渲染也不清理旧偏好。

## 关键变更
`2027-01-02` 项目改名与 GitNexus 自动更新：新增 `src/host/gitnexus.ts`（`GitNexusAutoUpdater`），台账加 `gitnexusAutoUpdate`，`GET /projects` 加运行期 `gitnexus` 状态，前端新增 `EditProjectDialog` 与图册卡片/工作台头部的编辑入口（`src/client/components.tsx`、`page.tsx`）。
`c38c3cb` 中的同步流程允许 fetch 失败后继续利用本地引用（`git.ts`）。
`583d929`（2027-01-01 只读图查询档）：把 GitNexus 只读图查询接进两个受限组合，工具面拆成 required/optional 两档并用注册表探测，只读集合对齐上游 `MCP_READ_ONLY_TOOLS`（`policy.ts`）。`horon` 工具曾一并放行后撤掉（按会话 cwd 解析仓库恒为空），改为 read/glob 读 `docs/horon/`。
`7f33299` 起曾用 `recordPresetOwner` 配合 `agentPresets.register` 归入 Preset「定制」组；后改为 `internal: true` 且不再全局注册（避免污染所有 Preset 选择器），一度导致 Preset「定制」页看不到它们；现通过 `preset-owners` 的 `summary` 在「定制」页重新展示（只读卡片，仍不进全局下拉）。
