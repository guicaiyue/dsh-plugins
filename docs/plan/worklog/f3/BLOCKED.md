# F3 · BLOCKED

## 阻塞

无。

## 非阻塞观察（未改，留主会话裁决）

1. **`tools/generators/drill.mjs` 默认模式的期望与新门禁冲突**：drill 在 `add-module` / `add-page` 后跑
   `agent:verify` 并期望 exit 0；F0 已实测加页会让 `mod-memory` 的跨模块顺序 pin 红（1 条），本包又把
   `workspace-tools:pages` 接进 `agent:verify`（新页不在 `page-catalog.mjs` / `baseline.json`，必红）。
   这是 F0 8.4 的设计意图（允许红但必须点名要改的文件），所以没改 drill，也没放宽门禁；只验生成物可用
   `node tools/generators/drill.mjs --skip-verify`。若主会话希望 drill 默认继续绿，需要让 drill 显式期望
   `pages` 门禁红（或改用 `--skip-verify`），这属于演练脚本口径调整，未擅自改。
2. **K13 `page-catalog.mjs` 的 `source` 行号 6/12 过期**（F0 4.3 记录）：`pages-check` 按设计不看行号，
   改 `page-catalog.mjs` 的 `source` 又要同步 `baseline.json`（归主会话、且本轮不许重录），所以保持原样。
3. **基线数字仍是 1316，实际 1344**：按任务书不重录 `tools/baseline/verify-baseline.json`；
   `agent:verify` 如实报「5 个包实际数大于基线（基线可更新）」并通过（数字只许长）。
4. **全仓 `pnpm run verify` 的 mobile 计时 flake**：本次失败在
   `packages/dsh-mobile-plugin/test/{feedback-watch,mirror-push-recovery,mirror-tick-budget}.test.cjs`，
   F0 审计已记录同类 flake（当时 2 条，本次 3 条）；与合包/本轮改动无关，未重跑规避。
5. **`kernel:verify` 仍触发 5 个 workspace 门禁**：`targetDefaults.verify.dependsOn` 是仓库级约定；
   `kernel:verify` 自身 inputs 已缩到本包 + tsconfig（改模块 TS 后本任务命中缓存），但
   `nx run kernel:verify` 仍会跑 boundaries/deps 等（它们的 inputs 本来就扫 modules/libs）。未改
   targetDefaults，避免影响所有 verify target；若要彻底隔离，需主会话决定是否给 kernel 单独的
   `verify` 约定。
