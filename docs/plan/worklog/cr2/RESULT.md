# CR2 · 结果（RESULT）

**结论：CR2 完成。** 凭证库页面（旧包 1764 行）已搬进 `modules/credentials/src/client/`（TSX，13 个文件、单文件 ≤400 行），
宿主页面 API 已接线，最后一个旧包 `packages/dsh-credentials-vaultwarden` 已删除，K13 改成只装 `dsh-harness` 并
13 → **15 passed**，默认装配（只装 `dsh-harness`、无用户层补丁）启动日志干净、内置 `credentials` 行被清单
`disableRows` 停用，契约守卫/门禁/设计三件/隔离 DSH 全绿：
`mod-credentials` **124 → 143**（0 fail / 0 skip），基线 10 包 **1530**（旧 10 包 1620 − 删旧包 110 − 124 + 143 + 1）。
唯一未绿的是 `pnpm agent:verify` 的 `verify-target-missing: dsh-credentials-vaultwarden` —— 因为
`tools/baseline/verify-baseline.json` 按任务书留给主会话重录（见 `BLOCKED.md` §1）。

## CR2 返修（检查退回：5 条限定 + 1 条顺带）

检查报告：`docs/plan/checks/cr2/CHECK.md`（结论「要加限定条件」）。已 `git merge refactor/harness` 后逐条修：
**L1 默认关口径统一 / L2 `/state` 必带 `backend` / L3 回退事实 / L4 `disableRows` 快门禁 / L5 默认 local 凭证页进 check-isolated / L6 en 标签**。

