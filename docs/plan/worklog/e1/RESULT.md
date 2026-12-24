# E1 结果 · Horon 嵌入/向量策略（未配置零外发、不阻塞本地读写、显式 remote 才发）

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/e1`（分支 `wp/e1`，基于 `189dab4`）。两次提交：
`b83f707`（模块 + 装配产物 + K10/K11 行号同步 + 测试）、紧接着的一次（`check-runtime` + 文档 + 工作记录，
可用 `git log --oneline -1` 取哈希）。

## 开工前纠正的两条 brief 前提（都有源码证据）

1. **锁定上游没有「key 空就 raise」**：`iso-h1/horon-repo`（= `modules/memory/horon.lock.json` 锁定的
   `99ae275e`）`backend/llm.py:199-219` 的 `_post_json` 里是
   `if api_key: headers["Authorization"] = …` —— key 为空时**只是不发 Authorization、请求照样发**。
   brief 引用的「`openrouter_post` 在 `OPENROUTER_API_KEY` 空时立刻 raise」是**另一份**上游
   （`~/work/upstream/horon`，HEAD `b098914`，比锁定 commit 新，才把 key 读取与语言改掉）。
   → 清空 key ≠ 零外发；off 模式必须把**地址**也钉住。已按 lead 批准的方案实现：
   `HORON_EMBEDDING_BASE_URL=http://127.0.0.1:1` + `HORON_EMBEDDING_API_KEY=` + `OPENROUTER_API_KEY=`。
2. **上游支持显式 base URL**：`backend/llm.py:84-88` 的 `_endpoint` 是
   `env("BASE_URL") or default_base_url`。所以受控本地端点**不需要 MITM 代理**，直接把
   `HORON_EMBEDDING_BASE_URL` 指到本地 OpenAI 兼容服务即可（文档里「本地 base URL 不支持」已删除）。

另外两条依据（报告里要求写清）：`backend/env_file.py:32-33,62-72` 读 `.env` 前把旧名
`OPENROUTER_API_KEY` 改写成 `HORON_*_API_KEY`；`python-dotenv` 的 `load_dotenv(override=False)`
（上游 `env_file.py::load_env` 用它）在「进程 env 里已有同名变量（**空串也算**）」时不会用文件值覆盖
——这正是 off 模式用空串挡住 `~/.horon/.env` 复活 key 的原理（**没有改写用户 `.env`**，只靠子进程 env）。

`backend/_db_common.py:210-220`：后置钩子异常被吞成 `_logger.warning("Post-commit hook failed: %s")`，
写操作照样 `Success.` —— 这是「hook 失败被算成功」的根因，现在由插件层收走并降级。

## 做了什么（集成层，不改上游源码）

- `modules/memory/src/host/embedding.ts`（新）：模式解析（`embeddingMode` / 兼容 `embedding.mode`，
  只有显式 `remote` 才开）、off 的 env 钉子、credential 刷新后的二次钉子（`applyEmbeddingGuard`）、
  `Post-commit hook failed` 的解析与降级、`/status` 用的进程级状态。
- `config.ts`：`embeddingMode` 进可编辑字段（只收 `off`/`remote`，其它 400）；`settings()` 落定策略；
  `readableConfig`/`describeConfig` 暴露 `embeddingMode` 与 `embedding` 段。
- `model-env.ts`：显式空串也透传（否则挡不住 `.env`），末尾叠钉子。
- `index.ts`：`resetEmbeddingStatus` + `setEmbeddingSettings`；credential 刷新后 `applyEmbeddingGuard`
  （否则 credentials 解析到的 key 会绕过 off）。
- `tool.ts`：`takeEmbeddingFailures` 收走钩子失败行；remote 记 `degraded`/`lastError` 并在输出末尾加
  「向量未写入：<原因>（本地读写已提交…）」；off 只计数，不污染输出。**本地读写永不因嵌入失败而失败。**
- `api.ts` / `self-check.ts`：`/dsh-horon/_dsh/status` 增 `embedding: { mode, configured, degraded,
  lastError, suppressed }`；自检第 4 项 `embedding-mode`（off → ok「已关闭」，remote 没 key → fail）。
- `module.json`：行 config 默认 `{"embeddingMode":"off"}`（重生成 `cordis.patch.yml` / `modules.ts`）。
- 页面：`horon-settings` 增「嵌入（向量）外发」下拉（关闭/远程）+ 当前状态行 + 降级提示；zh/en 只加新键，
  旧文案一字未改。
- `tools/release/check-runtime.mjs`：端口白名单加 13310–13313；进程内受控嵌入端点（OpenAI 兼容
  `/v1/embeddings`，确定性 1024 维单位向量 + `usage`）；off / 正向对照 / remote / remote 失败四组断言；
  整轮日志「无 `Post-commit hook failed`」断言；证据 `runtime-evidence/embedding-requests.json`。

## 验收（实际命令与输出）

### 1. `mod-memory:verify`（类型 + 418 条测试）

