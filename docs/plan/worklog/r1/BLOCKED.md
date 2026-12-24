# R1 · BLOCKED / 需主会话裁决

无阻塞 R1 验收的硬阻塞（验收 1–5 全部实测通过；R1 检查退回的三条尾巴已补完）。

## 1. `release.yml` 收敛后不再发布 `packages/dsh-mobile-plugin`（需主会话确认）

- 任务书要求「收成 `dsh-harness` 只走 GitHub Release」，我据此把 `release.yml` 收成只认
  `dsh-harness-v*`，删掉了原矩阵里 `dsh-mobile-plugin` 的 Go 构建、tailcat 助手打包校验与
  `dsh-mobile-plugin-v*` 标签路径。`apps/mobile` 仍由 `release-app.yml`（`mobile-app-v*`）负责。
- 如果还需要从本仓库发 `dsh-mobile-plugin` 的包级 Release，需另开一个 workflow 或恢复条件分支
  （属发版流程设计，超出 R1 授权；需要主会话定）。

## 2. `horon-src/` 仍不进发布包（用户已定：发布形态留 TODO）

- R1 明确：不要把 `horon-src` 打进包，发布形态留着 TODO。tarball 里没有 `horon-src/`，与工作树一致；
  check-isolated 12 页逐个打开时「Horon 图谱」显示「Horon 运行时源码不存在（…node_modules…）」、
  「审核 / 解剖」显示「Horon runtime is not ready」、维护页 manual 404，四条 K13 白名单放行。
- 要出「带运行时的发布包」，需补旧 `dsh-horon` 的 `scripts/assemble.mjs` 等价物（见
  `docs/plan/worklog/me1/BLOCKED.md`、`docs/plan/worklog/me4/BLOCKED.md`）。

## 3. 已解决、不再是阻塞（记口径）

- **整仓 `pnpm run verify` 的目录名口径**：`packages/devtools/test/devtools.test.mjs` 断言
  `paths.root.endsWith('dsh-plugins')`，worktree（`…/dsh-plugins/r1`）里该包会红；CI clone 就是
  `dsh-plugins`，主工作区副本全量 18 projects/29 tasks 已由检查证明全绿。已写进根 `README.md`「开发」的
  「门禁口径」与 `packages/dsh-harness/README.md`「验证」。worktree 验收按九项 `nx run-many -t verify` 跑。
- **`eslint … tools` 命中故意坏夹具**：`tools/selftest/fixtures/eslint/floating.ts` 是 selftest 第 2 组的
  坏样例（`tools/selftest/README.md` 说明日常 lint 不扫 fixture）。口径已写进同一处 README：
  `eslint modules libs packages/dsh-harness` + `eslint tools/release tools/harness-manifest`（都 exit 0）。
- **`locale/{en,zh}.json` 死资产**：已从 `assets.mjs` 删除（安装形态按包 `exports` 读不到，
  `ERR_PACKAGE_PATH_NOT_EXPORTED`；运行文案在构建内联字典里），源树保留；tarball 资产
  129→125、文件 181→177、探针 23→22，各文档与计数已同步。
- **`assets.test.mjs` 的 ghost 负向**：确认不是空转（`validateAssetManifest(root, [{id:'ghost'}])` 真返回
  「资产清单列了不存在的模块 memory/archify/shell」3 条），已改成 `deepEqual` 精确断言，并补一条
  「模块清单里多一个没有资产的模块合法」的反向。

## 4. 小事项

- `docs/plan/worklog/r1/evidence/*.log` 被根 `.gitignore` 的 `*.log` 忽略，已 `git add -f` 入库（与 ar1 一致）。
- `modules/memory/src/host/version.ts` 不存在；`/health.version` 实际由
  `modules/context-domains/src/host/version.ts`（`packageRootOf(import.meta.url)`）读最近 `package.json`，
  隔离 DSH 实测构建/安装形态报 `0.1.0`（源码树里是仓库根 `0.0.0`）。
- 测试数：本轮改动不增不减（dsh-harness 35、mod-archify 240、mod-memory 385、其它包不变），
  `agent:verify` 与主线重录的基线 1190 逐包一致；未跑 `record.mjs`。
