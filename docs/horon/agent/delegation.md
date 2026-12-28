---
paths:
  - modules/archify/src/host/runner.ts
  - docs/plan/agent-customization/evidence/probe.mjs
  - modules/context-domains/src/host/agents/children.ts
  - docs/plan/agent-customization/evidence/child-preset-spawn.mjs
---

# 如何识别真正的主会话和受管子代理

## 概要

`modules/archify/src/host/runner.ts` 的 `openSession` 和 `openSubagentSession` 示范两条路径。普通会话交给 sessionController.create。后台建图用 agents.create 加 origin 和 setup 挂载 preset，便于隐藏后台会话。仅写 origin 无法复现父代理委派、完成通知和后续通信。

[隔离探针](../../plan/agent-customization/evidence/README.md)分别调用委派工具定义和 subagents.startActivation，在 agent/created 读出子代理装配后主动停止。两个发行版均得到下列结果。

- 主会话用 probe-main，只见 subagent。直接把 probe-child 传给普通 create 也可成功。标注子用途不能阻止 DSH 其他入口创建主会话。
- spawn 工具配置默认 probe-child 加同名单。调用时不填 agent_preset 得 probe-child，显式选 standard 报 INVALID_ARGS。直接调用服务不经过工具默认值，省略时拿到父组合，显式选 probe-child 得 read 和 skill。
- fork 保留父组合，另指定 preset 报 UNSUPPORTED_CAPABILITY。探针使用空会话，历史轮次边界的依据见[源码对照](../../plan/agent-customization/loading.md)。

## Context Domains 的动态子 Preset

主会话作用域可注册 `preset_subagent`。工具从真实调用者定位在线主实例与实际装配，按当前 Profile 的启用版本和范围列出角色，并以原生受管 spawn 启动。全局角色适用于可用主会话，局部角色仅对绑定的原生注册 ID 或自定义逻辑 ID 可见。局部范围同样用于模型侧 `agent_config` 的读取。DSH 默认子代理和历史固定引用保留自己的入口。子实例共用父目录、拥有独立对话并继承父模型配置。子用途和可见范围在 Harness 入口执行，DSH 原生会话选择器仍可列出历史版本。

跨 Profile 复制时清空旧委派配置。子用途副本默认只对重新绑定的主 Preset 可见。在目标 Profile 选好父角色或改为全局后再启用，试跑也从目标的在线主会话中选择。

发行版 rc.1 与 rc.4 的独立实验确认 standard 和自定义主会话工具表、实际受管子会话及作用域。请求发送前拦截，模型请求数为零。 [复跑与边界](../../plan/agent-customization/evidence/README.md#动态子-preset-与原生-spawn)

## 踩坑

- 工具的 allowedAgentPresets 约束这个实例。另一个 fork、workflow 或直接调服务有独立入口。测试时分别覆盖工具和服务，不能拿服务层成功证明模型能调用。
- 案例中的读工具集合仅约束原生工具表。操作权限要另看 DSH 的审批与沙箱。探针未执行文件操作或付费请求。
- 模型覆盖见 `runner.ts` 的 applyModel 调用，避免走保存全局默认选择的入口。主会话当前模型、子代理可选路由是不同信息。

## 关键变更

后台会话从侧栏隐藏的设计原因见 `runner.ts:283-294`。这个路径没有为 Agent 配置页建立通用的委派服务。
