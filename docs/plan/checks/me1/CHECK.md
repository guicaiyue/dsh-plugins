# ME1（记忆 · 宿主）检查报告

**总判断：要加限定条件。** ME1 声称的验收结论（`mod-memory:verify` 360/0/0、旧包 360/0/0、测试逐条搬入、隔离 DSH 行 ACTIVE 与匿名 401→cookie 200、K6 分流、反向验证）**都独立复现**；限定条件是：① 发布面不仅「资产不进包」，而且**打包后 `paths.ts` 的候选目录写歪了——把资产拷到最自然的 `lib/modules/memory/` 仍 8/8 解析不到**，M3 必须先修候选再打包；② 契约守卫 11 条不可变标识的 `source` 仍指旧包（ME4 前必须改）；③ 工作记录里三处说法与实际不符（临时目录没清、`~/.horon` 检查恒真、最大文件/文件数写错），主会话别把它们当事实引用。

检查坐标：工作树 `/home/xirizhi/work/worktrees/dsh-plugins/me1`（`wp/me1`，HEAD `f83a983`，基线 `3120693`），提交 `72a58b6` + `f83a983`。隔离端口 13213；隔离根 `/home/xirizhi/work/tmp/2026-12-23/chk-me1`（跑完已删）；除检查自己的 `docs/plan/checks/me1/` 外没有动任何开发文件、没有在会话默认目录写东西。
全部探测在 `check/run-check.sh`（`check/{probe-static,emit-diff,skill-parity,iso-check,npm-layout-probe,reverse}.mjs`）；证据 `check/evidence/run-check.out`。

```
$ bash docs/plan/checks/me1/check/run-check.sh     # 最后一次运行，exit=0
  [static] ALL PASS（69/69）
  [emit-diff] ALL PASS（2/2）
  mod-memory 360/360/0；旧包 360/360/0；typecheck exit 0
  [skill-parity] ALL PASS（17/17）
  [iso] ALL PASS（39/39）
  [npm-layout] ALL PASS（7/7）
  [reverse] ALL PASS（13/13）
  run-check: ALL PASS
```

---

## 1. 搬迁保真

**结论：逐字节/逐条可对，行为等价；只有 4 处不影响冻结观测面的小偏差，以及 1 处未测到的覆盖空白（skills）。**

### 1.1 资产逐字节（20/20 相同）

`check/probe-static.mjs` 比较旧包与 `modules/memory`：`console_api.py`、`graph.py`、`horon.lock.json`、`requirements.lock.txt`、`env.example`、`tag_plugins/记忆入库.py`、`horon-project/SKILL.md`、`locale/{zh,en}.json` + `web/` 11 个文件全部 `Buffer.compare === 0`：

```
[static] PASS 资产逐字节相同（20 个文件） —— missing=[] diff=[]
[static] PASS web/ 文件集合一致 —— ["api.js","app.css","app.js","design-system.css","dissection-view.js","dom.js","favicon.svg","graph-view.js","index.html","review-view.js","theme.js"]
```

### 1.2 测试逐条（不是「标题集合差集为空」，是全文逐字节）

`packages/dsh-horon/tests/` 11 个文件按 4 条 import 映射（`../{local,harness,paths,index}.js` → `../src/host/<name>.ts`）替换后，与 `modules/memory/test/` **逐字节相同**（断言一条未改、未放宽、未增删）：

```
[static] PASS 旧 tests/ 与 modules/memory/test 文件集合一致 —— 11/11
[static] PASS 11 个测试文件只有 4 条 import 路径映射差异（断言逐条未改）
[static] PASS 测试里没有 skip/todo/only/|| true（新旧同口径）
[static] PASS 新增测试目录里没有 process.exit / 写死输出
```

副本里实跑：`modules/memory` 360 tests / 360 pass / 0 fail / 0 skipped / 0 todo；旧包 `tests/` 同样 360/360/0（`run-check.out` 的「3. 模块 360 条与旧包 360 条」段）。没有新增测试（360→360）；旧包 `verify` 的 `npm pack`/`host-smoke` 部分未重跑（主会话已确认 `dsh-horon:verify` 360/0/0）。

