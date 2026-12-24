# F1a 结果 · Horon 嵌入 off 的代理隐私缺陷（先失败回归再修）＋ 起名/Jev 外发边界审计

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/f1a`（分支 `wp/f1a`，基于 `99e287f`）。
修复提交 `0a61904`（代码 + 测试 + 文案 + check-runtime）；工作记录另一次提交。

## 1. 缺陷复现（真实上游 99ae275e，不是假 CLI）

隔离 venv `/home/xirizhi/work/tmp/2026-12-23/iso-f1a/repro/venv`（uv 建 3.12 + `requirements.lock.txt`），
脚本 `iso-f1a/repro/repro.mjs`：起本地 HTTP 监听代理，spawn 真实 `frontend/cli.py create_concept`
写 `when_to_read`，宿主环境按被测配置给齐代理变量。三条用户实测逐条对上：

```
$ PY=…/repro/venv/bin/python node repro.mjs broken        # 旧 off：BASE=http://127.0.0.1:1，key 空，http_proxy+无 no_proxy
  "proxyRequests": 1, "leakedFullText": true,
  "firstUrl": "http://127.0.0.1:1/embeddings",
  "firstBody": "{\"model\": \"qwen/qwen3-embedding-8b\", \"input\": [\"当要验证 off 模式代理外发（broken）时-…\"], \"dimensions\": 1024}"
  stderr: Post-commit hook failed: HTTP 502 from http://127.0.0.1:1/embeddings: captured

$ NOPROXY=keep PY=… node repro.mjs old-with-keep         # 同旧 URL，no_proxy 含 127.0.0.1
  "proxyRequests": 0, stderr: <urlopen error [Errno 111] Connection refused>

$ NOPROXY=other PY=… node repro.mjs old-with-other        # 同旧 URL，no_proxy 不含 127.0.0.1
  "proxyRequests": 1, "leakedFullText": true               # 缺陷

$ BASE='off://embedding.invalid' PY=… node repro.mjs offscheme   # 修复方向验证
  "proxyRequests": 0, "leakedFullText": false,
  stderr: Post-commit hook failed: <urlopen error unknown url type: off>     # 没建 socket、没过代理
```

## 2. 先写失败回归（红）→ 修 → 绿

新增在 `modules/memory/test/embedding.test.mjs`（4 条，走真实 `embeddingSettings` + `applyEmbeddingPolicy`
 造 models、`runLocalCli` 真 spawn 子进程、本地监听代理记录请求数与绝对 URL/正文）：

1. `反向对照（F1a）`：不钉住时同路径请求**真的**经代理把完整 `when_to_read` 带出去（证明监听器与矩阵有效；
   用 TEST-NET 哨兵地址 192.0.2.1，避免修好后回环被 no_proxy 放行——`off://` 之外不能靠回环地址造红）。
2. `off（默认）：宿主代理变量矩阵一律 0 条…`：13 组 —— `http_proxy`、`HTTP_PROXY`、
   `https_proxy+HTTPS_PROXY`、`all_proxy`、`ALL_PROXY`、六变量无 no_proxy、六变量+`no_proxy` 不含 127.0.0.1、
   六变量+`NO_PROXY` 不含、六变量+`No_Proxy` 混写、`no_proxy` 含 `/`、`NO_PROXY` 含 `/`、`no_proxy=*`、
   `no_proxy` 已排除回环。每组断言：写操作成功、代理 0 条、`unknown url type: off`、**不出现**
   `Errno 111|Connection refused|127.0.0.1:1`、env-log 里 base=off scheme/key 全空、概念本地落库。
3. `no_proxy/NO_PROXY 只合并回环…`：保留用户外部条目（含大小写）、两写法同值、不写 `process.env`、
   不复制代理变量进子进程 env、`/` 与 `*` 原样保留并另补回环、remote 回环也补、remote 外部
   （openrouter）不注入、`applyEmbeddingGuard` 只把 no_proxy 写 env 不写 models。
4. `remote + 本地回环端点：请求直连受控端点，不被宿主代理劫持`：宿主六代理变量、无 no_proxy →
   端点 1 条（带显式 key）、代理 0 条。

