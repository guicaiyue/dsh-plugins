**总判断：要加限定条件** —— K11 的四条验收和 M1 的硬规矩全部复现通过（`dsh-horon:verify` 退出 0、348 通过 / 0 失败 / 0 跳过；删字段必红、还原必绿；其余七包 438；离线运行 348 通过；`~/.horon` 根目录与 `tag_plugins` 无新增），但新增测试里有一条不随宿主状态隔离的断言（`tests/isolation.test.mjs:64`，宿主已有 `~/.horon/horon.db` 时会红），`verify` 只按退出码判绿（拦不住 skip 或 0 测试），另有若干覆盖缺口与边界说明。详见下文「限定条件」。

检查对象：工作树 `/home/xirizhi/work/worktrees/dsh-plugins/k11`，分支 `wp/k11`，开发提交 `514aabb`。
本检查只新增了 `check/` 与 `CHECK.md`，没有改开发文件的任何一个字节；所有破坏性实验都在 `/home/xirizhi/work/tmp/2026-12-23/chk-k11/` 的副本里做，结束后已删除。
复跑全部探测：`bash check/run-check.sh`（从零、自己建临时目录、退出时清掉；最后一次运行退出码 0，关键输出见末尾）。

---

## 一、结论摘要

| 项 | 基线 | 现在 | 结论 |
| --- | --- | --- | --- |
| `dsh-horon:verify` 的 node:test 测试 | 0（只跑 `test/host-smoke.mjs`，不产生测试条数） | 348（81 个顶层 `test` + 267 个子测试） | 复现：`tests 348 / pass 348 / fail 0 / skipped 0` |
| 其余七包 | 438 | 438 | 复现：`216+14+39+4+6+49+110 = 438`，退出码 0 |
| 工作区合计 | 438 | 786 | — |
| 新增行为测试 | — | 348 | 其中 343 项调真实插件代码；5 项是 helper/配置/契约自测；15 个白名单子测试断言偏弱（见三之 2） |

K11 验收逐条（命令与输出均为本检查自己跑出来的）：

| 验收 | 命令 | 实际输出（节选） | 结果 |
| --- | --- | --- | --- |
| 1 | `pnpm -s nx run dsh-horon:verify --skip-nx-cache` | `ℹ tests 348` / `ℹ pass 348` / `ℹ fail 0` / `ℹ skipped 0` / `package contents ok: 34 files` / `verify ok`，退出码 0 | 过 |
| 2 | 副本删 `serving: false,` 后 `node --test --test-reporter=spec tests`；再跑未改副本 | 红：`ℹ tests 348 / pass 347 / fail 1`，`AssertionError [ERR_ASSERTION]: undefined == false`；绿：`pass 348 / fail 0` | 过 |
| 3 | `pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache` | 退出码 0；`ℹ tests 110/14/39/4/49/6` + `Tests 216 passed (216)`，合计 438 | 过 |
| 4 | `unshare -rn node --test --test-reporter=spec tests`；跑完核对 `~/.horon` / `~/.dsh` | 无网络命名空间下 `pass 348`；`~/.horon` 根目录 mtime 仍为 `2026-12-19 13:14:29`、`tag_plugins` 仍为 `2026-12-09 18:24:29`，没有新增测试文件 | 过 |

---

## 二、每个包都要做的三件事

### 1. 读脚本找假检查

