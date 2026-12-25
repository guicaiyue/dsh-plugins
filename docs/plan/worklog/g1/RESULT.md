# G1 结果 · 三个模型服务统一外发策略（embedding / namer / jev 默认 off、分别显式启用、支持本地服务）

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/g1`（分支 `wp/g1`，基于 `292be55`）。
宿主策略提交 `2f65c7d`；UI + 文档 + check-runtime 提交见文末「提交」。
锁定上游 `99ae275e`（`iso-h1/horon-repo`，`assemble-horon ok: 99ae275e37b1`），上游 `horon-src` 未改。

## 1. 设计（自定部分与理由）

### 1.1 统一策略层 `src/host/outbound.ts`（`embedding.ts` 留作 F1a 兼容壳）

- 三个服务 `embedding` / `namer` / `jev`，各自 `mode: off | remote`，**默认全 off**。开关名按 lead 口径：
  `embeddingMode` / `namerMode` / `jevMode`；同时接受嵌套别名 `embedding.mode` / `namer.mode` / `jev.mode`。
- remote 可配：`HORON_<SVC>_BASE_URL` / `_MODEL`（上游原生名）或嵌套 `{ baseUrl, apiKey, model }` 或扁平
  `*BaseUrl` / `*ApiKey` / `*Model`；key 优先 DSH credentials 的 `HORON_<SVC>_API_KEY`，其次 `*ApiKey`、
  宿主环境、旧名 `OPENROUTER_API_KEY`。
- **明确配置的本地服务**＝`remote` + 回环 baseUrl（`127.0.0.1`/`localhost`/`::1`/`0.0.0.0`），key 可空
  （锁定上游 `lm.py:_post_json` 只在 key 非空时加 Authorization，key 空照样发）。据此 `configured`
  口径从「remote 且拿到 key」改为「remote 且能真的用」＝有 key **或** 回环 baseUrl。
- **off**：子进程 env 把该服务 base URL 钉成非网络 scheme（`off://embedding.invalid` /
  `off://namer.invalid` / `off://jev.invalid`），清空自己的 `HORON_<SVC>_API_KEY` 与
  `OPENROUTER_API_KEY`（空串也算「env 已有」，挡 `.env` 复活），并合并回环 `no_proxy`/`NO_PROXY`
  （只追加、不改用户 `process.env`）。`urllib` 在 `unknown url type` 处立刻抛错，不建 socket、
  不过代理——这是零外发的**主保险**；no_proxy 是双保险。
- **remote**：原样透传；回环 baseUrl 同样排除宿主代理（避免本地端点被劫持），外部端点不注入 no_proxy。
  remote 的 base/key/model 由 `applyServicePolicy` 写进 `models`、`modelEnv` 原样透传；只有 off 需要在
  `servicePinsOf` 里再钉（这样 `embeddingEnvOf(remote 外部)` 仍返回 `{}`，兼容 F1a 断言）。
- 三服务 marker `dsh.<svc>.mode` 让 `modelEnv` 每次 spawn 前最后钉一次；credential 刷新后
  `applyOutboundGuard` 再钉一次（「off 下强行塞 key」绕不过）。
- 额外给子进程 env 加 `DSH_HORON_{EMBEDDING,NAMER,JEV}_MODE`（仅子进程、不进 models），供网关包装脚本读。
- 状态：进程级 `outboundStatus()` 每服务 `{mode, configured, degraded, lastError, suppressed}`；
  `suppressed` 语义：嵌入＝off 时收走的 `Post-commit hook failed` 行数（F1a 原义）；namer/jev＝off 时被
  拦下没发出去的调用数（维护页阻断 + 网关跳过题数）。`markOutboundFailure` 只在 remote 真失败时记
  `degraded+lastError`。

### 1.2 维护页（`maintenance.ts`）

- 需要模型的命令：`suggest_name` → `['namer']`；`audit --concept` → `['namer','jev']`（`content_scope_audit`
  对每个非 unchanged 节点调 `suggest_names`，且逐行问 Jev）。整库 `audit`（无参数 / 只给 Tag）与
  `POST /dsh-horon/api/audit` 不调模型，保持可用。