| 条 | 修法 | 证据 |
| --- | --- | --- |
| **L1** | `CredentialsPage.tsx`：`unconfiguredHint` 横幅只在 `isVaultwardenBackend(stateValue)` 时渲染（默认 `local` 不再同时出旧横幅）；`module.json` description、`AGENTS.md:29-31`、`docs/dsh-0.3-compat.md:20` 全部改成「`backend` 默认 `local`；显式 `backend: vaultwarden` 且三字段齐全才切」；`manifest:write` 重生成 `modules.ts` | 单测：`page: default backend local…` 新增 `unconfiguredHint` 不出现（页面与设置对话框各一条）；真实 DSH 探针（en-US/zh-CN）：`has backend-off title: true; has legacy unconfiguredHint: false`；`check-isolated` 断言默认装配下凭证库页文本含 `Vaultwarden 后端未启用`、不含 `请先在 profile 中配置 serverUrl、account、password。` |
| **L2** | `page-api.ts`：`STATE_METHODS = ['status','refresh','setReadOnly']`，转发返回值统一 `withBackend(value, activeBackend())` → vaultwarden 后端也带 `backend: 'vaultwarden'`（local 给 `'local'`、无后端给 `null`）；`view.ts` 去掉「缺字段 = 非 local」注释，拆出 `isVaultwardenBackend` / `isBackendUnavailable`（严格按字段）；`CredentialsPanel` 加「凭证后端不可用」面板（`backendUnavailableTitle` + `errVaultwardenUnavailable` + 重试，不再冒充空库）；`SettingsDialog` 后端行分 local/vaultwarden/不可用/未知四条 | 单测：`page-core` 转发用例的假 vaultwarden `status()` 改成**真实形状（无 `backend`）**并断言 core 补上；新增「every /state response carries backend」用例（vaultwarden/local/null 各一）；`client-selfcheck` 新增「no available backend (backend: null)」用例；`page-core` 4→5 条 |
| **L3** | 三处回退文案改成事实（表格式）：改 `backend: local` → 回内置 local 凭证；**卸载/移除装配包** → bundle 补丁失效、DSH 内置 `credentials` 行恢复启用、回到内置 local credentials；**停用 `harness-credentials` 行**（补丁仍停内置行）→ 没有任何 provider。`modules/credentials/README.md`、`AGENTS.md`、根 `README.md` 同步 | README 断言（`client-selfcheck`）改成宽正则钉住 `harness-credentials`、`停用`、`卸载|移除`、`内置`；check 报告里「不装 dsh-harness 时 base credentials 行恢复启用、DSH 仍发 token」的实测与事实一致 |
| **L4** | `lib.mjs` 新增 `missingDisableRows(content, modules)`；`buildOutputs` 渲染后自检（生成器掉了停用块直接 `ManifestError`）；`--check` 比对存量 patch 时缺停用行给点名原因；`manifest.test.mjs` 新增「disableRows 快门禁」用例（正 + 反 + 三种坏形状）；`credentials.module.test.mjs` 新增断言「清单 `disableRows` 恰为停用内置 `credentials` 行 + bundle 补丁顶层块在」 | 正反验证：删 `disableRows` 声明 → `credentials.module.test.mjs` 红；手工删补丁块 → `generate --check` 红且 reason 点名 `disableRows 声明的停用行`；`missingDisableRows` 对「无 disabled: true / disabled 在 insert 后 / 整块缺失」都报 |
| **L5** | `check-isolated.mjs` 在默认装配（无用户层补丁）下新增：点开「凭证库」页 → 等 `.dsh-cv-page[data-harness-page="credentials:credentials-vaultwarden"]` → 断言文本（正确口径、无旧横幅）→ 带 cookie 的 `/state` = `{backend:'local',state:'unconfigured',writable:false}` + `no-store` → 匿名 `/state` 401；按需块列表含 `client.CredentialsPage.js`；K13 README 新增「与其它脚本的分工」说明 K13 用 vaultwarden 补丁、默认 local 由 check-isolated 覆盖；`start-dsh.mjs`/`pages.spec.mjs` 注释同步（删掉「不配 Vaultwarden 不打印 token」的过时说法、10→12 页） | `HARNESS_CHECK_PORT=13224 … check-isolated.mjs` → **54 PASS / 0 FAIL**（50 → 54）；K13 → **17 passed (2.1m)** |
| **L6** | 无需改代码：已核实 en 标签本来就本地化——`libs/kernel/src/locale.ts:48` 有 `page.credentials-vaultwarden.title: ('凭证库','Credential vault')`，驾驶舱 `createPageTitleLookup` 把 `page.*.title` 注册进 `dsh-harness:pages`，入口 `createPageLabeler` 绑定同一命名空间 | 真实隔离 DSH 探针（`docs/plan/worklog/cr2/en-probe.mjs`，13232/iso-cr2-en）：`locale=en-US htmlLang=en errors=0 tabs=["Design system",…,"Credential vault",…]`、凭证库页文本全英文、有 `Vaultwarden backend is off`；`locale=zh-CN` 时 tab「凭证库」。**`libs/kernel/src/**` 未改**（也没必要）；README「页面标签本地化」段写明机制 |
| 顺带 | 删 `credentials.module.test.mjs` 的「页面留 CR2」旧注释；`start-dsh.mjs` 过时注释；K13 README 12 页 / 六页 Horon 口径 | 改动见提交 |

**返修后的计数**（`tools/baseline/**` 按指令未动，由主会话重录）：`mod-credentials` **143 → 146**
（+3：page-core 4→5、module 2→3、client-selfcheck 14→15），`dsh-harness` **31 → 32**（`tools/harness-manifest/test` 10→11，
它随 `dsh-harness:test` 一起跑）；其余包不变。`record.mjs` 现写的是 1530 / dsh-harness 31 / mod-credentials 143，
主会话重录时应为 **1533 / 32 / 146**。

本轮的验证输出：