### 1.3 函数面与字面量

- `emit-diff.mjs`：旧包 8 个宿主 JS 抽到 117 个函数名，新模块 29 个 TS 经 tsc 发射后 129 个；**旧包唯一的缺失名是已知改名的 `generatedSource`（新名 `bundledSource`）**；新名 13 个全是拆分 helper（`spawnPython`、`projectNoteFor`、`registerInfoRoute`…）。
- 旧/新逐项相等（`probe-static` 69/69）：工具白名单 4 组、维护白名单 7 组、`MEMORY_POLICY`（715 字节逐字）、工具 `description` 字面段、`OPENING_REMINDER`、7 个生命周期事件、7 个网关事件、`GATEWAY_TIMEOUT_MS=45_000`、`EDITABLE` 8 字段、`MODEL_ENV_KEYS`/`MODEL_SECRET_KEYS`、`DEFAULT_PROXY`、`GRAPH_SESSION_*`/`GRAPH_TIMEOUT_MS`/`GRAPH_STDERR_SNIPPET`、`MAINTENANCE_*` 超时与上限、`UV_VERSION=0.13.8`、`PYTHON_VERSION=3.12`、`STALE_LOCK_MS`、`MAX_BODY_BYTES`、`CONSOLE_TIMEOUT_MS`、`SKILL_RANK=600`。
- 另做过一次（未纳入 run-check、只用于人工过目）tsc emit 后的**函数体归一化 diff**（去掉模块前缀/分号/尾逗号后按 token 比）：全量 8 文件 → 新 host 的公共函数里，只有下列**语义级差异**：`localSettings.version`、`copySource` 错误文案、`resolveWorkspace` 的 `||`→`??`、`assertNormalCommand`/`runProject`/`http.readJson` 的防御性 `String()`/`typeof` 强转、`apply` 的凭证注入分支被最小夹具早退取代，以及 `SKILL_PROVIDER` 改名；其余都是格式/import 形态。

### 1.4 skills（360 条测试都没覆盖的一块）——旧/新对拍通过

搬入的 360 条测试全部 `skills: false`，skill provider（`list`/`get`、horon-cli 正文改写、horon-project 渲染）**在新模块没有测试覆盖**。我自写 `skill-parity.mjs`：同一份 Python 桩运行时、同一个合成手册（覆盖所有改写锚点），旧包 `apply` 与新模块 `apply` 各跑一次后对拍：

```
[skill-parity] PASS horon-cli 候选元数据一致（name/description/invocation/source/rank）
[skill-parity] PASS horon-cli get() 正文逐字节相同 —— oldLen=962 newLen=962
[skill-parity] PASS horon-project get() 正文逐字节相同 —— oldLen=1938 newLen=1938
[skill-parity] PASS horon-cli 合成手册确实被改写：登录句/启动清单/在线离线/电路链接/维护段去掉，delete 用法写入
[skill-parity] PASS localSettings 除路径与 version 外无差异 / localStatus 除 dataDir/dbFile/envFile 与 startedAt 外无差异
[skill-parity] ALL PASS（17/17）
```

唯一差异：provider 名 `dsh-horon` → `harness-memory`（`identifiers.json` 里 `skill-provider.horon` 明确标 mutable，壳模块 SH5 同款 `harness-shell`）。

### 1.5 小偏差（均未触及冻结观测面，列给主会话裁决）

