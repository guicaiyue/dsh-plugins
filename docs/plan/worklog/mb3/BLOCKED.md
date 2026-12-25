# MB3 · BLOCKED

无阻塞项。

- 迁移演练不依赖移动端目录：`MIGRATION_OLD_REF=63ba330` 只 `git archive` 旧八包源码，删 mobile 后
  `check-migration` 仍 **46 PASS / 0 FAIL**，无需 BLOCKED 或回退。
- `release:pack` 需要锁定 commit 的 Horon 源码组装（`modules/memory/horon-src`，gitignore）：本机
  `~/work/upstream/horon` HEAD 不是锁定的 `99ae275`，用临时 worktree 在 `iso-mb3/horon-locked` 组装后已
  `worktree remove`；未改上游工作树。这是环境事实，不是阻塞。
- 交接给 MB1（旧仓）：`docs/mobile/**` 与 `docs/horon/mobile/**` 已随移动端从本仓移除，旧仓需要时从本仓
  历史 `a2a7f58`（或本包父提交 `1631463`）取；`apps/*`、`tailcat-host/`、`packages/{protocol,remote-engine,test-fixtures,devtools}`、
  `tools/mobile/**`、`tools/build-tailcat-helper.mjs` 与 4 个移动 workflow 的源文件同样可在该历史取。