```text
$ node --test modules/credentials/test            → ℹ tests 146 · pass 146 · fail 0 · skipped 0 · todo 0
$ pnpm -s nx run mod-credentials:verify --skip-nx-cache --output-style=static
  → NX Successfully ran target verify for project mod-credentials and 4 tasks it depends on
$ node --test tools/harness-manifest/test         → ℹ tests 11 · pass 11 · fail 0
$ node --test tools/harness-manifest/test packages/dsh-harness/test → ℹ tests 32 · pass 32 · fail 0
$ node tools/harness-manifest/generate.mjs --check → harness-manifest:check ok
$ pnpm -s nx run tools:test --skip-nx-cache --output-style=static → ℹ tests 22 · pass 22 · fail 0
$ pnpm exec eslint --no-error-on-unmatched-pattern modules → 无输出，exit 0
$ node tools/contract-guard/check.mjs → contract-guard: PASS（不可变 41 条，失败 0 条）
$ HARNESS_CHECK_PORT=13224 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-cr2 node tools/harness-manifest/check-isolated.mjs
  → 结果：54 PASS / 0 FAIL；隔离 DSH 验证通过（13224 已释放、无残留进程）
$ cd packages/dsh-harness && K13_PORT=13223 K13_ISO_ROOT=.../iso-cr2   K13_DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js pnpm exec playwright test
  → 17 passed (2.1m)（端口 13223 空闲、临时目录已删）
$ node docs/plan/worklog/cr2/en-probe.mjs（13232、iso-cr2-en；zh-CN 与 en-US 各跑一遍）
  → en-US tabs 含 "Credential vault"、凭证库页 "Vaultwarden backend is off"、0 console error；
    zh-CN tabs 含 "凭证库"、"Vaultwarden 后端未启用"、无 unconfiguredHint；两个 locale 都 0 error
```

**L4 的正反验证（实际输出）**：

```text
# 反 1：删掉清单 disableRows 声明 → 重生成 → 补丁里没有 disabled 行
$ node --test modules/credentials/test/credentials.module.test.mjs
  ✖ disableRows：清单恰停用内置 credentials 行，bundle 补丁在 insert 前带 - id / disabled: true（删声明或删条目都要红）
  AssertionError [ERR_ASSERTION]: disableRows 必须恰为停用内置 credentials 行
  ℹ tests 3 · pass 2 · fail 1
# 还原 → generate --check ok；tests 3 · pass 3 · fail 0

# 反 2：手工删掉包补丁里的停用块（module.json 仍声明 disableRows）
$ node tools/harness-manifest/generate.mjs --check
  harness-manifest:check failed …
  - packages/dsh-harness/cordis.patch.yml: 缺少 disableRows 声明的停用行（credentials）：
    需要在 `- insert:` 之前有 `- id: <row>` 且带 `disabled: true`      EXIT=1
# 还原 → harness-manifest:check ok      EXIT=0
```

## 提交（分支 `wp/cr2`）

| 提交 | 内容 |
| --- | --- |
| `d70c2a3` | 凭证库页搬进模块（13 个 client 文件 + 文案）、宿主页面 API 接线、`module.json` 页面 + `disableRows`、自检读 DSH 运行时声明、`session/provider` 拆文件、测试（124→143）、`project.json`、memory 9→10 页同步、shell 注释、契约守卫/报告、dsh-api inventory、根 README |
| `e281286` | 清单能力 `disableRows`（`tools/harness-manifest/{lib.mjs,module.schema.json,README.md,test}`）+ `check-isolated.mjs` 启动日志/停用行断言 |
| `1348441` | K13：只装 `dsh-harness`、补丁改 `harness-credentials`（`backend: vaultwarden` + 三字段）、mock 路径、page-catalog/baseline、13→15 条 |
| `43d2a94` | 基线数字：`tools/baseline/{record.mjs,README.md}`（10 包 1530） |
| `08279b0` | （子代理 mech）契约守卫 source 改新家、全仓引用清理、`git rm` 旧包 + 锁文件、README 首版 |
| 分支顶端（`docs(plan): CR2 工作记录`） | —— `docs/plan/worklog/cr2/{PROGRESS,RESULT,BLOCKED,k13,mech}.md` + `run-13222.sh` + `check-state-13222.py` |

`git status --porcelain | wc -l`：提交后 = **0**（干净）。工作树里 `packages/dsh-harness/{lib,dist}` 是 `.gitignore` 产物。

## 验收逐条（实际命令与输出）

### 1. `mod-credentials:verify`：124 → 143，0 失败 0 跳过