- **没有绕过失败**：`scripts/verify.mjs` 的 `run()` 在 `r.status !== 0` 时原样打印然后 `process.exit(r.status)`；`--test` 这一步是 `run(process.execPath, ['--test', '--test-reporter=spec', 'tests'])`（`scripts/verify.mjs:141`），没有 `|| true`、`set +e`、`exit 0` 或注释断言。
- **没有 skip/todo/only**：`grep -rnE '\.skip|\.todo|skip:|todo:|\.only\(' tests/*.mjs` 无命中。
- **没有网络或 shell 原语**：`grep -rnE "fetch\(|https?\.request|net\.connect|XMLHttpRequest|from 'node:(http|https|net)'|shell: true" tests/*.mjs` 无命中（`support.mjs` 只用 `spawnSync` 探测解释器，无 shell）。
- **新测试不是 grep/存在性检查**：HTTP 路由经 `apply()` 注册的真实 `route.handler` 调用（`support.mjs:348-373`），工具调真实 `tool.execute`，hooks 调真实从 `apply()` 注册的回调，`local.js` 走真实 `ensureLocalRuntime`；外部 Python 进程替换为临时 fixture（见五）。
- **门禁的真实弱点**：`verify.mjs` 只看 `node --test` 的退出码。实测 `node --test` 在「全部 skip」与「0 个测试」时退出码都是 0：

```text
SKIP_ONLY_EXIT=0  ℹ tests 1  ℹ pass 0  ℹ fail 0  ℹ skipped 1
EMPTY_DIR_EXIT=0 ℹ tests 0
```

  也就是说，以后有人 `.skip` 一条或把 `tests/` 删空，`dsh-horon:verify` 仍然绿。当前输出确实是 348/0/0，但这道门本身没有把「>0、0 跳过」钉住。

### 2. 对照任务书

四条验收全部自己重跑，结果见上表。额外核对：

- `package.json` 的 `files` 不含 `tests`：`npm pack --dry-run --json` 得到 34 个文件，`tests included: []`，新测试不会进发布包。
- `package.json` 与 `verify.mjs` 的 diff 只有「加测试步骤」：`package.json` 增 `test:behavior` 并把 `test` 扩成 smoke + 行为测试；`verify.mjs` 增 4 行注释+调用，未删任何旧检查（命名门、市场条目、包内容、`sync-design-system --check` 都在）。

### 3. 分给我的探测

## 三、K11 专项探测

### 1. 测试数与测试强度

基线 0 → 现在 348（`dsh-horon:verify` 的输出；分文件如下，合计 348）：

```text
hooks.test.mjs                   13
isolation.test.mjs                4
routes-auth.test.mjs             15
routes-config-edit.test.mjs       9
routes-graph-console.test.mjs    52
routes-maintenance.test.mjs     142
routes-status-config.test.mjs    32
runtime.test.mjs                  5
tool-project-config.test.mjs      8
tool.test.mjs                    68
```

测试体统计（`grep` 结果）：

```text
assert.equal 272  assert.match 90  assert.ok 64  assert.deepEqual 34
assert.doesNotMatch 15  assert.rejects 6  assert.notEqual 5   （合计 486 条断言）
```

**「真在测行为」的比例**：按源码逐条分类，348 项里 343 项调用真实插件代码（HTTP handler / `tool.execute` / hook 回调 / `local.js` 运行时函数），并断言状态码、返回结构、落盘副作用或 payload；5 项不是产品行为：2 项测 helper 自身（`isolation.test.mjs:29`、`:67`）、2 项测路径常量（`isolation.test.mjs:39` 的 `paths.defaultDataDir`/`harness.defaultRoot`、`runtime.test.mjs:33` 的 `localSettings` 全字段）、1 项测 tool schema 常量（`tool.test.mjs:65`）。没有测试「只写一个 `assert.ok(x)` 就结束」；`assert.ok` 共 64 次（486 条断言中占 13.2%），其中 10 次是各文件 `assert.ok(python)` 的 fixture 前置、9 次是 hook/tool/section 的注册或挂载存在性（同文件随后都有真实调用断言）、其余是落盘/未落盘、内容包含/不包含或 banner 存在性。唯一可称为「弱验收」的是 `tool.test.mjs:147` 那组白名单接受用例（见下表）。

**抽查（HTTP 路由 5 条）**：

