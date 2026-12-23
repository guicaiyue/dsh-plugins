# K7 阻塞与「发现但没动手」

## 阻塞

无。K7 的三条命令、门禁与反向验证都能在本工作树里跑通。

## 发现但不在 K7 地界的既有问题（只记录，未改）

### 1. `--all-projects` 在当前仓库的任何 checkout 里都会红（不是 worktree 特有）

检查报告（`docs/plan/checks/k7/CHECK.md` 限定条件 5）纠正了本文件上一版的归因。实测三条：

| 项目 | 现象 | 原因 |
| --- | --- | --- |
| `remote-engine` | 恒 `skipped=8`（`tests 25 / pass 17 / skipped 8`） | `packages/remote-engine/test/shared-parity.test.cjs` 的 8 条用例需要仓库根 `lib/shared`、`lib/remote`，本仓没有 `lib/`（**主工作区同样 skip**） |
| `devtools` | `fail=1`（只在 git worktree 里） | `packages/devtools/test/devtools.test.mjs:28` 断言仓库根**目录名**以 `dsh-plugins` 结尾，worktree 目录名是 `k<N>` |
| `dsh-mobile-plugin` | `fail=1` + `skipped=5`（本机） | 其 `test:packages` 会 `pnpm --filter devtools test`，被 devtools 的断言级联成 fail；5 条 skip 依赖 IPv6 环回 / 私网网卡，属环境 |

`agent:verify` 对**非基线包**也按 `failed>0 / skipped>0` 判错，所以 `--all-projects` 在任何 checkout 都 exit 1。
这不影响默认门禁（默认只跑基线八包），也不是 K7 能改的（改 `remote-engine` 的用例或 `devtools` 的断言都在别包地界）。

- 对 `agent:verify` 的影响：无（默认 scope 是基线八包）。
- 建议修法（归对应包地界）：`devtools` 的断言改成不依赖目录名（例如
  `assert.equal(paths.pluginRoot, path.join(paths.root, 'packages', 'dsh-mobile-plugin'))`，保留「两个根不同」那条）；
  `remote-engine` 的 8 条 skip 要么补 fixture 要么改成显式条件 skip 并在基线里记口径。
- 文档已同步：`tools/agent/README.md` 的「跑哪些包」写明 `--all-projects` 在任何 checkout 都会红、只作手动全量体检。

### 2. `tools/baseline/verify-baseline.json` 记的 439 与当前实际 902 不一致

- K1 录 439，K1/K2 之后补了行为测试，实际 902（cockpit 15、leftpanel 69、design-system 14、
  context-domains 83、updater 34、vaultwarden 110、horon 360、archify 217）。
- 后果：按「实际 > 期望即通过」的口径，八个基线包里只有 archify（217）与 vaultwarden（110）
  的「删测试必红」成立；leftpanel 删掉 12 个测试（69→57）仍绿（检查报告 GAP-1）。
- K7 的处理：不手改基线 JSON（`tools/baseline/` 归 K1），比对规则与「先 `node tools/baseline/record.mjs`
  重录、再跑 `agent:verify`」写进 `tools/agent/README.md`；agent 里不写死期望数字。
- 主会话在 M1 收尾时重录到 902，之后八个包全部咬得住。

### 3. `dsh-horon` 基线期望 0 时「verify 被置空」曾放行（K7 已修一部分）

- 检查报告 GAP-2：把 `dsh-horon` 的 `verify` 换成 `node -e "process.exit(0)"`，360 个测试消失
  （902→542），`agent:verify` 仍 7/7 绿——因为基线期望是 0，`0 < 0` 不成立。
- K7 的修补：新增 `verify-empty`（期望 > 0 且实际 0 → 红）与 `baseline-total-regression`
  （整份基线范围都跑时，合计 < 基线合计 → 红）。horon 期望为 0 的这条只能靠**重录基线**钉住
  （重录后期望 360，`verify-empty` 立刻红）；README 已写明。
- 残余：在基线重录前，期望 0 的包仍无法区分「verify 坏了」与「本来就不跑测试」——这是基线数据问题，
  不是判定逻辑问题。

### 4. 全仓库 `nx run-many -t verify` 的耗时长

- 非基线项目里 `dsh-mobile-app:verify`（jest 692 条）+ `dsh-mobile-plugin:verify`（约 1m33s）合计
  约 4 分钟。K7 默认不把它们算进 `agent:verify`，CI 里仍由原有 `nx ... -t verify pack-check`
  步骤跑（`agent:verify` 已跑过的任务命中 Nx 缓存，不重复耗时）。