```text
$ pnpm -s nx run mod-credentials:verify --skip-nx-cache
ℹ tests 143   ℹ suites 0   ℹ pass 143   ℹ fail 0   ℹ cancelled 0   ℹ skipped 0   ℹ todo 0
NX   Successfully ran target verify for project mod-credentials and 4 tasks it depends on
```
- 新增测试：`test/credentials.client-selfcheck.test.mjs`（14 条：旧 `ui-selfcheck` 10 条行为逐条搬入 + 默认关 /
  首屏与样式注入卸载 / 按需块 / 错误态）+ `test/credentials.page-core.test.mjs`（4 条：page-api 降级/转发/volatile
  切换/`registerStateRoute` 8 条路由）+ `test/credentials.self-check.test.mjs` +1 条（读 DSH 运行时声明）。
- 旧 10 条对应关系（`zh`/`en` 文案断言代替旧 `ctx.locale` 的 `t('key')`，因为新架构页面组件拿不到 `ctx.locale`）：
  1 加载壳/只 require react/路由/安全面/无障碍/CSS → A-1；2 两语键集同步 + 市场描述诚实说明（改断言 README）→ A-2；
  3 loading→掩码→reveal POST-only→切标签清明文 → A-3；4 搜索只匹配 key/描述 → A-4；5 只读禁写保留显示/复制 → A-5；
  6 连接设置对话框 → A-6；7 创建/删除（含软删除说明）→ A-7；8 Escape 关 + 列表失败重试 → A-8；
  9 reveal 失败保持掩码 → A-9；10 标签键盘 + 脏表单放弃确认 → A-10。
- 不许删/跳过/放宽：`node --test` 输出 `skipped 0`、`todo 0`；新测试文件没有 `skip`/`todo`。

### 2. 旧包已删、安装与其余包不降

```text
$ ls packages/            → devtools dsh-harness dsh-horon dsh-mobile-plugin protocol remote-engine test-fixtures   （无 dsh-credentials-vaultwarden）
$ pnpm install --frozen-lockfile → Lockfile is up to date, resolution step is skipped；exit 0
$ pnpm -s nx run-many -t verify -p dsh-horon,kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials --outputStyle=static --skip-nx-cache
  NX   Successfully ran target verify for 10 projects and 29 tasks they depend on   （EXIT=0）
  计数：dsh-horon 360 · kernel 104 · dsh-harness 31（30+1 manifest disableRows 用例）· ui 13 · mod-shell 84 ·
        mod-context-domains 134 · mod-archify 238（node 8 + vitest 230）· mod-distribution 49 · mod-memory 374 ·
        mod-credentials 143  →  合计 1530，0 fail / 0 skip
```

### 3. 门禁与设计三件

```text
$ pnpm -s nx run dsh-harness:manifest:check           → harness-manifest:check ok；exit 0
$ pnpm -s nx run dsh-harness:build --skip-nx-cache    → 10 个页面块（含 client.CredentialsPage.js，102.47 kB）、require.async 10 处；exit 0
$ node libs/dsh-api/scripts/inventory.mjs --check     → inventory:check ok（98 uses / 43 names）；exit 0
$ pnpm exec eslint --no-error-on-unmatched-pattern modules → 无输出；exit 0
$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache → exit 0
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache       → exit 0
$ node tools/design/cli.mjs lint --all --fail  → {"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0}；exit 0
$ node tools/design/cli.mjs baseline --check   → 基线 0 条；当前 0 条；无变化；exit 0
$ node tools/design/tokens.mjs audit           → 对比度 66/66 达标；Token 审计通过；exit 0
$ pnpm -s nx run contract-guard:verify --skip-nx-cache → 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条；PASS；exit 0
```

### 4. `check-isolated.mjs` 实跑（`HARNESS_CHECK_PORT=13224`、`HARNESS_CHECK_ISO_ROOT=.../iso-cr2`）

```text
$ HARNESS_CHECK_PORT=13224 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-cr2 node tools/harness-manifest/check-isolated.mjs
  结果：48 PASS / 0 FAIL
  隔离 DSH 验证通过
```
关键 PASS（新增 + 沿用）：启动日志没有 `did not activate`、没有 `has been registered`；`--dump-config` 内置
`credentials` 行 `disabled: true`；8 个行都 present 且 ACTIVE（含 `dsh-harness/credentials`）；`activeModules` 含
`credentials`；10 页按 order；四页 Horon 按需块；关 `harness-shell` 反向验证；端口 13224 已释放、无残留进程。