- 任一所需服务 off：**不 spawn、不外发**，返回
  `{ ok: true, code: 0, stdout: '', stderr: '', skipped: true, notice: 'Namer（起名）已关闭（默认）：未发送。…' }`，
  同时 `noteOutboundSuppressed` 计数。页面 `MaintenanceResult` 认 `skipped` 并显示「已关闭，未发送（exit 0）」
  与 notice，不显示「命令失败」。
- remote 真失败：结果 `ok:false` + stderr 原样可见，并把所需服务记 `degraded` + `lastError`。

### 1.3 网关 + 旧库带 Jev 题的传感器（`dsh_gateway.py` + `hooks.ts`）

- **不改上游源码**。`hooks.ts` 不再直接 spawn `run_gateway.py`，改为 spawn 模块资产
  `modules/memory/dsh_gateway.py`（发布时在 `lib/modules/memory/assets/`）；同一 Python、同一套
  `HORON_*` env，内部 `runpy`/导入上游 `backend.hook_gateway.main`。
- 为什么不是 sitecustomize / 改 `run_gateway.py`：sitecustomize 会作用到同一 Python 的所有入口
  （CLI、console_api、graph），范围过大；上游 `horon-src` 是锁定生成物不能改。包装只被 DSH 网关这一条
  路径调用，作用面最小，stub 运行树（无 `backend/hook_gateway.py`）原样转交 `run_gateway.py`，夹具不变。
- **Jev off（默认）**：上游 `core.sense` 在 `ask_jev` 失败时会把带 Jev 题的传感器「按正则单独点火」
  （`core.py:229` 的 except 分支）并写 `jev_check`。包装在 off 时：
  1. 把 `core.ask_jev` 换成不发网络、所有题 `yes=-1.0` 的函数（合法阈值 0..1 永不命中）→ 不进 except
     分支、不点火；
  2. 在该 db 连接上临时屏蔽 `jev_check` 的 `log_action`（没做语义判定就不留 `jev_check` 行）；
  3. 只有确实匹配到带 Jev 题、要问 Jev 的传感器时，才在返回消息里追加
     「Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）。…」并向 stderr 打
     `DSH_HORON_JEV_OFF: <题数>`（宿主 `takeJevSignals` 记 `suppressed`）。
  纯正则传感器完全走上游逻辑（直接 `activated`）。
- **Jev remote（显式开启）**：语义、阈值、`jev_check`、失败按上游退化都不变；包装只给 `core.ask_jev`
  套一层观察：失败时 stderr 打 `DSH_HORON_JEV_FAILED: <原因>` 并原样抛出（上游照旧提示
  `Jev call failed` + 正则激活），宿主据此记 `outbound.jev.degraded/lastError`（不静默）。
- `hooks.ts` 的 `takeJevSignals` 把两类信号行从 stderr 收走（不把内部标记当模型输出），再据信号更新状态。

### 1.4 状态 / 自检 / 配置面

- `GET /dsh-horon/_dsh/status`：`outbound: { embedding, namer, jev }`（每项五字段），保留旧 `embedding`
  字段且同形同值。`/config` 的 `outbound`、`config.*Mode` 同步；可编辑字段新增 `namerMode`/`jevMode`，
  `cleanInput` 对三者都只收 `off|remote`（写错 400，写错配置按 off 解析，不放请求出去）。
- `memory` 自检从 `embedding-mode` 扩到 `embedding-mode` / `namer-mode` / `jev-mode`（失败时也各一条）；
  off 判 ok「已关闭（默认…）」，remote 但没 key 且非本地回环判失败并说明后果。
- `module.json` 的 hostRows 配置未改（默认 off 由代码保证），避免触碰 `packages/dsh-harness` 生成物。

### 1.5 页面

- 配置页新增「起名（Namer）外发」「语义判定（Jev）外发」下拉（off/remote）、三服务状态行与 degraded
  提示；嵌入状态读 `outbound.embedding ?? embedding`。
- 维护页在说明行下显示「模型服务外发：嵌入 … · 起名 … · 语义判定 …」（没有 `outbound` 时不显示；不新增
  h4，保持 pages.test 的九段断言）。
- 新增 20 个 zh/en 文案 key（只新增，未改任何已有冻结字面量）。

## 2. 测试（新增 23 条；`mod-memory` 445）

