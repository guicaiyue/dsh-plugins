---
paths:
  - modules/context-domains
---

# 上下文领域（模块 `context-domains`）

## 概要
- `modules/context-domains`（`mod-context-domains`，宿主行 `harness-context`）：早期「领域」概念已移除；现做四件事 —— 列 skill、控制 skill 可见性、技能预设与会话选择、压缩阈值（`modules/context-domains/module.json`）。
- 路由前缀 `/context-domains/api`（`src/host/index.ts:13`）；状态文件 `$DSH_HOME/context-domains/state.json`（单文档 v7，`src/host/paths.ts:22-24`）；旧文档的 `domains` / `sessions` 读取时丢弃、不迁移（`src/host/store.ts:7`）。
- 页面 `context-domains`（「技能」，35）与 `context-domains-presets`（「技能预设」，36）；会话插槽 `context-domains.skill-preset`（20）与 `context-domains.skill-dock`（-20）（`module.json`）。
- skill 级别按来源分 `user` / `plugin` / `preset` / `project`（`src/host/catalog.ts:13,105-106`），认不出来源按 plugin。
- 用户级开关 = 把目录搬进 `$DSH_HOME/context-domains/disabled/<rootKey>/<name>` 再搬回（`src/host/skills.ts:1-8`；用户根 `~/.dsh/skills` 与 `~/.agents/skills`）——不在根下就不会被扫到。
- 预设级 / 插件级整组是软隐藏：给每个 live agent 重投同名 runtime stub，只把 `invocation.modelInvocable` 改成 false，其余（含 content）照抄（`src/host/preset-hide.ts:21,99-108`）——目录与 `skill` 工具看不到，`/名字` 仍拿真实正文，磁盘文件不动。
- 压缩阈值以 10 万 token 为步进（`src/host/compaction.ts:25,34`），运行期改写 `modelPolicies`，下一轮生效。

## 踩坑
- 不要按旧笔记找 `tools.restrict` / `tools.guard` / `managedPresets` / `managesPreset`：随「领域」一起删了。
- `disabled/` 跟 `DSH_HOME` 走：换 `DSH_HOME` 就看不到另一份关掉的用户 skill。
- 页面依赖 `.dsh-ds` 与 `libs/ui` 的 `.ds-*` kit，`pnpm lint:design` 会扫。

## 关键变更
- 移除「领域」：skill 可见性由 preset 组合、运行时注册与磁盘根决定，领域层既遮不干净也加不了东西；软隐藏不改文件、不改 preset 声明，是用 agent scope stub 做的最小干预。
