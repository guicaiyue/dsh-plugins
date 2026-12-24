# H1 检查报告 · Horon 源码/手册/许可随包 + 删旧静态控制台 + 发布态真实运行验收

**总判断：通过（附 2 条限定条件）** —— 被检查对象：集成分支 `refactor/harness` 的 `dfe7316`（含 H1 `21cfe4b` / `d4461f5` / `d3f048a` / `cd886b6` / `9086480`）。核心结论我自己复跑得住，而且**端到端复跑过一次**（`run-check.sh` 全绿，唯一红是与 H1 无关的 mobile 计时用例）：Horon 源码/手册/许可真的进了 tarball、旧静态控制台真的删了（`/dsh-horon/` 404）、**全新隔离装 tarball** 的 DSH 上用真实 `uv` + Python 3.12 + 依赖 + 真实数据把工具/审核/回退/解剖/手册跑通、K13 两种模式各 17 passed 且白名单 0 条、`check-isolated` 75/0、全量门禁 9 包 1224 tests。限定条件见 §9。

检查者工作根 `/home/xirizhi/work/tmp/2026-12-23/chk-h1/`（干净克隆 `chk-h1/dsh-plugins`，`git checkout dfe7316`）；证据 `chk-h1/out/check/evidence/`（`25-run-check-full.log` 是端到端那次的全日志）；复跑脚本 `chk-h1/out/check/run-check.sh`。端口只用 13277–13280。**没有**往任何工作树提交、没有 push/打标签、没有动主工作区 `/home/xirizhi/Projects/dsh-plugins`。

**关于 dfe7316 之后**：我定稿时集成工作树 HEAD 已前进到 `6202c59`（K5b / N1 / 基线 1295 等 8 个提交，其中 53 个文件变动、包含 H1 地界里的 `check-runtime.mjs` / `check-isolated.mjs` / `page-catalog.mjs` / `modules/memory/**`）。本报告**只对 `dfe7316` 负责**。我顺手核了新 HEAD 的三处：`check-runtime` 隔离根已改成 env 可覆盖（`RUNTIME_DRILL_ISO_ROOT` / `RUNTIME_DRILL_K13_ISO_ROOT`，即我下面提的那条已被 `02c4879` 修掉）；`DEFAULT_ALLOWED_FAILURES` 仍 `[]`、`baseline.json allowedFailures` 仍 `[]`、`check-isolated` 的 `ALLOWED_FAILURES` 仍 `[]` 且 `isAllowedFailure = () => false`；`assets.mjs` 的 `RELEASE_ONLY_ASSETS` / `HORON_REQUIRED_ASSETS` 未变。**新 HEAD 的完整验收不在本报告范围内。**

> **事故记录（已恢复，两条未验证项已补跑）**：17:46–18:41 主机 `/tmp`（tmpfs）被占满，所有起子进程的工具报 `ENOSPC ... mkdtemp '/tmp/dsh-subprocess-launch-XXXXXX'`，两条探测当时标「未验证」。18:41 `/tmp` 清出 16G 后，我**重做干净克隆并补跑了三件**：mobile 单跑、残留核对、`run-check.sh` 端到端；下面 §7/§8 是补跑后的实际结论，不再是「未验证」。补跑期间发现我的旧克隆（含被我截断的 tarball 与 `node_modules/typescript`）已被整目录删除，于是重克隆、重 `pnpm install`、重 `release:pack` —— 现在没有任何被截断的损坏文件（收尾时又删掉了 `build/release` 与 `node_modules`，见 §8）。

---

## 1. `assemble-horon`：从 pinned clone 组装，内容与排除项（自跑）

```
$ node tools/harness-manifest/assemble-horon.mjs --repo /home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo
assemble-horon ok: 99ae275e37b1
  horon-src: modules/memory/horon-src
  skills   : modules/memory/skills（horon-cli, horon-circuit, horon-plugin）
exit=0
```
（`evidence/01-assemble.log`；`25-run-check-full.log` 第 5 行同）

