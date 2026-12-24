# H1 · 进度（Horon 运行时随包 + 删旧静态控制台 + 发布态真实行为验收）

工作树 `~/work/worktrees/dsh-plugins/h1`，分支 `wp/h1`，基线 `refactor/harness` @ `efbfd7e`（任务书里写的
`dbf6693` 是 lead 侧的 refactor/harness 顶；本工作树从 `efbfd7e` 拉出）。

## 已完成

1. **组装脚本** `tools/harness-manifest/assemble-horon.mjs`
   - 读 `modules/memory/horon.lock.json`（`Dataojitori/horon` @ `99ae275e37b17977368e70a02809823c1fa4ca0e`）；
   - `--repo <clone>`（默认 `~/work/upstream/horon`）；**校验 HEAD == 锁定 commit**、拒绝改过跟踪文件的工作区；
   - 产出 `modules/memory/horon-src/`（`frontend/`、`backend/`（排除 `backend/harness/dsh-plugin` 与用户
     tag 插件，只带系统插件 `state/action/result/exit`）、`run_gateway.py`、`requirements.lock.txt`、
     `LICENSE`、`NOTICE`、`.agents/skills/{horon-cli,horon-circuit,horon-plugin}/SKILL.md`）
     与 `modules/memory/skills/{…}/SKILL.md`（`skills.ts:49-50` 的模块内兜底路径）；
   - 断言关键文件；两处都进 `.gitignore`。
   - 本机实测：pinned clone（`/home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo`，`git fetch <sha>`）组装
     ok（`horon-src` 868K / `skills` 64K）；用 HEAD≠pinned 的 `~/work/upstream/horon` 跑 → exit 1 且点名两边 commit。
2. **进构建与包**：`assets.mjs` 的 memory 资产换成 `horon-src` + `skills`（去掉 `web/`），新增
   `RELEASE_ONLY_ASSETS`（构建允许缺、发布链路强制有）与 `HORON_REQUIRED_ASSETS`（6 条关键文件）；
   `pack.mjs` 用 `requireReleaseOnly: true` 并在 tarball 里逐条断言；`npm-layout-probe.mjs` 增加 6 条
   `moduleFile` 解析断言 + `bundledSourceAvailable()`（模块新导出，加在 `index.ts`）。
   - 实测：`release:pack` → 240 文件 / 188 模块资产；`release:probe` **30 PASS / 0 FAIL**。
3. **`release.yml`**：pack 前 `actions/checkout` 上游到 `.horon-src`（repo/sha 读 `horon.lock.json`，
   `fetch-depth: 1`）+ `assemble-horon.mjs`，另加一步 `Verify Horon assets are packed` 在 tarball 里
   grep 6 条关键文件。
4. **删旧静态控制台**：`console.ts` 去掉静态文件服务与 `web/` 分支（`/dsh-horon/` → 404 JSON），保留
   `/dsh-horon/api/*` 与 `/dsh-horon/_dsh/*`；删 `modules/memory/web/`；`assets.mjs` 不再带 `web`；
   契约守卫 `storage.horon.theme` 的 `source` 迁到 `modules/memory/src/shared/theme.ts:9`
   （`HORON_THEME_KEY = 'horon:theme'`，value 未改），`route.horon.prefix` 行号随 `console.ts` 迁移。
   `contract-guard:verify` → 不可变 41 条 / 失败 0。
5. **`HORON_UV` / `HORON_PYTHON`**：`local-uv.ts` 的 `findUv` 增加显式入口（默认行为不变），
   `local-files.ts` 允许 `HORON_PYTHON` 指定解释器；`UV_CACHE_DIR` 显式给出时透传（复用本机 uv 缓存）。
6. **发布态真实验收** `tools/release/check-runtime.mjs`（`pnpm -s release:runtime-check`）：装 tarball 进
   全新隔离 DSH（`DSH_HOME`/`HOME` 钉在 `/home/xirizhi/work/tmp/2026-12-23/iso-h1/runtime`，端口 13264，
   K13 用 13265）→ 真准备运行时（真实 `uv 0.13.9` + Python 3.12 + `requirements.lock.txt`）→ 装好的包里的
   `horon` 工具（login / create_concept / set when_to_read / list_tags / read_concept）+ skill provider
   （`horon-cli` + `horon-project`）→ HTTP（`_dsh/{status,graph,maintenance/manual}`、
   `api/{sessions,reviews,concepts/search,concepts/<id>,neighborhood/<id>,audit,reviews/<id>/approve|rollback}`）
   全 200 且数据正确、回退后数据回到已批准版本、`/dsh-horon/` 404 → K13 `K13_PACKAGE_SOURCE=<tgz>` 17 passed。
   共用工具 `tools/release/lib/horon-runtime.mjs`（`runtimeEnv` / `authenticate` / `prepareHoronRuntime` /
   `seedDatabase`）。
7. **K13 白名单 0 条**：`page-catalog.mjs` 的 `DEFAULT_ALLOWED_FAILURES = []`、`baseline.json` 的
   `allowedFailures = []`；`start-dsh.mjs` 起来后真的准备运行时并建空 Horon 库（`backend.db.create_database`，
   即 `hook_gateway` 在第一次会话时调的入口），`pages.spec.mjs` 在运行时没准备好时直接失败（不把
   「没准备好」记成页面问题）。
8. **`check-isolated.mjs`**：不再放行 horon 的 503/404（`ALLOWED_FAILURES = []`、console error 不放行），
   改为真的准备运行时 + 建库 + 逐条断言 `_dsh/graph` / `manual` / `api/{sessions,reviews}` 200、
   `/dsh-horon/` 404。
9. **文档**：`docs/migration-from-eight-plugins.md` 的「不进发布包/降级态」改成「运行时随包 + 首次准备需
   网络 + `HORON_UV`/`HORON_PYTHON`」，并写明旧控制台已删（`/dsh-horon/` 404）；
   `modules/memory/README.md` 增「运行时随包与首次准备」节、资产表与旧控制台说明；根 `README.md` 的
   `modules/memory` 行本来就是「内置 Horon 源码」，无需改（已核）。

## 收尾（已完成）

- 全仓门禁：`pnpm agent:verify` exit 0（9 包 1203 tests / 0 fail；contract-guard 41/0）；
  eslint（modules libs packages/dsh-harness 与 tools/release tools/harness-manifest）、deps、设计三件、
  inventory:check、manifest:check、build 全 exit 0。`pnpm run verify` 的两处红与本包无关（devtools
  worktree 目录名断言、mobile-plugin 并发计时 flake），记在 RESULT/BLOCKED。
- 验收：check-runtime 41 PASS / 0 FAIL；check-tarball-install 75 PASS / 0 FAIL；K13 默认 17 passed、
  tarball 17 passed，白名单 0 条。
- 提交：21cfe4b / d4461f5 / d3f048a / cd886b6（+ 本收尾提交）；RESULT.md / BLOCKED.md 已写。
