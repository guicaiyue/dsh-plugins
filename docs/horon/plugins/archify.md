---
paths:
  - modules/archify
---

# 架构建模的会话权限与 Git 同步

## 概要
`modules/archify` 的路由前缀为 `/dsh-archify-projects`（`src/shared/protocol.ts:19`）。以下源码相对该模块 `src/host/`。

- `config.ts:64-76,134-145` 默认将台账放在 `$DSH_HOME/dsh-archify-projects/projects.json`，每个项目的工作区在同级 `workspace/<projectId>/`。`store.ts` 的 `ProjectStore` 负责读写台账。
- `presets.ts` 声明出图 `archify-projects` 和问答 `archify-projects-ask`。两者选择原生工具注册表，不继承 Profile 的通用程序入口；Skill registry、唯一来源及加载器共用一个隔离 realm，通过 `bundledSkillDir` 只加载模块的 `skills/`。`runner.ts` 的 `openSession` 区分 draw 和 ask。
- `policy.ts` 的工具面分两档：自带工具（出图 read、write、edit、glob、grep、skill、todo_write + 平台 shell，问答去掉写工具与 shell；`drawToolAllowlist:87`、`askToolAllowlist:95`）与宿主只读增强（`optionalToolNames` = `mcp__gitnexus__*`，集合同上游 `MCP_READ_ONLY_TOOLS`，`policy.ts:37`）。`tightenAgent:183` 用 `tools.getRegistration`（不传 scope 只读全局层）探测注册，只把已注册的增强写进 `allow`；增强被 `restrict` 拒绝就退回自带工具。晚注册由 `tools/change` 重挂（`applyRestriction:223` 带重入标志，装不上按 required 兜底，不留在无白名单状态）。`makeGuard:121` 再兜一层：skill 只认 `archify`，图查询拒绝 `repo: "@group"` 与 `crossDepth`/`subgroup`（`checkGraphArgs:141`），只查当前仓库。
- 项目记忆**不走工具**：`horon` 的 `project` 子命令按会话 cwd 找仓库，而 archify 会话 cwd 是运行工作目录 `dataDir/workspace/<projectId>`（`config.ts:139-146`），恒为空；`$DSH_HOME` 落在别的 git 仓库时还会读错仓库。所以 `horon` 不进 `allow`，项目笔记直接用 read/glob 读仓库里的 `docs/horon/`（提示词给索引路径）。
- 上下文过滤在 `presets.ts:59` 的 `ARCHIFY_CONTEXT_LIMITS`：仍按「只保留」挡掉 Profile 新装插件带来的段落与注入消息，MCP 只放行 `gitnexus` 服务器说明；persona（`presets.ts:72,79`）写明只读图查询可用、项目笔记按文件读，其它 MCP 与外部服务仍被排除。
- 出图提示词在 `src/shared/prompt.ts:212`：先定位入口与装配（有 `mcp__gitnexus__*` 时用 `list_repos` 认仓库名，再用 `query`/`context`/`impact`/`trace` 缩范围，否则 glob/grep），再沿关键链路核对条件、结果和源码引用。概念表只带最多 12 条范围内的 ID、名称和路径；宿主按 ID 合并本轮更新，不要求全表重抄。`runner.ts` 发现仓内 `docs/horon/index.md` 时只给路径，Agent 用 read 读索引再入叶子；图与项目笔记都只作导航，不代替源码证据。
- 内置版本看 `modules/archify/skills/archify/package.json`。升级用上游正式发布包替换整个目录，只补回 `assets/template.html` 的 `Archify.theme.apply`，供 `modules/archify/src/client/preview-theme.ts` 在 iframe 内读取并同步明暗。

## 用户路径与验收
- 驾驶舱 → 架构建模 → 新建项目（填代码库绝对路径）→ 立即开始出图（`POST /projects` 会同步起 structure + domain 两轮）。成功判据：新会话的 preset 是 `archify-projects`，模型看到的工具 = 自带 8 个（read/write/edit/glob/grep/skill/todo_write + 平台 shell）加 GitNexus 只读 13 个（宿主能找到 CLI 时）；`horon`、`mcp__gitnexus__rename`、其它 MCP 服务器与 `web_search` 均不可见。产物落在 `$DSH_HOME/dsh-archify-projects/workspace/<projectId>/`，不写进代码库。
- 实跑入口（隔离、不碰 `~/.dsh`）：`/home/xirizhi/work/tmp/2027-01-01/iso-archify/probe.mjs`（`node --import ./ts-hook.mjs probe.mjs`）。它建隔离 `DSH_HOME`/`HOME`、装本仓构建的 harness、boot 真实 0.4.0-rc.2 宿主，再用与 `apply()` 同构的 `Runner.start` 起会话并读工具面。

