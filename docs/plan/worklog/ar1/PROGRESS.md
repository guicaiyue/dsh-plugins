# AR1 · 进度（架构建模搬进 modules/archify）

工作树 `~/work/worktrees/dsh-plugins/ar1`，分支 `wp/ar1`，基线 `858f5a2`。

## 做了什么（时间序）

1. **读契约**：`M2-RULES.md`、`AR1.md`、旧包 `AGENTS.md` / `README.md`。
2. **起点核对**：`pnpm -s nx run dsh-archify-projects:verify --skip-nx-cache` → 217 passed / 16 files，exit 0。
3. **建模块**：`pnpm -s nx g tools:add-module archify --name Archify --label 架构建模 --order 16`；
   随后把 `module.json` 的页面 key 从生成器默认 `harness-archify` 改回冻结值 `archify-projects`，
   `client.inject` 改为 `["slots","locale"]`。
4. **搬**：旧包 `src/{host,client,shared}`、`tests/`、`skills/`、`locale/` 搬进 `modules/archify/`；
   `vitest.config.ts` 搬进模块（测试用 vitest 跑，见 RESULT 的「二选一」结论）。
5. **接线**：
   - 宿主行入口 `src/host/index.ts`：`name = 'harness-archify'`、`inject = ['webServer']`、`VERSION = '0.2.3'`；
     路由仍挂 `ROUTE_PREFIX`（`/dsh-archify-projects`），数据目录仍 `$DSH_HOME/dsh-archify-projects/`。
   - preset 注册 `src/host/presets.ts`：旧包 `cordis.patch.yml` 的两行 `@deepseek-ai/dsh-agent-preset`
     改由宿主行 `apply` 里 `agentPresets.register(definition)` 等价声明（`archify-projects` / `archify-projects-ask`，
     名称/order/工具面/skill 根与旧 YAML 同值；旧包共存时先 `list()` 查重、撞车只 warn）。
   - 浏览器贡献 `src/client/install.ts`：注册 `DICT`（`LOCALE_NS` 不变）+ 样式；不再登记 `cockpit.page`
     （改由模块清单 + dsh-harness 入口按需块登记）。页面块入口 `src/client/ArchifyPage.tsx`；
     根 DOM 标记 `data-harness-page="archify:archify-projects"` 落在 `page.tsx` 的 `.dap-page` 上（K13 选择器不变）。
   - 翻译桥：入口块 `install` 把绑定好的 `t` 挂到 `globalThis.__dshArchifyTranslate`，页面块读取；
     避免入口块与页面块共享模块而被 rolldown 多拆一个 `client.*.js` 公共块（会红 `bundle.test.mjs`）。
6. **改**：
   - `config.dshHome()` 走 `@dsh-harness/kernel/host` 的 `resolveDshHome`（仍 `path.resolve`，数据目录字符串不变）。
   - `store.save` / `settings.writeSettings` 用 kernel `writeJsonFile`（唯一临时文件 + fsync + rename，0600）；
     `store.load` / `settings.readSettings` 用 kernel `readJsonFile`（not-found / invalid-json / unreadable 分开，语义同旧）。
   - `locale.ts` 的 zh / en 两张表拆到 `messages-zh.ts` / `messages-en.ts`；`LOCALE_NS` / `DICT` / `MessageKey` 不变。
7. **测试**：
   - 搬来的 16 个文件 217 条 vitest 全绿；新增 `tests/unit/presets.test.ts` 8 条（preset 声明与降级）。
   - `test/archify.module.test.mjs`（5 条）+ `test/archify.host.test.mjs`（3 条）`node --test`：清单/生成物/
     K13 baseline/冻结标识/skills/preset 声明/安装器契约。
   - 修正测试里与类型不匹配的字面量（补 `status/todos/usage`、`diagramIds/todos/usage`、非空断言、
     一处 `readFile(path, 'nope')` 笔误）——**断言一条没改**。
8. **共享测试**：`packages/dsh-harness/test/entry.test.mjs:460` 的 `.find` 误用按 lead 授权改成
   `.filter().flatMap()`（见 BLOCKED / RESULT）。
9. **隔离实测**：`docs/plan/worklog/ar1/iso-smoke.mjs`（只装 `dsh-harness`，端口 13207，DSH_HOME 隔离）→ 绿。
10. **反向验证**：改坏数据目录路径 → 模块 frozen 结构测试红；改坏 `ROUTE_PREFIX` → 红；还原 → 绿（证据在 `evidence/`）。

## 提交

- `c38c3cb` 搬（module + wiring + tests + 生成物 + 锁文件 + 共享测试那一行）
- `5b34e17` 改（kernel 数据目录/原子写 + 文案字典拆分）
- 本工作记录（PROGRESS / BLOCKED / RESULT / evidence / iso-smoke.mjs）单独提交。

## 现状

- `mod-archify:verify` 225 vitest + 8 node（exit 0）；`dsh-harness:verify` 30/30；`dsh-archify-projects:verify` 217/217；
  `pnpm agent:verify` 7/7（9 包 1035）；manifest/inventory/eslint modules/deps/设计三件/contract-guard 全绿。
- 隔离实测：13207 已释放，进程已清、隔离目录已删（证据 `evidence/iso-smoke.json`、`evidence/dsh-web.log`）。