- 文件数：`horon-src` **69** 个、`skills` **3** 个（`horon-cli` / `horon-circuit` / `horon-plugin` 各一份 `SKILL.md`）。
- 顶层：`backend/ frontend/ LICENSE NOTICE requirements.lock.txt run_gateway.py`。
- 关键文件逐条存在：`frontend/cli.py`、`backend/llm.py`、`backend/web_api.py`、`run_gateway.py`、`requirements.lock.txt`、`LICENSE`、`NOTICE`、`.agents/skills/{horon-cli,horon-circuit,horon-plugin}/SKILL.md` → 全 YES（`run-check` 打印 9 条 `ok 关键文件`）。
- 排除项：`backend/harness/dsh-plugin` **不存在**；`backend/harness/{opencode-plugin.js,pi-extension.ts}` 不在（上游该目录下 `.js/.ts` 只有这两个，被 `NON_RUNTIME_EXT` 剔掉）；用户 `tag_plugins` 不进包（上游 `backend/tag_plugins` 在 `99ae275e` 里只有 `exit.py`，被拷进 `horon-src/backend/tag_plugins/exit.py`）。
- 我把组装结果与上游 `backend/ frontend/ .agents/` 做了一次全量 diff：**多出来的只有** `LICENSE NOTICE requirements.lock.txt run_gateway.py`；**少掉的只有** `backend/harness/dsh-plugin/*`（6 个）与 `backend/harness/{opencode-plugin.js,pi-extension.ts}`。没有别的意外缺失。
- `.gitignore:48-49` 收了 `modules/memory/horon-src/` 与 `modules/memory/skills/`；组装后 `git status --porcelain` 为空。
- **反向（红）**：
  ```
  $ node tools/harness-manifest/assemble-horon.mjs --repo ~/work/upstream/horon     # HEAD b0989145 ≠ 锁定 99ae275e
  assemble-horon: … 的 HEAD 是 b0989145a0cd4d13ed8dc1cfff80d7424ed4b9db，不是 horon.lock.json 锁定的 99ae275e…；… exit=1
  $ node tools/harness-manifest/assemble-horon.mjs --repo <改过 README 的 clone>
  assemble-horon: … 有改过的跟踪文件，拒绝把脏工作区打进包：M README.md   exit=1
  ```
  两次失败后 `horon-src` 仍是 69 个文件（失败不破坏已有产物）。（`evidence/02-assemble-wrongcommit.log`）
- 与旧 `packages/dsh-horon/scripts/assemble.mjs`（`63ba330`）对照：同口径排除 `tag_plugins` 与 `harness/dsh-plugin`；新脚本**额外**剔了 `.js/.ts` 并**不再**拷 `opencode.json` / `requirements.txt`。理由写在脚本注释（eslint/typecheck 会扫 `modules/**`）。我核了上游 backend 下的 `.js/.ts` 只有那两个 harness 入口、Python 运行时不读 `requirements.txt`（依赖走 `requirements.lock.txt`，`uv pip sync`），所以这两条偏离不影响运行时。**但 `docs/plan/worklog/h1/BLOCKED.md` 没有把这两条偏离写进去**（只在 `d3f048a` 的 commit message 与 RESULT 的改动清单里提了），建议补一行 —— 这是我报告里保留的「额外发现」之一。

### `RELEASE_ONLY_ASSETS` 是否算偷懒（如实评价）

机制：`build.mjs` / 模块测试允许 `horon-src`、`skills` 缺失；`release:pack`、`release:probe`、`check-isolated` 用 `requireReleaseOnly:true` 强制。我**实际把它俩挪走**测了一遍（端到端那次也重跑了一遍，结果相同）：

| 命令（挪走 `modules/memory/{horon-src,skills}` 后） | 结果 |
| --- | --- |
| `node tools/release/pack.mjs` | **exit=1**：`release:pack failed: module assets: modules/memory/horon-src 不存在（清单见 tools/harness-manifest/assets.mjs）；先跑 node tools/harness-manifest/assemble-horon.mjs` |
| `node tools/release/npm-layout-probe.mjs` | **exit=1**：`npm-layout-probe 异常：Error: module assets: modules/memory/horon-src 不存在…`（是抛栈，不是干净的 FAIL 行；红了但不体面） |
| `node tools/harness-manifest/build.mjs` | exit=0，`模块资产 114 个文件`（缺的 72 个跳过） |
| `node --test modules/memory/test` | 397 passed / 0 fail |
| `node --test tools/harness-manifest/test` | 14 passed / 0 fail |

（`evidence/08..12-*`）

