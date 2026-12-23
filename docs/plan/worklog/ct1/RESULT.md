# CT1 RESULT（环境调控 · 宿主进模块）

工作树 `~/work/worktrees/dsh-plugins/ct1`，分支 `wp/ct1`。两个提交（搬 → 改）：

| 提交 | 内容 |
| --- | --- |
| `1971891` | 搬：旧包 `index.js` + `lib/*.js`（12 个）原样进 `modules/context-domains`，13 个测试 + `_http-harness` 跟着搬；模块契约测试；重生成装配产物 |
| `220c921` | 改：全量 TypeScript + 共享内核（鉴权闸 / 原子写 / DSH_HOME / 包版本）+ `http.js` 拆文件；新增 7 条宿主冻结面测试；隔离 DSH 与反向验证脚本 |
| 本文件所在提交 | 工作记录（`PROGRESS` / `BLOCKED` / `RESULT`）与两段实测输出 |

---

## 验收 1：`mod-context-domains:verify`

```
$ pnpm -s nx run mod-context-domains:verify --skip-nx-cache
ℹ tests 94
ℹ pass 94
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
NX   Successfully ran target verify for project mod-context-domains and 2 tasks it depends on   (exit=0)
```

94 = **83 条旧宿主测试（原样搬，断言只升不放宽）** + 4 条模块契约（`test/context-domains.module.test.mjs`）
+ 7 条宿主冻结面（`test/context-domains.host.test.mjs`，新增）。类型检查（`tsc -p modules/context-domains/tsconfig.json`）在这个 target 里，exit 0。

## 验收 2：旧包与装配包

```
$ pnpm -s nx run dsh-context-domains:verify --skip-nx-cache
ℹ tests 83   ℹ pass 83   ℹ fail 0        exit=0（旧包一行没动）

$ pnpm -s nx run dsh-harness:verify --skip-nx-cache
ℹ tests 30   ℹ pass 30   ℹ fail 0        exit=0

其余四旧包（本次运行）：dsh-horon 360 / dsh-archify-projects 217 /
dsh-credentials-vaultwarden 110 / dsh-plugin-updater 34 —— 全部 Successfully，数量未变（见验收 4 的基线表）。
```

### 改动清单（`packages/dsh-harness/test/entry.test.mjs`，lead 授权）

两处都是「写死了只有两个模块」的期望值，改法按模块数无关：

1. `:454`（`关掉模块行：它的页面不被登记、块不被请求；其它模块照常`）
   - 旧：`pagesOf(ALL_MODULES.find((id) => id !== 'shell')).map((page) => page.key).sort()`
   - 新：`ALL_MODULES.filter((id) => id !== 'shell').flatMap((id) => pagesOf(id)).map((page) => page.key).sort()`
   - 原意仍然守住：关掉 shell 行后，登记表里只能剩**所有非 shell 模块**的页面（现在是 `harness-memory`；CT2 之后会多出两个技能页），shell 的页面一个都不许登记。
2. `:572`（`单页登记抛错不中断其余页面`）
   - 旧：`firstId = ALL_MODULES[0]`、`laterId = ALL_MODULES.find((id) => id !== firstId)`
   - 新：`withPages = ALL_MODULES.filter((id) => pagesOf(id).length > 0)`，`firstId = withPages[0]`、`laterId = withPages[1]`
   - 原意仍然守住：故意让**登记顺序里第一个有页面的模块**抛错，后面那个有页面的模块必须照常登记；`至少两个模块各有一个页面` 的断言保留没动。

为什么非改不可：CT1 期间 `context-domains` 的 `pages: []`（CT2 加页面），而它字母序排在 `memory` 前，
两处断言都会拿到「没有页面的模块」；第 1 条**即使 CT2 补上页面也还是红**（只比一个模块的页面）。
详见 `BLOCKED.md`。

## 验收 3：工具链门禁

