# SH3 · 外壳 · 左侧面板 —— 进度

分支 `wp/sh3`（工作树 `~/work/worktrees/dsh-plugins/sh3`）。任务书 `docs/plan/briefs/SH3.md`，
通用规矩 `docs/plan/briefs/M2-RULES.md`。

## 已完成

1. **基线对齐**：`git merge refactor/harness` 到 `a0e1e2c`（SH1 合入 + 集成修补 + SH4 任务书），
   合并前跑过一次全量 verify（12 包 1050 全绿，见 `tools/baseline/verify-baseline.json` 里那次录制）。
   `pnpm install --frozen-lockfile` 装好依赖。
2. **宿主半边**（搬 + 改）：
   - `modules/shell/src/host/leftpanel-state.ts` —— 状态机：文档归一化、按补丁合并的 store、
     node 路由 handler；用 `libs/kernel` 的 `resolveDshHome` / `readJsonFile` / `writeJsonFile`
     （原子写 0600）/ `createGuardedRoutes`（鉴权闸）/ `writeNodeJson`。
   - `modules/shell/src/host/leftpanel.ts` —— Loader 行（`name = 'harness-leftpanel'`、
     `inject = ['webServer']`、`apply`）。
   - `modules/shell/module.json` 加第二行宿主（`subpath: leftpanel` / `id: harness-leftpanel` /
     `entry: src/host/leftpanel.ts`），`manifest:write` 重生成 patch / exports / generated。
3. **浏览器半边**（搬 + 拆 + 改）：`modules/shell/src/client/leftpanel/` 14 个文件（单个 ≤ 400 行），
   入口 `mountLeftpanel()`：constants / messages / types / state / mirror / dom /
   collection(+row/card/overflow) / settings / host-bridge / services / mount / index。
4. **两条既有 bug 修掉**：
   - ① `collection.paint()` 在集合模式关掉或挂载失败时都会 `unmount()`，清掉注入的行、卡片、
     `nav` 上的钉标记、折起的「更多」与文档级监听器；
   - ② store 的读取与合并都放进同一条串行写链（`patch()`），并发 POST `hidden` 与
     `collection` 不再互相覆盖。
5. **测试**：`mod-shell:verify` 15 → 66 条（0 失败 0 跳过）；其中
   `shell.leftpanel-host.test.mjs` 15 条、`shell.leftpanel-client.test.mjs` 29 条、
   `shell.leftpanel.module.test.mjs` 7 条，另在 `shell.module.test.mjs` 里把「只有一行宿主」
   改成「两行（shell + leftpanel）」并加左侧面板行断言。

## 进行中 / 待办

- [ ] `dsh-harness:verify --skip-nx-cache`（含 boundaries / deps / contract-guard 等门禁）
- [ ] `pnpm agent:verify`（12 包基线 1050 → mod-shell 数字变大）
- [ ] 数据兼容实测（旧格式 `left-panel.json` + 两个存储键的旧值）
- [ ] 隔离 DSH 实测（端口 13194，隔离目录 `~/work/tmp/2026-12-23/iso-sh3/home`）
- [ ] 反向验证红→绿（两个 bug 各一段 + 数据文件读写一段）
- [ ] 提交两次（搬 / 改）与 RESULT.md