判断：**不算偷懒，但代价要说清**。
- 发布三条链路都强制、`release.yml` 在 `pnpm run verify` **之前**就 checkout 上游并 assemble，所以「发出去的包没有 Horon」这条路被堵住了；`pack.mjs` 自己还逐条断言 6 个关键文件（我反证过）。
- 代价一：`packages/dsh-harness/project.json` 的 `build` 目标 `inputs` 不含模块资产（也不含 `horon-src`），所以 **nx 缓存可能返回一份没有 horon-src 的旧构建产物**。`release:pack` 是直接 `spawn node build.mjs`（不走 nx），不受影响；但别的消费者拿 `nx run dsh-harness:build` 的产物时会踩到。我这次就踩到过：`nx run dsh-harness:build` 命中缓存、`lib/` 里仍是 114 资产的旧产物，`bundle.test.mjs` 因此红了一条（重建后 14/14 过）。
- 代价二：源码 checkout 上 `tools/harness-manifest/test` 的资产数断言是条件断言（`if (releaseOnly.length > 0) assert.ok(>= 72)`），等于「没有 horon-src 时这条不检查」；真正兜底的是 `HORON_REQUIRED_ASSETS`（发布链路）。可以接受，但要记住这不是单点保障。

## 2. `release:pack` 的 tarball（自跑）

```
$ node tools/release/pack.mjs
harness build ok: 模块资产 186 个文件 → lib/modules/<id>/assets/
release:pack ok: 0.1.0
  版本化资产：…/build/release/dsh-harness-0.1.0.tgz（238 个文件；模块资产 186 个）
```
- tarball 文件 238、模块资产 186（`run-check`：`tarball files=238 期望 238`、`assets=186 期望 186`，与开发声称一致；我的 SHA 与开发记的不同——`npm pack` 的元数据/顺序差异，我没追，只确认内容清单一致）。
- 关键文件 6+3 条全在：`horon-src/{frontend/cli.py,run_gateway.py,backend/llm.py,requirements.lock.txt,LICENSE,NOTICE,backend/web_api.py,.agents/skills/horon-cli/SKILL.md}`、`skills/horon-cli/SKILL.md`。
- **旧控制台不再进包**：`grep -c 'memory/assets/web'` = **0**（对照 G3 复核时旧 tarball 里有 11 个 `web/*`）；`grep -c 'harness/dsh-plugin'` = **0**（`run-check`：`web 残留=0`、`dsh-plugin 残留=0`）。
- `node tools/release/npm-layout-probe.mjs` → **30 PASS / 0 FAIL**（含 6 条 `moduleFile('horon-src/…')` 与 `bundledSourceAvailable() 为真`）。（`evidence/03,04,21`）
- **反向（红）**：挪走 `horon-src` 后 `pack` exit=1（见 §1 表）。

## 3. 真实运行态（本包核心，自跑，不采信开发脚本结论）

我跑的是 `tools/release/check-runtime.mjs` 的**副本** `check-runtime-chk.mjs`，只改了三处常量（其余断言逐字未动，diff 见 `evidence/05-check-runtime-patch.diff`）：
- `DEFAULT_ISO_ROOT` → `chk-h1/iso/runtime`、`K13_ISO_ROOT` → `chk-h1/iso/k13`（**在 `dfe7316` 上原脚本把隔离根写死成 `iso-h1/runtime`，没有覆盖入口**，脚本注释却写「坐标（都可覆盖）」——这是它自己的瑕疵，见 §9；新 HEAD `6202c59` 已改成 env 可覆盖）；
- 端口白名单 13264–13267 → 13277–13280（我的地界）。

```
$ node tools/release/check-runtime-chk.mjs --tgz build/release/dsh-harness-0.1.0.tgz
… 41 PASS / 0 FAIL
发布态 Horon 运行时验收通过      exit=0
```
（`evidence/06-check-runtime.log`；两次独立运行都是 41/0，端到端那次约 5 分钟）