```
$ node tools/harness-manifest/generate.mjs --check
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）

$ pnpm -s nx run dsh-harness:build --skip-nx-cache
harness build ok: lib/index.js + 4 个模块行入口；dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处   exit=0
（4 个模块行入口 = memory / shell / leftpanel / **context**；页面数仍是 2，CT1 没加页面 → K13 基线不动）

$ node libs/dsh-api/scripts/inventory.mjs --check
inventory:check ok

$ pnpm exec eslint modules
（无输出，exit=0；边界规则 no-restricted-imports 也在里面）

$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
✔ no dependency violations found (1568 modules, 6286 dependencies cruised)

$ pnpm -s nx run mod-context-domains:lint:design --skip-nx-cache
NX   Successfully ran target lint:design for project mod-context-domains   exit=0（CT1 无浏览器代码，0 违规）

$ node tools/design/cli.mjs lint --all --fail
{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,"increased":[],"decreased":[]}
$ node tools/design/cli.mjs baseline --check
基线检查：基线 0 条；当前 0 条；无变化
$ node tools/design/tokens.mjs audit
✔ 主题/模式值齐全，阶梯名一致  ✔ 对比度 66/66 项达标  ✔ Token 审计通过
```

## 验收 4：`pnpm agent:verify`

```
$ pnpm -s agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；9 个包 1035 个测试（fail=0, skipped=0）
  gate  agent:selftest               — exit=0 · tests=26 fail=0 skipped=0
  gate  workspace-tools:boundaries   — exit=0
  gate  workspace-tools:dsh-compat   — exit=0
  gate  workspace-tools:selftest     — exit=0
  gate  workspace-tools:mobile-runtime — exit=0
  gate  contract-guard:verify        — exit=0
  gate  nx-verify                    — exit=0 · 9 个包 · 1035 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
  package dsh-archify-projects 217=217 · dsh-context-domains 83=83 · dsh-credentials-vaultwarden 110=110
          dsh-harness 30=30 · dsh-horon 360=360 · dsh-plugin-updater 34=34 · kernel 104=104
          mod-shell 84=84 · ui 13=13
```

新模块 `mod-context-domains`（94 条）不在基线（`tools/baseline/**` 归主会话，CT1 没碰、没跑 `record.mjs`）。

## 验收 5：隔离 DSH 实测（端口 13204 / `/home/xirizhi/work/tmp/2026-12-23/iso-ct1/home`）

脚本 `docs/plan/worklog/ct1/isolated-dsh.mjs`（开头无条件 `export DSH_HOME=隔离目录` + 每次起子进程前复核，
非隔离直接 `REFUSE` exit 2；只 `plugin add packages/dsh-harness`，不装旧包）。完整输出 `isolated-dsh.out`，证据在
`/home/xirizhi/work/tmp/2026-12-23/iso-ct1/evidence/`。

```
$ node docs/plan/worklog/ct1/isolated-dsh.mjs
== 0 准备隔离 home（老 state.json v7 + 旧字段 hidden + 用户 skill 目录）
== 1 只装 packages/dsh-harness
   PASS plugin add packages/dsh-harness 退出码 0
   PASS profile 依赖里只有 dsh-harness，没有旧包 dsh-context-domains
   PASS profile bundles 里有 dsh-harness
   PASS 用户层补丁没被写进插件行（装配由 bundle 的 cordis.patch.yml 提供）
== A 装配
   PASS 注册表有行 harness-context        PASS 行名是 dsh-harness/context
   PASS 行 fiberState=ACTIVE 且 active     PASS 模块 context-domains 在 activeModules 里
== B 鉴权 required
   PASS 不带凭据 GET /health → 401        PASS 带 cookie GET /health → 200 且 ok:true
   PASS 响应带 cache-control: no-store    PASS content-type 是 application/json
== C 老数据可读
   PASS /health plugin=context-domains
   PASS /health stateFile 指向 $DSH_HOME/context-domains/state.json —— .../iso-ct1/home/context-domains/state.json
   PASS /health 认出老预算 300000          PASS /catalog 认出老技能预设（hidden 读作 keep）
   PASS /catalog 认出老隐藏名单            PASS /catalog 的 compaction 预算 300000
   .. skillsAvailable / discoverComplete —— true / true ；pluginGroups / plugins 数 —— 4 / 237
== D 阈值计数
   PASS POST /compaction 200；budgetTokens=400000 / tokens=4 / stepTokens=100000
   PASS 预算写进 $DSH_HOME/context-domains/state.json
   PASS 低于下限被夹到 200000；PASS 再写回 300000；PASS 缺字段 → 400 bad-request
   .. status：engines:5 targets:[] degraded:[]（真 DSH 上扫到 5 个活引擎，当前无会话所以 targets 空）
== E skill 目录搬运
   PASS 关 200 → 搬到 $DSH_HOME/context-domains/disabled/dsh/demo-skill、原位置没了、state.disabledSkills 记账
   PASS 开 200 → 搬回 $DSH_HOME/skills/demo-skill、记录清掉
   PASS `../escape` 被拒（400）且没在 $DSH_HOME 外留东西
== F 技能预设 / 会话预设
   PASS 新建预设 200 且有 id；state.skillPresets 多一条；会话选择 200；state.sessionPresets 记下 s-old
   PASS GET /presets?sessionId 返回 selected；/presets 带 keep 与 at
   PASS 同名预设 409；选不存在的预设 404 preset-not-found
   PASS 删预设 200 且 removedSessions=1；会话选择被一并清掉；mask 状态带回
== G 预设级软隐藏
   PASS 隐藏 200 且带 mask；state.hiddenPresetSkills 记下；恢复 200 清掉；非 kebab-case 400
== H 插件启停（pluginManager.setPluginEnabled）
   .. 候选插件行 {"entryId":"include:harness-memory","moduleName":"dsh-harness/memory","enabled":true}
   PASS 关插件 200 application=applied（result.changed=true）；state.disabledPlugins 记下 provider
   PASS 开插件 200；state.disabledPlugins 清掉；PASS 手工解绑 200
== I 控制台
   PASS 控制台 0 error（[]）；PASS 没有 /context-domains/api 的失败请求
== J 落盘位置
   PASS state.json 版本还是 7；PASS 没有 $DSH_HOME/dsh-harness/modules/context-domains/
   PASS disabled 目录没有残留
== 收尾
   PASS 端口 13204 已释放 —— listening=false
   .. ss -ltnp | grep 13204 → ""
== 结果：64 PASS / 0 FAIL
```