```
$ node --test modules/memory/test
ℹ tests 418
ℹ pass 418
ℹ fail 0
$ pnpm -s nx run mod-memory:typecheck       → Successfully ran target typecheck
$ NODE_ENV=test pnpm -s nx run mod-memory:verify → exit 0
```
基线 410 → 418（+8：`test/embedding.test.mjs` 7 条、`tool.test.mjs` remote 透传 1 条）。

新增覆盖（`test/embedding.test.mjs`，外部进程按 M2-RULES 换成「照锁定上游实现的迷你 CLI」并写明换了什么）：
- **off 零外发**：配置给了地址、宿主 env 和 dataDir/.env 都塞了 key → 子进程 `base=http://127.0.0.1:1`、
  `embedding_key=''`、`openrouter_key=''`，受控端点 **0 条请求**；写操作 < 5s；本地读写落库；
  `concept_embeddings` 不增；/status `mode=off/configured=false/degraded=false/lastError=null/suppressed≥1`。
- **反向对照（红→绿的「红」）**：同一份 fake 上游、不钉 env 直接跑 → 端点**真的收到请求**
  （`Authorization: Bearer leaked-key`，`concept_embeddings=1`）→ 说明上一条的 0 条是策略挡的。
- **remote 受控端点真落库**：端点收到 1 条请求（`Bearer test-key`、`dimensions=1024`）→
  `concept_embeddings` +1 → `search_semantic` 命中新节点。
- **hook 失败呈现**：remote 端点不可达 → 写仍 `Success.`，输出含「向量未写入：」，/status
  `degraded=true` 且有 `lastError`；remote 没 key → `configured=false` + 同样降级；
  off 模式同类失败不报降级、不吐原始 warning。
- 配置面（默认 off、`embeddingMode` 只收 off/remote、`/config` 与 `/status` 都暴露）、自检 `embedding-mode`。

### 2. 冻结基线里的两处「旧期望 → 新期望」（逐条写清）

| 文件 | 旧期望 | 新期望 | 理由 |
| --- | --- | --- | --- |
| `modules/memory/test/tool.test.mjs:98`（lead 已批准） | `model=http://192.168.1.4:11434/v1`（配置的 base URL 原样进子进程 env） | `model=http://127.0.0.1:1` + `embedding= openrouter=`（off 模式钉地址、清 key）；同一文件新增一条 remote 用例断言 `model=http://192.168.1.4:11434/v1` 与 `embedding=remote-cred` 原样透传 | E1 的行为变更就是「默认 off 不再把可外发的地址交给子进程」；remote 模式下旧期望仍成立，故保留为另一条用例 |
| `modules/memory/test/self-check.test.mjs:55` | `ITEM_NAMES` 3 项 | 4 项（+`embedding-mode`） | 任务书要求「六模块自检里 memory 加一条 embedding-mode」；旧三项断言未动 |

K10 契约（`tools/contract-guard/identifiers.json`）：**只同步 `source.file:line`**（`module.json` 四条
+2 行、`tool.ts` 一条 +1 行），**值未动**；同步重生成 `docs/contracts/external-identifiers.md`。
K11 inventory：`node libs/dsh-api/scripts/inventory.mjs --write` 重生成 `api-inventory.json` / `dsh-api.md`
（`config.ts` 的 `configEditor` 行号变动）。

### 3. 隔离 DSH + 打好的 tarball：`check-runtime` 全绿

```
$ RUNTIME_DRILL_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-e1/runtime \
  RUNTIME_DRILL_K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-e1/k13 \
  node tools/release/check-runtime.mjs --port 13310 --k13-port 13311
...
  PASS off（默认）：/status 的 embedding 是 mode=off / configured=false / degraded=false / lastError=null — {"mode":"off","configured":false,"degraded":false,"lastError":null,"suppressed":0}
  PASS off：写操作成功（本地读写不被向量同步拖住） —— Success. Created concept 'E1 off 节点' (id=3, role=plain).
  PASS off：零外发 —— 受控端点一条请求都没收到（off 下强行塞 key 也发不出去） —— requests=0
  PASS off：零等待 —— 写 when_to_read 的进程 < 15s（钉在本机回环，不会等一次真实网络请求） —— elapsed=510ms
  PASS off：工具输出里没有上游的 Post-commit hook failed
  PASS off：工具输出里没有「向量未写入」（预期内的本地拒绝，不报降级）
  PASS 反向对照：同一份未改动上游，不经过插件时受控端点真的收到请求 —— requests=1 exit=0 err=
  PASS 反向对照：请求带上了上游读的 HORON_EMBEDDING_API_KEY —— ["Bearer control-key"]
  PASS remote：受控端点收到请求（未改动的上游真的发出去） —— requests=2
  PASS remote：请求带上了显式配置的 key —— ["Bearer check-runtime-key","Bearer check-runtime-key"]
  PASS remote：向量真落库（concept_embeddings 计数 > 0，真实 sqlite） —— {"concepts":5,"concept_embeddings":2}
  PASS remote：语义检索命中刚写的节点（向量可用，不是只写不读） —— Success. Created concept 'E1 remote 节点' ...
  PASS remote：工具输出里没有「向量未写入」（成功路径不报降级）
  PASS remote 失败：写操作仍成功（本地读写不被阻塞） —— Success. Created concept 'E1 remote 失败节点' (id=5, ...)
  PASS remote 失败：输出报「向量未写入 + 原因」 —— ...
  PASS remote 失败：原始上游 warning 行被收走（不直接吐给模型）
  PASS 整轮日志里没有 Post-commit hook failed（off 模式的钩子失败被收走；remote 成功路径也不该有）
  PASS 端口 13310 已释放
  PASS K13 发布态 17 条全过（12 页，白名单 0 条） —— 17 passed
  PASS K13 端口 13311 已释放
结果：59 PASS / 0 FAIL
```
证据留档 `build/release/runtime-evidence/`（`embedding-requests.json`：
`{"offModeRequests":0,"upstreamControlRequests":1,"remoteModeRequests":2}`、`horon-status.json`、`dsh.log`）。
日志里 `grep Post-commit hook failed` 只有两条**断言标签**本身的行；裸的
`Post-commit hook failed:` 行 **0 条**（`grep -cE '^\s*Post-commit hook failed:'` = 0）。

