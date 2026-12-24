# K5b BLOCKED

## 1. `/tmp` 满（ENOSPC）导致所有子进程起不来（2026-12-24 17:45 起）

**现象**：`bash` / `glob` / `grep` 工具全部无法启动：

```
Error: cannot start "bash": ENOSPC: no space left on device, mkdtemp '/tmp/dsh-subprocess-launch-XXXXXX'
```

`read` / `write` / `apply_patch` 对 worktree（`/home/...`）仍正常，所以是 tmpfs `/tmp` 被占满，
不是根分区。三个子代理（`mod-memory-selfcheck` / `mod-cred-ctx-selfcheck` / `mod-ads-selfcheck`）同时被卡住。

**影响**：`nx run <proj>:verify`、`node --test`、构建、`check-isolated`、`agent:verify`、
`inventory --write`、`git commit` 全部跑不了；反向红→绿也做不了。

**已做**：17:47 用 `send_message` 告知 lead，请能跑命令的会话看一眼并清理（`df -h /tmp; du -sh /tmp/* | sort -h | tail`）。
可疑来源：并行的 `h1-check` / `n1-check` / `m1-check`（tarball 安装 / Playwright Chromium profile / 隔离 DSH）或
三个子代理并发跑 `node --test` 的临时目录。

**恢复后要立刻做的**（按顺序）：

1. `NX_DAEMON=false pnpm -s nx run kernel:verify`、`dsh-harness:build`、`dsh-harness:typecheck`、`dsh-harness:test`、六个 `mod-*:verify`；
2. `node libs/dsh-api/scripts/inventory.mjs --write`（根行新增 `ctx.inject?.(['tools'], …)` 与 kernel 的 `harness` 读取可能进清单），`inventory:check`；
3. `pnpm -s nx run manifest:check`、`eslint`、`deps`、`contract-guard:verify`、设计三件；
4. `HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-k5b HARNESS_CHECK_PORT=13273 node tools/harness-manifest/check-isolated.mjs`（源码 link 与 `HARNESS_CHECK_TARBALL=<tgz>` 两种都跑）；
5. 反向红→绿（见 RESULT 的「反向验证」节）；
6. `pnpm run agent:verify`（数字如实报，基线待主会话重录）；
7. 提交 + `git status --porcelain | wc -l` + `ss -ltnp` 端口检查 + 清理进程。

**已完成的代码**（不依赖 shell 的写文件都落盘了，见 `PROGRESS.md` 与 `git status`）。

## 2. 不是问题但要知道的两处越界最小改动

- `packages/dsh-harness/tsconfig.json`：`types: ["node"]` + `allowImportingTsExtensions: true`。
  不在任务书列的地界（地界写的是 `src/**`），但不加的话根行一 import `@dsh-harness/kernel`，
  `dsh-harness:typecheck` 就红（kernel 的 `tracing.ts` 用 `process` / 定时器 `unref`、且相对 import 带 `.ts`）。
  与 `modules/*/tsconfig.json` 同一配置，属必要的最小改动，已在 RESULT 里写明。