端口与进程收尾（提交后复核）：

```
$ ss -ltnp | grep 13204        → 无输出
$ ss -ltnp | grep -E ":1320[0-9]|:13080|:3080"   → 无输出（本包没碰这些口）
$ ps -eo pid,args | grep -E "iso-ct1|dsh web" | grep -v grep → 无输出
```

## 验收 6：反向验证（红 → 绿）

脚本 `docs/plan/worklog/ct1/reverse-verify.mjs`（改一行 → 跑 94 条模块测试 → 还原 → 再跑；还原后用
`git diff --name-only` 核对工作树干净）。输出 `reverse-verify.out`：

| 变异 | 改哪 | 红（fail 数） | 命中的预期用例 | 还原后 |
| --- | --- | --- | --- | --- |
| M1 存储键 | `paths.ts`：`'context-domains'` → `'context-domainz'` | 8 | `数据目录冻结`、`冻结面：路由前缀…数据目录`、`入口可重入`（另 5 条落盘/搬运用例跟着红） | 94/94 绿 |
| M2 响应字段 | `http/catalog.ts`：`/health` 的 `plugin: 'context-domains'` → `'ctx-short'` | 3 | `鉴权…有 peer 才拿到 JSON 响应`、`DSH 0.3…请求放行`、`GET /health：版本、状态文件与压缩状态` | 94/94 绿 |
| M3 鉴权级别 | `http/router.ts`：`auth: 'required'` → `'anonymous'` | 6 | `路由冻结面：…鉴权级别 required`、`鉴权：没有 peer 一律 401`（另 4 条鉴权/入口用例跟着红） | 94/94 绿 |

```
$ node docs/plan/worklog/ct1/reverse-verify.mjs
baseline: exit=0 tests=94 pass=94 fail=0
M1 red: exit=1 tests=94 pass=86 fail=8   green: exit=0 tests=94 pass=94 fail=0  PASS
M2 red: exit=1 tests=94 pass=91 fail=3   green: exit=0 tests=94 pass=94 fail=0  PASS
M3 red: exit=1 tests=94 pass=88 fail=6   green: exit=0 tests=94 pass=94 fail=0  PASS
反向验证全部通过（红 → 绿）
```

## 冻结面逐条证据

### 1. 路由：路径 / 方法 / 鉴权级别 / 响应形状与错误码