修前实跑（`node --test modules/memory/test/embedding.test.mjs`）：**4 条红**（第 3 条先暴露夹具 bug
`localSettings is not defined`，修夹具后是设计上的红）+ 反向对照红 1 条。矩阵首组就抓到：
```
✖ off（默认）：宿主代理变量矩阵一律 0 条，且没有任何指向 127.0.0.1:1 的连接尝试
  [http_proxy，无 no_proxy] 代理必须 0 条（实际 [{"method":"POST","url":"http://127.0.0.1:1/embeddings",
  "body":"{\"model\": \"qwen/qwen3-embedding-8b\", \"input\": [\"off 不得外发的 when_to_read 文本 #1\"], \"dimensions\": 1024}"}]）
✖ remote + 本地回环端点：请求直连受控端点，不被宿主代理劫持  —— 受控端点直连收到 1 条请求（actual 0）
✖ off（默认）：写 when_to_read 零外发…（last.base actual http://127.0.0.1:1, expected off://embedding.invalid）
```
修后：`node --test modules/memory/test/embedding.test.mjs` → tests 11 / pass 11 / fail 0。

## 3. 修了什么（设计理由）

`modules/memory/src/host/embedding.ts`（不改上游源码）：

- **主保险：非网络 scheme**。`OFF_BASE_URL = 'off://embedding.invalid'`（原 `http://127.0.0.1:1`）。
  选它而不是「继续钉回环 + 只看 no_proxy」：off 的目标是**不发送**，不是「发了被拒」。
  `urllib.request.urlopen` 对未知 scheme 在 `unknown url type: off` 处立刻抛错（实测 ~3ms），
  **不建 socket、不读 `http_proxy`/`all_proxy`**，所以宿主代理怎么配都发不出去；也不依赖端口拒绝
  （127.0.0.1:1 被代理接管时旧方案就漏）。旧方案下完整 `when_to_read` 出本机的路径被彻底关掉。
- **双保险：`no_proxy`/`NO_PROXY` 合并回环**（`loopbackNoProxyEnv`，只追加
  `127.0.0.1,localhost,::1,[::1]`）：off 一律补；remote 且 base URL 主机是回环
  （`isLoopbackBaseUrl`：localhost / ::1 / 0.0.0.0 / 127.0.0.0/8）也补，避免本地端点被宿主代理劫持；
  **remote 指向外部端点不注入**，用户代理用法原样保留。合并读 `process.env` 的两种写法但**不写回**，
  不删用户条目、不复制用户代理变量；两个键给同一份结果（urllib 只按小写 `no_proxy` 读，用户可能只写大写）。
- 落点：`embeddingEnvOf`（被 `modelEnv` → `localEnv` → 所有子进程 spawn 调用）返回 no_proxy；
  `applyEmbeddingGuard` 只把 `HORON_EMBEDDING_BASE_URL`/key 两个钉子写进 `models`，`no_proxy` 只进
  子进程 env（不污染 models 记录）。
- 失败呈现不变：off 的 `unknown url type: off` 仍由 `takeEmbeddingFailures` 记 `suppressed`、不标
  degraded、不进工具输出；remote 真失败仍 `degraded + lastError + 「向量未写入：<原因>」`（回归里已验）。

文案/文档：`messages-zh/en` 的 `embeddingModeHint`、`modules/memory/README.md`（策略节 + 测试条数 422）。

## 4. 只改的旧断言（及其理由，未放宽）

| 位置 | 改动 | 理由 |
|---|---|---|
| `test/embedding.test.mjs:48` | `OFF_BASE_URL` 常量值 → `off://embedding.invalid` | off 的 URL 期望值本身（任务书允许）。另新增 `UNREACHABLE_URL='http://127.0.0.1:1'` 供 remote 失败用例 |
| `test/tool.test.mjs:103` | `model=…` 期望 `http://127.0.0.1:1` → `off://embedding.invalid` | 同上；断言强度不变（仍是「钉住 off 的地址」） |
| `tools/release/check-runtime.mjs` | 端口白名单加 13330–13333；「钉在本机回环」措辞改成「非网络 scheme」；`Post-commit hook failed` 断言只查模型可见输出 | 端口是任务书坐标；措辞随实现；反向对照直接调上游的 stderr 本就会打印它（不是模型看到的输出），原断言会把对照算进来 |
| `tools/release/check-runtime.mjs` | 新增 `startProxy`/`hostileProxyEnv`、off/remote 断言代理 0 条、真实上游两条反向对照、证据 json 增代理计数 | 任务书要求「off 无任何外发（日志/代理监听 0）」与 remote 回环不被劫持 |

没有删除/skip 任何测试。

## 5. 验收（实际命令与输出）

### 5.1 `mod-memory:verify`（类型 + 422 条）

```
$ pnpm -s nx run mod-memory:typecheck   → Successfully ran target typecheck for project mod-memory
$ pnpm -s nx run mod-memory:verify      → ℹ tests 422 / ℹ pass 422 / ℹ fail 0（4 tasks it depends on）
```