| 被测路由 | 测试位置 | 断言强度 |
| --- | --- | --- |
| `GET /dsh-horon/_dsh/status` | `routes-status-config.test.mjs:45` | 200、content-type、`cache-control: no-store`、`mode/base/serving/deploying/provisioning`、`local.*` 全字段、`hooks` 整对象 `deepEqual`；强 |
| `POST /dsh-horon/_dsh/maintenance/run` | `routes-maintenance.test.mjs:43,72,146` | 精确字段集合 `['code','ok','stderr','stdout']`、`ok/code/stderr`、stdout 正则；非零退出返回 200+`ok:false`；强 |
| `GET /dsh-horon/_dsh/graph` | `routes-graph-console.test.mjs:67` | `nodes`/`links`/`stats` 整对象 `deepEqual`（由真实 `graph.py` 跑 fixture 后端算出）；session 白名单 7 个坏例 400；强 |
| `GET /dsh-horon/`（重定向、静态、遍历） | `routes-graph-console.test.mjs:119,130,153` | 302+`location`；`content-type`+正文 needle+`cache-control`；6 个编码穿越 400、2 个规范化穿越非 200；强 |
| `POST /dsh-horon/_dsh/config`（有 configEditor） | `routes-config-edit.test.mjs:68,95,111,141` | 精确响应体、`editor.edit` 调用次数、行内值变化/保留、空串删键、敏感键不落行、400/503；强 |
| 鉴权 gate | `routes-auth.test.mjs:51,62,85,107` | 无 peer 时 11 条代表路由全部 401 且无 body；`requestRejection` 返回 403/`undefined`；显式 peer 跳过；hook 收到 `req.method`/`url`；强 |

**抽查（`horon` 工具 5 条）**：

| 用例 | 位置 | 强度 |
| --- | --- | --- |
| schema/描述 | `tool.test.mjs:65` | `parameters`/`output` 整对象 `deepEqual`，描述排除维护面词；契约级强 |
| login 清洗 + 凭据/会话注入 | `tool.test.mjs:94` | 正则断言 env 注入、`--without-manual`、`session=`，并断言规则元数据/建议正文被删、正文不被误删；强 |
| 白名单命令接受 | `tool.test.mjs:147` | **偏弱**：15 个子测试只断言 `typeof out === 'string'` 且 `out.length > 0`，不校验内容 |
| 维护面/坏参数拒绝 | `tool.test.mjs:173` | 26 个 `assert.rejects(..., 具体文案正则)`；强 |
| 无 shell 解释 | `tool.test.mjs:220` | 用 `$(touch marker)` 作参数并断言 marker 不存在；强 |
| project 子命令 + 越界路径 | `tool.test.mjs:227,284,315` | 正文正则、目录结构校验、12 个非法调用拒绝、穿越返回文案；强 |

**抽查（运行时边界 5 条）**：

| 用例 | 位置 | 强度 |
| --- | --- | --- |
| `localSettings` 路径派生 | `runtime.test.mjs:33` | 断言 15 个路径字段与 `managed` 开关；配置常量级（不是行为） |
| `ensureLocalRuntime` 准备 fixture | `runtime.test.mjs:62` | 断言 `state.ready/env.HORON_DB/EMBEDDING_BASE_URL`、`.env` 内容、tag 插件复制/镜像；强 |
| 源码缺失 | `runtime.test.mjs:95` | 不抛错、`state.notReady` 中文报错含路径、`status` 各标志、未创建 dataDir；强 |
| 源码缺失时状态/路由/工具/hooks 降级 | `runtime.test.mjs:115` | status 200+`local.available/ready=false`、maintenance/graph 503、console api 503、pre hook fail-open、工具返回可读消息、hooks 计数；强 |
| 解释器路径缺失 | `runtime.test.mjs:170` | 断言当前 `local.ready === true`（即 BLOCKED 3）、工具/路由抛 ENOENT、hooks fail-open+`degraded=true`、pre-step 出降级横幅；强，但把 bug 3 钉成了契约 |