- `test/outbound.test.mjs`（9 条）：三服务默认 off / 别名等价 / off 直接 CLI 在代理变量矩阵下 0 请求 /
  只开 namer（Jev 0，维护页 audit --concept 阻断不 spawn）/ 只开 jev（Jev 到达、Namer 0、阻断）/
  三开各自到达（embedding / namer / jev）/ Namer 失败、Jev 失败 visible + degraded / 三服务自检。
- `test/gateway.test.mjs`（7 条）：用照 99ae275e `core.py:229` 口径写的迷你上游（`sense`/`ask_jev` 失败→
  正则激活分支）验证 Jev off：提示可见、不 notify、不写 jev_check、sensor_match=1、端点 0、代理 0；
  纯正则照旧；**反向对照**（不走包装脚本）真的走「Jev 失败→正则单独激活」；Jev on 命中/不命中/500 失败
  （阈值、`jev_check`、`DSH_HORON_JEV_FAILED` → degraded）；宿主接线（stderr 信号 → `/status.outbound.jev`）。
- 页面 2 条（ui-dev 追加）：配置页三服务开关/状态行、维护页 outbound 行与 skipped 结果。
- 真实上游（未改动 99ae275e）+ 真实 venv + 真实 sqlite + 受控 `/v1/embeddings`、`/v1/chat/completions`、
  `/api/alpha/decisions`：`tools/release/check-runtime.mjs` 新增 6c 共 15 条断言（详见 §4）。

## 3. 只改的旧断言（及理由；未放宽、未删除/skip）

| 位置 | 改动 | 理由 |
|---|---|---|
| `test/routes-maintenance.test.mjs` 读命令表 | 去掉 `audit --concept` 与 `suggest_name` 两行，改成两条独立用例：默认 off → `skipped:true` + 明确 notice + 零 spawn；显式 remote → 才 Success | 旧策略下这两条会直接外发；G1 规定对应服务 off 时维护页不 spawn、返回提示。断言强度未降（多了 skipped/notice/未 spawn 断言） |
| `test/tool.test.mjs` 登录用例 | `key=cred-secret` → `key=`（空）；remote 用例加 `namerMode: remote` 后验 `key=namer-cred` | namer 默认 off 时 credentials 解析到的 `HORON_NAMER_API_KEY` 必须被清空（否则上游 key 空也发）；credential 注入本身仍在 remote 用例验证 |
| `test/embedding.test.mjs` 「remote 但没 key」 | 拆成：本地回环无 key → `configured:true`（key 可空）；非回环外部端点无 key → `configured:false`（只看设置面，不发请求） | G1 明确「本地服务＝remote+回环 baseUrl，key 可空」；旧口径只认 key |
| `test/self-check.test.mjs` `ITEM_NAMES` | 4 项 → 6 项（加 `namer-mode`、`jev-mode`） | 自检按任务扩到三服务 |
| `test/pages.test.mjs` | 只追加 2 条（未改已有） | 新 UI 的开关/outbound/skipped |
| `tools/harness-manifest/test/assets.test.mjs` | memory 9 项 → 10 项、仓库内资产 114 → 115，列表加 `dsh_gateway.py` | 新增模块资产（见 §6 授权外最小改动） |

## 4. 验收（实际命令与输出）

### 4.1 `mod-memory:verify`（422 → 445）

```
$ pnpm -s nx run mod-memory:typecheck --skip-nx-cache   → Successfully ran target typecheck for project mod-memory
$ pnpm -s nx run mod-memory:verify --skip-nx-cache
  ℹ tests 445 / ℹ pass 445 / ℹ fail 0
  Successfully ran target verify for project mod-memory and 4 tasks it depends on
$ node --test modules/memory/test → tests 445 / pass 445 / fail 0
```

### 4.2 隔离 `check-runtime`（真实 tarball + 真实 uv/Python 3.12 + 真实 sqlite + 真实上游 99ae275e）