### 5.2 隔离 `check-runtime`（真实 tarball + 真实 uv/Python 3.12 + 真实 sqlite + 真实上游源码）

前置：`node tools/harness-manifest/assemble-horon.mjs --repo /home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo`
→ `assemble-horon ok: 99ae275e37b1`（horon-src + skills）。

```
$ RUNTIME_DRILL_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-f1a/runtime \
  RUNTIME_DRILL_K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-f1a/k13 \
  node tools/release/check-runtime.mjs --port 13330 --k13-port 13331
…
  PASS off：零外发 —— 受控端点一条请求都没收到（off 下强行塞 key 也发不出去） —— requests=0
  PASS off：零外发 —— 宿主设了 http_proxy/https_proxy/all_proxy 且没有 no_proxy，代理监听 0 条（完整 when_to_read 没出本机） —— proxyRequests=0 []
  PASS off：零等待 —— …（钉在非网络 scheme，不建 socket、不等网络） —— elapsed=829ms
== 反向对照（真实上游）：旧回环钉子 http://127.0.0.1:1 + 宿主代理且无 no_proxy → 完整文本进代理
  PASS 反向对照：旧回环钉子 + 宿主代理 → 代理真的收到 1 条，正文里是完整 when_to_read（缺陷可复现、监听器有效） —— requests=1
== 反向对照（真实上游）：off 的非网络 scheme + 宿主代理 → 代理 0 条，失败在 unknown url type
  PASS 反向对照：off scheme + 宿主代理 → 代理 0 条、写操作仍成功 —— requests=0
  PASS 反向对照：off scheme 的失败是 unknown url type（不建 socket，不是端口拒绝） —— <urlopen error unknown url type: off>
  PASS remote：本地回环端点不被宿主代理劫持（宿主有代理、没 no_proxy，代理仍 0 条，端点直连收到） —— proxyRequests=0 []
  PASS remote：向量真落库（concept_embeddings 计数 > 0，真实 sqlite）
  PASS remote：语义检索命中刚写的节点（向量可用，不是只写不读）
  PASS remote 失败：输出报「向量未写入 + 原因」
  PASS remote 失败：本地回环端点走直连（宿主有代理、没 no_proxy，代理 0 条） —— proxyRequests=0
  PASS K13 发布态 17 条全过（12 页，白名单 0 条） —— 17 passed
  PASS 端口 13330 已释放
结果：65 PASS / 0 FAIL
发布态 Horon 运行时验收通过
exit=0
```
证据 `build/release/runtime-evidence/embedding-requests.json`：
`{offModeRequests:0, offModeProxyRequests:0, upstreamControlRequests:1, legacyLoopbackProxyControlRequests:1,
offSchemeProxyControlRequests:0, remoteModeRequests:2, remoteModeProxyRequests:0, remoteFailProxyRequests:0}`
（审核 approve/rollback 的回退检查也在本轮 65 条里通过；日志 `iso-f1a/check-runtime.log`）。

### 5.3 门禁全套 + `agent:verify`

```
$ pnpm run agent:verify   → agent:verify → OK；7/7 道门禁通过；9 个包 1320 个测试（fail=0, skipped=0）
  mod-memory  — tests=422 · 基线 418，+4（基线可更新）
  nx-verify — exit=0 · 9 个包 · 1320 tests / 0 fail / 0 skip
  baseline [info] tools/baseline/verify-baseline.json — 当前 1320 · 基线 1316（mod-memory 418→422，基线 JSON 归 K1 地界）

$ node tools/design/cli.mjs baseline --check → 基线 0 条；当前 0 条；无变化
$ node tools/design/tokens.mjs audit       → ✔ Token 审计通过（对比度 66/66）
$ pnpm exec eslint modules/memory tools/release/check-runtime.mjs → 无输出（exit 0）

$ pnpm run verify
  失败任务只有 devtools:verify 与 dsh-mobile-plugin:verify（详见 BLOCKED / 既有环境红，自 99e287f 起目录无本次改动）。
  其余 43 个任务成功（含 mod-memory:verify 等）。
```
`git diff --stat 99e287f..HEAD -- packages/devtools packages/dsh-mobile-plugin` 为空；两者失败原因：
`devtools` 测试断言 `paths.root.endsWith('dsh-plugins')`，而 worktree 目录名是 `f1a`（e1/k7/n1 工作记录里已有同一红）；
`dsh-mobile-plugin` 的 `test/mirror-tick-budget.test.cjs` 在本环境两次全量跑分别红在 322 行（`pushedAt` 断言）与
320 行（`projections` 计数 6≠5），单跑该文件也红在 320 行（n1/e1 记录里同一文件出现过 flake；本次未改该目录、
它也不在基线 9 包内）。两处都**不是本包引入**，本包地界的门禁全绿（见上）。

