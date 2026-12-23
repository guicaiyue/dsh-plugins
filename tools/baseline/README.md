# tools/baseline —— 八个旧包的 verify 基线

M1/K1 录下的「尺子」：合包重构期间，`dsh-cockpit`、`dsh-leftpanel`、`dsh-design-system`、
`dsh-context-domains`、`dsh-horon`、`dsh-plugin-updater`、`dsh-credentials-vaultwarden`、
`dsh-archify-projects` 这八个旧包的验证必须保持 **1136 通过 / 0 失败 / 0 跳过** 的测试口径。

> 原基线是 438（archify 216）。K1 修预存 flake `newProjectId` 时在
> `packages/dsh-archify-projects/tests/unit/routes.test.ts` 补了 1 条「同一毫秒内连续生成也不撞」
> 回归测试，archify 216 → 217、总计 438 → 439；其余七包数字不变。已有测试只增不减。

## 怎么用

重录基线（会先清 Nx 缓存再真跑，约 1–2 分钟）：

```bash
node tools/baseline/record.mjs
```

- 脚本先跑 `pnpm -s nx reset`，再跑
  `pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static`。
- **`nx reset` 的退出码会被检查**：非 0 就写日志并以退出码 1 中止，不运行 verify、不更新基线 JSON
  （避免「缓存没清干净却假装重录」）。
- 原始输出写入 `tools/baseline/verify-run.log`（`.gitignore` 忽略，不入库）。
- 解析后的结果写入 `tools/baseline/verify-baseline.json`（入库）。
- 如果 verify 退出码非 0、输出里出现缓存回放（`existing outputs match the cache`）、
  `Cache: N/M hit` 的 N 不是 0、或任一包 / 总计的测试数与预期基线不一致，脚本仍会写出 JSON
  方便排查，但退出码为 1。

只跑验证、不重录（等价于脚本里的第二条命令）：

```bash
pnpm -s nx reset
pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static
```

## verify-baseline.json 字段

| 字段 | 含义 |
| --- | --- |
| `recordedAt` | 录制时间（UTC ISO） |
| `worktree` | 录制时所在工作树绝对路径 |
| `node` | Node 版本 |
| `commands.reset` / `commands.verify` | 实际执行的命令 |
| `resetExitCode` | `nx reset` 退出码（基线要求 0） |
| `verifyExitCode` | verify 命令退出码（基线要求 0） |
| `logFile` | 原始日志路径（`tools/baseline/verify-run.log`，不入库） |
| `packages[]` | 每包 `{ name, tests, passed, failed, skipped }` |
| `totals` | 八包合计 |
| `expectedBaseline` | 期望总计 `{ tests: 1136, passed: 1136, failed: 0, skipped: 0 }` |
| `expectedPerPackage` | 期望每包测试数 |
| `matchesBaseline` | 是否与期望基线一致（含退出码） |
| `mismatches` | 不一致明细；一致时为空数组 |

## 计数口径

- `node --test` 的 `ℹ tests / pass / fail / skipped` 摘要直接累加。
- `vitest` 的 `Tests  N passed (N)` 摘要按 passed / failed / skipped / todo 解析，总数取括号里的总计。
- `dsh-horon:verify` 不跑测试（只查上游锁定提交、市场条目、包内容），计入 0 个测试；
  它单独 `node packages/dsh-horon/test/host-smoke.mjs` 约 10 秒能过，照旧。

## 规矩

已有测试数只许 ≥ 1136（原 438 + K1 的 1 条回归 + M1 的 K11/K12a/K12b/K13 行为测试 + K4/K5 的 kernel 94 + K6 的 dsh-harness 15）；要改测试口径先改这里的 `EXPECTED` 并说清原因。
不要为了让基线好看去删测试、skip/todo 或减少断言。
