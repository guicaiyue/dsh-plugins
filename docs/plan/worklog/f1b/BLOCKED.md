# F1b · BLOCKED

无阻塞项。

## 非本包观察（不阻塞验收，未改）

- `packages/devtools/test/devtools.test.mjs:28` 断言 `repoPaths().root.endsWith('dsh-plugins')`，
  在 `wp/*` 工作树（根目录 `…/dsh-plugins/f1b`）恒红 → 全仓 `pnpm run verify` 里只有
  `devtools:verify` 失败（其余 17 个项目与 lint:design 通过）。属 `packages/devtools` 地界，
  不在 F1b 任务书路径内，未改；合入主工作区后应恢复。
- `tools/baseline/verify-baseline.json` 的 3 个包测试数基线（43 / 114 / 94）低于当前实际
  （44 / 121 / 95）：`agent:verify` 本身通过（只涨即通过），重录归主会话（K1 地界）。
- `packages/dsh-harness/project.json`、`modules/shell/project.json` 的 Nx test inputs 未含
  `libs/kernel/src/**`（既有状况，非 F1b 引入）：改 kernel 后 Nx 缓存可能给出旧结果；本轮验收用
  `--skip-nx-cache` / 直跑 `node --test` 规避。
