---
paths:
  - modules/archify/src/host/runner.ts
  - docs/plan/agent-customization/evidence/probe.mjs
---

# 如何识别真正的主会话和受管子代理

## 概要

`modules/archify/src/host/runner.ts` 的 `openSession` 和 `openSubagentSession` 示范两条路径。普通会话交给 sessionController.create。后台建图用 agents.create 加 origin 和 setup 挂载 preset，便于隐藏后台会话。仅写 origin 无法复现父代理委派、完成通知和后续通信。

[隔离探针](../../plan/agent-customization/evidence/README.md)分别调用委派工具定义和 subagents.startActivation，在 agent/created 读出子代理装配后主动停止。两个发行版均得到下列结果。

- 主会话用 probe-main，只见 subagent。直接把 probe-child 传给普通 create 也可成功。标注子用途不能阻止 DSH 其他入口创建主会话。
- spawn 工具配置默认 probe-child 加同名单。调用时不填 agent_preset 得 probe-child，显式选 standard 报 INVALID_ARGS。直接调用服务不经过工具默认值，省略时拿到父组合，显式选 probe-child 得 read 和 skill。
- fork 保留父组合，另指定 preset 报 UNSUPPORTED_CAPABILITY。探针使用空会话，历史轮次边界的依据见[源码对照](../../plan/agent-customization/loading.md)。

## 踩坑

- 工具的 allowedAgentPresets 约束这个实例。另一个 fork、workflow 或直接调服务有独立入口。测试时分别覆盖工具和服务，不能拿服务层成功证明模型能调用。
- 案例中的读工具集合仅约束原生工具表。操作权限要另看 DSH 的审批与沙箱。探针未执行文件操作或付费请求。
- 模型覆盖见 `runner.ts` 的 applyModel 调用，避免走保存全局默认选择的入口。主会话当前模型、子代理可选路由是不同信息。

## 关键变更

后台会话从侧栏隐藏的设计原因见 `runner.ts:283-294`。这个路径没有为 Agent 配置页建立通用的委派服务。
