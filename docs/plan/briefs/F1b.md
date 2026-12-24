# F1b · 收敛 entry 与 shell 重复的注册表解析 / 活跃判断 / 页面合并职责
工作树 `~/work/worktrees/dsh-plugins/f1b`（`wp/f1b`，基于 `99e287f`）。端口 **13334–13337**；隔离 `/home/xirizhi/work/tmp/2026-12-23/iso-f1b/...`。不碰真实 `~/.dsh`、主工作区；不 push；`modules/memory`、`modules/credentials`、`modules/distribution` 只读。

## 现状（E3 后）
- `packages/dsh-harness/src/client/entry/pages.ts` 有 `readActiveModules`、`readRootActive`、`selectPages`；`modules/shell/src/client/cockpit/registry.ts` 有几乎相同的 `readActiveModules`/`readRootActive`/`readModules`；entry 与 shell 各自 fetch `GET /api/harness/registry`（两次）。
- `modules/shell/src/client/cockpit/pages.ts` 的 `mergePageSources`/`declaredPageKeys`/`pagesFromModules` 与 entry 的 `selectPages` 职责相邻；`packages/dsh-harness/src/client/entry/apply.ts` 的 `PAGE_REPLACES_SLOT_PRIORITY` 与 shell 的合并/优先级耦合。
- `entry/labels.ts` 注释说「不 import kernel/browser 因 tsconfig 不允许 .ts 后缀」——两处 tsconfig 现在都 `allowImportingTsExtensions: true`（过期注释）。
- 共享位：`@dsh-harness/kernel/browser`（`libs/kernel/src/browser.ts` 已导出 registry/locale/self-check，不引 node 内置；shell 已在用）。

## 做什么（model-the-domain + subtract + migrate-callers）
1. 把注册表载荷的单一解析放进共享实现（建议 `libs/kernel/src/registry-payload.ts`，从 `browser.ts` 导出）：`readActiveModules`、`readRootActive`、`readModules`（以及若合适 `activePagesOf`）。entry 与 shell **都改成 import 它**，删各自旧实现（不保留兼容壳）。注意 entry 是 `packages/dsh-harness` 打包产物的一部分：确认 tsdown 构建/虚拟模块/`dsh-harness/client` 产物仍正常，且 `packages/dsh-harness` 的对外导出契约（`contract-guard` 41 条）不受影响。
2. 合并「活跃判定」的重复：客户端侧如仍有 `active===true` 手写判定，改为复用 `libs/kernel/src/loader-state.ts` 导出的判定（`isRowActive`/`rowTokens` 等；该文件不引 node 内置，可进 browser 入口）。不要改宿主侧已统一的实现。
3. 页面优先级与禁用回归：`PAGE_REPLACES_SLOT_PRIORITY < 0` 与 `pagesFromSlotEntries` 的耦合、同 key 注册表优先、模块停用后槽页残留屏蔽（`inactive-module`）、仅扩展 key 保留——补**跨包**测试（entry 侧 + shell 侧各一，或一个共享纯逻辑测试），并跑隔离 DSH 页面实测（K13 17 条 + `check-isolated` 81/90）。
4. 更新 `entry/labels.ts` 过期注释与 `modules/shell` README 的重复说明；如果 entry 与 shell 真的两次 fetch registry，评估合并为一次或共享缓存（仅在能删代码/减请求时做，给出收益）。
5. 约束：不放宽断言；页面基线不变（12 页、顺序、`allowedFailures: []`）；`contract-guard` 41/0；`dsh-harness:verify`、`mod-shell:verify`、`kernel:verify` 数字如实报（新增测试只涨不跌）；`manifest:check`/`build`/`inventory`（改了行号要 `inventory.mjs --write` 并提交）/`eslint`/`deps`/设计三件/`agent:verify` 全过。
6. 写 RESULT：结构变化、pin（哪些测试/实测钉住行为）、等价证明（K13 + check-isolated + 单测反向）、reader-load 变化（删了多少重复行）。