**对假实现自证**：没有测试把被测路由/工具/hooks 换成假的——`apply()`、路由分发、参数校验、清洗、hook 逻辑、`local.js`、`graph.py`、`console_api.py` 都是真代码。被换掉的是外部 Python 进程与 Horon Python 树（见五）。因此这些测试能证明宿主侧的校验、转发、清洗、降级与序列化；**不能证明真实 Horon CLI 接受这些命令、或真实 backend 的语义**——多处期望值就是 fixture 的输出（`Success.`、`session-stub`、`q/Horon` 等）。这是 K11 允许的边界，但也是 M2 搬代码时不要把 348 当「Horon 后端行为基线」的原因。

### 2. 反向验证（我自己在副本里重做两次）

```text
# 副本删 index.js 的 `serving: false,`
node --test --test-reporter=spec tests   -> 退出 1
ℹ tests 348  ℹ pass 347  ℹ fail 1  ℹ skipped 0
✖ GET status reports the local runtime and hook counters
  AssertionError [ERR_ASSERTION]: undefined == false

# 未改副本
node --test --test-reporter=spec tests   -> 退出 0
ℹ tests 348  ℹ pass 348  ℹ fail 0  ℹ skipped 0

# 另删 maintenance/run 的 `ok: result.code === 0 && result.timedOut !== true,`
-> 退出 1, ℹ tests 348  ℹ pass 304  ℹ fail 44  ℹ skipped 0
```

结论：删一个返回字段确实会红，且覆盖到多组断言；开发贴的「红→绿」成立。原文件从未被改（副本在 `chk-k11/` 下，跑完即删）。

### 3. 隔离是否真的隔离

`tests/support.mjs:30-38` 的 `isolateHome()` 在动态 import 插件模块之前把 `HOME` 和 `DSH_HOME` 指向 `os.tmpdir()`；10 个测试文件全部在文件顶部调用了它（`grep -n isolateHome tests/*.mjs`），`support.mjs` 自身不静态 import 任何插件模块。验证：

1. **哨兵 HOME**：`HOME=<tmp>/sentinel DSH_HOME=<tmp>/sentinel/.dsh node --test tests` → 348 通过，运行前后哨兵目录 `find` 快照完全一致（`diff` 为空）。
2. **负向控制**：把测试复制到副本、故意去掉 `isolateHome()`，用哨兵 HOME 跑，结果确实写到 `$HOME/.horon`：`AMBIENT_HOME=.../sentinel-noiso`、`DATA_DIR=.../sentinel-noiso/.horon`，并且生成 `.horon/.env`。说明 helper 是承重的，不是摆设；所有正式测试文件都用了它。
3. **真实 HOME 观察**（只读元数据）：跑完整套件后 `~/.horon` 根目录 mtime 仍是 `2026-12-19 13:14:29`，`tag_plugins` 仍 `2026-12-09 18:24:29`；只有 `~/.horon/docker/horon.db` 在变（本会话的 Horon 记忆服务在写），`~/.dsh` 的变更文件是本次 DSH 会话自己的 `sessions/...jsonl.zstd`、`file-activity.json`、`read-receipts.json`，没有测试产物。这与开发 `PROGRESS.md` 的解释一致。
4. **关键事实**：插件源码根本不读 `DSH_HOME`（`grep -rn DSH_HOME packages/dsh-horon --include=*.js --include=*.mjs` 只命中 `tests/`；默认路径来自 `paths.js:17-19`、`local.js:70`、`harness.js:44` 的 `os.homedir()`）。所以真实保护来自 `HOME` 覆盖，`DSH_HOME` 只是顺带设置。
5. **发现的隔离缺陷**：`tests/isolation.test.mjs:64` 断言 `!fs.existsSync(REAL_HOME/.horon/horon.db)`。我在哨兵 HOME 下预放 `~/.horon/horon.db` 后单跑该文件：

```text
EXIT=1
✖ a plugin without dataDir writes only under the temp home
ℹ tests 4  ℹ pass 3  ℹ fail 1
AssertionError [ERR_ASSERTION]: the real ~/.horon did not receive a database
```

  隔离本身没错（文件是预先存在的，测试没有写它）；错的是用例把「真实 HOME 里有没有这个文件」当作契约。任何实际跑过 `dsh-horon` 本地模式（默认 dataDir=`~/.horon`）的机器，在这条上都会红。这是本轮最实的一个问题，建议改成「运行前后存在性/mtime 快照」或只断言临时 dataDir 不等于真实 dataDir。