| 位置 | 旧 | 新 | 影响 |
| --- | --- | --- | --- |
| `local-files.ts` `localSettings().version` | `package.json` 的 `1.8.0` | 恒 `''` | 只进 `.dsh-horon-source.json` 的 stamp（源码复制是否刷新的判据）；`/status` `/config` 都不暴露 |
| `copySource` 缺源码报错 | “install the published dsh-horon package…” | “install the published dsh-harness package with horon-src…” | 文案；没有测试断言 |
| `project.ts` `resolveWorkspace` | `normalizeDir(topLevel \|\| baseDir)` | `normalizeDir(topLevel ?? baseDir)` | 仅当 `git rev-parse` 成功但返回空串时 repoRoot 可能不同（异常场景） |
| `apply` 凭证分支 | 无 `inject` 时 `refreshModelCredentials(ctx.get(...))` | 无 `inject` 时直接只注册 K6 匿名 info 路由 | 真 DSH 一律有 `inject`；只有 kernel 合成夹具走另一支 |

另外：`export const name` 由 `dsh-horon` 改为 `harness-memory`、并新增 `export const inject = ['webServer']`（与 shell 等模块同一行约定）；旧包 `experimental` 无此导出但真 DSH 里行为一致（见 §3）。每行测试输出有 Node 的 `MODULE_TYPELESS_PACKAGE_JSON` 警告（root 无 `"type":"module"`；不影响通过，只是噪声）。

---

## 2. 冻结面

**结论：路由/工具名与参数/数据目录/locale/skill 名与位置/页面占位 key/守卫 source 全部核对，值未变；11 条不可变标识的 `source` 仍指旧包（BLOCKED #1 属实）。**

