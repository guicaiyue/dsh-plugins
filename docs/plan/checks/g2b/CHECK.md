# G2 复验（P0 修复后）· A–E 汇总

2026-12-24，复验集成分支 `refactor/harness` 的 `9084971`（T1+N1+M1+H1+K5b 已合入；基线 9 包 1295）。干净克隆（目录名 `dsh-plugins`）在 `/home/xirizhi/work/tmp/2026-12-23/chk-g2b/`，Node 26.15.1，真实 uv 0.13.9 + Python 3.12，不连真 GitHub。原始日志在 `chk-g2b/out/check/evidence/`（未随仓库入库）。

判据来自原计划 `plugin-merge-dev-plan.html:321` 与用户 2026-12-24 16:10 的口径（不允许把 503/404 降级当通过）。

## 结论：G2 五条判据全部达成（带 3 条环境限定）

| 判据 | 结论 | 证据 |
|---|---|---|
| 快照不变 | 达成 | `baseline --check`「基线 0 条；当前 0 条；无变化」；tokens 66/66 |
| 页面基线不变 | 达成 | 12 页 key/标签/顺序与 `packages/dsh-harness/tests/pages/baseline.json` 一致；`DEFAULT_ALLOWED_FAILURES=[]`、检查器 `ALLOWED_FAILURES=[]`，K13 日志「白名单命中 0 条」 |
| 测试数不少于基线 | 达成 | 9 包 **1295**（kernel 109 / dsh-harness 42 / ui 13 / mod-shell 93 / mod-context-domains 164 / mod-archify 248 / mod-distribution 58 / mod-memory 410 / mod-credentials 158），`agent:verify` 7/7 且每包与 `verify-baseline.json` 相等 |
| 八个旧包目录不存在 | 达成 | `packages/` = `devtools dsh-harness dsh-mobile-plugin protocol remote-engine test-fixtures` |
| 成品包装进全新隔离 DSH，12 页与 Horon 功能真实可用 | 达成 | 见 C 段：tarball 254 文件/186 资产，`check-runtime` **41 PASS**（工具/技能/六页/审核/回退/解剖），K13 **17 passed**，`/dsh-horon/` 404，诊断路由脱敏且含 8 个自检模块 |

## A · 仓库门禁

- `node -v` / `pnpm exec node -v` = `v26.15.1`；`.nvmrc`、根与 `dsh-harness` 的 `engines.node`、`verify.yml`/`release.yml` 全为 26.15.1；`check-dsh-compat` 只认 26.15.1。
- `LANG=zh_CN.UTF-8 pnpm run verify`：**全绿**（18 projects / 29 tasks，含 `dsh-mobile-plugin:verify`）。
- `LANG=C.UTF-8 pnpm run verify`：44 个任务成功，唯一红 = `dsh-mobile-plugin:verify`（既有 flake；`git diff <基线>..HEAD -- packages/dsh-mobile-plugin` 为空，基线同样红；单跑复现 5 次里 1 次失败，详见 `A-mobile-flake.txt`）。**这是既有环境限制，不是本轮引入。**
- `agent:verify` 普通与 `CODEX_THREAD_ID=1` 各 7/7、1295 tests、fail=0/skip=0；`contract-guard:verify` 41/0；`check-tag` 正例/反例（`v0.2.0`、`dsh-horon-v0.1.0` 均干净拒绝）；设计三件、`deps`、`eslint×2`、`tools:test`、`agent:test`、`inventory:check`、`manifest:check`、`build` 全 exit 0。

## B · 打包

- `assemble-horon --repo <pinned clone>` → `99ae275e37b1`；`release:pack` → **254 文件 / 186 模块资产**；tarball 含 `horon-src/{frontend/cli.py,run_gateway.py,backend/llm.py,requirements.lock.txt,LICENSE,NOTICE,.agents/skills/{horon-cli,horon-circuit,horon-plugin}/SKILL.md}` 与 `skills/{三者}/SKILL.md`；无 `web/index.html`、无 `backend/harness/dsh-plugin`。
- 反向：移走 `modules/memory/horon-src` → `release:pack failed: module assets: modules/memory/horon-src 不存在`（exit 1）、`probe` exit 1；还原后 `build` 186 资产、`probe` **30 PASS**。