自己确认到的事实（每条都有日志行）：
| 断言 | 实测 |
| --- | --- |
| `dsh plugin --profile web add <tgz>` | exit 0；profile 依赖 `file:…/dsh-harness-0.1.0.tgz`；bundles `["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness"]` |
| 装好的包里有 5 个关键路径（cli.py / run_gateway.py / requirements.lock.txt / horon-src 手册 / skills 手册） | 全 PASS |
| 认证栅栏 | 匿名 `GET /dsh-horon/_dsh/status` → **401** |
| 真准备运行时 | `local.ready=true`（2s；真 `uv 0.13.9` + 已有 cpython-3.12 + 缓存） |
| 运行时源码来自随包 | `…/node_modules/dsh-harness/lib/modules/memory/assets/horon-src` → `runtime/local/src` |
| venv 解释器自报版本 | `3.12` |
| `horon` 工具（真 spawn 包内 Python） | `login` 有输出；`create_concept 'check-runtime 验收节点' (id=2)`；`set when_to_read` → `Success.`；`list_tags` 有 `boot/exit/记忆入库`；`read_concept` 读回正文 |
| skill provider | `["horon-cli","horon-project"]`；`horon-cli` 正文 5246 字（改写后的手册，不是上游原文） |
| `GET /dsh-horon/` | **404** |
| `GET /dsh-horon/_dsh/status` | 200，`local.ready=true` |
| `GET /dsh-horon/_dsh/graph` | 200，`nodes=2` 且含刚建节点 |
| `GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli` | 200，9231 字，路径 `…/runtime/local/src/.agents/skills/horon-cli/SKILL.md` |
| `GET /dsh-horon/api/{sessions,reviews}` | 200 且是数组（reviews 含 `记忆入库` 创建快照 + 本节点） |
| `GET /dsh-horon/api/concepts/search?q=check-runtime` / `concepts/<id>` / `neighborhood/<id>` | 200 / 200 / 200（命中 id=2） |
| `POST /dsh-horon/api/audit` | 200（`扫了 2 个带插件的 tag：exit ✓ / 记忆入库 ✓`） |
| `POST …/reviews/<id>/approve` | 200 |
| 再 `set` 造快照 → `POST …/reviews/<id>/rollback` | 200；回退后 `when_to_read` = 「（已改）」那次（数据真的回退） |
| 端口释放 | `端口 13277 已释放` |

**没有把 503/404 放进白名单**：`packages/dsh-harness/tests/pages/page-catalog.mjs` 的 `DEFAULT_ALLOWED_FAILURES = []`、`baseline.json` 的 `allowedFailures = []`、`tools/harness-manifest/check-isolated.mjs` 的 `ALLOWED_FAILURES = []` 且 `isAllowedFailure = () => false`、`isAllowedConsoleError = () => false`（我逐行读了这三处源码；运行日志都打印「白名单命中 0 条」）。K13 还在 `beforeAll` 里先断言运行时必须 ready，否则直接失败（不会把「没准备好」算成页面问题）。

环境噪音（如实记）：本机无 OpenRouter 凭证，写操作后跟一条 `Post-commit hook failed: HTTP 401 … openrouter.ai/api/v1/embeddings`，CLI 本身回 `Success.`；`check-runtime` 按 `Success.` 前缀判定。这条噪音不是本包引入的。

## 4. K13 两模式 + `check-isolated`（自跑，端到端也重跑过）

- **K13 默认模式**（源码构建，`K13_PORT=13279 K13_ISO_ROOT=chk-h1/iso/k13-default`，**不设** `K13_PACKAGE_SOURCE`）：
  `17 passed (2.1m)`，12 页逐页「控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 0 条）」，汇总「控制台 error 0；未捕获异常 0；失败请求 0」。（`evidence/13-k13-default.log`）
- **K13 tarball 模式**（`K13_PACKAGE_SOURCE=<tgz>`，check-runtime 第 7 步）：`17 passed (2.1m)`，白名单命中 0 条。（`evidence/06` 末尾）
- **`check-tarball-install` → `check-isolated`**（`HARNESS_CHECK_PORT=13280 HARNESS_CHECK_ISO_ROOT=chk-h1/iso/tarball`，`--skip-pack`）：**75 PASS / 0 FAIL**，`tarball 隔离安装验收通过`；其中 H1 新增的 Horon 断言：运行时真准备好（2s）、`/dsh-horon/` 404、`_dsh/graph` 200（`nodes:[{id:1,name:"记忆入库"…}]`）、`maintenance/manual` 200（路径在 `.agents/skills/horon-cli/SKILL.md`）、`api/sessions` 200、`api/reviews` 200；浏览器侧 `{"errors":[],"badResponses":[]}`。（`evidence/14-check-tarball-install.log`）
- `K13_PACKAGE_SOURCE` 不影响默认模式：默认模式那次我没设它，17 passed。