### 5. 默认装配实测（端口 13222、隔离目录 `iso-cr2/home`、只装 `dsh-harness`、无用户层补丁）

脚本：`docs/plan/worklog/cr2/run-13222.sh`（`--dump-config` 断言 + 启动日志断言 + 注册表 + 页面 API + 杀干净）。

```text
内置 credentials 行： ['- id: credentials', "  name: '@deepseek-ai/dsh-credentials-local'", '  disabled: true', ...]
OK: 内置 credentials 行 disabled: true；harness-credentials 行在
== 启动日志检查：日志行数 2；命中 did not activate / has been registered： []；OK
== 注册表：registry 200；activeModules ['archify','context-domains','credentials','distribution','memory','shell']；8 行全 ACTIVE
== 凭证页面 API（默认 local 后端）：GET /api/credentials-vaultwarden/state → 200 cache-control=no-store
   {"state":"unconfigured","backend":"local","configured":false,...,"writable":false,"counts":{"refs":0,"credentials":0,"records":0},...}
   GET /credentials → 200 {"ok":true,"value":[]}；GET /private-records → 200 []；匿名 GET → 401 unauthorized
OK: 端口 13222 已释放
```
门面仍提供 9 个接口方法：`credentials.facade.test.mjs` 断言 `CREDENTIAL_METHODS` 全部是函数；`credentials.self-check.test.mjs`
读 **DSH 运行时**（`/home/xirizhi/work/upstream/dsh/.../@deepseek-ai/dsh-credentials`, 0.3.0-rc.1）的声明核对 9 个抽象方法，
并断言「与 DSH 同版本、不是工作树 node_modules 顶层 hoist（0.1.1-rc.2）那份」。

### 6. K13（`K13_PORT=13223`、`K13_ISO_ROOT=.../iso-cr2`）

```text
$ cd packages/dsh-harness && K13_PORT=13223 K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-cr2 \
  K13_DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js pnpm exec playwright test
  ✓ 1 页面目录 page-catalog 与 baseline 一致
  ✓ 2 驾驶舱标签与 baseline 一致
  ✓ 3–12 页面可打开（凭证库 credentials-vaultwarden 也过、102 ms、0 console error）
  ✓ 13 默认装配自洽：只装 dsh-harness，凭证门面行 harness-credentials ACTIVE，日志无未激活/重复注册
  ✓ 14 凭证库页（默认装配 + 假 Vaultwarden）：状态已连接，连接设置显示假账号与地址
  ✓ 15 汇总：控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单除外）
  15 passed (1.8m)
  [k13] 清理：DSH 与假 Vaultwarden 已停止；端口 13223 空闲；临时目录已删除
```
- 装配：`PACKAGES=['dsh-harness']`；用户层补丁 = `- id: harness-credentials` / `config: { backend: vaultwarden,
  serverUrl, account, password }`（不再有 `credentials-vaultwarden` 行、不再 disabled 任何行）。
- `baseline.json`/`page-catalog.mjs`：只改凭证页两处（`plugin: dsh-harness`、`source: modules/credentials/module.json:22`），
  其余 9 页、position/label/selector/allowedFailures 一字未改，未用 `K13_UPDATE_BASELINE=1`。

### 7. `pnpm agent:verify`

```text
$ pnpm agent:verify
agent:verify → FAIL
摘要: 6/7 道门禁通过；11 个包 1530 个测试（fail=0, skipped=0）；未通过：nx-verify
  gate agent:selftest / workspace-tools:{boundaries,dsh-compat,selftest,mobile-runtime} / contract-guard:verify — 全 exit=0
  package [fail] dsh-credentials-vaultwarden — 没有 verify target（scripts.verify 被删或改名）
  gate nx-verify — exit=0 · 10 个包 · 1530 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
  package dsh-harness tests=31（基线 30，+1）· mod-credentials tests=143（基线 124，+19）· 其余 8 包与基线一致
  baseline [info] verify-baseline.json 记的是 1620；实际 1530
错误: [verify-target-missing] (nx-verify) dsh-credentials-vaultwarden: 在验证范围内，但 Nx 找不到它的 verify target
```
如实记录：唯一失败原因就是 `tools/baseline/verify-baseline.json`（主会话地界、任务书要求不重录）仍含已删旧包；
`record.mjs`/README 已按新口径改好（10 包 1530），主会话重录后即应转绿。

