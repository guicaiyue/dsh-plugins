---
paths:
  - modules/context-domains/src/host/runtime.ts
  - modules/context-domains/src/host/preset-hide.ts
  - modules/context-domains/src/host/compaction.ts
  - modules/memory/src/host/hooks.ts
---

# 会话上下文分在哪些地方生效

## 概要

- `modules/context-domains/src/host/runtime.ts` 先读现有 store，初始化预算、技能遮罩与 HTTP。agent/created 等待 attach，存活会话用 attachLive 补挂，disposed 和 effect 负责回收。历史技能名单继续按会话 ID 应用。名单可复制到自定义 Preset 的「技能」分组，旧绑定可由宿主所有者在项目技能弹窗确认解除。两份名单同时生效时取交集。详见[技能](../plugins/context-domains.md)。
- [双会话探针](../../plan/agent-customization/evidence/probe.mjs)在相同 DSH preset 上调用本仓 createPresetMasker。目标会话的 hide-me 变成 modelInvocable=false，userInvocable=true。另一会话仍是 true、true。disposeAll 后目标恢复。仅测技能定义及作用域，未执行斜杠命令。
- 新建自定义 Preset 时，先选择当前 Profile 已加载的来源。可用的关联技能与已审核工具默认加入，可逐项取消。关闭来源会撤回关联能力，宿主继续管理 Profile 插件开关、执行审批和全局钩子。用户和项目技能、符合条件的 MCP 工具可独立选择。
- 新建主、子和兼用草稿的会话基础项由「插件」折叠展示。身份负责组装配置中的系统指令，原生工具注册表配合当前版本的允许名单。经验证的目录指令、隔离压缩组和只读工具按宿主能力初始化，随后由草稿选择决定。时间信息可按需开启。「工具」可独立关闭 `read`、`glob`、`grep`，包括共用插件行的两个搜索工具。 [发行组合对照与实测](../../plan/agent-customization/evidence/README.md#会话基础项)
- DSH 0.3.0-rc.4 可按名放行已启用的第一方来源在 Profile 注册的 `horon`、`design_library`、`agent_config`。三者分别可读写记忆与项目知识、检索和增改删用户设计资料、只读查看或预览 Preset 并生成导入提案。来源由工具名和活动插件行推定。插件更新工具仅供观察。
- 同一探针调用 systemPrompt.assemble。模型工具只列 subagent 时，还能看到宿主身份、工作目录和审批上下文。插件清单、当前注册表、组装结果、实际请求要分开判断。
- `modules/memory/src/host/hooks.ts` 的 agent/pre-step 在 next 后给 enter 决策追加消息，子代理不加首次提醒。这个阶段工具快照已捕获，详见[步骤时序](../../plan/agent-customization/loading.md)。

## 踩坑

- 同一空会话切换 preset 时要再检查旧遮罩。runtime 当前只在创建、重新加载及现有配置操作时挂载或刷新，不能假定切换会重复触发创建事件。
- `compaction.ts` 的预算按模型策略接管引擎，原配置由释放路径归还。在「环境管理 → 压缩预算」查看设置。共用 DSH 主目录的 Profile 共享预算和历史技能限制，变更后重启其他已运行的 Profile 以读取最新设置。每个自定义 Preset 版本保存其隔离压缩组的装配结果，供启动和冷恢复使用。修改草稿的压缩开关后，启用新版本才会应用。
- 工具表另查 `modules/archify/src/host/policy.ts` 的作用域限制和执行守卫。该模块的守卫没有装进 harness-context。

## 关键变更

`preset-hide.ts:1-14` 解释了同名遮罩的原因。多个 preset 可以共用文件，按会话筛选不能搬动共享技能目录。