## C · 发布态真实可用（无外部 Horon 仓库，空 `~/.horon`）

- `check-runtime.mjs`：**41 PASS / 0 FAIL**。真实 `uv` + Python 3.12 + `requirements.lock.txt`；`horon` 工具 `login/create_concept/set when_to_read/list_tags/read_concept` 全成功；技能 `["horon-cli","horon-project"]`（手册正文来自随包源码）；`/dsh-horon/` **404**；`_dsh/{status,graph,maintenance/manual}`、`api/{sessions,reviews,concepts/search,concepts/<id>,neighborhood/<id>,audit}` 全 200；`POST approve` 200、`set` 后 `rollback` 200 且 `when_to_read` 真回退。
- `check-tarball-install`：**90 PASS / 0 FAIL**；`check-isolated`（K5b 后）：源码 link **81 PASS**、tarball **90 PASS**。
- K13（默认与新 tarball 两种模式）：**17 passed**，12 页逐页 0 error / 0 未捕获 / 0 失败请求、白名单 0 条。
- 诊断面：匿名 `/api/harness/diagnostics` 200、脱敏（无 `/home/`、`DSH_HOME`、`node_modules`、堆栈、detail）、含 8 个模块（kernel/tracing + 六业务模块）；span 文件非空且覆盖 registry / diagnostics / `/dsh-horon/*` / `/context-domains/*`。

## D · 迁移（固定旧基线）

- `MIGRATION_OLD_REF=63ba330 check-migration`：**46 PASS / 0 FAIL**（旧八包装齐、旧数据 D1–D6、旧开关/手工绑定映射、只关设计系统→`conflicts` 且 `harness-shell` 仍 enabled、恢复 200、重启保持、卸新装旧回退）。
- `--old-ref deadbeef` → 干净报错；`--old-ref efbfd7e` → 点名缺 8 个旧包目录（新增校验）。

## E · 发布演练（本地 mock）

- `check-release-drill`：**46 PASS / 0 FAIL**。A：按 GitHub Release URL 形状（本地桩）`plugin add` 装 0.1.0 → K13 17 passed；B：`apiBase` 指 mock API，500/坏版本/404 干净失败，真 0.2.0 → `updated`，重启后 `installedVersion` 与 `/health.version` 均 0.2.0；全程无真 GitHub 请求。

## 环境限定（不阻塞 G3，但发布时必须知道）

1. **真 GitHub Actions 未跑**：本机无法执行 runner；`setup-node` 解析 26.15.1、`npm i -g @deepseek-ai/dsh@0.3.0-rc.1` 的 runner 布局只能静态核对（两个 workflow 已加 `Isolate DSH_HOME` 步骤）。建议 G3 前手动 `workflow_dispatch` 一次 dry-run。
2. **`dsh-mobile-plugin` 的既有计时 flake**：整仓 verify 偶尔红在这些用例（基线同样红、与重构无关）；发布门禁建议「单跑失败文件确认」或单独立项修稳。
3. **真实 GitHub Release 下载路径未执行**：演练用的是本地桩（URL 形状一致）；真实 `releases/download/...` 需首发后验证，`release.yml` 已有下载地址自检步骤。

## 另外发现并已修/待跟踪

- **移动端测试写真实 `~/.dsh`**：`packages/dsh-mobile-plugin/test/send-idempotency.test.cjs` 与 `scripts/run-tests.mjs` 已钉住隔离 `DSH_HOME`，两个 CI workflow 也加了 `Isolate DSH_HOME` 步骤；历史运行已在本机 `~/.dsh/storages/mobile-plugin/session-delivery-receipts.json` 留下 `s-1:cm-*` 测试条目（插件状态文件，非配置；未擅自清理，待用户决定）。
- `check-runtime.mjs` 隔离根已支持 `RUNTIME_DRILL_ISO_ROOT` / `RUNTIME_DRILL_K13_ISO_ROOT`（并行检查不再互删）。