## 6. 起名 / Jev 外发边界审计（只读，未改产品决策）

**锁定 commit**：`~/work/tmp/2026-12-23/iso-h1/horon-repo` = `99ae275e`（= `horon.lock.json`）。
**共同缺陷类**：`backend/llm.py:199-213` 的 `_post_json` 只在 `api_key` 非空时加 Authorization
（202-204），**key 为空照样发请求**；三个服务都走它（`fetch_embeddings` 217-228、`ask_jev` 231-239、
`complete_text` 242-252）。默认地址：NAMER `https://openrouter.ai/api/v1/chat/completions`、
JEV `https://openrouter.ai/api/alpha/decisions`（`DEFAULT_BASE_URL`/`DEFAULT_JEV_BASE_URL`，llm.py:51-53）。
→ **E1 结果里「suggest_name / audit 需要 key 才发」的说法不准确：没 key 也会发，只是没 Authorization。**

**三个入口的调用点与触发条件**（在默认配置 + 我们的工具命令面下的判定）：

| 入口 | 调用链 | 触发条件（默认配置下） | 发出去的内容 |
|---|---|---|---|
| 起名 `complete_text` | `frontend/cli.py:875-877,951-953` (`suggest_name`) → `backend/name_suggest.py:136+` → `ask_name` 122-133 → `complete_text`；`backend/content_scope_audit.py:299` (`audit_concepts` 的 `names` 字段) 也调 `suggest_names` | ①人工在驾驶舱维护页点 `suggest_name` 或 `audit --concept`（`maintenance.ts:136,153-156`、`fields.tsx:27-45,63-70`，鉴权后的**人工**入口）；②直接敲 CLI；③用户 Tag 插件自己调。**模型工具面不可达**：`tool.ts:12-24` 的 `NORMAL_COMMANDS` 白名单不含 `suggest_name`/`audit`（`assertNormalCommand` 会抛 Unknown command），改写的 `horon-cli` 手册也把「`suggest_name`/`audit --concept`」那句换成了「名字检查不在你的职责里」（`skills.ts:150-153`）；注册的 skill 只有 `horon-cli`/`horon-project`（`skills.ts:225-260`），不暴露 circuit 技能 | 节点**当前名 + 类型 + 书腰 + 完整正文**（`name_suggest.py:77-120`，正文在 116-117 插值） |
| Jev（内容跑题审计） | `frontend/cli.py:722-727,955-959` (`audit --concept`) → `content_scope_audit.py:252+` → `jev_line_verdicts` 165-194 → `ask_jev` (192)；`audit_concepts` 对每个非 unchanged 节点还调 `suggest_names`（299） | 只由 `audit --concept <节点...>` 触发（**人工**维护页/CLI）。整库 `audit`、`audit <tag>` 只走 `audit_clusters_report`/`refresh_audit_coverage`/`oversize_warning`（cli.py:960-966），**不调 Jev**；`POST /dsh-horon/api/audit` → `console_api.py:113-114` → `web_api.py:360-365` 的 `audit_database` 只调 `audit_clusters_report`，**不调 Jev**（但 `refresh_audit_coverage` 的输出会建议用户去跑 `audit --concept`） | 节点名 + 相似节点名 + **正文逐行全文**（content_scope_audit.py:165-194）+ 起名的完整正文 |
| Jev（传感器复筛 / 插件 ask） | ①`backend/harness/core.py:153+` `sense` → 229 `ask_jev`；`guard` 也在 `core.py:363-390` 调 `sense(tool_call)`；②`backend/_db_plugins.py:19-27` `_ask_jev` 注入 `MutationContext(jev=…)`（183），由 `on_mutation` 调 | ①**图里存在带 `--jev` 题的 sensor hook** 时：DSH 钩子默认开（`hooksEnabled` policy.ts:35-37，无配置即 true），`hooks.ts:139/175/209/240` 把 `agent/pre-step→UserPromptSubmit`、`tools/pre-execute→PreToolUse`、`tools/post-execute→PostToolUse`、`agent/turn-stopping→Stop` 交给网关；adapter（`adapters/opencode.py:76-140`）在 `user_message`(106)、`tool_result`(128)、`model_message`(135)、`tool_call`(guard→390) 里 `sense`。**新建库默认没有 sensor hook**（seed 只装 `记忆入库` 标签 + 内置 tag 插件，`seed.ts`），内置插件 `记忆入库.py`/上游 `exit.py` 都不调 `ctx.jev`。旧图/用户自己建的带 Jev 题的传感器会每次匹配事件都发；②用户 Tag 插件调 `ctx.jev` 时 | ①事件全文：用户消息 / **工具调用参数**（PreToolUse 的 args JSON）/ **工具返回**（PostToolUse）/ AI 回复（Stop），用户消息与回复还会带对方上一条（core.py:32-45,75-79）。②插件给的 question + state |