| 项 | 值 | 证据 |
| --- | --- | --- |
| 路由形状 | 一条 `kind: 'prefix'`、`path: '/context-domains/api'` | `src/host/http/types.ts` `PREFIX`；`test/context-domains.host.test.mjs`「路由冻结面」断言 `kind/path`；隔离 DSH 实测 A/B 段 |
| 鉴权级别 | `auth: 'required'`（**整棵子树没有匿名端点**） | `src/host/http/router.ts` 的 `createGuardedRoutes([{…, auth: 'required'}])`；断言「路由冻结面」+「鉴权：没有 peer 一律 401」；隔离 DSH 实测不带 cookie → **401**；反向验证 M3 |
| 方法 + 路由键 | `GET /health`、`GET /catalog`、`GET /presets`、`POST /compaction`、`POST /skills/toggle`、`POST /plugins/toggle`、`POST /plugins/link`、`POST /preset-skills/toggle`、`POST /presets/save`、`POST /presets/delete`、`POST /session-preset`、`POST /skill/read`（其余 404） | `http/{catalog,presets,skills}.ts` 的 handler 键（与旧 `lib/http.js` 一一对应）；旧 `http-endpoints.test.mjs` 14 条全绿（404 `no route for X Y`） |
| 响应信封 | `{ ok: true, value }` / `{ ok: false, error: { code, message } }`，`content-type: application/json; charset=utf-8` + `cache-control: no-store` | `http/types.ts` 的 `ok/fail`（写响应走 kernel `writeNodeJson`）；断言「响应信封与错误码」；旧 `http-endpoints`/`http-catalog`/`http-skill-read` 断言未改 |
| 错误码 | `bad-request`(400)、`not-found`(404)、`preset-not-found`(404)、`skill-not-found`(404)、`skill-unreadable`(404)、`plugin-toggle-failed`(409)、`plugin-toggle-overridden`(409)、`internal`(500)；越界/`status` 由 store/skills 抛的 400/404/409/413 透传 | 同上；隔离 DSH 实测 D/E/F/G 段抓了 400/404/409/`preset-not-found` |
| DSH 0.2 兼容 | `connection.requestRejection` 仍参与准入（返回状态码 → 拒绝；抛错 → 503 fail-closed） | 旧 `http-auth.test.mjs` 6 条全绿（含 403/503）；M3 变异把它们一并打红，证明它们真的在守鉴权 |

### 2. 落盘文件与格式（`$DSH_HOME`）

| 文件 | 格式 | 证据 |
| --- | --- | --- |
| `$DSH_HOME/context-domains/state.json` | v7 单文档：`version, compaction{budgetTokens,at}, disabledSkills[{root,name,at,(orphan)}], disabledPlugins[{provider,entryId?,moduleName?,at,pending?}], providerPlugins{}, hiddenPresetSkills[], skillPresets[{id,name,description?,keep[],at}], sessionPresets{}, updatedAt`；2 空格 + 末尾换行、0600、临时文件+rename（内核 `writeJsonFile`） | `src/host/paths.ts`、`src/host/store.ts`；断言「落盘：state.json 走原子写…key 与旧包一致」（逐字比对 key 顺序）；旧 `store-version.test.mjs` 9 条 + `store.test.mjs` 7 条全绿；隔离 DSH 实测 C/D/F/G/J 段读到真文件 |
| 旧文档兼容 | v1 的 `domains`/`sessions` 丢弃、`compaction` 保留；v3–v6 字段识别；`hidden` 读作 `keep`；> v7 只读（`mutate` 抛 `read-only`）；坏 JSON 备份成 `state.json.bad-<ts>` 后空文档起步；不存在不备份 | `store.ts` 的 `normalizeDocument` + `load`；隔离 DSH 实测 C 段（预设 `hidden: ['imgurl']` 读成 `keep`） |
| disabled skill 目录 | `$DSH_HOME/context-domains/disabled/<root>/<name>/`（`root` ∈ `dsh`、`agents`）；用户 skill 根 = `$DSH_HOME/skills`、`~/.agents/skills` | `src/host/skills.ts`；隔离 DSH 实测 E 段（真搬目录、真搬回） |
| 数据目录不是内核默认位置 | 仍是 `$DSH_HOME/context-domains/`，**没有** `$DSH_HOME/dsh-harness/modules/context-domains/` | 断言「数据目录冻结」+ 模块契约「冻结面」；隔离 DSH 实测 J 段；反向验证 M1 |

### 3. 浏览器存储键 / locale / 对外标识

CT1 不含浏览器代码，这三类没有改动（旧 `client.js` / `locale/` 一行没动，仍留在旧包里，CT2 搬）：