## 5. 删旧控制台（自跑 + 读源码）

- `modules/memory/web/` 已删（`21cfe4b` 删 11 个文件：`index.html app.js app.css api.js dom.js graph-view.js review-view.js dissection-view.js theme.js design-system.css favicon.svg`）；`modules/memory/test/paths.test.mjs` 现在断言 `fs.existsSync(modules/memory/web)` 为 false。
- `console.ts` 静态服务**真删**：`serveConsoleFile` / `consoleWebDir` / `CONSOLE_TYPES` 全部移除，`handleConsole` 只剩 `/api/*` 分支，其余一律 `sendJson(res, 404, { detail: 'not found' })`（原 302 跳转分支也删了）。`/dsh-horon/_dsh/*` 在 `api.ts`，未动。
- 契约 `storage.horon.theme`：`value` 仍 `horon:theme`，`source` 从 `modules/memory/web/theme.js:9` 迁到 `modules/memory/src/shared/theme.ts:9`（该行就是 `export const HORON_THEME_KEY = 'horon:theme'`，真声明不是碰巧出现）；另加 `modules/memory/test/theme-key.test.mjs` 钉住常量。`route.horon.prefix` 行号随 `console.ts` 17 行（`const ROUTE = '/dsh-horon'`）。
  `node tools/contract-guard/check.mjs` → `不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条` / `contract-guard: PASS`。（`evidence/07-contract-guard.log`）
- 旧控制台文件不再进 tarball（§2，`web` 计数 0）。
- 文档同步：`docs/migration-from-eight-plugins.md` 改成「运行时随包 + 首次准备需网络 + `HORON_UV`/`HORON_PYTHON` + 旧控制台已删（404）」；`modules/memory/README.md` 新增「运行时随包与首次准备（H1）」节并把 `web/` 从资产表里去掉；根 `README.md:24` 的 modules/memory 行本就写「内置 Horon 源码」，未改，与现状一致。
- 遗留小瑕疵（不影响行为，**保留为额外发现**）：`tools/design/lib/contracts.mjs:92` 注释仍提 `modules/memory/web/design-system.css`（`VENDORED_PATHS` 指向已删文件），设计三件仍 exit 0；`check-isolated.mjs:678` 注释仍写「隔离脚本没有 horon-src 运行时」；`modules/memory/src/client/kit/console-api.ts:4` 注释仍描述旧控制台页面。都是注释陈旧，建议顺手清。

## 6. 冻结测试换断言（逐条看，自跑计数）

条数**只增未减**、**没有 skip/todo**：

| 文件 | 改动前 test 数 | 改动后 | 备注 |
| --- | --- | --- | --- |
| `routes-auth.test.mjs` | 5 | 5 | 栅栏本身（401）未动；放行后 `/dsh-horon/` 200 HTML → 404 JSON |
| `routes-graph-console.test.mjs` | 12（9 subtest） | 12（8 subtest） | 302/200/400 → 404 JSON；穿越用例并成一个循环，**URL 从 5 个加到 7 个**，并保留「响应体不含 secret」与「无 location」 |
| `runtime.test.mjs` | 6 | 6 | 两条降级用例改成按 `bundledSourceAvailable()` 分支；uv 失败用例由轮询改 `ensureLocalRuntime(..., {wait:true})` |
| `skills-provider.test.mjs` | 8 | 8 | 模块手册兜底：有→选中模块内手册；无→原 `null` 断言 |
| `paths.test.mjs` | 2 | 3 | 8 项资产→7 项 + 断言 `web/` 不存在 + 发布生成物条件断言 |
| `tools/harness-manifest/test/assets.test.mjs` | 2 | 2 | memory 资产 8→9 项（去 `web`、加 `horon-src`/`skills`）；总数改成「仓库内 114 + 生成物 ≥72（有条件）」 |

