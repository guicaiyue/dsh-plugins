# K7 进度（三条 agent 入口命令）

工作树 `~/work/worktrees/dsh-plugins/k7`，分支 `wp/k7`（基于 `refactor/harness` 4482d4e）。

## 当前状态：第一轮已合入，检查后第二轮修补完成

| 轮次 | 提交 | 内容 |
| --- | --- | --- |
| 1 | `6f6b583` | tools/agent 三条命令（context / impact / verify）+ 根 scripts + CI 接线 |
| 1 | `0e5fc8b` | 工作记录（PROGRESS / BLOCKED / RESULT） |
| 2 | `2ec6e07` | verify-target-missing、verify-empty、baseline-total-regression、去掉 Nx 推断的 agent:verify、.dsh/skills、gitnexus 非 git、标识 usage 收紧、文档「还有 N 篇」、CI 缓存 key |
| 2 | `7aae176` | tests=0 一律 verify-empty（不看基线期望值） |
| 2 | 本轮收尾提交 | 摘要一致性（失败错误计入「未通过」）+ README/BLOCKED/RESULT/PROGRESS |

## 第一轮验收（六个提交里前两个）

| 步骤 | 状态 |
| --- | --- |
| `pnpm agent:context packages/dsh-cockpit/client.js` | OK（3 测试 / 0 import 方 / 3 引用 / 3 标识 / 3 文档） |
| `pnpm agent:impact packages/dsh-context-domains/lib/paths.js` | OK（8 文件 / 3 直接 importer，与 rg 一致） |
| `pnpm agent:verify`（八包 902） | exit 0，7/7 门禁 |
| 反向：删 archify `git.test.ts` | 红（baseline-regression 196 < 217）→ 改回绿 |
| 反向：cockpit 一个测试文件全 `test.skip` | nx exit 0，agent:verify 红（tests-skipped）→ 改回绿 |

## 第二轮（回应 `docs/plan/checks/k7/CHECK.md`）

| 检查项 | 状态 | 证据 |
| --- | --- | --- |
| 基线包缺 verify 目标 → 硬失败（GAP-3） | 完成 | 副本删 `dsh-leftpanel` 的 `scripts.verify` → exit 1，`verify-target-missing` |
| 期望 0 的包可静默消失（GAP-2） | 完成 | 副本把 `dsh-horon` 的 verify 换成 `exit 0` → exit 1，`verify-empty`（902→542） |
| 合计兜底 | 完成 | `baseline-total-regression`（整份基线范围才比；affected 子集不比）+ 自测 |
| Nx 推断 `agent:verify` | 完成 | `tools/agent/package.json` 去掉 `scripts`；`nx show project agent` targets = test/context/impact/agent-verify；`--with-target verify` 无 agent |
| `.dsh/skills` 漏报 | 完成 | context-domains 目录 → `3 个 skill`（cdx-check / cdx-release / cdx-task） |
| gitnexus 非 git 仓库误判 | 完成 | 无 `.git` 副本 → `not-a-git-repo`，summary 与 item 一致 |
| 标识 usage 误报 | 完成 | 同一行只认最长匹配；paths.js 只剩 1 条 declaration |
| 文档 11 报只印 10 | 完成 | 补 `note …还有 1 篇文档未列出（共 11 篇）` |
| README cache / 全部目标口径 | 完成 | 改为显式 4 target：三个 `cache:false` + `test` `cache:true` |
| `--all-projects` 归因 | 完成 | BLOCKED §1 + README：任何 checkout 都会红（remote-engine 8 skip、devtools 目录名、mobile-plugin 环境 skip + 级联） |
| 基线重录（归 K1 / 主会话） | 未做（不在 K7 地界） | README 写明顺序：先 `node tools/baseline/record.mjs`，再 `pnpm agent:verify` |
| 自测 | 26 条（+10） | `node --test`（cwd=tools/agent），全绿 |

## 关键决定（两轮累积）

1. `agent:verify` 默认 nx 范围 = 基线八包（`verify-baseline.json` 的键）；`--all-projects` 恒红已如实记录。
2. 基线口径：`tests=0` → `verify-empty`（不看期望值）；`0 < tests < 期望` → `baseline-regression`；
   `tests > 期望` → 绿 + 提示可更新；缺 target → `verify-target-missing`；合计兜底 `baseline-total-regression`。
3. `impact` 的越界只 `warn` 不 `fail`（仓库有按设计豁免的越界 import，拦截归 `workspace-tools:boundaries`）。
4. 文本引用 `basename` 只在同一 Nx 项目内采信，跨项目丢弃并计入 `note`。
5. 对外标识同一行只认匹配最长的标识（通用正则会被更具体的匹配压掉）。
