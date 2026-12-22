# Cosyee 对 agent CLI 的管控颗粒度（对照参考）

对象：`~/work/upstream/cosyee` @ `14ff68b`（Claude Code / Agy / Codex / Pi 四引擎的 WebUI + 多端客户端）。这里只记结论与依据，作为 DSH 侧的对照。

## 1. 三个圈

| 圈 | 管什么 | 主要手段 |
| --- | --- | --- |
| 注入 | 它「想」干什么 | `--append-system-prompt`（每次启动重拼）、skill 开关与正文注入、`--mcp-config`、6 个 CLI hook |
| 编排 | 何时干、干多久、花多少、谁干 | 进程与 resume、回合中断、队列（steer / later）、上下文压缩、额度换号、子代理路由、配置空间 |
| 拦截 | 干了会不会被拦 | 权限两档（auto / plan）、`permissions.deny` 工具名、排空与压缩两个时机 |

**厚度在编排，拦截很薄。**

## 2. 落在哪一级（只列关键的）

| 粒度 | 能力 | 依据 |
| --- | --- | --- |
| 进程 | 一会话一 `claude` 进程；kill（中断 5 秒后杀树）、resume、排空（工具边界，180 秒） | `server/src/claude/runner.ts`、`drain.ts` |
| 回合 | `interrupt`、`queue mode next/later`、撤回未开始的、`--replay-user-messages` | 同上 |
| 工具调用 | `can_use_tool` 只为 `AskUserQuestion` / `ExitPlanMode` 停住问人；`EnterPlanMode` 放行并切 plan；其余自动放行 | `onCanUseTool` |
| 工具名 | `permissions.deny` 热更新（`apply_flag_settings`）；启动时被关的工具运行中开不回，等压缩重建 | `liveApply` |
| 单次调用闸门 | PreToolUse hook 回调宿主 `onGateHook` → `gateReason(tool, input)`，**收了 input 但不用**（形参 `_input`） | `claude/notices.ts` |
| 参数级 | 唯一一处：agy/codex 的 plan 模式只读命令正则白名单 | `engine/kit/plan.ts` |
| 子代理 | 原生 `Agent/Task/SendMessage/Team*` 全禁，只能走 `mcp__cosyee__delegate*`；每类型可绑引擎/账号组/模型/强度/回退 | `delegate/mcp.ts`、`shared/src/protocol.ts` |

## 3. 关键边界

- `auto` = `bypassPermissions`，等价跳过确认；不存在第三种权限档。
- 没有逐工具 allow / ask / deny 三态，工具只有开/关。
- CLI 的 settings 本可写 `Bash(rm:*)` 这类带参数规则，但 Cosyee 下发的 deny 只写整条工具名，自己检测时也只认整条（`isDenied` 注释明说不含带参数规则）。
- `confirm_intent` 是模型自愿调用；超时按原理解执行，不阻塞工具。
- 排空与 PreCompact 是它唯一能「在时机上」介入的两处。

## 4. 与 DSH 对照

| 维度 | Cosyee | DSH |
| --- | --- | --- |
| 会话 | 一个 CLI 进程 | 进程内 `Agent` 对象 |
| 单次调用判定 | 名字级（hook 收了参数不用） | 参数级（`tools/pre-execute` 拿 `exec.arguments`） |
| 三态 | 无 | `allow / deny / ask / cancel` + 单调 `guard` |
| 兜底 | 无 | OS 沙箱（read-only / workspace-write / danger-full-access，fail-closed） |
| 子代理 | 自建 delegate，原生全禁 | provider 机制（spawn / fork / 外部），in-process |
| 审计 | 事件流 + 过程记录 | `approval/asked`、`approval/decided` + 会话日志 |
| 反过来做不到 | 不能改参数（只能 allow/deny/ask） | 不能改写 `exec.arguments`（设计取舍，改写仍是 proposed note） |

## 一句话

Cosyee 是「把 CLI 包起来、在进程边界外打补丁」，所以拦截只能到工具名；DSH 是「工具执行本来就在自己手里」，所以拦截能到参数和 ask，但代价是没有天然的会话级进程隔离。
