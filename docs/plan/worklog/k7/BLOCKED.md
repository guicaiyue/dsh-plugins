# K7 阻塞与「发现但没动手」

## 阻塞

无。K7 的三条命令与反向验证都能在本工作树里跑通。

## 发现但不在 K7 地界的既有问题（只记录，未改）

### 1. `devtools:verify` 在 git worktree 里必红（影响 `--all-projects`，不影响默认门禁）

- 位置：`packages/devtools/test/devtools.test.mjs:28`
- 断言：`assert.ok(paths.root.endsWith('dsh-plugins'), ...)`——依赖**目录名**。
- 现象：本工作树根是 `.../work/worktrees/dsh-plugins/k7`，`paths.root` 以 `k7` 结尾，断言失败：

  ```
  ✖ 从 packages/devtools/src 仍能向上找到仓库根与关键目录（双根）
    AssertionError [ERR_ASSERTION]: root=/home/xirizhi/work/worktrees/dsh-plugins/k7
        at packages/devtools/test/devtools.test.mjs:28:10
  ```

- 影响面：`pnpm -s nx run-many -t verify -p devtools,...` 在**任何** worktree 里退出码 1；
  主工作区（目录名 `dsh-plugins`）与 CI checkout（`dsh-plugins`）不受影响。
- 对 K7 的影响：`agent:verify` 默认只跑基线八包，不受影响；`agent:verify --all-projects`
  在 worktree 里会因它而红（已在 `tools/agent/README.md` 写明）。
- 建议修法（归 devtools 包地界）：把断言换成不依赖目录名的写法，例如
  `assert.equal(paths.pluginRoot, path.join(paths.root, 'packages', 'dsh-mobile-plugin'))`，
  并保留「两个根必须不同」那条。

### 2. `tools/baseline/verify-baseline.json` 记的 439 与当前实际 902 不一致

- 这是 lead 已知并明确交代的口径差异（K1 录 439，K1/K2 之后补了行为测试，实际 902）。
- K7 的处理：不手改基线 JSON（`tools/baseline/` 不在 K7 地界），而是让 `agent:verify`
  按「实际 < 期望才红、实际 > 期望放行并提示基线可更新」比对，并把这条规则写进
  `tools/agent/README.md`。要让棘轮咬到 902，跑 `node tools/baseline/record.mjs` 重录（归 K1）。

### 3. 全仓库 `nx run-many -t verify` 的耗时长

- 非基线项目里 `dsh-mobile-app:verify`（jest 692 条）+ `dsh-mobile-plugin:verify`（1m33s）合计
  约 4 分钟。K7 默认不把它们算进 `agent:verify`，CI 里仍由原有 `nx ... -t verify pack-check`
  步骤跑（`agent:verify` 已跑过的任务命中 Nx 缓存，不重复耗时）。