### 4. 边界替换是否过度

| 层 | 测试里是什么 | 判断 |
| --- | --- | --- |
| 插件路由/工具/hooks | 真实 `apply()`、真实 `route.handler`、真实 `tool.execute`、真实 hook 回调 | 没有换成假的 |
| Horon Python 源码 | `support.mjs:233-250` 在临时目录建 stub 树：`frontend/cli.py`、`run_gateway.py`、`backend/{db,web_api,...}.py`、三份 SKILL 手册 | 外部进程边界，允许 |
| 解释器 | 本机真实 `python3`（`findPython()`），不是假解释器 | 允许；也意味着需要宿主有 python（`host-smoke.mjs` 原先就要求） |
| `graph.py` / `console_api.py` | **包内真实脚本**，通过解释器跑 fixture 后端 | 真代码，强 |
| DSH 宿主 | `makeCtx` 的 `webServer.register`/`tools.register`/`on`/`inject` 是收集器，测试直接调 handler；`fakeCredentials`、`configEditor` 是假的 | DSH 宿主边界，允许（不启动 DSH 是硬约束） |
| 凭据 | 假 provider 返回 `cred-secret`；断言密文不进入响应/配置行 | 边界，合理 |

**python/uv 分支核实**：`local.js:99` `managed: !configuredPython`；`local.js:518` 只有在 `s.managed` 时才 `prepareManagedPython(s)`。10 个测试文件的每个 `makePlugin({...})` 都传了 `python`（或 `badPython`）；唯一不带 `python` 的 `localSettings()` 调用是 `runtime.test.mjs:57-59` 的纯配置断言（`managed === true`），它**没有**调用 `ensureLocalRuntime`。因此测试不会进 uv 下载分支、不会联网——`unshare -rn node --test` 348 全过也印证。

**边界缺口**：managed-uv 分支本身（uv 下载失败 / 找不到 uv / venv 未就绪）没有任何行为测试，只断言了 `localSettings.managed === true`。K11 允许「找不到运行时」测降级，目前覆盖了「源码缺失」与「解释器缺失」，没有覆盖「uv 缺失」。这属于可以接受的范围限定，但如果 M2 要搬 `local.js`，这块先补一条或至少知道它是裸的。

### 5. 旧测试有没有被改松

`git diff --stat 514aabb^ 514aabb`：15 个文件、2711 插入、1 删除。唯一的删除行是 `package.json` 里被替换的 `"test": "node test/host-smoke.mjs",`；`test/host-smoke.mjs`、`index.js`、`harness.js`、`local.js`、`paths.js`、包内 `AGENTS.md`/`README.md` 均未被 514aabb 改动。`test/host-smoke.mjs` 仍由 `verify.mjs` 先跑、`package.json` 的 `test` 也仍先跑它。结论：**没有删旧测试、没有改旧断言、没有放宽旧门槛**；不存在「把红改绿」的测试改动（本次只有新增测试 + 接入）。

### 6. BLOCKED.md 三条既有 bug 的独立核实

三条全部用独立脚本复现（`check/probes.mjs`，`HOME`/`DSH_HOME` 都指向临时目录；原始 JSON 见 `check/run-check.sh` 的 I 段）：

```text
bug 1: {"bug":1,"firstTurnBanners":1,"secondTurnBanners":1}
REPRODUCED: the GUARD_DOWN banner is injected again on the second turn while the interpreter is missing

bug 2: {"bug":2,"configApiProject":true,"configApiProjectDir":"../escape","toolAdvertisesProject":false,"toolRejectsProjectSubcommand":true}
REPRODUCED: GET config reports project:true while the tool has the project surface switched off

bug 3: {"bug":3,"localReady":true,"pythonReady":true,"configuredPython":"/tmp/.../no-such-python","pythonExists":false,"toolError":"spawn ... ENOENT"}
REPRODUCED: status says ready although the configured interpreter path does not exist
```