我的判断：
- 404 类改写是**等价强度**的替代断言（旧行为对象没了，断言的是新设计的对外行为：状态码 + JSON body + 无 `location` + 不含 secret），没有把「任何非 200 都算过」这种放宽；`/dsh-horon/` 的 302→404 与静态文件 200→404 都是对外行为变化，符合 H1 任务书第 4 条。
- 需要留意的**不是放宽而是「分叉」**：`runtime.test.mjs` 两条、`skills-provider.test.mjs` 两条、`paths.test.mjs` 一条、`assets.test.mjs` 一条，在同一套测试里按「树里有没有 `horon-src`」走不同分支。后果：**两种树各只验证一半**——源码 checkout（无生成物）验降级路径，发布树（有生成物）验随包路径。这解释了为什么 `node --test modules/memory/test` 在两种状态下都是 397 passed。要真兜住，CI 应该**两种状态都跑**：`verify.yml` 无生成物、`release.yml` 在 verify 前 assemble —— 合起来正好互补，但**没有任何地方写明这层依赖**，建议写进 README/BLOCKED。
- `BLOCKED.md` A 节 7 组改动我逐条对上了 diff，描述属实、没有隐瞒删掉的行为；`uv 失败` 那条是修时序不是放宽（断言仍要求 `state==='failed'`、`available===true`、`managed===true`，并多了 `state.ready === false`）。
- 我额外核了 `routes-graph-console` 里被删的「缺文件→404 text 'not found'」：现在 404 JSON，等价；「400 bad request」那 5 条路径现在期望 404——是**行为变更**（不再有文件服务，就没有 400 的语义），不是放宽。

## 7. 全量门禁（自跑；端到端那次也重跑过）

| 命令 | 结果 |
| --- | --- |
| `pnpm run agent:verify` | `agent:verify → OK`；**7/7 门禁**；`nx-verify` **9 个包 1224 tests / 0 fail / 0 skip / 0 todo / 0 cancelled**；`contract-guard:verify` 41/0；包级：dsh-harness 35、kernel 104、mod-archify 240、mod-context-domains 154（基线 134，+20，M1 合并带来）、mod-credentials 146、mod-distribution 50、**mod-memory 397（基线 393，+4）**、mod-shell 85（+1）、ui 13；baseline 记的是 1199（`只许长不许退`） |
| `node tools/contract-guard/check.mjs` | 41/0 PASS |
| `pnpm nx run dsh-harness:manifest:check` | exit 0 |
| `pnpm nx run dsh-harness:build` | exit 0（**缓存命中**，见 §1 的缓存提醒） |
| `pnpm nx run dsh-api:inventory:check` | exit 0 |
| `pnpm nx run workspace-tools:deps` | exit 0 |
| `pnpm exec eslint modules libs packages/dsh-harness` | exit 0 |
| `pnpm exec eslint tools/release tools/harness-manifest` | exit 0 |
| `node tools/design/cli.mjs baseline --check` | `基线 0 条；当前 0 条；无变化` exit 0 |
| `node tools/design/tokens.mjs audit` | `对比度 66/66 项达标` exit 0 |
| `node tools/design/cli.mjs lint --all --fail` | exit 0 |
| `node --test modules/memory/test`（有 horon-src） | **397 passed / 0 fail / 0 skip / 0 todo** |
| `node --test tools/harness-manifest/test`（有 horon-src + 重建后） | **14 passed / 0 fail** |
| `node tools/release/npm-layout-probe.mjs` | 30 PASS / 0 FAIL |
| `node tools/release/check-tarball-install.mjs --skip-pack` | 75 PASS / 0 FAIL |
| `pnpm run verify`（`NODE_ENV=test`，目录名 `dsh-plugins`，`NX_DAEMON=false`） | **第一次（17:42，隔离前）：exit 1** —— 44 个任务成功，**只有 `dsh-mobile-plugin:verify` 红**（3 条计时用例）。**第二次（18:55，`run-check.sh` 里）：exit 0，全部 18 个项目通过**。 |

**`dsh-mobile-plugin` 那三条（补跑后的实际结论）**：
- 只跑这两个文件（`node --test packages/dsh-mobile-plugin/test/mirror-push-recovery.test.cjs packages/dsh-mobile-plugin/test/mirror-tick-budget.test.cjs`，34 条）**四次**：`32/34`、`33/34`、`33/34`、`33/34` —— **单跑也会偶发红**，不是「并行才红」（开发记录的「单文件 10 pass / 0 fail」在本机不成立）。
- 红的用例**每次不同**：`高优先会话镜像构建并发全局限制为2`、`事件构建连续最多三项后让等待中的 batch 获得构建槽`、`冷轮转转完一圈后内容没变的会话不再整份重读`（`pushedAt` / 并发槽位 / 重试退避的计时断言）。
- **与 H1/合并工作无关**：`git diff efbfd7e..HEAD -- packages/dsh-mobile-plugin` = **0 行**（整个 mobile 插件含这两个测试文件与 H1 基线逐字节相同，`git log efbfd7e..HEAD -- <这两个文件>` 为空）。
- 结论：**既有 flake，可在本机复现；不构成本包的问题**，但「`pnpm run verify` 能稳定当门禁」在这台机器上不成立 —— 建议单开工作包治（或至少把这两条计时断言改成可控时钟）。

