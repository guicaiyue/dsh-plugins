# H1 · 结果（Horon 运行时随包 + 删旧静态控制台 + 发布态真实行为验收）

工作树 `~/work/worktrees/dsh-plugins/h1`，分支 `wp/h1`（基于 `refactor/harness` `efbfd7e`）。
提交：`21cfe4b`（组装 + 删控制台 + 契约）、`d4461f5`（验收脚本 + K13/check-isolated 白名单清零）、
`a8170d9`（生成物别被 eslint 扫到 + 共用工具挪进 tests/pages）。

## 验收逐项

### 1. `release:pack` 的 tarball 含全部关键文件；`release:probe` 全绿；`check-tarball-install` 全绿

`node tools/harness-manifest/assemble-horon.mjs --repo /home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo`
（pinned clone，`99ae275e`）：

```
assemble-horon ok: 99ae275e37b1
  horon-src: modules/memory/horon-src
  skills   : modules/memory/skills（horon-cli, horon-circuit, horon-plugin）
```

`node tools/release/pack.mjs`：

```
release:pack ok: 0.1.0
  版本化资产：…/build/release/dsh-harness-0.1.0.tgz（238 个文件；模块资产 186 个）
  SHA-256   ：05bdc33f648100323b154a6a602135d6a562fa1e74be6ee10dfa1033635356f3
```

tarball 里的 Horon 关键文件（`HORON_REQUIRED_ASSETS` 6 条，`pack.mjs` 逐条断言 + `release.yml` 的
`Verify Horon assets are packed` 再核）：`package/lib/modules/memory/assets/horon-src/frontend/cli.py`、
`…/horon-src/run_gateway.py`、`…/horon-src/backend/llm.py`、`…/horon-src/requirements.lock.txt`、
`…/horon-src/.agents/skills/horon-cli/SKILL.md`、`…/skills/horon-cli/SKILL.md`
（另含 `LICENSE`、`NOTICE`、`horon-src/backend/web_api.py`、`horon-circuit`/`horon-plugin` 手册）。

`node tools/release/npm-layout-probe.mjs`：

```
结果：30 PASS / 0 FAIL
npm 安装布局探针通过
```
（新增 6 条 `moduleFile('horon-src/...')` / `moduleFile('skills/horon-cli/SKILL.md')` 解析断言 +
`memory bundledSourceAvailable() 为真`；资产 186 个一个不少。）

`HARNESS_CHECK_PORT=13267 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-h1/tarball \
  node tools/release/check-tarball-install.mjs --skip-pack`：

```
隔离根：/home/xirizhi/work/tmp/2026-12-23/iso-h1/tarball（端口 13267）
结果：75 PASS / 0 FAIL
tarball 隔离安装验收通过
exit=0
```
其中 H1 新增/改写的 Horon 断言：
```
PASS Horon 本地运行时真的准备好（真实 uv + Python 3.12 + requirements.lock.txt） —— 2s
PASS GET /dsh-horon/ 404（旧静态控制台已删） —— status=404
PASS GET /dsh-horon/_dsh/graph 200（图谱页数据真出） —— status=200 {"nodes":[{"id":1,"name":"记忆入库",…}]}
PASS GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli 200（手册随包） —— status=200 path=…/runtime/local/src/.agents/skills/horon-cli/SKILL.md
PASS GET /dsh-horon/api/sessions 200（解剖页数据真出） —— status=200 [{"session_id":"devonly",…}]
PASS GET /dsh-horon/api/reviews 200（审核页数据真出） —— status=200 [{"concept_id":1,"concept_name":"记忆入库",…}]
```

**反向（红）**：把 `modules/memory/{horon-src,skills}` 挪走再 `pack`：
```
pack-without-horon-src exit=1
release:pack failed: module assets: modules/memory/horon-src 不存在（清单见 tools/harness-manifest/assets.mjs）；先跑 node tools/harness-manifest/assemble-horon.mjs
```
恢复后 `release:pack` 绿（同一 SHA-256，可复现）。`assemble-horon.mjs` 用 HEAD≠pinned 的
`~/work/upstream/horon` 跑：
```
assemble-horon: /home/xirizhi/work/upstream/horon 的 HEAD 是 b0989145…，不是 horon.lock.json 锁定的 99ae275e…；先 git -C … checkout 99ae275e…（或 --repo 指到该 commit 的干净 checkout）
exit=1
```