## 踩坑
- 查工具权限要同时看 preset 挂载和 `policy.ts` 的限制与执行守卫。只有 `archify` 可作为 skill 调用。只读增强由宿主装配、本模块不强制：`mcp__gitnexus__*` 来自 Profile 里 `@deepseek-ai/dsh-mcp-client` + `serverName: gitnexus` 的行，或 shell 模块的 `mcpManager.register('gitnexus', …)`；没装就静默跳过，不影响自带工具收口（`policy.ts:183` 的探测 + 回退）。`runner.ts` 在白名单或守卫未装好时不投递模型。页面进度依赖 `todo_write`。读写范围和 shell 用途由 prompt 约定，不是额外的文件系统沙箱。
- v3.5.0 起新图不再使用旧侧栏的两项存储键；`tools/contract-guard/identifiers.json` 将其记录为历史标识。升级只换模板，不重渲染或清理磁盘已有的自包含 HTML，也不清理浏览器旧偏好。
- `git.ts:191-230` 的 `syncToLatest` 遇非 Git 仓库或已检测到脏工作树会跳过。有远端时尝试 fetch，优先切到台账记录分支，有上游才做 `merge --ff-only`。切分支失败和快进失败分别返回 `checkout-failed`、`ff-failed`。
- Archify 会话没归到「Archify Projects」工作区时查 `workspace.ts:59`。它按宿主提供的接口依次用 `resolveByPath`、`environments.mainDirectory`、`path` 找已登记工作区，找不到才 `create`；失败只打 warn 并返回 `workspaceId: null`，产物不受影响。

## 关键变更
`c38c3cb` 中的同步流程允许 fetch 失败后继续利用本地引用。判断是否拿到远端新提交时还需核对 `from`、`to` 和上游信息（`git.ts:207-230`）。
`7f33299` 起 `registerArchifyPresets` 用 `recordPresetOwner` 把两个 preset 登记到 `dsh-harness/archify`，Preset 页据此归入「定制」分组（`presets.ts:233`，`libs/kernel/src/preset-owners.ts:9-22`）。
`583d929`（2027-01-01 只读图查询档）：把 GitNexus 只读图查询接进两个受限 preset（定位从「只读源码」扩到「只读源码 + 只读索引」），工具面因此拆成 required/optional 两档并用注册表探测（宿主没装 MCP 时整条白名单不会失效），只读集合照抄上游 `MCP_READ_ONLY_TOOLS` 而不自划边界（`policy.ts:37,183`）。
`horon` 工具曾一并放行，复核后撤掉：它的 `project` 子命令按会话 cwd 解析仓库，而 archify 会话 cwd 是运行工作目录，恒为空（`modules/memory/src/host/project.ts` 的 `git rev-parse --show-toplevel`）；项目记忆改为 read/glob 读 `docs/horon/`。

## 实测（2027-01-01，隔离 DSH 0.4.0-rc.2 + 本仓构建的 harness）
- `archify-projects` 会话实得 21 个工具（8 自带 + 13 只读图查询），`archify-projects-ask` 实得 5 自带 + 13 只读图查询；`horon`、`mcp__gitnexus__rename`/`cypher`/`group_sync`、`web_search`/`subagent` 均不可见。
- 系统提示词只剩 `mcp:gitnexus` 一个 MCP 段落与名单内的 `tool:*` 段落（`ARCHIFY_CONTEXT_LIMITS` 生效）。
- 宿主找不到 GitNexus CLI 时降级为 8 / 5 个自带工具，preset 组装、白名单与守卫照常装上（无 warn）。
- GitNexus MCP 由 shell 模块检测 CLI 后自动注册；Profile 里那条 `@deepseek-ai/dsh-mcp-client` 行同样有效，两者互斥不重复注册。