（`evidence/15,16,16b,17,18,19,20,21,22-mobile-solo-1..3,22-mobile-solo`）

## 8. 残留核对（补跑完成）

`evidence/24-residue-after.log`（19:07，清理之后）：
```
--- ss -ltnp 13277-13280 ---          (空)
--- ps: dsh/bin.js web 且带 13277-13280 ---  (空)
--- ps: 任何带 chk-h1 的进程 ---        (空)
--- 隔离目录 ---                        iso/ 只剩空目录
--- 我的克隆 ---                        dfe7316，git status --porcelain 为空
--- 克隆里的标签数 ---                  15（= 集成工作树 lead 的 15 个，是 clone 带过来的；我没建过标签）
--- 集成工作树 HEAD ---                 6202c59（我跑的是 dfe7316；HEAD 前进发生在我复跑期间，不是我改的）
--- 主工作区 status 项数 ---             21（与 G3 复核记录的 21 一致，没被我碰过）
```
- 没跑过任何 `git push` / `git tag` / `git commit`；没写主工作区（只读它的克隆与 `iso-h1/horon-repo`）；没碰 `~/.dsh`、真实 `~/.horon`（check-runtime / K13 / check-isolated 的 `DSH_HOME`、`HOME` 都被钉在 `chk-h1/iso/...`，日志里能看到）。
- **清理**：`/tmp` 事故期间被截断的旧克隆（`build/release/*.tgz` 与 `node_modules/typescript`）已随整目录删除；补跑时重克隆 + 重 `pnpm install` + 重 `release:pack`；收尾时又删掉 `chk-h1/dsh-plugins/{build/release,node_modules}` 与补丁副本 `tools/release/check-runtime-chk.mjs`，克隆只剩源码（213M），`iso/` 空。`run-check.sh` 会重建这些（它自己 `pnpm install` + `release:pack`）。
- **一个不是我的写入，供主会话查**：真实 `~/.dsh/storages/mobile-plugin/session-delivery-receipts.json` 在 **18:53:43 / 18:53:53** 被写入了 mobile 测试夹具会话（`s-1:cm-1`、`subagent:session-parent:child-1:cm-1` …）；那个时刻我在跑 gates/agent:verify，而我的隔离运行写的是 `chk-h1/iso/home/...`（18:54:14–18:54:22，18 条）。也就是说**有别的会话在 `DSH_HOME=~/.dsh` 下跑了 `dsh-mobile-plugin` 的测试**（该文件本来就从 12-21 起累积这类夹具条目）。我自己的两次 `pnpm run verify` 前后都没有在真实 `~/.dsh` 里留下 17:4x 的条目。

## 9. 限定条件与给主会话的建议

**限定条件（总判断里的 2 条）**
1. `dsh-mobile-plugin` 的 mirror 计时用例在本机**单跑也会偶发红**（34 条里 1–2 条，每次不同）：与本包无关（整包 `git diff efbfd7e..HEAD` 为 0 行），但 `pnpm run verify` 不能当稳定门禁 —— 需要另开工作包处理。
2. 覆盖口径：模块/清单测试对 `horon-src` 的有无走**不同分支**，同一份测试在两种树里验的是不同东西；当前「`verify.yml` 无生成物 + `release.yml` 有生成物」恰好互补，但这层依赖没写进任何文档。