前置：
```
$ node tools/harness-manifest/assemble-horon.mjs --repo /home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo
  assemble-horon ok: 99ae275e37b1
$ pnpm -s nx run dsh-harness:build --skip-nx-cache && pnpm -s release:pack
  release:pack ok: 0.1.0（255 个文件；模块资产 187 个）
$ RUNTIME_DRILL_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-g1/runtime \
  RUNTIME_DRILL_K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-g1/k13 \
  node tools/release/check-runtime.mjs --port 13360 --k13-port 13361
  … 结果：80 PASS / 0 FAIL / 发布态 Horon 运行时验收通过 / exit=0
  PASS K13 发布态 17 条全过（12 页，白名单 0 条） —— 17 passed
  PASS K13 端口 13361 已释放
  隔离目录已清理
```
端口白名单按任务书加入 13360–13363（`tools/release/check-runtime.mjs`）；新增 6c 的 15 条断言全部 PASS：
- `/status` 有 `outbound` 三段（每项五字段）且 `outbound.embedding` 与兼容字段 `embedding` 同值，namer/jev 默认 off。
- 维护页默认 off：`suggest_name` → `skipped:true` + 「Namer（起名）已关闭（默认）」+「未发送」，Namer 端点 0；
  `audit --concept` → `skipped:true` + Jev/Namer 关闭提示，Jev/Namer 端点 0；整库 `audit` 仍 `ok:true`。
- 合成旧库：真实 CLI 建出带两道 `--jev` 题的 `sensor_hook`（`G1 Jev 传感器`，session 寿命）与纯正则
  `G1 正则传感器`（隔离 DB）。
- 网关 off（宿主六代理变量、无 no_proxy）：Jev 端点 0 / 代理 0；上下文有
  「Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）」，无 notify、无 `These sensors fired…`、
  无 `Jev call failed`；sqlite：`sensor_hit=0 / jev_check=0 / sensor_match=1`；stderr `DSH_HORON_JEV_OFF: 2`。
- 网关 off 纯正则：`notify from … G1 正则传感器` + `sensor_hit=1`，无 Jev 关闭提示、无 `sensor_match`。
- **反向对照（真实上游，不走包装脚本）**：同 off 环境 → `Jev call failed: <urlopen error unknown url type: off>`、
  「These sensors fired on their regex alone, without Jev: G1 Jev 传感器」、`notify from`、`sensor_hit=1`。
- 网关 Jev on（本地 `/decisions`，yes=0.9）：端点 1 条且 `Bearer g1-jev-key`；`notify from` +
  `Jev yes 0.90 ≥ threshold 0.5`；sqlite `jev_check=2 / sensor_hit=1`；无用 off 提示。
- 网关 Jev on（yes=0.1）：端点 1 条；无 notify、`sensor_hit=0`，但 `jev_check=2`。
- 网关 Jev on 失败（端点 500）：端点 1 条；`Jev call failed` + 上游正则激活 + `sensor_hit=1`；
  stderr `DSH_HORON_JEV_FAILED: HTTP 500 …`（宿主会记 degraded/lastError，单测已验）。
- 证据：`build/release/runtime-evidence/{outbound-evidence.json, gateway-{off,regex,raw-control,on-hit,on-miss,on-fail}.json, embedding-requests.json, horon-status.json, …}`。
  日志 `/home/xirizhi/work/tmp/2026-12-23/iso-g1-check-full.log`。

### 4.3 门禁 + `agent:verify`

```
$ pnpm run agent:verify
  agent:verify → OK
  12/12 道门禁通过；9 个包 1367 个测试（fail=0, skipped=0）
  gate workspace-tools:boundaries / dsh-compat / selftest / mobile-runtime / pages / tracer — exit=0
  gate contract-guard:verify / design:lint / design:baseline / design:tokens — exit=0
  gate nx-verify — exit=0 · 9 个包 · 1367 tests / 0 fail / 0 skip
  package mod-memory — tests=445 · 基线 422，+23（基线可更新）
  baseline [info] 当前实际合计 1367 · 基线文件记的是 1344（基线 JSON 归 K1 地界，未改）
$ pnpm exec eslint modules/memory tools/release/check-runtime.mjs tools/harness-manifest/assets.mjs
  exit 0，无输出
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
  ✔ no dependency violations found (1694 modules, 6879 dependencies cruised)
$ pnpm run verify
  失败任务只有 devtools:verify 与 dsh-mobile-plugin:verify（既有环境红，见 §7），其余 45 个任务成功
```

## 5. 反向红 → 绿（自己重做）