### 2. `check-runtime.mjs` 全绿（真实 Python + 依赖、真实数据、审核/回退/解剖）

`node tools/release/check-runtime.mjs --skip-pack`（`DSH_HOME`/`HOME` 钉在
`/home/xirizhi/work/tmp/2026-12-23/iso-h1/runtime`，端口 13264；K13 用 13265）：

```
结果：41 PASS / 0 FAIL
发布态 Horon 运行时验收通过
```
（`exit=0`；日志：`build/release/runtime-evidence/`。）要点：

| 断言 | 实测 |
| --- | --- |
| 装 tarball 进隔离 profile（`dsh plugin add`） | exit 0；profile 依赖是 tarball；bundles 含 `dsh-harness` |
| 装好的包里有 `horon-src/frontend/cli.py` 等 5 个关键路径 | 全 PASS |
| 真准备运行时（真实 `uv 0.13.9` + Python 3.12 + `requirements.lock.txt`） | `local.ready=true`（2s，复用本机 uv Python 与缓存） |
| venv 里 Python 版本（解释器自报） | `3.12` |
| 运行时源码来自随包 `horon-src` | `…/assets/horon-src` → `runtime/local/src` |
| 建空库（`backend.db.create_database`） | `~/.horon/horon.db` |
| `horon` 工具（装好的包 `apply`，真 spawn Python）：`login` / `create_concept` / `set when_to_read` / `list_tags` / `read_concept` | 全 PASS（`Success. Created concept 'check-runtime 验收节点' (id=2…)`） |
| skill provider | `["horon-cli","horon-project"]`；`horon-cli` 正文 5246 字（改写后的手册） |
| `GET /dsh-horon/` | **404**（旧静态控制台已删） |
| `GET /dsh-horon/_dsh/status` | 200，`local.ready=true` |
| `GET /dsh-horon/_dsh/graph` | 200，含刚建节点（nodes=2） |
| `GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli` | 200，9231 字，路径在 `.agents/skills/horon-cli/SKILL.md` |
| `GET /dsh-horon/api/{sessions,reviews}` | 200 且是数组（reviews 含 `记忆入库` 创建快照 + 本节点） |
| `GET /dsh-horon/api/concepts/search?q=check-runtime` / `concepts/<id>` / `neighborhood/<id>` | 200，命中 id=2 |
| `POST /dsh-horon/api/audit` | 200（`扫了 2 个带插件的 tag：exit ✓ / 记忆入库 ✓`） |
| `POST /dsh-horon/api/reviews/<id>/approve` | 200 |
| 再 `set` 造快照 → `POST …/rollback` | 200；回退后 `when_to_read` 回到已批准版本（「（已改）」那次） |
| K13 发布态（`K13_PACKAGE_SOURCE=<tgz>`） | **17 passed**，12 页白名单命中 0 条 |

环境噪音（如实记）：本机无 OpenRouter 凭证，写操作跟一条
`Post-commit hook failed: HTTP 401 … openrouter.ai/api/v1/embeddings`；CLI 本身回 `Success.`，
脚本按 `Success.` 前缀判定（见 BLOCKED.md C）。

### 3. K13 默认 + tarball 两个模式 17 passed、白名单 0 条；check-isolated 不再放行 horon 503/404

- 白名单：`packages/dsh-harness/tests/pages/page-catalog.mjs` 的 `DEFAULT_ALLOWED_FAILURES = []`、
  `baseline.json` 的 `allowedFailures = []`（原 4 条：graph 503 / manual 404 / reviews 503 / sessions 503）。
- K13 默认模式（源码构建，`K13_PORT=13266`）：
  `K13_PORT=13266 K13_ISO_ROOT=…/iso-h1/k13-default playwright test` → **17 passed (2.1m)**，
  12 页逐页 `白名单命中 0 条`、`失败请求 0`，汇总 `控制台 0 error / 0 未捕获异常 / 0 失败请求`。
- K13 tarball 模式：见上（`check-runtime` 第 7 步，17 passed）。
- `check-isolated.mjs`：`ALLOWED_FAILURES = []`、console error 不再放行 503/404；改为真准备运行时 +
  建库，并逐条断言 `_dsh/graph`、`maintenance/manual`、`api/{sessions,reviews}` 200、`/dsh-horon/` 404。
  结果见 `check-tarball-install` 补跑。

