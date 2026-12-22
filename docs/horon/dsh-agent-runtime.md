# DSH 里「起一轮 agent」的三种形态

本文回答两件事：**能不能像 CLI 一样跑一轮**，以及**普通子代理 / 团队子代理是不是那样起的**。依据为 `dsh-headless`、`dsh-subagent*`、`dsh-agent-team` 的 README 与源码（DSH 0.3.0-rc.1）。

## 1. 进程边界只有一处：headless

```sh
dsh headless "run the tests"
dsh headless --json - < task.txt > run.jsonl
dsh headless --permission-mode workspace-write --add-dir "$git_dir" --json - < task.txt
```

| 项 | 行为 |
| --- | --- |
| 任务来源 | 位置参数；省略或 `-` 时读 stdin |
| 输出 | 最终答案 → stdout；推理增量 → stderr；`--json` 时 stdout 为按行 JSON 事件流 |
| 退出码 | `turn/end` 为 completed → 0；否则 1 |
| 会话 | 默认 `session-<uuid>`；`--json` 开头的 `session` 事件报告 id |
| 续接 | `--session-id <id>`：必须已存在、同 cwd、**不是子代理会话**、**不是带 preset 的会话**；本进程内已有存活 Agent 时拒绝 |
| 权限 | `--permission-mode`（走 permission-presets）、`--approval-policy`、`--add-dir`（需 sandbox-policy 配合） |
| 默认沙箱 | `DSH_PERMISSION_MODE ?? 'workspace-write'` |
| 凭据 | 禁用托管凭据：只用启动环境 / `<cwd>/.env` / `$DSH_HOME/.env`，GUI 里保存的登录不可用 |
| 其他 | 不开端口、不留后台、禁用 HMR；一次只跑一个任务，没有交互式追问 |

内部驱动（可直接照抄，`@deepseek-ai/dsh-headless/src/index.ts`）：

```ts
const { agent } = await agents.create({ sessionId, meta: { cwd }, agentOptions, setup })
agent.followup(createUserMessage({ content: [{ type: 'text', text: task }], source: { kind: 'user' } }))
while (true) {
  await agent.whenIdle()
  const idleSeq = agent.session.seq
  if (!await subagents?.waitForTreeWork(agent) && agent.status === 'idle' && agent.session.seq === idleSeq) break
}
await sessions.flush(agent.session)
```

需要 `agents`、`sessions`、`agentDefaultModel`；续接还需 `sessionPersistence`、`sessionQuery`、`agentPresets`。注意 `waitForTreeWork`：**要等整棵子代理树安静**才算这一轮结束。

## 2. 普通子代理：进程内 Agent，不是 CLI 进程

`dsh-subagent` 是 provider 机制，随包两种本地后端都在**当前进程内**起子 `Agent`：

| 后端 | 起点 | 能看到 | 看不到 |
| --- | --- | --- | --- |
| `spawn`（工具名 `subagent`） | 空对话 | 只有你写的任务提示 | 父对话的一切 |
| `fork`（工具名 `subagent_fork`） | 父级**已完成轮次**的快照 | 父对话里说完的轮次 | 进行中的那一轮（含发起委派的这次调用）；父级之后的内容也不同步 |

两者共同点：后台运行、工具立刻返回名字、父级收完成通知、子级有自己的持久会话并能 `send_message` / 冷恢复；`origin: 'subagent'`，headless 明确拒绝接管。差异只在初始内容，以及 Web/Desktop preset 里 spawn 开了 `modelSelection`/`modelDiscovery`、fork 关着。

限制与继承：

- 默认 `maxDepth: 1`（只允许直接子代理），`maxActiveSubagents: 8`（每棵树，根不占名额）。
- 默认继承父的 cwd / 会话谱系 / provider / 模型 / 强度 / 输出上限；`agentOptions` 可覆盖。
- **`agentPreset` 只有 spawn 接受**；fork 与外部后端拒绝。所以 fork 子代理的技能面/工具面永远跟父一致。
- 外部后端（ACP、DSH SDK、Codex、Claude Code）是**一次性执行**，没有后续消息。
- 名称：根是 `lead`，子级默认 `agent-N`，完整路径形如 `reviewer/checker`。

## 3. 团队子代理：同一棵树 + 一块任务板

`dsh-agent-team` 不创建新 agent、不隔离工作目录、不跨进程协调：

- 成员就是 `subagent` / `subagent_fork` 起的普通子代理；靠 `list_agents` / `send_message` 互相找。
- 开关挂在**根会话**：`team/mode`（默认关），后代跟随存活根的模式。
- 加的东西：持久化共享任务板（CAS 更新、owner 授权、依赖、`write_scopes` 只作提示不拦截；`maxTasks` 256）。
- Team 不会自动释放任务 owner；`interrupt_agent` 默认不启用。

## 常见误判

| 误判 | 事实 |
| --- | --- |
| 「子代理 = 起个 claude 进程」 | 默认是进程内 Agent；只有外部后端跨进程 |
| 「fork = 在对话中创建」 | 「对话中创建」是两者共同前提；fork 的定义是**带父级已完成轮次** |
| 「fork 会持续同步父对话」 | 一次性快照，之后父级再聊什么都不会到子级 |
| 「fork 继承了父的工具和权限」 | 只继承对话；工具作用域与权限都是新的 |
| 「Team 是另一种 agent」 | 只是同一棵子代理树上的任务板 |

## 未验证

本次只读源码/README 与 `dsh --help`、`dsh --dump-config`，**没有实际跑过** `dsh headless`、spawn/fork 委派或 Team 任务板。真机验证时优先测三件事：headless 续接的 cwd/preset 拒绝分支、fork 的「看不到进行中轮次」、Team 模式的 `team/mode` 默认值。