### 8. 反向验证（红 → 绿）

**A. 契约守卫：改坏一条 credentials 的 `match`**
```text
改 data.credentials-vaultwarden.state-dir 的 match 为 WRONG-dir →
  FAIL data.credentials-vaultwarden.state-dir ... 声明行 modules/credentials/src/host/lib/config.ts:104 不含 ...
  contract-guard: 不可变 41 条（失败 1 条）...  MISSING 1 条不可变标识   EXIT=1
还原 → contract-guard: 不可变 41 条（失败 0 条）... PASS   EXIT=0
```

**B. 页面 order 30 → 31**
```text
$ node tools/harness-manifest/generate.mjs --check  → failed ... modules.ts 与模块清单不一致   MANIFEST_EXIT=1
$ node --test modules/credentials/test/credentials.client-selfcheck.test.mjs → tests 14, pass 13, fail 1   TEST_EXIT=1
还原 → manifest:check ok (MANIFEST_EXIT=0)；tests 14, pass 14, fail 0 (TEST_EXIT=0)
```

**C. 去掉 `disableRows`（不关内置 `credentials` 行）→ 冲突重现；加回来 → 日志干净**
```text
（删 module.json 的 disableRows → 生成 → 构建 → 起隔离 DSH 13222）
  did not activate: 1        has been registered: 1        PORT_FREE
（还原 disableRows → 生成 → 构建 → run-13222.sh）
  OK: 启动日志没有 did not activate / has been registered；8 行全 ACTIVE；OK: 端口 13222 已释放
```
这就是 CR1 检查报的默认装配冲突（`has been registered` + `did not activate`）——bundle 层 `disabled: true` 生效，
清单能力是修复，不是绕过。

## 关键实现说明

- **页面拆分**（`modules/credentials/src/client/`）：`CredentialsPage.tsx`（容器/横幅/标签/样式注入）、
  `CredentialsPanel.tsx`（凭证表 + 默认关分支）、`RecordsPanel.tsx`、`CredentialDialogs.tsx`（create/edit/view/delete +
  放弃确认 + 错误条）、`RecordDialog.tsx`、`SettingsDialog.tsx`（连接状态 + 后端行 + 只读开关）、`Modal.tsx`、
  `useVault.ts`（加载/刷新/标签/明文/复制/只读开关）、`useVaultDialog.ts`（对话框与提交）、`view.ts`（校验/错误码/时间/过滤）、
  `api.ts`（8 条冻结路由）、`styles.ts`（旧 CSS 原样 + `STYLE_ATTRIBUTE`）、`translate.ts`、`types.ts`；
  文案在 `src/shared/messages.ts`（`zh` 键集真源 + `en: Record<MessageKey,string>`，新增 6 个 `backend*` 键）。
  页面根仍是 `.dsh-cv-page.dsh-ds` + `data-harness-page="credentials:credentials-vaultwarden"`，选择器 `.dsh-cv-page` 保持。
- **页面 API**（`src/host/page-api.ts`）：`vaultwarden` 后端转发页面方法；`local`（默认）时 `state = { state:'unconfigured',
  backend:'local', writable:false, ... }`、列表 `[]`、写/明文读 503；无后端时 `state:'error'`。`index.ts` 用
  `if (typeof ctx.inject === 'function')` 护栏接线（假 ctx 跳过，CR1「两个 disposer」断言不变）。
- **`disableRows`**：`module.json` 可选字段，生成器写进 `cordis.patch.yml` 顶层（`- id / name / disabled: true`，在
  `- insert:` 前），`@` 开头的 name 自动单引号；校验不能停用根行/模块行、不能重复。`check-isolated.mjs` 断言
  `--dump-config` 里内置行 `disabled: true` 与启动日志无两条症状。
