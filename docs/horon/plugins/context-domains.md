---
paths:
  - modules/context-domains
---

# 环境调控：技能可见性、Preset 与压缩

## 概要
`modules/context-domains/module.json` 声明环境管理、旧技能名单迁移、Preset 三页；会话头技能弹窗插槽在 `src/client/install.ts:70-81` 注册。接口前缀 `/context-domains/api`。以下源码相对 `modules/context-domains/src/host/`。

先用 `catalog.ts` 判定来源，再查对应入口。

- 用户级开关 `/skills/toggle` 在用户根和 `$DSH_HOME/context-domains/disabled/<rootKey>/<name>` 之间移动目录。用户根为 `$DSH_HOME/skills` 和 `~/.agents/skills`（`skills.ts:29-38`）。
- 插件开关 `/plugins/toggle` 调用 `pluginManager.setPluginEnabled`。拒绝或被更高优先级配置覆盖时返回 409，检查错误码 `plugin-toggle-failed`、`plugin-toggle-overridden` 或 `legacy-shell-conflict`（`http/skills.ts:108-138`）。
- 预设级全局隐藏名单只遮预设级 skill。会话的历史技能绑定按 `keep` 保留名单筛选用户、插件、预设、项目四级。两组隐藏目标取并集，`shadowSkill` 在 agent 作用域重投同名定义，仅关闭模型调用，保留正文与原用户调用设置（`preset-hide.ts:38-120,198-219,242-249`）。
- 提示词注入：`GET /agents/prompts?presetId=&sessionId=`（仅宿主所有者）由 `agents/prompt-injections.ts` 读该 Preset 运行中会话的已提交事件——`system/message` 的 `system-prompt` 段落（按 `contentIndex` 取正文，`reset` 清空、`retired` 标注）与 `user/message` 的注入来源（`skill-catalog`、`time-context`、`horon`、`runtime-context`、`agent-instructions`、`skill-invocation`）。不调用 `systemPrompt.assemble`（会触发宿主 waterfall 副作用）；单条 16 KiB 截断、最多 80 项；没有运行会话返回 `complete: false` 与空列表。页面入口在「查看组成」左侧菜单（`src/client/agents/PromptInjections.tsx`）。运行检查仍只返回注入来源名，不返回正文。

## 踩坑

- 新技能限制在自定义 Preset 的「技能」中设置。旧名单可复制为快照，宿主所有者可在旧会话的项目技能弹窗确认解除历史绑定。
- 文件还在且用户可调用，模型却看不到时，先查自定义 Preset 的「技能」与 `$DSH_HOME/context-domains/agents.json`（按 Profile 存的草稿和历史版本），再查 `$DSH_HOME/context-domains/state.json` 的 `sessionPresets` 和 `skillPresets`（历史绑定）。旧字段 `hidden` 按保留名单读取（`test/store.test.mjs:66`、`test/preset-hide.test.mjs:118-127`，相对模块根）。
- 压缩预算默认 50 万，范围 20 万至 1000 万。UI 步长 10 万，`clampBudgetTokens` 按千位取整（`compaction.ts:23-39`）。自定义 Preset 另有 `context.compaction` 开关（`agents/compiler.ts:35-37`）：关闭时不装配隔离压缩组，全局预算仍作用于其他会话。

## 关键变更
`220c921` 中的压缩预算随状态保存，运行时通过 `modelPolicies` 应用，避免改写各 preset 文件（`compaction.ts:1-18`）。`5de6736` 增加「环境管理 → DSH Profile」与「复制到 Profile」；`a8fea79` 增加 Preset 级压缩开关。
