# R1 · PROGRESS（发版 · 打包与 GitHub Release 通道）—— 完成

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/r1`（分支 `wp/r1`，基于 `refactor/harness` 的 `7d4b3e1`）。

## 状态：全部完成（验收 1–5 实测通过）

| 步 | 内容 | 结果 |
| --- | --- | --- |
| 1 | 版本 `packages/dsh-harness/package.json` → `0.1.0` | 隔离 DSH 实测 `/health.version` = `0.1.0`；`/api/plugin-updater/state` `installedVersion` = `0.1.0` |
| 2 | 模块资产进包：`tools/harness-manifest/assets.mjs`（单一真源）+ `build.mjs` 拷到 `lib/modules/<id>/assets/` | 129 个资产文件；`npm pack` tarball 181 文件 |
| 3 | 路径候选修到 npm 安装布局（memory / archify / shell）+ 探针 | `tools/release/npm-layout-probe.mjs` 23 PASS / 0 FAIL |
| 4 | 本地打包 `release:pack` + `release.yml` 收敛 | 两个 tgz；workflow 12 步，只 `dsh-harness-v*`，无 npm/市场 |
| 5 | tarball 真实装隔离 DSH（13233 / iso-r1） | 59 PASS / 0 FAIL（8 行 ACTIVE、6 模块、12 页、0 未预期 error） |
| 6 | 文档 | harness README / harness-manifest README / 根 README+AGENTS / dsh-0.3-compat / tools README / distribution README |
| 7 | 反向验证 | 删路径候选 → 探针 13 PASS/10 FAIL；无资产 tarball → 8 PASS/15 FAIL；还原 23 PASS |

## 测试数与基线

- 新增 7 条：mod-memory +2（`paths.test.mjs`）、mod-archify +2（`archify-skill.test.mjs`）、
  dsh-harness +3（`assets.test.mjs` 2 + `bundle.test.mjs` 1）；mod-shell 数量不变（候选数断言 2→3）。
- `pnpm -s agent:verify` → 7/7 门禁 OK；9 包 1186 测试（基线 1179：dsh-harness 31→34、mod-archify 238→240、
  mod-memory 383→385）。**未跑 `record.mjs`**，等主会话重录基线。

## 关键命令（可复跑，输出见 `evidence/`）

```bash
pnpm -s release:pack                 # 构建 + 资产校验 + npm pack → build/release/{dsh-harness-0.1.0,dsh-harness}.tgz
pnpm -s release:probe                # npm 布局探针（23 PASS）
node tools/release/check-tag.mjs dsh-harness-v0.1.0    # 标签/版本校验（一致绿，不一致红）
pnpm -s release:tarball-check        # 13233 / iso-r1 的 tarball 隔离安装验收（59 PASS）
```

## 证据文件（`docs/plan/worklog/r1/evidence/`）

- `verify-batch.log`：九项 verify + manifest:check + build + inventory + eslint + deps + 设计三件 +
  contract-guard + tools:test + dsh-compat（含首跑红→修→复跑绿两段）。
- `npm-layout-probe.log`、`reverse-probe.log`、`tag-check.log`、`tarball-install.log`、
  `check-isolated-default.log`（+ 其 `evidence/` 子目录）、`k13.log`、`agent-verify.log` / `.json`。

## 备注

- 默认 `check-isolated` 仍是 50 PASS（源码目录安装）；tarball 模式 59 PASS（多 9 条：版本/资产/health/updater）。
- `/health.version` 的读法在 `modules/context-domains/src/host/version.ts`（`packageRootOf`），
  不在任务书写的 `modules/memory/src/host/version.ts`（不存在）。
- 地界外事项见 `BLOCKED.md`（全量 `pnpm run verify` 的 devtools worktree 路径断言、`eslint tools` 的
  故意坏样例、dsh-mobile-plugin 不再由 release.yml 发布、`horon-src/` 发布 TODO）。
