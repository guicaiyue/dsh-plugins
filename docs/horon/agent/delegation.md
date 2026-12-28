---
paths:
  - modules/archify/src/host/runner.ts
  - docs/plan/agent-customization/evidence/probe.mjs
  - modules/context-domains/src/host/agents/children.ts
  - docs/plan/agent-customization/evidence/child-preset-spawn.mjs
---

# 如何识别真正的主会话和受管子代理

## 概要

`runner.ts` 的 `openSession` 和 `openSubagentSession` 示范两条路径。普通会话走 `sessionController.create`；后台建图用 `agents.create` 标 origin 并挂 preset。仅写 origin 得不到委派、完成通知和后续通信。

[隔离探针](../../plan/agent-customization/evidence/README.md)调用委派工具定义和 `subagents.startActivation`，在 `agent/created` 读出装配后停止；rc.1/rc.4 结果相同。

- 主会话用 probe-main，只见 subagent；把 probe-child 传给普通 create 也可成功。标注子用途不能阻止其他入口创建主会话。
- spawn 工具默认 probe-child 加同名单；不填 agent_preset 得 probe-child，显式选 standard 报 INVALID_ARGS；直接调服务省略时继承父组合，显式选 probe-child 得 read 和 skill。
- fork 保留父组合，另指定 preset 报 UNSUPPORTED_CAPABILITY。探针用空会话，历史边界见[源码对照](../../plan/agent-customization/loading.md)。

## 动态子 Preset

主会话作用域可注册 `preset_subagent`。从真实调用者定位在线主实例，按当前 Profile 启用版本与范围列出角色，以原生受管 spawn 启动。全局角色对可用主会话可见，局部仅对绑定的注册 ID 或逻辑 ID 可见，`agent_config` 读取同此范围。DSH 默认 `subagent` 与旧版固定引用走各自原生入口。子实例共用父目录、独立对话并继承父模型配置。约束只在 Harness 入口生效，原生选择器仍列历史版本。

跨 Profile 复制时清空旧委派配置，子用途副本默认只对重新绑定的主 Preset 可见；在目标选好父角色或改为全局后再启用。请求发送前拦截，模型请求为零。[复跑与边界](../../plan/agent-customization/evidence/README.md#动态子-preset-与原生-spawn)

## 踩坑

- `allowedAgentPresets` 只约束这个工具实例；fork、workflow 或直接调服务有独立入口。测试要分别覆盖工具和服务。
- 读工具集合只约束原生工具表；操作权限另看审批与沙箱。
- 模型覆盖见 `runner.ts` 的 applyModel 调用，避免走保存全局默认的入口。

## 关键变更

后台会话从侧栏隐藏见 `runner.ts:283-294`；此路径没有通用委派服务。