**反向 1（off 钉子改回回环）**：把 `OFF_BASE_URLS` 三处由 `off://<svc>.invalid` 临时改成
`http://127.0.0.1:1`（等价「off 的 base URL 回到会建连接的回环」），跑测试：
```
$ node --test modules/memory/test/embedding.test.mjs
  ✖ off（默认）：写 when_to_read 零外发、零等待，本地读写照常
  ✖ off（默认）：宿主代理变量矩阵一律 0 条，且没有任何指向 127.0.0.1:1 的连接尝试
  ✖ no_proxy/NO_PROXY 只合并回环…
  ℹ tests 12 / pass 9 / fail 3
$ node --test modules/memory/test/outbound.test.mjs
  ✖ 全 off（默认）：直接调 CLI 的 suggest_name / audit --concept 也不外发…
  ✖ 只开 namer（jev 仍 off）：…
  ℹ tests 9 / pass 7 / fail 2
```
还原后：embedding 12/12、outbound 9/9 全绿。
（说明：受控端点在测试里由配置给；off 钉子一旦改成回环，宿主代理变量下请求会以绝对 URL 进代理被监听器
抓到，这正是 F1a 修掉、G1 保留的缺陷路径。）

**反向 2（网关 off 分支改回默认）**：`dsh_gateway.py` 临时不装 off 策略、只装 remote 观察（即「Jev off 不拦」）：
```
$ node --test modules/memory/test/gateway.test.mjs
  ✖ Jev off（默认）：带 Jev 题的旧传感器不被正则单独激活、不写 jev_check、端点 0 请求，提示可见
  ℹ tests 7 / pass 6 / fail 1
```
还原后：gateway 7/7、outbound 9/9 全绿。

## 6. 授权外的最小改动（单独披露）

- `tools/harness-manifest/assets.mjs`：`MODULE_ASSETS.memory` 加 `dsh_gateway.py`、`HORON_REQUIRED_ASSETS`
  加 `dsh_gateway.py`。任务书允许「模块资产里的网关包装脚本」，不进这份清单的话打包/探针会丢资产。
- `tools/harness-manifest/test/assets.test.mjs`：资产数 9→10 / 114→115（清单新增一项的必然同步）。
- 未改 `tools/baseline/**`、`tools/agent/**`、`packages/dsh-harness/**`、`libs/**`。

## 7. 既有环境红（非本包引入，如实报）

`pnpm run verify` 失败两项，目录自 `292be55` 未改（`git diff --stat 292be55..HEAD -- packages/dsh-mobile-plugin packages/devtools` 为空）：
- `devtools:verify`：断言从 `packages/devtools/src` 向上找到仓库根目录名 `dsh-plugins`，工作树目录名是 `g1`（F1a/F-check 已记录同一红）。
- `dsh-mobile-plugin:verify`：`mirror-tick-budget` 计时 flake（「冷轮转转完一圈后，内容没变的会话不再整份重读」）；
  G2 正在根治该 flake，不属 G1 地界。

## 8. 遗留 / 未验（不伪造）

- 真实 OpenRouter / 真实外部端点未用（按要求全用本地受控端点）；公网 DNS/TLS/超时未验。
- 网关包装只覆盖 DSH 钩子路径（`--adapter dsh`）；其它宿主（opencode/claude-code 等）直接 spawn 上游
  `run_gateway.py`，Jev off 仍有「失败→正则单独激活」行为；但 off env 钉子保证它们 0 外发。tag 插件
  `ctx.jev` 路径同理只靠 env 钉子（0 外发），不做语义层面的「按未命中处理」。
- 用户手工直接跑 `python frontend/cli.py`（不经插件）不受插件 env 约束，与既有策略一致。
- K13 页面测试仍是 17 条（未加新选择器断言）；新 UI 由 pages.test 2 条 + `check-runtime` 的 `/status`、
  维护页 skipped 断言覆盖。新增下拉/状态行未在真实浏览器里截屏核对（K13 全过，页面无未捕获异常/失败请求）。
- 未跑 `publish`、未推任何标签、未 push；未触碰真实 `~/.dsh` / `~/.horon` / 主工作区。

## 9. 提交与清理

- `2f65c7d` feat(memory): 三模型服务统一外发策略…（宿主策略 + 单测）
- 后续提交：UI 文案/页面 + 文档 + check-runtime（见 `git log`）。
- `git status --porcelain` = 0 行；`ss -ltn` 13360/13361 空；`iso-g1` 已删（空目录）；无残留进程；
  未 push、未打标签。
