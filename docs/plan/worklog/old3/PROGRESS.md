# OLD3 · 删掉三个已搬进模块的旧包 —— 进度

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/old3`，分支 `wp/old3`，基线 `ef6bdab`
（`refactor/harness` 最新 HEAD：13 包 1816；K13 已是「模块页面 + 还没迁完的旧插件」装配）。
`pnpm install --frozen-lockfile` 在开工时 exit 0（16 个 workspace 项目），删包后锁文件仍 up to date。

## 清单（1–8）

- [x] 1. 删 `packages/dsh-context-domains`（134 条 → `modules/context-domains`）、
      `packages/dsh-archify-projects`（238 条 → `modules/archify`）、
      `packages/dsh-plugin-updater`（49 条 → `modules/distribution`），测试随包删；
      顺带清掉 `pnpm install` 留下的未跟踪 `packages/dsh-archify-projects/node_modules` 软链。
      `ls packages/` 只剩 `dsh-horon`、`dsh-credentials-vaultwarden`、`dsh-harness` 与 mobile 相关
      （`dsh-mobile-plugin`、`protocol`、`remote-engine`、`test-fixtures`、`devtools`）。
- [x] 2. `tools/baseline/record.mjs`：`PACKAGES` 删三项（10 项），`EXPECTED` 去掉三个旧包
      （horon 360、credentials 110、kernel 104、dsh-harness 30、ui 13、mod-shell 84、
      mod-context-domains 134、mod-archify 238、mod-distribution 49、mod-memory 360），
      `EXPECTED_TOTALS` 1482；历史注记补 OLD3 一行。`tools/baseline/README.md` 同步成 10 项 1482。
      `verify-baseline.json` 没动（留主会话重录）。
- [x] 3. `tools/contract-guard/identifiers.json`：17 条不可变标识的 `source.file:line` 改到模块
      （context 4、archify 10、updater 3），**`value` / `match` 一字未改**；孤儿 mutable
      `package.dsh-plugin-updater`（与另外两条同样失效的 `package.dsh-context-domains` /
      `package.dsh-archify-projects`）按 mutable 规则删掉（DS1 BLOCKED 给的「删或改」二选一里的删）；
      `verification` 文案里指旧包的行号一并改成模块路径。`report.mjs` 重生成
      `docs/contracts/external-identifiers.md`（不可变 41 + 允许变更 11 + 随 M4 搬走 8 = 60 条）。
- [x] 4. 现役引用清干净：`tools/design/install-targets.mjs`（PROJECTS 改 8 个现役项目：2 旧包 +
      modules×4 + libs/ui + mod-shell）、`tools/eslint.boundaries.config.mjs`（OLD_PLUGIN_PACKAGES 只留
      3 个现存旧包；去掉已删 archify lib ignore）、`tools/eslint.types.config.mjs`、
      `tools/depcruise.config.mjs`、`.github/workflows/release.yml` 示例、`nx.json`
      （workspaceBoundaries 去掉已删 archify lib）、`package.json` 描述、`libs/dsh-api/project.json`、
      `libs/dsh-api/scripts/inventory.mjs`、`libs/dsh-api/README.md`、`libs/kernel/README.md`、
      `libs/ui/scripts/kit-types.mjs` 注释、modules/shell 注释、`tools/agent/{lib/files.mjs,lib/docs.mjs,README.md}`、
      `tools/selftest/run.mjs` 注释、`skills/harness/SKILL.md`（无旧名）、`tools/harness-manifest/**`（无旧名）、
      `apps/mobile/runtime/README.md`、`docs/mobile/local-dsh-plan.md`、`docs/dsh-0.3-compat.md`
      （三行改成「已并入 dsh-harness」）、`CODEOWNERS`（SH5 时已改好，本轮复核无旧包路径）。
- [x] 5. 模块文档里「旧包还在 / 删旧包时」改成现状：`modules/archify/{README,AGENTS}.md`、
      `modules/distribution/AGENTS.md`、`modules/context-domains/AGENTS.md`。
- [x] 6. 验证：`dsh-horon` 360、`dsh-credentials-vaultwarden` 110、`mod-context-domains` 134、
      `mod-archify` 238（node 8 + vitest 230）、`mod-distribution` 49、`mod-memory` 360、
      `dsh-harness` 30、`contract-guard:verify` 41 条、`inventory --write && --check`、
      `tools:test` 22、`dsh-compat` exit 0、`deps` exit 0、`eslint` 0、设计三件全过、
      `pnpm agent:verify`（见下「现状」）、`pnpm -s nx run-many -t lint:design` 8 个项目 exit 0。
- [x] 7. K13：`K13_PORT=13215 K13_ISO_ROOT=…/iso-old3 pnpm exec playwright test` → **13 passed**，
      端口 13215 空闲，隔离目录已删。
- [x] 8. 反向验证：`identifiers.json` 的 `route.archify.prefix` `match` 改坏 →
      `contract-guard:verify` exit 1、`FAIL route.archify.prefix`、`MISSING 1 条`；还原 → exit 0、PASS。

## 现状与关键决定

1. **`mod-context-domains:verify` 在干净 checkout 上起不来（本轮修）**：`modules/context-domains/test`
   要读 `packages/dsh-harness/dist/client.js`（构建物，`.gitignore`），但它的 `test` target 没有
   `dependsOn: ["dsh-harness:build"]`（distribution 有、archify 不需要）。首次实跑 27 failed / 107 passed，
   全是 `ENOENT packages/dsh-harness/dist/client.js`。已给 `modules/context-domains/project.json` 的 `test`
   target 补上 `dependsOn: ["dsh-harness:build"]`（与 `modules/distribution` 一致），重跑 134/134 过。
2. **契约守卫 mutable 三条 `package.*` 一并删**：`package.dsh-plugin-updater` 是检查/DS1 点名的孤儿；
   `package.dsh-context-domains`、`package.dsh-archify-projects` 的 source 文件同样已删、`value` 在模块里
   也不存在（旧 npm 包名不迁移）。mutable 组只记录来源、不参与失败判定；三处 source 会永远显示
   「声明源码文件不存在」，故按 mutable 规则删除。若主会话希望保留为「历史上允许变更的包名」，把三条
   source 指到 `modules/*/module.json` 即可恢复（不改 value/match）。
3. **保留的旧名（不是现役路径引用）**：`modules/*/{module.json,package.json,AGENTS.md,README.md,src/**}`
   与 `skills/archify` 里「搬自旧包 dsh-archify-projects」之类是溯源文字；路由前缀 `/dsh-archify-projects`
   与 locale 命名空间 `dsh-archify-projects`、`$DSH_HOME/dsh-archify-projects/` 是**冻结的对外标识值**
   （不可改）；`packages/dsh-harness/{lib,dist}` 是构建物；`docs/plan/**`、`docs/mobile/architecture-review.md`
   （2026-12-20 带日期快照）、`tools/baseline/{README,record}.mjs` 历史注记是历史；`tools/agent/test/
   summary.test.mjs` 里的旧包名是汇总解析器的合成样例。`skills/harness/SKILL.md` 与
   `tools/harness-manifest/**` 本轮已无旧包路径。
4. **`tools/mobile/check-mobile-runtime.mjs` 规则 5 反过来了**：旧规则要求 `DEFAULT_MANAGED` 覆盖所有可发布
   插件（除 updater 自己），并读已删的 `packages/dsh-plugin-updater/lib/config.js`；DS1 之后分发模块只做
   自更新（`SELF_ENTRY` = `dsh-harness`，`DEFAULT_MANAGED = Object.freeze([SELF_ENTRY])`），旧规则在真实树上
   必然红。已改成：解析 `modules/distribution/src/host/config.ts` 的 `SELF_ENTRY` / `DEFAULT_MANAGED`，
   断言 `DEFAULT_MANAGED` 恰好是 `SELF_ENTRY`、`SELF_ENTRY.name` 等于装配包 `dsh-harness` 的包名、不得
   管理任何可发布插件；测试夹具改成现役包集（`dsh-harness`/`dsh-horon`/credentials/mobile-plugin），
   32 条全过；真仓 `mobile-runtime ok: publishable=3 tiers=full:1,partial:1,desktop-only:1 managed=1`。
5. **`K13` 装配脚本的 `buildArchifyStage()` 已删**：`start-dsh.mjs` 还留着一份给已删 `dsh-archify-projects`
   构建副本的步骤，TRUE 树里会 `ENOENT`；模块页面都在 `buildHarnessStage()` 里构建，所以去掉那一步与
   `installPackages()` 里的 archify 特例，同步改 `packages/dsh-harness/tests/pages/README.md`（页面表
   「宿主插件」列：archify/context-domains×2/plugin-updater → `dsh-harness`（模块））。K13 13 passed。
6. **`packages/dsh-harness/tests/pages/start-dsh.mjs` 的 `PACKAGES` 已是三项**（harness、horon、
   credentials-vaultwarden；50b570e 起）——旧头注释还写「五个旧插件」，已改。
7. **没动 `packages/dsh-harness/test/entry.test.mjs`**（另有包在改）。

## 交接

- 提交：`wp/old3` 上 5 个提交（d45806e 删包 → 6958a48 context-domains build 依赖 → 2eae129 门禁/文档 → e485e4b worklog → ff0b17c 锁文件与配置；见 `RESULT.md`）。
- `pnpm-lock.yaml` 删了三个已删包的 importer（`pnpm install --frozen-lockfile` 复核 exit 0）。
- `verify-baseline.json` 留主会话重录（见 `BLOCKED.md` 1）。
- 本轮新增一处模块 `project.json` 改动（`modules/context-domains/project.json` 的 `test.dependsOn`），
  是为让验收项 6 在干净 checkout 上真的成立，已在 `RESULT.md` 与 `BLOCKED.md` 说明。