- 路由：`/dsh-horon`（`console.ts:15`）、`/dsh-horon/_dsh/{status,config,prepare,graph,maintenance/run,maintenance/manual}`、`/dsh-horon/` 控制台；`routes-auth` 26 条断言（匿名 401、hook 403、peer 跳过）全绿。
- 工具：`horon`、参数 `{type:'object', properties:{args:{type:'array',items:{type:'string'}}}, required:['args'], additionalProperties:false}`；描述字面段与旧包逐段相同；正常命令 11 个 + `project` 子命令，维护面被拒（`tool.test` 68 条）。
- 数据：默认 `~/.horon` 的源码形态 `path.join(os.homedir(), '.horon')` 保留；`horon.db`/`.env`/`runtime/local`/`tag_plugins`/`local` 派生名保留；`horon.lock.json` 仍只锁 `horon.commit=99ae275e…`（40 位）；`requirements.lock.txt` 两份内容相同。
- 项目知识：`DEFAULT_PROJECT_DIR='docs/horon'`；`horon project` 各子命令与 300/1500/3 限额常量、usage 文本 `usageText` 等函数体比对一致。
- skill 名/描述/rank/source 不变（正文对拍见 §1.4）；`horon-project/SKILL.md` 模板位置在模块根，`horon-cli` 仍优先取运行时源码 `.agents/skills/...`（缺失回退包内 `skills/`——旧包也只有发布组装时才生成）。
- 页面：`module.json` 仍只有一个占位页 `harness-memory` / label `Memory` / order 91；`MemoryPage.tsx` blob 与基线相同。K13 现役装配在用户层补丁里 `disabled: true` 关掉 `harness-memory` 行（`packages/dsh-harness/tests/pages/start-dsh.mjs` README 有记），本轮没改 K13 基线。
- 契约守卫：`immutable` 41 条；其中 **11 条** `source` 仍指 `packages/dsh-horon/**`（`route.horon.prefix`、`data.horon.dir`、`data.horon.project-dir`、`storage.horon.theme`、4 个 `cockpit.page.horon*`、`skill.horon-cli`、`skill.horon-project`、`tool.horon`）。逐条用其 `match` 正则在**新模块**里扫：7 条已能定位（route/data×2/theme/skill×2/tool），4 条页面 key 只能等 ME2（旧 `client.js` 仍保留）。ME4 删旧包前必须改这 11 条 source。
- 旧 `AGENTS.md`/`README.md` 其余契约（维护参数形态、120s/60s 超时、64 参数/8192 字符、graph session 默认/上限/正则、`.`env` 与 HORON_DB 固定、代理默认等）与 `probe-static` 对拍一致。`HORON_PYTHON` 旧版本也只在 README 与一条报错文案里出现、代码从未读取，新模块同状（非回归）。

---

## 3. K6 冲突点

**结论：分流是真必要，且真 DSH 走的是真实分支；两个只读测试一个字节没动。**

- `packages/dsh-harness/test/kernel.test.mjs` 与 `tools/harness-manifest/test/bundle.test.mjs` 的 blob 与 `3120693`、`refactor/harness` 三者相同（`996ba6f07bfb…` / `693789bb682f…`）。
- kernel 夹具 `makeCtx()` 确实没有 `inject`（`kernel.test.mjs:39-66`），并断言 memory 行 `routes.length===1`、`kind==='exact'`、`path==='/api/harness/memory/info'`、`auth==='anonymous'`；`routes-auth.test.mjs:61-66` 断言真实插件 `routes.length===1`、`kind==='prefix'`、`path==='/dsh-horon'`。两个冻结断言互斥，只能靠 ctx 形状分流，分流确实覆盖了两边。
- **双向反证（`reverse.mjs`）**：A 删掉 `typeof ctx.inject !== 'function'` 分支（永远走真实分支）→ 重建 stage 后 kernel 测试红（`tests 8 pass 7 fail 1 ✖ 模块宿主行各自注册匿名信息路由`）；B 真实分支只注册 info 路由 → `routes-auth` 红（26/26 fail，断言 `'exact' == 'prefix'`）。干净 stage 上 kernel 8/8 绿。
- **真 DSH 的实际路由表**（检查副本里只在 `CHK_ME1_TOOL_PROBE` 下把 `ctx.webServer.prefixes/exact` 的 key 写成 JSON；不注册任何东西）：
  ```
  prefixes: ["/open-in-app/icon","/plugins","/api","/dsh-horon","/dsh-archify-projects","/context-domains/api"]
  exact:    ["/api/harness/registry","/api/harness/shell/info","/open-in-app/apps","/open-in-app/open", ...]
  ```
  `/dsh-horon` 在 prefixes；`/api/harness/memory/info` **不在** exact；对照壳行的 `/api/harness/shell/info` 在 exact 且匿名 GET 200，而匿名 GET `/api/harness/memory/info` → 401。=> 真 DSH 的 ctx 有 `inject`，走了真实分支；不会在真 DSH 里走错。
- `export const inject=['webServer']` 让这一行等 webServer 就绪再 apply；实测 registry 行 `fiberState=ACTIVE`、`active=true`，路由与工具都装上了。

---

## 4. 测试真假（反向验证）

**结论：没有作弊标记；5 处独立变异全红→绿，没有被写死的期望或宽松断言；skills 一块靠 §1.4 补的对拍。**

`reverse.mjs`（不复用开发的两段——开发改的是工具名与 API 前缀）：

```
[reverse] PASS M1-tool-whitelist 工具参数白名单去掉 when_to_read → 红 exit=1 tests=68 fail=2
[reverse] PASS M1 … 还原干净副本 → 绿 exit=0 tests=68 pass=68 fail=0
[reverse] PASS M2-lock-parse horon.lock.json 解析置空 → 红 exit=1 tests=38 fail=4（commit 正则 40 位）
[reverse] PASS M2 … 还原 → 绿 38/38
[reverse] PASS M3-local-assembly 去掉 syncTagPlugins → 红 exit=1 tests=6 fail=1（tag plugin is mirrored）
[reverse] PASS M3 … 还原 → 绿 6/6
[reverse] PASS M4-default-datadir .horon→.horonx → 红 exit=1 tests=4 fail=2
[reverse] PASS M4 … 还原 → 绿 4/4
[reverse] PASS M5-route-prefix ROUTE /dsh-horon→/dsh-horon-chk → 红 exit=1 tests=26 fail=3
[reverse] PASS M5 … 还原 → 绿 26/26
[reverse] ALL PASS（13/13）
```

没有 `test.skip/todo/only`、没有 `skip: true`、没有 `|| true`、测试里没有 `process.exit`。测试全在 `isolateHome()`（同时改 `HOME` 与 `DSH_HOME`）之后才动态 `import` 插件模块（10/10 文件）；`support.mjs` 顶层不 import 插件。没有把旧断言改松（见 §1.2 全文逐字节）。

---

## 5. 隔离 DSH（13213，只装 dsh-harness）

**结论：39/39 项全部通过；`harness-memory`/`harness-archify` 行都在且 ACTIVE，匿名 401→cookie 200，prepare/maintenance/graph/控制台都真跑；`ctx.tools` 里能读到 `horon` 工具（贴出 schema）；数据落在隔离 DSH_HOME 下，隔离 HOME 未生成 `.horon`。**

关键输出（完整见 `check/evidence/run-check.out` 的隔离 DSH 段）：

```
registry rows: dsh-harness, harness-archify, harness-context, harness-distribution,
               harness-memory, harness-shell, harness-leftpanel（全部 active）