- **bug 1 成立**：`harness.js:472` 在 `UserPromptSubmit` 前取 `failedBefore`，`:493` 的条件 `degraded.delete(sid) || (stats.failed ?? 0) > failedBefore` 在本次 pre-step 自身失败时必真；`degraded` 只在 `tools/pre-execute` 失败时 `add`（`:521`）。注释写的「say it once」与实际行为不符。现有 `runtime.test.mjs` 只调用一次 pre-step，`hooks.test.mjs` 只覆盖「PreToolUse 失败、UserPromptSubmit 成功」的只提醒一次，所以没钉住这个重复路径。
- **bug 2 成立**：`index.js:148-162` 的 `settings()` 把非法 `projectDir` 的 `project` 置 false，但 `:293-299` 的 `readableConfig(config)` 看原始配置（`c.project !== false`），`:336` 的 `describeConfig` 用的正是原始 `config`；于是 `GET /_dsh/config` 报 `project:true`，工具侧却已关闭 project（我实测 `toolRejectsProjectSubcommand=true`）。
- **bug 3 成立**：`local.js:542` 对非 managed（手动 `python`）直接 `pythonOk = true`，不检查可执行文件存在；`runtime.test.mjs:183` 还把 `plugin.local.ready === true` 写成了断言。**注意这是被测试钉住的当前行为**，修它必须同步改这条断言。

**M2 搬代码的建议**：bug 1、2 是低风险行为缺陷，建议 M2 顺手修并补回归测试（bug 1 补「第二回合不再出横幅」，bug 2 补「非法 `projectDir` 时配置接口报 `project:false`」）；bug 3 先定契约——`status.local.ready` 是否必须保证可执行——若修，则同步改 `runtime.test.mjs:183` 的断言，并给 `GET status` 增加「解释器不存在」的契约；不要原样搬过去又保留一条声称它正常的测试。

---

## 四、限制条件与次要发现（按重要性）

1. **不随宿主状态隔离的断言（实缺陷）**：`tests/isolation.test.mjs:64` 依赖真实 `$HOME/.horon/horon.db` 不存在；宿主已有该文件时整包 verify 会红（已复现 3 pass / 1 fail）。修法见上。
2. **门禁不拦 skip / 0 测试（实弱点）**：`scripts/verify.mjs:141` 只看退出码；`node --test` 对全 skip、0 测试都返回 0（已实测）。当前 348/0/0 是真的，但以后退化不会红。建议在 verify 里解析摘要或加断言 `tests > 0 && skipped === 0`。
3. **鉴权覆盖是「每类路由」而非「每条路由」**：`routes-auth.test.mjs:37-49` 列了 11 条代表路由，包含 status/config GET/graph/prepare/maintenance/console 等，但没有 `POST /_dsh/config`，也没有多数 console api 静态/接口路由。gate 在分发前统一实现，风险低，但 K11 写的是「每条 HTTP 路由…无凭据时的状态码」，按字面未覆盖全部。
4. **路由注册元数据未断言**：测试只从 `plugin.routes[0].handler` 直接调用（`support.mjs:348-350`），从不检查 `kind: 'prefix'`、`path: '/dsh-horon'`（`index.js:1141-1142`）。如果注册字段回归，测试仍绿。建议补一条 `routes[0]` 元数据断言。
5. **managed-uv 分支未测**：见三之 4；`localSettings` 只断言 `managed=true`，`ensureLocalRuntime` 的 uv 下载/报错没进测试。
6. **fixture 语义限制**：Python CLI/gateway/backend 的期望值来自 stub，`maintenance` 白名单接受用例只断言 `typeof string` + 非空；真实 CLI 的参数兼容性、真实 backend 返回变化都不在这 348 的保护范围。M2 搬宿主代码够用，不能当后端回归网。
7. **测试文件内共享 plugin 状态，少量用例依赖声明顺序**：例如 `routes-graph-console` 最后一条删除 `horon.db`、`routes-status-config` 第一条把 `hooks` 计数器从 0 开始断言、`routes-config-edit` 复用同一个 `entry`。Node 默认顺序执行没问题；如果以后有人加并发或按 `--test-name-pattern` 重排，需要先解耦。
8. **注释小不准**：`tests/support.mjs:3` 说路径是「memoised from os.homedir()」；实际 `paths.js`/`local.js`/`harness.js` 都是在调用时读 `os.homedir()`（没有模块级缓存）。因为 `isolateHome()` 仍在动态 import 前执行，不影响隔离结论，但注释与代码不一致。

