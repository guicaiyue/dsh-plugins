---
paths:
  - modules/context-domains/src/host/runtime.ts
  - modules/context-domains/src/host/preset-hide.ts
  - modules/context-domains/src/host/compaction.ts
  - modules/context-domains/src/host/agents
  - modules/memory/src/host/hooks.ts
---

# 会话上下文分在哪些地方生效

## 概要

- `runtime.ts` 读 store，初始化预算、技能遮罩、HTTP 与 agent 服务；agent/created 等 attach，attachLive 补挂，disposed 与 effect 回收。历史技能名单按会话 ID 应用，与自定义 Preset 的 `skills.keep` 同时生效时模型可见集取交集。
- [双会话探针](../../plan/agent-customization/evidence/probe.mjs)断言 hide-me 的 modelInvocable 变 false 再恢复，另一会话不变；userInvocable 仅日志为 true；只测技能定义及作用域。
- 新建 Preset 从已加载来源选起，关联技能与已审核工具默认加入、可逐项取消；关闭来源撤回能力；Profile 插件开关、审批与全局钩子归宿主。
- 会话基础项在「插件」折叠区：persona 把指令加入系统提示词；目录指令、隔离压缩组与只读工具按宿主能力初始化；`read`、`glob`、`grep` 可在「工具」单独关闭（glob/grep 共用插件行）。[组合对照与实测](../../plan/agent-customization/evidence/README.md#会话基础项)
- 已审核宿主见 `agents/catalog.ts:24-27`：0.3.0-rc.1 用 restrict，rc.4 与 0.4.0-rc.1 用原生名单，可放行 `horon`、`design_library`、`agent_config`；来源按工具名和活动行推定。
- 探针调 systemPrompt.assemble：模型工具只列 subagent 时仍见宿主身份、工作目录与审批上下文。
- `hooks.ts` 的 agent/pre-step 在 next 后追加 enter 消息，子代理不加首次提醒；工具快照已捕获。见[步骤时序](../../plan/agent-customization/loading.md)。

## 踩坑

- 切换 preset 不重发 `agent/created`；`agents/service.ts:157-164` 在 `agent-preset/selected` 时再调 `masker.attach` 重算。
- `compaction.ts` 的预算按模型策略接管引擎，释放时归还原配置；共用主目录的 Profile 共享预算与历史技能限制，改预算需重启其他 Profile。Preset 版本保存压缩组装配结果；改开关后启用新版本才生效。
- 工具表另查 archify 的 `policy.ts` 守卫，它没装进 harness-context。

## 关键变更

`preset-hide.ts:1-13`：多个 preset 共用文件，按会话筛选不能搬共享目录。