**给主会话的建议（必须遵守的规矩，每条一句）**
- 发版前先跑 `node tools/harness-manifest/assemble-horon.mjs --repo <pinned clone>`，再 `pnpm -s release:pack`/`release:probe`/`check-tarball-install`；`release:pack` 缺 `horon-src` 会红，别绕过。
- 改了 `modules/memory/{horon-src,skills}` 之后要重跑 `node tools/harness-manifest/build.mjs` 再跑测试，`nx run dsh-harness:build` 可能给缓存（它的 inputs 不含模块资产）。
- `check-runtime.mjs` 的隔离根在 `dfe7316` 上写死 `iso-h1/runtime`（并行检查会互删目录）；`6202c59` 已加 `RUNTIME_DRILL_ISO_ROOT`/`RUNTIME_DRILL_K13_ISO_ROOT`，复跑时请显式传，别两个会话共用。
- 冻结测试的 7 组换断言按 BLOCKED A 的表格审：**事实上的覆盖分叉**要长期保留「两种树都跑」的安排（verify.yml + release.yml 各自那一半不能砍）。
- 需要跑 K13 / `check-isolated` / `check-runtime` 的机器必须能联网（uv 拉 Python 3.12 + wheel）并有本机 `uv`；白名单 0 条之后这三条验收不再能在离线环境过。
- 把 `assemble-horon.mjs` 相对旧 `assemble.mjs` 的两条额外偏离（剔 `backend/**/*.js|ts`、不拷 `opencode.json`/`requirements.txt`）补进 `docs/plan/worklog/h1/BLOCKED.md`，别只留在 commit message 里。
- `tools/harness-manifest/check-isolated.mjs:678`、`tools/design/lib/contracts.mjs:92`、`modules/memory/src/client/kit/console-api.ts:4` 三处注释已过期，下次碰到顺手改。
- `/tmp` 是 tmpfs（32G 上限）：这台机器上并行跑多份 K13/uv 验收会把 tmpfs 打满并让所有子进程工具失效，跑重活前先 `df -h /tmp`；另外**有会话在真实 `~/.dsh` 下跑 mobile 测试**（18:53 那次），跑测试请显式 `DSH_HOME=<隔离目录>`。
- 我的工作根 `chk-h1/` 与其中的克隆/证据可整目录删除；没有往集成分支或任何工作树提交东西。

---

### 证据索引（`chk-h1/out/check/evidence/`）

| 文件 | 内容 |
| --- | --- |
| `01-assemble.log` | assemble-horon 成功输出 |
| `02-assemble-wrongcommit.log` | 错 commit / 脏工作区两次红 |
| `03-pack.log` | release:pack 输出（238 文件 / 186 资产） |
| `04-tar-files.txt` | tarball 全量 238 条清单 |
| `05-check-runtime-patch.diff` | 我改 check-runtime 副本的唯一 4 处（隔离根 ×2、默认端口、端口白名单 ×2） |
| `06-check-runtime.log` | **41 PASS / 0 FAIL** 全日志（含 K13 tarball 17 passed） |
| `07-contract-guard.log` | 契约守卫 41/0 |
| `08-pack-reverse.log` / `09-build-without-horonsrc.log` / `10-probe-without-horonsrc.log` | 挪走 horon-src 后 pack 红 / build 绿(114) / probe 红 |
| `11,12` | 无 horon-src 时 memory 397 / manifest 14 |
| `13-k13-default.log` | K13 默认模式 17 passed，白名单命中 0 |
| `14-check-tarball-install.log` | check-isolated 75 PASS / 0 FAIL（含 Horon 六条） |
| `15,16,16b,17` | 有 horon-src 时 memory 397 / manifest 14（16 是我自己没重建导致的 1 红，16b 重建后 14/14）/ build 186 |
| `18-agent-verify.log` | agent:verify 7/7、9 包 1224 tests |
| `19-gates.log` | manifest:check / build / inventory / deps / eslint×2 / 设计三件（逐条 exit 码） |
| `20-verify.log` | 端到端那次的 `pnpm run verify` 全日志（**exit 0**） |
| `21-npm-layout-probe.log` | 30 PASS / 0 FAIL |
| `22-mobile-solo-1..3.log` | 我单独跑的 mobile 两次文件 ×3（32/34、33/34、33/34） |
| `22-mobile-solo.log` | `run-check.sh` 里那次（33/34） |
| `23-residue-before.log` | 补跑前的残留基线 |
| `24-residue-after.log` | 最终残留核对（端口/进程/iso/克隆/主工作区） |
| `25-run-check-full.log` | **`run-check.sh` 端到端那次的完整输出（213 行，脚本 exit 0）** |
