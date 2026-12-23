# R1 · BLOCKED / 需主会话裁决

无阻塞 R1 验收的硬阻塞（验收 1–5 全部实测通过）。下面是地界外或需要主会话拍板的事项：

## 1. `pnpm run verify`（全量）在 worktree 里红：`packages/devtools` 的路径断言（与本轮无关，预存）

- 命令：`pnpm run verify` → `packages/devtools` 的 `test/devtools.test.mjs:23`
  「从 packages/devtools/src 仍能向上找到仓库根与关键目录（双根）」失败：
  `assert.ok(paths.root.endsWith('dsh-plugins'))`，而 worktree 根是
  `/home/xirizhi/work/worktrees/dsh-plugins/r1`（endsWith `r1`）。
- 原因：该断言写死了主工作区 `~/Projects/dsh-plugins` 的路径形态；任何 `.../dsh-plugins/<wp>` 的 worktree 都会红。
  本轮未改 `packages/devtools/**`（不在 R1 地界），`git diff` 里也不含它。
- R1 验收清单要求的是「`mod-*` 九项 + `kernel` 等 `verify`」，我按清单跑了
  `nx run-many -t verify -p kernel ui dsh-harness mod-shell mod-context-domains mod-archify mod-distribution mod-memory mod-credentials`
  → exit 0；`pnpm -s agent:verify` → 7/7 门禁 OK、9 包 1186 测试。
- 需主会话：在**主工作区**跑一次 `pnpm run verify` 复核（应从红变绿）；或决定把该断言放宽成
  `endsWith('dsh-plugins') || includes('/dsh-plugins/')`（属 devtools/主会话地界，我没动）。

## 2. `eslint modules libs packages/dsh-harness tools` 会扫到故意造错的 selftest 夹具

- R1 验收命令写作 `eslint modules libs packages/dsh-harness tools`。但 `tools/selftest/fixtures/eslint/floating.ts`
  是**故意**违反三条类型规则的坏样例（`tools/selftest/README.md`：日常 lint 入口只跑 `eslint packages apps`，
  `tools/eslint.types.config.mjs` 的 `files` 特意覆盖 `tools/selftest/**` 供 selftest 第 2 组验证红样例）。
- 实测：`pnpm exec eslint modules libs packages/dsh-harness tools` → exit=1，**只有**这 3 条
  `floating.ts` 报错（no-floating-promises / await-thenable / no-misused-promises），与本轮改动无关；
  `pnpm exec eslint modules libs packages/dsh-harness` → exit=0；
  `pnpm exec eslint tools/release tools/harness-manifest` → exit=0（本轮新改的 tools 文件）。
- 我没有改夹具、也没有改 eslint 配置（那属于改验收/放宽门禁）。需主会话确认口径：
  验收命令是否应写成 `eslint modules libs packages/dsh-harness tools/release tools/harness-manifest`，
  或在根配置里给 `tools/selftest/fixtures/eslint/floating.ts` 加显式忽略（selftest 仍用单文件调用验证）。

## 3. `release.yml` 收敛后不再发布 `packages/dsh-mobile-plugin`

- 任务书要求「收成 `dsh-harness` 只走 GitHub Release」，我据此把 `release.yml` 收成只认
  `dsh-harness-v*`，删掉了原矩阵里 `dsh-mobile-plugin` 的 Go 构建、tailcat 助手打包校验与
  `dsh-mobile-plugin-v*` 标签路径。`apps/mobile` 仍由 `release-app.yml`（`mobile-app-v*`）负责。
- 如果还需要从本仓库发 `dsh-mobile-plugin` 的包级 Release，需另开一个 workflow 或恢复条件分支
  （属发版流程设计，超出 R1 授权；需要主会话定）。

## 4. `horon-src/` 仍不进发布包（用户已定：发布形态留 TODO）

- R1 明确：不要把 `horon-src` 打进包，发布形态留着 TODO。tarball 里没有 `horon-src/`，与工作树一致；
  记忆的图谱 / 审核 / 解剖 / 维护页按降级态渲染（隔离 DSH 实测：`/dsh-horon/_dsh/graph` 503、
  `maintenance/manual` 404、`api/reviews` 503、`api/sessions` 503 四条 K13 白名单，页面有降级提示）。
- 要出「带运行时的发布包」，需补旧 `dsh-horon` 的 `scripts/assemble.mjs` 等价物（见
  `docs/plan/worklog/me1/BLOCKED.md`、`docs/plan/worklog/me4/BLOCKED.md`）。

## 5. 小事项

- `docs/plan/worklog/r1/evidence/*.log` 被根 `.gitignore` 的 `*.log` 忽略，已用 `git add -f` 入库（与 ar1 一致）。
- R1 任务书写的 `modules/memory/src/host/version.ts` 不存在；`/health.version` 实际由
  `modules/context-domains/src/host/version.ts`（`packageRootOf(import.meta.url)`）读最近 `package.json`，
  我已在隔离 DSH 实测构建/安装形态报 `0.1.0`（源码树里是仓库根 `0.0.0`）。
- 测试数变化：dsh-harness 31→34、mod-archify 238→240、mod-memory 383→385（合计 1179→1186）；
  mod-shell 数量不变（只改候选数断言）。**未跑 `node tools/baseline/record.mjs`**，基线仍 1179，等主会话重录。
