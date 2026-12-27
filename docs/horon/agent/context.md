---
paths:
  - modules/context-domains/src/host/runtime.ts
  - modules/context-domains/src/host/preset-hide.ts
  - modules/context-domains/src/host/compaction.ts
  - modules/memory/src/host/hooks.ts
---

# 会话上下文分在哪些地方生效

## 概要

- `modules/context-domains/src/host/runtime.ts` 先读现有 store，初始化预算、技能遮罩与 HTTP。agent/created 等待 attach，存活会话用 attachLive 补挂，disposed 和 effect 负责回收。技能预设由会话 ID 查询，定义见[技能](../plugins/context-domains.md)。
- [双会话探针](../../plan/agent-customization/evidence/probe.mjs)在相同 DSH preset 上调用本仓 createPresetMasker。目标会话的 hide-me 变成 modelInvocable=false，userInvocable=true。另一会话仍是 true、true。disposeAll 后目标恢复。仅测技能定义及作用域，未执行斜杠命令。
- 同一探针调用 systemPrompt.assemble。模型工具只列 subagent 时，还能看到宿主身份、工作目录和审批上下文。插件清单、当前注册表、组装结果、实际请求要分开判断。
- `modules/memory/src/host/hooks.ts` 的 agent/pre-step 在 next 后给 enter 决策追加消息，子代理不加首次提醒。这个阶段工具快照已捕获，详见[步骤时序](../../plan/agent-customization/loading.md)。

## 踩坑

- 同一空会话切换 preset 时要再检查旧遮罩。runtime 当前只在创建、重新加载及现有配置操作时挂载或刷新，不能假定切换会重复触发创建事件。
- `compaction.ts` 的预算按模型策略接管引擎，原配置由释放路径归还。当前技能页的压缩值不代表某个 Agent 的独享额度。
- 工具表另查 `modules/archify/src/host/policy.ts` 的作用域限制和执行守卫。该模块的守卫没有装进 harness-context。

## 关键变更

`preset-hide.ts:1-14` 解释了同名遮罩的原因。多个 preset 可以共用文件，按会话筛选不能搬动共享技能目录。