### 4. 全仓门禁

- `pnpm agent:verify` → `exit=0`：workspace-tools 四道门禁 + `contract-guard:verify`（41/0）+
  `nx-verify` 9 个包 **1203 tests / 0 fail / 0 skip / 0 todo**；`mod-memory` 397（基线 393，+4）。
- `pnpm run verify` 在**本 worktree** 有两处与本包无关的红（已记 BLOCKED）：
  `packages/devtools/test/devtools.test.mjs:28`（断言仓库根目录名以 `dsh-plugins` 结尾，worktree 名是
  `h1`；k7/BLOCKED.md 已记为 worktree 固有问题）与 `packages/dsh-mobile-plugin/test/mirror-push-recovery.test.cjs`
  两条并发计时用例（单文件跑 `10 pass / 0 fail`，并行时偶发）。其余 18 个项目的 verify 全绿。
- 逐条 exit 0（本次实跑）：
  `pnpm exec eslint tools/release tools/harness-manifest`、
  `pnpm exec eslint modules libs packages/dsh-harness`、
  `pnpm nx run workspace-tools:deps`、
  `node tools/design/cli.mjs baseline --check`、`node tools/design/tokens.mjs audit`、
  `node tools/design/cli.mjs lint --all --fail`、
  `pnpm nx run dsh-api:inventory:check`、`pnpm nx run dsh-harness:manifest:check`、
  `pnpm nx run dsh-harness:build`、`node tools/contract-guard/check.mjs`（41 条不可变 / 0 失败）。
- `node --test modules/memory/test` → **397 passed / 0 fail**；
  `node --test tools/harness-manifest/test` → **14 passed / 0 fail**。

### 5. 端口 / 进程 / 临时目录

- `ss -ltnp` 里 `13264` / `13265` / `13266` / `13267` / `13187` 全部为空；`pgrep -af 'dsh/lib/bin.js web'`
  无 13264–13267 的残留进程。
- 隔离目录：`/home/xirizhi/work/tmp/2026-12-23/iso-h1/{runtime,k13,k13-default,tarball}` 均已清理；
  只留 pinned 的 Horon clone `iso-h1/horon-repo`（29M，重跑 `assemble-horon.mjs --repo …` 用）。
- 没碰 `~/.dsh`、真实 `~/.horon`、`~/.horon` 数据；没重启 13080；没 push / 打标签。

## 改动清单（相对 `efbfd7e`）

- 新增：`tools/harness-manifest/assemble-horon.mjs`、`tools/release/check-runtime.mjs`、
  `packages/dsh-harness/tests/pages/horon-runtime.mjs`、`modules/memory/src/shared/theme.ts`、
  `modules/memory/test/theme-key.test.mjs`、`docs/plan/worklog/h1/{PROGRESS,BLOCKED,RESULT}.md`。
- 改：`tools/harness-manifest/{assets.mjs,check-isolated.mjs,test/assets.test.mjs}`、
  `tools/release/{pack.mjs,npm-layout-probe.mjs}`、`.github/workflows/release.yml`、`.gitignore`、
  `modules/memory/src/host/{console.ts,index.ts,local-files.ts,local-uv.ts}`、
  `modules/memory/test/{paths,routes-auth,routes-graph-console,runtime,skills-provider}.test.mjs`、
  `packages/dsh-harness/tests/pages/{start-dsh,pages.spec,page-catalog}.mjs`、`baseline.json`、
  `tools/contract-guard/identifiers.json`、`docs/contracts/external-identifiers.md`（report 重新生成）、
  `docs/migration-from-eight-plugins.md`、`modules/memory/README.md`、根 `package.json`（新脚本
  `release:runtime-check`）。
- 删：`modules/memory/web/`（11 个文件）。

## 需要裁决的事

`docs/plan/worklog/h1/BLOCKED.md`：A 节 7 组被新设计取代的冻结测试换断言；B 节「构建允许缺
`horon-src`、发布链路强制」的主动偏离；C 节环境依赖（网络 / 本机 uv / 无 OpenRouter 凭证的 401 噪音 /
`~/work/upstream/horon` HEAD 不是锁定 commit）。
