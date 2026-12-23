# DS1 · PROGRESS

工作树 `~/work/worktrees/dsh-plugins/ds1`，分支 `wp/ds1`，基于 `refactor/harness` 的 `858f5a2`。
只写 `modules/distribution/**`、`packages/dsh-harness` 三份生成物、`libs/dsh-api` 生成物、
`docs/plan/worklog/ds1/**`、以及按 M2-RULES 同步了 `packages/dsh-harness/test/entry.test.mjs` 2 处（见 BLOCKED）。

## 步骤

1. **读输入**：`M2-RULES.md`、`DS1.md`、旧包 `README.md`/`AGENTS.md`、`lib/*`、`client/client.js`、6 个测试文件、
   页面基线 `packages/dsh-harness/tests/pages/baseline.json`（plugin-updater：key `plugin-updater`、标签「插件更新」、order 40）。
2. **依赖**：`pnpm install --frozen-lockfile --offline`（1.2s，锁文件未改）。
3. **建模块**：`pnpm -s nx g tools:add-module distribution`（生成 modules/distribution 骨架 + 三份装配产物 + 接口清单）。
4. **搬（commit 1 `ff55431`）**：旧包 `index.js`、`lib/*.js`、`client/client.js`、`version.js`、6 个测试文件原样搬进
   `modules/distribution/`；`pack.test.mjs` 换成模块版打包断言；`update-actions.test.mjs` 自检包名改读 `module.json`。
   `pnpm -s nx run mod-distribution:verify --skip-nx-cache` → 38 tests / 0 fail / 0 skip（34 旧 + 4 生成器）。
5. **改（commit 2）**：
   - 宿主：`src/host/{index,config,updater,http,tool,types}.ts`；`shared/{constants,versions,releases,sources,messages,types}.ts`。
     受管清单只留 `dsh-harness`（`SELF_ENTRY`）；旧 `managed` 配置：非本包**忽略并 warn**，本包条目归一化；
     删掉「不更新自己」规则与文案；`plugin_updater` 工具名/参数不变；新增 `POST /api/plugin-updater/update`
     （冻结的 `/api/plugin-updater/state` 行为不变）。
   - 页面：`src/client/{PluginUpdaterPage.tsx,UpdaterItem.tsx,api.ts,view.ts,translate.ts,styles.ts}`，
     单文件 ≤ 400 行，根挂 `dsh-pu-cockpit dsh-ds`，组件走 `.ds-card` / `.ds-btn`，设计门禁 0 违规。
     没有 `install.ts`（见 BLOCKED 第 3 节：否则会抽出共享块让 K6 产物测试红）。
   - `module.json`：页面 key `plugin-updater`、标签「插件更新」、order 40、组件 `src/client/PluginUpdaterPage.tsx`。
   - 测试：31 条旧行为逐条重测 + 3 条替换断言 + 新 `release-e2e.test.mjs`（本地 HTTP 假 Release，检查/安装走通）
     + 模块契约/宿主行/产物断言 → `mod-distribution:verify` 47 tests / 0 fail / 0 skip（检查轮前）。
6. **反向验证**（`evidence/reverse-*.txt`）：
   - A 改坏资产命名（`<pack>-v<version>.tgz`）：47 tests → fail 17，还原 → 47 pass。
   - B 改坏版本解析（忽略 prerelease 比较）：fail 1（versions 用例），还原 → 47 pass。
   - C 受管清单改回多包：fail 5（config/自更新/state/e2e），还原 → 47 pass。
7. **隔离 DSH 实测**（`start-dsh.mjs`，`evidence/isolated-dsh.txt`）：端口 13206、隔离目录
   `/home/xirizhi/work/tmp/2026-12-23/iso-ds1/home`；只装 `dsh-harness`（+ 探针行），假 Release 服务
   （本地 HTTP）当 apiBase；`/api/harness/registry` 有 `plugin-updater` 页面、未认证 state 401、认证 state 200、
   探针 `ctx.tools.getAll()` 名单含 `plugin_updater`、驾驶舱标签含「插件更新」、页面渲染 0 console error；
   清理后端口 13206 空、无 DSH 进程。
8. **检查轮（结论「要加限定条件」）后小修（commit 3）**：
   - `git merge refactor/harness`（FF 到 AR1 复核轮，基线 12 包 1409）；
   - 注释/文档对齐：`messages.ts` 头（50 键=旧 48+新 2、删 12 键、不再注册 locale、不再引用 install.ts）；
     `translate.ts` 头改为事实口径（**DSH 支持共享块 `deps`**，真正红的是 `bundle.test.mjs:85-86` 与
     `entry.test.mjs:297-306`）；README/AGENTS 去掉 `pluginUpdater` 冻结面、`createTranslator` 改成自实现、
     指向 BLOCKED；
   - 死代码：删 `constants.ts` 的 `LOCALE_NAMESPACE` 与 `messages.ts` 的 `flatDictionaries`；
   - 测试口子：补全 12 个被删文案键、键集合钉成恰好 50；`client-selfcheck` 补 2 条 node:vm 真跑产物断言
     （样式注入/清理、5 分钟定时、可见性刷新、503 错误消息、只 require react）→ **49 tests**；
   - BLOCKED 补第 5 节：4 条 contract-guard 条目的 DS2 迁移表（含迁移后行号）与第 6 节小修清单；
   - 隔离 DSH 在合并后主线（12 包）上重跑 PASS；反向 A/B/C 用 49 条重录。
9. **最终验收**：`docs/plan/worklog/ds1/run-acceptance.sh` 全部 exit 0（证据在 `evidence/acceptance/`）：
   `mod-distribution:verify` **49**、`dsh-plugin-updater:verify` 34、`dsh-harness:verify` 30、
   旧四包 83/217/360/110、`manifest:check`、`dsh-harness:build`、`dsh-api:verify`、`eslint modules`、
   `deps`、`boundaries`、设计三件、`contract-guard:verify`、`agent:verify`（7/7，**12 包 1416**；
   基线文件 1409，mod-distribution 47→49 与 mod-archify 233→238 均「基线可更新」）。