**其它事实**：
- `MODEL_ENV_KEYS`/`MODEL_SECRET_KEYS`（`model-env.ts:5-20`）把 `HORON_NAMER_*`/`HORON_JEV_*` 地址、模型、key
  原样透传给子进程；`resolveModelCredentials` 也会解析 `HORON_NAMER_API_KEY`/`HORON_JEV_API_KEY`。
  **目前对 namer/Jev 没有任何默认钉住**，只有 embedding 有。
- `sense` 在 Jev 失败时退回「按正则点火」并带一条「Jev call failed: …」消息（core.py:240-248）——所以把
  Jev 关掉会改变传感器行为（不是静默无影响）。
- 维护页的 `suggest_name` / `audit --concept` 都是**人工**动作；模型经 `horon` 工具无法触发（白名单）。
- 新发现的小缺口：F1a 的 no_proxy 回环合并按 **embedding** base URL 判断；若用户只把
  `HORON_NAMER_BASE_URL`/`HORON_JEV_BASE_URL` 指到本地回环而 embedding 是 remote 外部端点，子进程不会
  自动补回环 no_proxy（off 模式因为一律补而没这个问题）。已作为建议写在下文，未改。

**建议（未实施，等产品决策）**：
1. 给 namer/Jev 也提供默认关闭的「外发模式」，机制可复用 F1a：非网络 scheme + 清空
   `HORON_{NAMER,JEV}_API_KEY`（含旧名 `OPENROUTER_API_KEY` 挡 `.env` 复活，env_file.py:32-72 会把旧名
   迁移成各服务 key）。
2. 传感器复筛的 Jev 调用需要单独的开关/同意语义（关掉会改变传感器从「Jev 判定」退回「正则直接点火」并多一条失败提示）。
3. 维护页的 `suggest_name`/`audit --concept` 是可预期的人工触发：可考虑点击前明确提示「会把节点正文发往 <host>」。
4. 把回环 no_proxy 判断扩展到 namer/Jev base URL（小改，等决策后一起做）。

**需新产品决策（本包不擅自实现）**：
- [ ] 是否让 namer/Jev 也**默认 off**（当前：默认会发，只要上述任一入口被触发）。
- [ ] 开关形态：沿用 `embedding.mode` 一个总开关（一个 mode 管三组模型），还是拆成
      `embedding/namer/jev` 三个 mode，或新增 `outbound.mode`。
- [ ] 传感器带 Jev 题时：默认允许（现状）、默认禁用（需用户逐条开启）、还是只在显式配置 JEV 端点/key 后才调用。
- [ ] 维护页人工触发的 `audit --concept` / `suggest_name` 是否需要发送前确认（以及确认里显示哪些内容）。
- [ ] remote 模式下 namer/Jev 的本地回环端点是否同样自动 no_proxy（建议是，需确认）。

## 7. 清理 / 端口

- `check-runtime` 结束时已删 `iso-f1a/runtime`（日志：隔离目录已清理）、K13 隔离目录 `iso-f1a/k13` 由
  K13 用例清理；`ss -ltnp | grep -E ':(13330|13331|13332|13333) '` 为空。
- 复现用隔离 venv 与脚本留在 `iso-f1a/repro/`（在 worktmp，不在仓库、不碰 `~/.horon`/`~/.dsh`/主工作区）。
- 未 `git push`、未打标签。

## 8. 遗留 / 未验（不伪造）

- off 之外（`suggest_name` / `audit --concept` / 带 Jev 题的传感器 / `ctx.jev` 的 tag 插件）仍按上游原样
  **会外发**（同一缺陷类，key 为空也发），处理方式属于产品决策，见上；本包只做审计。
- `no_proxy` 的回环判断按 embedding base URL，namer/Jev 本地回环的缺口见第 6 节。
- 全仓 `pnpm run verify` 的 `devtools:verify`（worktree 目录名断言）与 `dsh-mobile-plugin:verify`
  （计时 flaky）是**既有环境红**、目录无本次改动；`agent:verify` 7/7 与 `mod-memory`、`check-runtime` 全绿。