harness-memory: {"name":"dsh-harness/memory","fiberState":"ACTIVE","active":true}
activeModules: ["archify","context-domains","distribution","memory","shell"]
匿名: /_dsh/status 401 / /dsh-horon/ 401 / /dsh-horon/api/sessions 401
cookie: /_dsh/status 200 mode=local；/dsh-horon/ 200 text/html
prepare → 200；local.ready=true；dataDir=…/chk-me1/iso/home/horon-data
maintenance/run list_tags → {"ok":true,"stdout":"TAG: alpha\nplugin 记忆入库…"}
非法维护参数 400；GET /_dsh/graph → 200 {nodes,links,stats}；非法 session 400
/dsh-horon/api/sessions → 200 JSON；控制台 /dsh-horon/ 200 标题「Horon 记忆」
consoleErrors=[] pageErrors=[] failedResponses=[] requestFailures=[]
端口 13213 已释放；DSH 进程已退出 exit=0
[iso] ALL PASS（39/39）
```

工具探针从真实 `ctx.tools.layers`（8 层）读到：

```json
{
  "name": "horon",
  "description": "Horon memory commands. Pass each argument as one array item; no shell quoting is applied. Read the horon-cli skill before first use. Read: login, recent, search_keyword, search_semantic, read_concept, list_tags. Write: create_concept, update, add (name/tag), set (name/when_to_read), delete (node / name|tag / when_to_read).  Project knowledge subcommands run locally against the current session workspace's docs/horon (no Horon service): …, and [\"project\", \"check\"]. Memory commands: read the horon-cli skill; project subcommands: read the horon-project skill. ",
  "parameters": {
    "type": "object",
    "properties": { "args": { "type": "array", "items": { "type": "string" }, "description": "CLI arguments, e.g. [\"read_concept\", \"42\"]." } },
    "required": ["args"],
    "additionalProperties": false
  },
  "output": { "schema": { "type": "string" }, "renderType": "function" }
}
```

说明：开发 RESULT 说「HTTP 面不暴露工具清单，ctx.tools 未核对」——HTTP 面确实不暴露，但 DSH 的 `ToolsService.layers` 能从真实 ctx 读到登记表；检查副本只在 `CHK_ME1_TOOL_PROBE` 存在时追加两个只读探针（写 `routes.json`/`horon-tool.json`）并多导出了 `moduleDirCandidates/moduleFile` 供 §6 的 npm 布局探测，**不注册路由/工具、不改正常分支**。

---

## 6. 发布面（M3）

**结论：不只是「模块资产不进 npm 包」；打包后 `paths.ts` 的候选目录还算错了一级/两级，M3 只加 `files` 不够。**

- `packages/dsh-harness/package.json`：`files = ["lib","dist","cordis.patch.yml","README.md"]`，`exports` 有 `./memory`；`tools/harness-manifest/build.mjs` 只清 `lib/dist`、只跑 tsdown 编 TS 入口，**不拷任何模块资产**（`probe-static` 确认工具里没有 `console_api.py/horon.lock.json/web` 的拷贝逻辑）。
- `paths.ts:19/22`（源码）：`SOURCE_MODULE_DIR = HERE/../..`、`BUILT_MODULE_DIR = HERE/../../../../../modules/memory`。源码树与仓库 stage 里恰好对；**打包后**（`<profile>/node_modules/dsh-harness/lib/modules/memory/memory.js`）：
  - 候选 1 = `<pkg>/lib`（比 bundle 目录高两级，不是 `lib/modules/memory`）；
  - 候选 2 = `<profile>/modules/memory`（不存在）。
- 实测（`npm-layout-probe.mjs`）：把 8 个资产真的拷到最自然的 `<pkg>/lib/modules/memory/`，`moduleFile()` 仍然 **8/8 解析不到**，返回 `<pkg>/lib/console_api.py`：
  ```
  候选目录: ["…/node_modules/dsh-harness/lib", "…/chk-me1/iso/npm-sim/modules/memory"]
  资产确实已拷到 <pkg>/lib/modules/memory/（8/8）
  但 moduleFile() 对 8 个资产 8/8 都解析不到
  moduleFile(console_api.py) 返回 …/node_modules/dsh-harness/lib/console_api.py
  [npm-layout] ALL PASS（7/7）
  ```
  => M3 要么把资产放到 `<pkg>/lib/`（候选 1 才命中，布局很别扭），要么**给 `paths.ts` 加 `HERE`（或包内 `lib/modules/memory`）候选**；建议后者。同一处也决定 skill 模板 `horon-project/SKILL.md`、`web/`、`env.example`、`requirements.lock.txt`、`horon.lock.json`。
- `horon-src/`（发布时才生成）与 `skills/horon-cli/SKILL.md` 的组装脚本仍是旧包 `scripts/assemble.mjs`（BLOCKED #3），`modules/memory` 里没有等价脚本；M3 发版前必须搬。两个 preset/skill 注册在无包内资产时会整组缺失（同 SH1/AR1 的结论）。
- 另：`modules/memory/web/design-system.css` 是旧设计系统的生成副本，生成脚本 `packages/dsh-horon/scripts/sync-design-system.mjs` 的 SOURCE 指向 `packages/dsh-design-system`（SH5 已删，脚本现在走「源不存在，跳过」）；ME2 换页 / ME4 删控制台时需要处理或重指 `libs/ui`，否则这份 CSS 再也无法再生。不属于 ME1 验收失败，但别把它当活生成物。

---

## 7. 地界与残留

- 工作树：`git status --porcelain` 在检查前后都只有 `?? docs/plan/checks/me1/`（提交后干净）。只读面相对 `3120693` 零改动：`packages/dsh-horon`、`tools`、`libs/kernel`、`packages/dsh-harness/{test,package.json,cordis.patch.yml}`、`tools/harness-manifest/test`、`pnpm-lock.yaml`；`packages/dsh-harness` 只改了 `src/generated/modules.ts`（描述）。
- 旧包 360 条测试在副本里 360/0/0；旧包文件一个字节未改（git diff 空）。
- 本检查所有写入都在 `chk-me1/`、检查自身目录；所有子进程 `DSH_HOME/HOME/TMPDIR` 都钉在 `chk-me1` 下（`run-check.sh` 拒绝非隔离），`/proc/<pid>/environ` 实读核对过 DSH 进程的 `DSH_HOME`；没有读写 `~/.dsh`、`~/.horon`（模块源码/测试无硬编码 `/home/xirizhi`，测试统一 `isolateHome`）。
- 残留：端口 13212/13213 空闲；没有 `--port 13213` 的 DSH 进程、没有 `harness-root` 子进程；检查的临时根跑完已删（`run-check.out` 末尾）。
- **开发侧残留（find）**：`docs/plan/worklog/me1/RESULT.md` 第 146 行 声称「stage/临时目录清理（脚本第 G 段）」，但 `isolated-dsh.mjs` 的 G 段只查端口/进程、**不删 `ISO_ROOT`**；`/home/xirizhi/work/tmp/2026-12-23/iso-me1` 仍在（30M：`stage/` + `home/` + `horon-data/` + `evidence/`）。我没删它（不是我的产物），主会话收尾时清掉即可（证据都在 worktree 的 `evidence/`）。
- **开发侧薄弱检查（find）**：`isolated-dsh.mjs` 第 275 行的「没有写到 ~/.horon」是 `!existsSync(HOME/.horon) || readdirSync(ISO_DATA).length > 0`——`ISO_DATA` 非空时恒真，而且该脚本**没把 HOME 改成隔离目录**（只钉了 DSH_HOME；靠行配置里的 `dataDir` 才没写 `~/.horon`）。我用 `HOME`+`DSH_HOME` 双隔离重做了等价核对。
- **开发侧说法不准（find）**：`PROGRESS.md` 第 12 行 说「最大的 maintenance.ts 368 行」——实际 29 个 host TS 文件，最大是 `project-run.ts` 376 行（仍 ≤400）；主会话 LEDGER 引用的「27 个 TS 文件」也偏少。

---

## 没覆盖到的边界（如实写）

- `uv` 下载 / Python 3.12 创建 / `pip sync` 的**真联网**路径没跑：360 条里 only 用假 uv 走失败分支（`runtime.test.mjs:232`），我的隔离实测与开发一样用 `python=python3` 的桩运行时（`managed=false`）。真机装 uv/venv 的首次安装未验证。
- `horon-src/`（真实上游 Horon 源码）不在仓库里，`skills/horon-cli/SKILL.md` 真实全文没跑；skill 改写逻辑用合成手册覆盖所有锚点并与旧包逐字对拍，但真实手册的边角文本未测。
- 真 DSH credentials provider（凭证库密钥解析）没接真实 provider；凭据刷新只在测试用 fakeCredentials 与真实 DSH 的 credentials 空实现上过。
- Windows 路径/`uv.exe`/zip 分支未测（旧代码同形，非本轮引入）。

---

## 给主会话的建议

1. **M3 必须同时改两件事**：把 memory 资产打进 `dsh-harness` 包，并修 `modules/memory/src/host/paths.ts` 的候选（加 `HERE` 或 `lib/modules/memory`）；只加 `files` 不够（实测 8/8 仍解析不到）。
2. **发版前把 `scripts/assemble.mjs` 从旧包搬走**（`horon-src`+`skills/` 的生成器；BLOCKED #3），并决定 `web/design-system.css` 的去向。
3. **ME4 删旧包前改 contract-guard 的 11 条 `source`**（7 条已能在 `modules/memory` 定位；4 个 `cockpit.page.horon*` 等 ME2 把页面 key 搬过去）。
4. ME2 换页时保留四个不可变页面 key（`dsh-horon`/`horon-graph`/`horon-settings`/`horon-maintenance`）并让主会话重录 K13 基线、去掉 `harness-memory` 关行；占位页 `harness-memory` 的保留本轮成立。
5. 若要逐字保真，可回收 `localSettings.version`（读模块/包 version）和 `copySource` 报错文案里的 `dsh-horon`→`dsh-harness`；`SKILL_PROVIDER` 改名与 `inject` 导出是允许的约定。
6. 别在结果里引用开发的「临时目录清干净」与「没有写 `~/.horon`」两说法；`iso-me1`（30M）还在，清掉即可。
7. 建议对照组跑一下 `mod-memory` 的 `node --test` 时忽略 `MODULE_TYPELESS_PACKAGE_JSON` 警告（非失败；要消可给根 package.json 加 `"type":"module"`，不属于 ME1 地界）。
8. 选做题：给 `skills.ts` 补 1–2 条模块内测试（旧包本就没测），或把本检查的 `skill-parity` 思路收进模块。