- `tools/contract-guard/identifiers.json` 里 context-domains 的 4 条不可变标识（`/context-domains/api`、
  `$DSH_HOME/context-domains/`、两个页面 key）**没改**，`contract-guard:verify` exit=0（41 条、不可变 0 失败）——
  旧包还在，声明位置仍然命中；新模块源码里同样能全仓扫到（模块契约「冻结面」断言）。
  `source.file:line` 何时改、改到哪，写在 `BLOCKED.md`（CT3 删旧包时由主会话处理）。
- 本模块自己的对外标识：行 id **`harness-context`**、行名 **`dsh-harness/context`**、exports `./context`
  → 产物 `lib/modules/context-domains/context.js`。`module.json` + 模块契约测试 + `manifest:check` 三处一致。
- 健康检查里 `plugin: 'context-domains'` 保持旧值（页面与外部脚本按它认插件）；反向验证 M2 证明改它会被测试拦住。

### 4. `AGENTS.md` 四条硬约束

1. 改宿主代码/清单要重启 dsh → 隔离 DSH 实测就是「改代码 → 重启 → 看行为」，没有热更假设。
2. 不加工具拦截、不把「域」加回来 → 宿主代码里没有 `tools.restrict`/`tools.guard`/`domain` 这套东西；
   只有压缩阈值、skill 目录搬运、插件启停、预设级软隐藏、技能预设 / 会话预设。模块 `AGENTS.md` 原样接手了这四条。
3. 样式走设计系统 → CT1 无页面（`lint:design` 0 违规），模块 `AGENTS.md`/`README.md` 写明 CT2 的约束。
4. 降级必须说出来 → `/catalog` 的 `discoverComplete` / `skillsAvailable` / `pluginsAvailable` / `pluginsError`
   / `hiddenPresetSkills[].orphan` / `disabledSkills[].orphan` / `pluginGroups[].pendingDisable` /
   `compaction.degraded` 全部保留（旧 `http-catalog.test.mjs` 4 条 + `http-endpoints.test.mjs` 14 条在守）。

## 模块形状（commit 2 之后）

```
modules/context-domains/
  module.json               一行宿主：subpath context / id harness-context / entry src/host/index.ts；pages: []
  project.json              mod-context-domains（type:module；typecheck / test / verify / lint:design）
  tsconfig.json             extends ../../tsconfig.harness.json + allowImportingTsExtensions + types node
  README.md / AGENTS.md     接口、冻结面、四条硬约束、目录职责表
  src/host/
    index.ts                行形状（name/inject/apply）            runtime.ts   组装
    types.ts                公共最小接口 + loggerOf/serviceOf      config.ts    行内配置归一
    paths.ts                $DSH_HOME/context-domains（冻结）       version.ts   包版本（kernel packageRootOf）
    store.ts                v7 文档 + 原子写（kernel atomic-json）  compaction.ts 压缩阈值接管
    catalog.ts              目录与级别判定                         projects.ts  会话→cwd
    skills.ts               用户 skill 目录搬运                     plugins.ts   插件匹配/启停
    preset-hide.ts          软隐藏 stub                            http/
      types.ts              PREFIX / 信封 / readJson               router.ts    鉴权闸 + 派发
      catalog.ts            health / catalog / compaction          presets.ts   预设与软隐藏
      skills.ts             skills / plugins / link / skill/read
  test/                     13 个旧宿主测试（83 条）+ 模块契约 4 条 + 宿主冻结面 7 条 + _http-harness
```

约 2500 行宿主代码；单文件最大 361 行（`compaction.ts`），`http/*` 四个文件 96–193 行，无文件超 400 行。
依赖只用 `node:*` 与 `@dsh-harness/kernel`（`workspace-tools:deps` 1568 modules / 6286 依赖 0 违规）。

## 测试数变化

| 位置 | 之前 | 现在 |
| --- | --- | --- |
| 旧包 `dsh-context-domains` | 83 | 83（未动） |
| 新模块 `mod-context-domains` | — | 94（83 搬 + 4 契约 + 7 冻结面） |
| `dsh-harness` | 30 | 30（两处断言改成与模块数无关，条数不变） |

## 回滚

`git revert 220c921` 回到「纯搬家」状态（80+4=87 条仍绿）；`git revert 1971891` 完全回到基线。
`tools/baseline/**`、`packages/dsh-context-domains/**`、`libs/kernel/**`、`libs/ui/**`、`tools/**` 都没动。
