---
paths:
  - modules/archify
---

# 架构建模的会话权限与 Git 同步

## 概要
`modules/archify` 的路由前缀为 `/dsh-archify-projects`（`src/shared/protocol.ts:19`）。以下源码相对该模块 `src/host/`。

- `config.ts:64-76,134-145` 默认将台账放在 `$DSH_HOME/dsh-archify-projects/projects.json`，每个项目的工作区在同级 `workspace/<projectId>/`。`store.ts` 的 `ProjectStore` 负责读写台账。
- `presets.ts` 声明出图 `archify-projects` 和问答 `archify-projects-ask`。两者选择原生工具注册表，不继承 Profile 的通用程序入口；Skill registry、唯一来源及加载器共用一个隔离 realm，通过 `bundledSkillDir` 只加载模块的 `skills/`。`runner.ts` 的 `openSession` 区分 draw 和 ask。
- `policy.ts:18-42` 给出工具许可名单。出图允许 read、write、edit、glob、grep、skill、todo_write，外加 Windows 的 pwsh 或其他平台的 bash。问答保留读取、搜索、skill 和 todo_write，无 shell 和文件写入工具。
- 出图提示词在 `src/shared/prompt.ts`：先定位入口与装配，再沿关键链路核对条件、结果和源码引用。概念表只带最多 12 条范围内的 ID、名称和路径；宿主按 ID 合并本轮更新，不要求全表重抄。`runner.ts` 发现仓内 `docs/horon/index.md` 时只给路径，Agent 用 `read` 按需查相关叶子；项目记忆不代替源码证据。
- 内置版本看 `modules/archify/skills/archify/package.json`。升级用上游正式发布包替换整个目录，只补回 `assets/template.html` 的 `Archify.theme.apply`，供 `modules/archify/src/client/preview-theme.ts` 在 iframe 内读取并同步明暗。

## 踩坑
- 查工具权限要同时看 preset 挂载和 `policy.ts` 的限制与执行守卫。只有 `archify` 可作为 skill 调用；运行时白名单不开放 Horon 工具或 MCP（含 GitNexus）。`runner.ts` 在白名单或守卫未装好时不投递模型。页面进度依赖 `todo_write`。读写范围和 shell 用途由 prompt 约定，不是额外的文件系统沙箱。
- v3.5.0 起新图不再使用旧侧栏的两项存储键；`tools/contract-guard/identifiers.json` 将其记录为历史标识。升级只换模板，不重渲染或清理磁盘已有的自包含 HTML，也不清理浏览器旧偏好。
- `git.ts:191-230` 的 `syncToLatest` 遇非 Git 仓库或已检测到脏工作树会跳过。有远端时尝试 fetch，优先切到台账记录分支，有上游才做 `merge --ff-only`。切分支失败和快进失败分别返回 `checkout-failed`、`ff-failed`。
- Archify 会话没归到「Archify Projects」工作区时查 `workspace.ts:59`。它按宿主提供的接口依次用 `resolveByPath`、`environments.mainDirectory`、`path` 找已登记工作区，找不到才 `create`；失败只打 warn 并返回 `workspaceId: null`，产物不受影响。

## 关键变更
`c38c3cb` 中的同步流程允许 fetch 失败后继续利用本地引用。判断是否拿到远端新提交时还需核对 `from`、`to` 和上游信息（`git.ts:207-230`）。
`7f33299` 起 `registerArchifyPresets` 用 `recordPresetOwner` 把两个 preset 登记到 `dsh-harness/archify`，Preset 页据此归入「定制」分组（`presets.ts:188`，`libs/kernel/src/preset-owners.ts:9-22`）。