- **自检**：`resolveDshCredentialsDeclaration()` 从 DSH 安装位置解析 `@deepseek-ai/dsh-credentials` 的
  `lib/types/index.d.ts`；`resolveRoots()` 让 `DSH_MODULE_ROOT`/`DSH_ENTRY`/`DSH_BIN` 优先于 `process.argv[1]`
  （真实 DSH 进程里没设，`argv[1]` 就是 DSH `lib/bin.js`）。
- **拆文件**：`session.ts` 423→280（抽 `session-lifecycle.ts` 189 行）、`provider.ts` 545→97（抽
  `provider-internals.ts` 258 / `provider-seam.ts` 180 / `provider-page.ts` 184）；返回对象键与顺序、`Object.assign`
  原型语义逐字节核对不变（splitter 报告），123 条宿主测试通过。
- **默认关口径**：`backend` 默认 `local`；vaultwarden 要 `backend: vaultwarden` 且 `serverUrl`/`account`/`password`
  齐全；回退改 `backend`（停用/卸载 bundle 会没有 provider，因为内置行被 `disableRows` 停用）。已写进
  `modules/credentials/{README,AGENTS}.md`、根 `README.md`、`module.json` description、页面 `backendOffTitle/Hint`。

## 端口 / 进程 / 清理

- `ss -ltnp | grep -E ':1322[0-9]'` → 空（13222/13223/13224 均释放）。
- `pgrep -af 'mock-vaultwarden|dsh/lib/bin.js'`（排除常驻 13080 的 DSH）→ 空；无残留浏览器/node 子进程。
- 隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-cr2/` 只剩 `run-13222.sh` 的 `home/evidence`（均在
  `/home/xirizhi/work/tmp` 下）；K13/check-isolated 各自清理了它们的产物。
- 没有读写 `~/.dsh`、没碰 `dsh-dev`、没访问 127.0.0.1:13080 / :3080、没 push、没打标签、没全局安装、没连真 Vaultwarden
  （只用 `modules/credentials/test/mock-vault.mjs` + K13 的 HTTPS 包装）；没在主工作区 `/home/xirizhi/Projects/dsh-plugins` 写任何东西；
  没跑 `record.mjs`。

## 改动契约/测试口径的地方（按 M2-RULES 写清）

1. `modules/memory/test/pages-contract.test.mjs`：硬编码 9 页清单 → 10 页（加 `credentials-vaultwarden`，位置与
   K13 baseline 一致）。同步不是放宽（该断言原本就镜像 K13 基线，基线与旧包页本来就有这一页）。
2. `tools/harness-manifest/test/manifest.test.mjs`：+1 条 `disableRows` 用例（dsh-harness 基线 30→31）。
3. `modules/credentials/project.json`：`test` 加 `dsh-harness:build` 依赖与 dist 输入（页面测试读构建产物）。
4. `tools/baseline/record.mjs`/README：包清单与数字（10 包 1530）；`verify-baseline.json` 未动。
5. `modules/credentials/src/host/index.ts`：补 CR1 漏的 `registerStateRoute` 接线。
6. 旧 `ui-selfcheck` 的两条实现细节断言被新架构取代（已在上面第 1 节说明并给出替代断言）：
   - 「bundle 在 `apply` 里注册 `cockpit.page` / 注册 locale 字典」→ 新架构页面登记在 `module.json`（清单是单一真源），
     改为断言 `module.json` 的 pages 与 `client.slot === 'cockpit.page'`、无其它插槽登记、加载壳 `id/chunk`、只 require react；
   - 「`locale/{zh,en}.json` 与客户端字典键集同步 + 市场 meta 描述」→ 旧包 `locale/*.json` 随包删除，改为断言
     `zh`/`en` 键集与旧键清单、以及 `modules/credentials/README.md` 里的诚实说明（`cordis.patch.yml`、`dump-config`、
     回退/停用 bundle、默认关口径）。

其余（`BLOCKED.md` 列出的 3 条遗留）见该文件。
