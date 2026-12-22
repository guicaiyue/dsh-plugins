# Horon 参考笔记 · DSH 的 agent 运行与技能加载（2026-12-21）

这个目录放「下次直接能用」的结论：DSH 怎么起 agent、技能从哪来、哪些开关真能拦住它，以及 Cosyee 那套管控的对照。每条都标了依据（包名 + 文件/符号）和验证状态，不重复官方 README。

取数环境：DSH `0.3.0-rc.1`（`dsh -V`）安装在 `/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/`；Cosyee 参考 `~/work/upstream/cosyee` @ `14ff68b`。

## 一页速查

| 问题 | 结论 |
| --- | --- |
| 怎么像 CLI 一样跑一轮 | `dsh headless "任务"`；任务也可走 stdin（`-`）。`--json` 出 NDJSON，`--session-id` 续接 |
| 会话是进程吗 | 不是。DSH 会话 = 进程内的 `Agent` 对象；只有 headless / ACP / SDK / 外部子代理后端跨进程 |
| 普通子代理怎么起 | 进程内：`spawn`（空对话）或 `fork`（父级**已完成轮次**的快照，看不到进行中那轮，之后不同步） |
| 团队子代理是新东西吗 | 不是。`dsh-agent-team` 只是在同一棵子代理树上加一块共享任务板，默认关 |
| 技能从哪来 | 六个磁盘根 + 插件运行时注册；`dsh-skill-filesystem` 读盘，`dsh-skill` 合并裁决，`dsh-tool-skill` 发目录和加载工具 |
| 什么最能拦住「它看到某个 skill」 | `excludedSkills`（无条件）＞ 同名 shadow（跨层最近层赢）＞ 换 preset ＞ 根/rank/cwd ＞ frontmatter |
| 运行时注册会绕过限制吗 | 绕过磁盘层全部；同层同名按先到先得（后注册只 warn） |
| 目录没了就安全了吗 | 没有。目录只是名字+描述；`skill` 工具没了也挡不住 `bash cat`（沙箱只管写） |

## 文件

| 文件 | 内容 |
| --- | --- |
| [dsh-agent-runtime.md](./dsh-agent-runtime.md) | 起一轮 agent 的三条路（headless / 进程内 API / 子代理与 Team）、继承与容量、会话边界 |
| [dsh-skill-loading.md](./dsh-skill-loading.md) | 技能根与 rank、三层职责、扫描规则、限制五档、运行时注册绕过条件、本机实测清单 |
| [cosyee-control-notes.md](./cosyee-control-notes.md) | Cosyee 的「注入 / 编排 / 拦截」三圈对照，以及它停在哪个颗粒度 |

## 本仓库插件的落点（`dsh-context-domains`）

现状（`packages/dsh-context-domains/lib/apply.js`）：工具走 `agent.ctx.tools.restrict({ deny })` + `tools.guard`；技能走 agent scope 的同名 runtime stub（`modelInvocable:false`）；压缩阈值走运行期改写 `compaction` 引擎的 `modelPolicies`。

两处已知缺口（2026-12-21 实测）：

1. `managedPresets` 默认值是 `['standard','ptc','minimal','cordis']`，**漏了 `chat`**（`lib/config.js`）。chat 目前没挂 skill 两件套，影响小；一旦挂上就变成不归管的会话。
2. 治理门 `managesPreset()` 对「没有 preset」返回 false，所以 **headless 会话永远不归管**（headless profile 不声明 preset）。

## 一句话

DSH 的厚度在「工具执行流水线」和「组合层」：能按参数判 allow/deny/ask、能按 preset 换整套技能与工具面；弱在「会话之间没有进程边界」，所以跨会话隔离只能靠组合（preset）和 scope，不能靠起进程。
