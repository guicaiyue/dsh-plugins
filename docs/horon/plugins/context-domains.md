---
paths:
  - modules/context-domains
---

# 技能不可见时如何定位

## 概要
`modules/context-domains/module.json` 声明 Preset、环境管理、旧技能名单迁移和会话插槽。接口前缀 `/context-domains/api`。以下源码相对 `modules/context-domains/src/host/`。

先用 `catalog.ts` 判定来源，再查对应入口。

- 用户级开关 `/skills/toggle` 在用户根和 `$DSH_HOME/context-domains/disabled/<rootKey>/<name>` 之间移动目录。用户根为 `$DSH_HOME/skills` 和 `~/.agents/skills`（`skills.ts:29-38`）。
- 插件开关 `/plugins/toggle` 调用 `pluginManager.setPluginEnabled`。拒绝或被更高优先级配置覆盖时返回 409，检查错误码 `plugin-toggle-failed` 或 `plugin-toggle-overridden`（`http/skills.ts:108-138`）。
- 预设级全局隐藏名单只遮预设级 skill。会话的历史技能绑定按 `keep` 保留名单筛选用户、插件、预设、项目四级。两组隐藏目标取并集，`shadowSkill` 在 agent 作用域重投同名定义，仅关闭模型调用，保留正文与原用户调用设置（`preset-hide.ts:38-114,198-219`）。

## 踩坑

- 新技能限制在自定义 Preset 的「技能」中设置。旧名单可复制为快照，宿主所有者可在旧会话的项目技能弹窗确认解除历史绑定。
- 文件还在且用户可调用，模型却看不到时，核对 `$DSH_HOME/context-domains/state.json` 的 `sessionPresets` 和 `skillPresets`。旧预设字段 `hidden` 按保留名单读取（`test/store.test.mjs:66`、`test/preset-hide.test.mjs:118-127`，相对模块根）。
- 压缩预算默认 50 万，范围 20 万至 1000 万。UI 步长 10 万，`clampBudgetTokens` 按千位取整（`compaction.ts:23-39`）。

## 关键变更
`220c921` 中的压缩预算随状态保存，运行时通过 `modelPolicies` 应用，避免改写各 preset 文件（`compaction.ts:1-18`）。