**红→绿过程（如实记录）**：第一次全量跑 `51 PASS / 7 FAIL` —— 受控端点在 check-runtime 进程内，
而驱动脚本用 `spawnSync` 跑，堵住事件循环 → 端点回不了包 → 上游 30s 超时（`Fail. timed out`）→
「remote 没收到请求」等 6 条红；另 1 条是我把「suppressed≥1」错挂在 DSH 进程上（DSH 进程没有工具调用，
计数本来就 0）。改法：驱动三跑改 `runAsync`（异步 spawn，端点能回包）＋ 把该断言改成「字段是数字，
工具路径的累加在单测里断言」。改后 `--skip-k13` 得 `57 PASS / 0 FAIL`，再全量 `59 PASS / 0 FAIL`。

### 4. 门禁

```
$ pnpm -s nx run dsh-harness:manifest:check   → exit 0
$ pnpm -s nx run dsh-harness:build           → exit 0
$ node libs/dsh-api/scripts/inventory.mjs --check → exit 0（inventory:write 后）
$ pnpm -s nx run contract-guard:verify       → contract-guard: PASS（不可变 41 条，失败 0 条）
$ pnpm exec eslint modules libs packages/dsh-harness → exit 0
$ pnpm -s nx run workspace-tools:deps        → exit 0
$ node tools/design/cli.mjs lint --all --fail → exit 0；baseline --check → 基线 0 条无变化；tokens audit → 通过
$ pnpm -s agent:verify → 6/7 门禁；9 包 1303 测试 / 0 fail；未通过 = nx-verify
```
`nx-verify` 红的两处**与本包无关、且这些目录自 `189dab4` 起无任何改动**（`git diff --stat 189dab4..HEAD --
packages/devtools libs/dsh-api packages/dsh-mobile-plugin` 为空）：
- `devtools:verify` —— `test/devtools.test.mjs:23`「从 packages/devtools/src 仍能向上找到仓库根与关键目录（双根）」
  断言 `root=…/worktrees/dsh-plugins/e1` 的 `.git` 是目录；**git worktree 的 `.git` 是文件**，该断言在本工作树
  形态下必然失败（环境限制，非代码回归）。
- `dsh-mobile-plugin:verify` —— 它的依赖里有 `devtools:verify`，所以红的是上面那条 worktree 断言；该包自己的
  `test/mirror-push-recovery.test.cjs` 在并发全量跑里偶发红一次，单独跑 **10/10 绿**；目录自 `189dab4` 无改动。
（`dsh-api:verify` 的 `inventory:check` 已按上节重生成后转绿。）

## BLOCKED

无（两处冻结基线改动已按 M2-RULES 事先取得 lead 批准，逐条见上表）。

## 遗留 / 未验（不伪造支持）

- 上游**没有**「关闭嵌入」的开关，插件也不改上游源码：off 模式仍会有**一次指向 `127.0.0.1:1` 的本地
  连接尝试**（连接立刻被拒，不出本机、不等待）。这一点由 `embedding.test.mjs`（端点计数 0）与
  `check-runtime`（`offModeRequests=0` + `elapsed=510ms`）证明，但「零 socket」并没有做到。
- 起名（`HORON_NAMER_*`）/ Jev（`HORON_JEV_*`）的外发**未纳入本包**：off 模式只钉嵌入那一组；
  `suggest_name` / `audit` 仍按上游原样（需要 key 才发）。E1 任务书只要求嵌入。
- 语义检索在 off 模式（无向量库）下**未验**：只验了「不写向量 + 不阻塞读写」。
- 真实的 OpenRouter 联网路径**未验**（本机没有凭证、也不该向真实第三方发请求）；remote 的「真发出去」
  是用受控本地端点证明的。
- 嵌入 key 目前只能来自 DSH credentials（`HORON_EMBEDDING_API_KEY`）或 profile 里的 `embeddingApiKey`
  （不进可编辑字段，配置页只给开关）；没有做「页面输入 key」的入口。