---

## 五、给主会话的建议

1. K11 的 348 项行为基线和 verify 接入可以收；**收之前先修 `tests/isolation.test.mjs:64`**（改成前后快照/只断言临时路径），否则在已经跑过 `dsh-horon` 本地模式的机器上会红。
2. 给 `scripts/verify.mjs` 加一条门禁：测试数 >0 且 `skipped === 0`，别只信 `node --test` 的退出码。
3. 补两条轻量断言：`routes[0]` 的 `kind/path`，以及 `POST /dsh-horon/_dsh/config` 的无凭据 401。
4. M2 搬代码时把 BLOCKED 三条当既有缺陷处理：bug 1/2 顺手修；bug 3 先定 `status.local.ready` 的契约，再同步改 `runtime.test.mjs:183`，不要保留一条把缺陷说成正常的断言。
5. 记住 `DSH_HOME` 对 `dsh-horon` 不起作用，真正的隔离靠 `HOME`/`~/.horon`；M2 如果引入读 `DSH_HOME` 的路径，必须重新审隔离。
6. 别把 348 当真实 Horon 后端行为基线：CLI/gateway/backend 是 fixture，`graph.py`/`console_api.py` 虽是真脚本也跑在 fixture 上。

---

## 六、`check/run-check.sh` 最后运行结果（节选）

命令（在工作树根）：`bash check/run-check.sh`
退出码：`0`；末尾：

```text
== C. behaviour suite ==
OK: node --test tests exit code (0)
OK: behaviour tests (348)
OK: behaviour pass (348)
OK: behaviour fail (0)
OK: behaviour skipped (0)
OK: per-file sum (348)

== D. reverse verification on copies (developer files untouched) ==
OK: removing status.serving fails the suite (1)
OK: red fail count (serving) (1)
OK: unmodified copy is green (0)
OK: green pass count (348)
OK: removing maintenance/run.ok fails the suite (1)
OK: red fail count (maintenance ok) (44)

== E. isolation ==
OK: suite with a sentinel HOME (0)
OK: sentinel HOME/.dsh/.horon untouched by the whole suite
EXPECTED-RED (finding): isolation.test.mjs fails when $HOME/.horon/horon.db already exists
OK: without isolateHome the default data dir lands in the ambient $HOME/.horon (helper is load-bearing)

== F. offline run (empty network namespace) ==
OK: offline pass count (348)

== G. full gate: pnpm -s nx run dsh-horon:verify --skip-nx-cache ==
OK: dsh-horon:verify exit code (0)
ℹ tests 348
ℹ pass 348
ℹ fail 0
ℹ skipped 0
package contents ok: 34 files
verify ok

== H. other seven packages (438 tests) ==
OK: other seven verify exit code (0)
OK: other seven test total (438)

== I. independent reproduction of the three BLOCKED.md bugs ==
REPRODUCED (3/3)

== J. gate blind spots (node --test exit codes) ==
OK: node --test exits 0 with a skipped test (verify.mjs only checks exit code) (0)
OK: node --test exits 0 with zero tests (0)

== K. leftovers ==
OK: no new /tmp entries
none

== RESULT ==
run-check: all expected outcomes matched
```

（完整输出在运行时打印到 stdout；本文件只节选验证性行。脚本自身清理 `/home/xirizhi/work/tmp/2026-12-23/chk-k11/`，本检查结束后该目录不存在。）
