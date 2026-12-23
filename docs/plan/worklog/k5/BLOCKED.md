# K5 · BLOCKED

## 结论：无阻塞（按 M1-RULES 的写法）

任务书要求的一切都在 `libs/kernel/**`、`libs/kernel/package.json`、`pnpm-lock.yaml`、
`tools/**` 之外的地界内做完了；没有动根 `package.json`、`nx.json`、`tsconfig.*`、`eslint.config.mjs`。

## 三件需要知会的事（都不是阻塞）

### 1. `pnpm-lock.yaml` 里除了 `libs/kernel` 的依赖，还多了一节 `packages/dsh-harness: {}`

`libs/kernel/package.json` 加 `@opentelemetry/api` / `@opentelemetry/sdk-trace` 必须改锁文件
（K5 任务书明确允许），跑 `pnpm install` 时 pnpm 顺手把**已经存在但没有 importer 的**
`packages/dsh-harness`（K13 的包）补了一节空 importer。不是我加的包，也没改它的
`package.json`；保留它是为了让锁文件与工作区一致（否则每次 `pnpm install` 都会再写一次）。
如果 K1 想自己接管锁文件，删掉那一节即可，与本包无关。

### 2. 端口 13188 一度被 K13 的返修试验占用（已由主会话协调）

2026-12-23 15:48 K13 的返修试验在 `/home/xirizhi/work/worktrees/dsh-plugins/k13` 里起了一个
DSH：`dsh web --no-open --host 127.0.0.1 --port 13188`、`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-k13-alt/home`。
13188 是 K5 任务书写死的端口。按地界（不碰别人的工作树、不杀别人的进程）我没有去动它，
`libs/kernel/test/e2e/run-dsh.mjs` 在这种情况下会自己拒绝运行并说明原因；报给主会话后
由主会话通知 K13 只用 13187，随后 e2e 一次通过（20/20）。
以后若再撞端口：`ss -ltnp | grep 13188` 看 pid 的 `/proc/<pid>/cwd` 与 `/proc/<pid>/environ` 就知道是谁。

### 3. 测试基线 JSON 的 kernel 数需要 K1 重录（`tools/baseline/` 不在 K5 地界）

第二轮返修把 kernel 测试从 97 涨到 **104**（+7）。`pnpm -s run agent:verify` 现在是 exit 0，
并明确提示「kernel — tests=104 · 基线 97，+7（基线可更新）」「数字只许长不许退：比基线多即通过，
基线 JSON 可另行重录（`node tools/baseline/record.mjs`，归 K1 地界）」。所以**不需要我改**，
但需要主会话/K1 重录一次 `tools/baseline/verify-baseline.json`（合计 1014 → 1021）。
