# R1 · PROGRESS（发版 · 打包与 GitHub Release 通道）—— 完成（含检查退回项）

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/r1`（分支 `wp/r1`）。
基线：`refactor/harness` `cccf60f`（已 ff 合入；主线含 CR2 返修与 ME4，基线 9 包 **1190**）。

## 状态：全部完成

| 步 | 内容 | 结果 |
| --- | --- | --- |
| 1 | 版本 `dsh-harness` → `0.1.0` | 隔离 DSH `/health.version` = `0.1.0`；updater `installedVersion` = `0.1.0` |
| 2 | 模块资产进包（`assets.mjs` 单一真源 + `build.mjs` 拷到 `lib/modules/<id>/assets/`） | **125** 资产文件（memory 18 / archify skills 106 / shell 1）；tarball **177** 文件 |
| 3 | 路径候选修到 npm 安装布局 + 探针 | `release:probe` **22 PASS / 0 FAIL** |
| 4 | 本地打包 `release:pack` + `release.yml` 收敛 | 两个 tgz；workflow 12 步，只 `dsh-harness-v*`，无 npm/市场 |
| 5 | tarball 真实装隔离 DSH（13233 / iso-r1） | **69 PASS / 0 FAIL**（8 行 ACTIVE、6 模块、**12 页逐个打开**、0 未预期 error） |
| 6 | 默认 check-isolated（13235 / iso-r1-check） | **60 PASS / 0 FAIL**（同样 12 页逐个打开） |
| 7 | 检查退回项 | 12 页循环进 check-isolated（默认 54→60、tarball 59→69）；locale 死资产移除（129→125 / 181→177 / 探针 23→22）；门禁口径写进 README；ghost 负向改真命中 |
| 8 | 反向验证 | 删 memory 第 3 候选 → 13 PASS/9 FAIL；无资产 tarball → 8 PASS/14 FAIL；还原 22 PASS/0 FAIL |
| 9 | 文档 | harness README / harness-manifest README / 根 README + AGENTS / dsh-0.3-compat / tools README / distribution README / memory + archify README |

## 关键命令（可复跑，输出见 `evidence/`）

```bash
pnpm -s release:pack                 # 构建 + 资产校验 + npm pack → build/release/{dsh-harness-0.1.0,dsh-harness}.tgz（177 文件 / 125 资产）
pnpm -s release:probe                # npm 布局探针（22 PASS）
node tools/release/check-tag.mjs dsh-harness-v0.1.0    # 标签/版本校验（一致绿，不一致红）
pnpm -s release:tarball-check        # 13233 / iso-r1 的 tarball 隔离安装验收（69 PASS）
HARNESS_CHECK_PORT=13235 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-r1-check \
  node tools/harness-manifest/check-isolated.mjs       # 默认模式（60 PASS）
```

## 证据（`docs/plan/worklog/r1/evidence/`）

`verify-batch.log`（九项 verify + manifest:check + build + inventory + eslint + deps + 设计三件 +
contract-guard + tools:test + dsh-compat + agent:verify）、`npm-layout-probe.log`、`reverse-probe.log`、
`tag-check.log`、`tarball-install.log`、`check-isolated-default.log`（+ 其 `evidence/` 子目录）、`k13.log`。

## 备注

- `agent:verify`：7/7 门禁、9 包 **1190**，与主线重录的基线逐包一致（本轮未跑 `record.mjs`）。
- 默认 `check-isolated` 与 tarball 模式的差别只有 9 条安装形态断言（版本 / 资产 / health / updater /
  受管清单等）；两种模式都写一份最小用户层补丁把 updater `apiBase` 钉到 `http://127.0.0.1:9`（不连真 GitHub）。
- `locale/{en,zh}.json` 只在源树保留，不进发布包（安装形态 `ERR_PACKAGE_PATH_NOT_EXPORTED`，运行文案内联）。
- `/health.version` 的读法在 `modules/context-domains/src/host/version.ts`（`packageRootOf`），
  不在任务书写的 `modules/memory/src/host/version.ts`（不存在）。
- 地界外事项见 `BLOCKED.md`。
