# E3 检查 · 通过（隔离页面收敛实测由检查子代理跑，门禁由主会话复跑）

对象：`wp/e3`（`cd7bfc9`，基于 `189dab4`），合入 lead 后复跑。

- 活跃判定统一：新增 `libs/kernel/src/loader-state.ts` 单一实现（`disabled` getter/布尔、`options.disabled`、`fiber.state` 0–5 数字、`'ACTIVE'`/`'active'` 字符串、无 fiber、行缺失）；`registry.ts` 与 `packages/dsh-harness/src/kernel.ts` 共用；`kernel:verify` 114/114（+5）、`dsh-harness:verify` 43/43（+1）。反向：改回旧判定 → dsh-harness 红（42/43），还原绿。
- 驾驶舱收敛注册表：`mergePageSources` 注册表页全留、同 key 槽页忽略（`registry-wins-over-slot`）、停用模块声明 key 的槽页屏蔽（`inactive-module`）、其它 key 扩展页保留；`entry/apply.ts` 同 key 以 `PAGE_REPLACES_SLOT_PRIORITY=-1` 遮蔽槽页并 warn；`entry.test.mjs` 只改那条冲突语义断言（旧「槽优先」→ 新「注册表优先」），其他未动；`mod-shell:verify` 94/94（+1）。
- 隔离实测（`chk-e3` 证据 `probe-convergence-results.json`/`-green.log`）：合成扩展插件同 key + 仅扩展两种页；**14/14 PASS**——12 页顺序与 baseline 一致、同 key 槽页不进标签栏、渲染的是注册表页（`.dsg-root` 在、扩展 DOM 不在）、出现「注册表优先覆盖」warn、`ext-only` 正常渲染、禁用 `harness-shell` 后「设计系统」消失且无残留、其它 11 页 + ext-only 仍在、出现「残留页」warn。
- 合并后 lead 复跑：K13 **17 passed**、`check-isolated` **81 PASS**、`agent:verify` 7/7、1316 条。
- 模块共享件事实清单（RESULT 第 4 节）：archify/context-domains/memory 已用 kernel 的部分与手写重复（env 读取、`FIBER_ACTIVE=2`、原子写）逐条列出；credentials（432 any、自写 fiberStateLabel）与 distribution 归 E2；`entry` 侧 readActiveModules 重复列为遗留。

## 收尾检查（e3-check，2026-12-24 23:5x）与处置

e3-check 对 `wp/e3`（`cd7bfc9`）单分支的结论「不通过」，逐项处置如下（**合并态 lead 已全部消化**）：

- **P1 必修（inventory）**：E3 改 `packages/dsh-harness/src/kernel.ts` 行号 130→135，`libs/dsh-api/{api-inventory.json,dsh-api.md}` 未重生成 → 单分支 `inventory:check`/`dsh-harness:verify`/`agent:verify` 红。lead 合入后已 `inventory.mjs --write` **71 uses / 37 names**，`inventory:check ok`、`dsh-harness:verify` 43/43 绿、`agent:verify` 7/7、1316。
- **P2 非本包**：`tools/design/test` 的 103/1 是 `modules/context-domains/src/client/legacy-copy.ts`（M1 `eb3f3b5` 新增）未进 `extract.test.mjs` 期望清单；lead 已补进快照，**104/104 绿**。
- **P3 文档口径**：`AGENTS.md:16/46`、`README.md:19/28`、`docs/horon/plugins/cockpit-pages.md` 改为「注册表唯一真源；旧槽只作兼容扩展，同 key 注册表优先并 warn，停用不残留」。
- **P4 观察**（保留）：两道闸（同 key 去重 + `declaredPageKeys` 屏蔽）互为兜底；单改一处 UI 不回归（e3-check 实测），已记在报告；`pagesFromSlotEntries` 依赖 `PAGE_REPLACES_SLOT_PRIORITY < 0` 的耦合目前无专门测试，列为遗留。
- 基线：合入后已重录 1316（kernel 114 / dsh-harness 43 / mod-shell 94），`agent:verify` 不再提示可更新。
