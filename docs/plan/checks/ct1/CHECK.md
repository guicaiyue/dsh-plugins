# CT1 检查报告（环境调控 · 宿主进 `modules/context-domains`）

**总判断：要加限定条件（核心结论站得住：新模块 94/0/0、旧包 83/0/0、装配包 30/0/0、契约守卫 41/0、旧包一行未改；旧/新实现对拍 28 条 HTTP + 11 条鉴权 + 边角与落盘，状态码/响应头/响应体除 `/health.version` 外逐字节相同，`state.json` 字节（只差 `Date.now()` 毫秒）/0600/目录树一致；5 个自主变异全红→绿；入口测试两处改动仍守原意，全部 per-page try/catch 去掉或关行过滤失效会红；隔离 DSH（13208，只装 `dsh-harness`）53 PASS / 0 FAIL、控制台 0 error、端口释放。但有 5 条开发没写进 RESULT 的差/限定：`/health.version` 0.4.6→0.0.0；鉴权拒绝响应形状变了（真 0.3 不可达）；`requestRejection` 兼容语义三处收窄，且 `inject` 收窄后 0.2 的兼容路径不再由 Cordis 等 `connection` 就绪，0.2 上可能变成全 401；`/catalog` 两处边角差异（真 DSH 不可达）；入口「单页抛错」测试只去掉一层 try/catch 仍绿。另有发布/迁移注意：旧包与新模块不能同装，同名路由会让 DSH webserver 直接 throw。）**

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/ct1`（分支 `wp/ct1`，被检查代码 HEAD `deeef89`，基线 `8637895`；代码提交 `1971891` → `220c921`，工作记录 `deeef89`）。我没有写过这些代码；开发的文件一个字节没改（我的提交只含 `docs/plan/checks/ct1/**`）。所有「我跑的输出」来自 `bash docs/plan/checks/ct1/check/run-check.sh`（完整输出 `check/last-run.txt`，最后一次 **ALL PASS（0 FAIL）**）。临时区 `/home/xirizhi/work/tmp/2026-12-23/chk-ct1/`，隔离 DSH 端口 **13208**（不是开发的 13204）、隔离 home `chk-ct1/iso/home`；所有改坏/还原都在 `chk-ct1/` 的副本里做。

**未重复的合入态全量门禁**（按 lead 指示不重复，已由主会话确认）：`eslint modules`、`workspace-tools:deps`、设计三件、`pnpm agent:verify`（11 包 1362）、其余四旧包 verify、`dsh-harness:verify` 的整条 target。我独立复跑/核对的是其中与 CT1 结论直接相关的：`mod-context-domains` 94/0/0、旧包 83/0/0、装配包 30/0/0、`manifest:check`、`inventory:check`、`contract-guard` 41/0、合入态基线 JSON 与 `entry.test.mjs` 合并结果（只读 git）。

---

## 一、限定条件（按重要度）

| # | 条件 | 证据 |
| --- | --- | --- |
| L1 | **`/health.version` 的值变了（0.4.6 → 0.0.0），RESULT 的冻结面清单没列。** 旧包读 `packages/dsh-context-domains/package.json`（0.4.6）；新模块读 `packageRootOf` 找最近的 `package.json`——源码树是仓库根（0.0.0）、构建产物是 `packages/dsh-harness/package.json`（也是 0.0.0）。页面不读 health.version（`client.js` 里没有 `version`），所以产品上无感；但如有外部脚本按它判插件版本会变。另外 RESULT 说「两边都拿到同一个真值」只在两边版本恰好都是 0.0.0 时成立：发版只 bump harness 包版本后，源码树测试仍读仓库根 0.0.0，与构建产物会分叉。 | `diff-report.json` 的 `HTTP[health] body`（归一后其余全等，仅 version 字段被掩码）；`run-check.sh` §5 `/health` 实测 `"version":"0.0.0"`；`modules/context-domains/src/host/version.ts:15`；旧包 `lib/version.js:8` |
| L2 | **鉴权拒绝响应形状变了：** 旧包 `res.statusCode=401/403/503; res.end()`（**空体、无 content-type/cache-control**）→ 新 kernel 闸 `writeNodeText`（`text/plain; charset=utf-8` + `cache-control: no-store`，体 `unauthorized` / `forbidden` / `authentication unavailable`）。真 DSH 0.3 的 HTTP 请求到不了这个分支：隔离实测匿名 `GET /health` 是 **DSH WebServer 自己**回的 401（`body="unauthorized"`、`content-type=null`），来自 `dsh-host-webserver/lib/index.js:505`，先于插件 handler（`libs/kernel` 文档也写明 0.3 `required` 无 peer 时 WebServer 回 503/401）。旧 6 条鉴权测试只断言 `statusCode`/`ended`，不断言体，所以两头测试都不锁这个形状。直调 handler（单测、0.2）会看到差别。 | `run-diff.mjs` 的 KNOWN：`AUTH[...] body/headers`（旧 `""`/`{}` → 新文本 + 两头条）；`last-run.txt` §2 匿名请求实测；`libs/kernel/src/http-auth.ts` `writeNodeText` 路径 |
| L3 | **`requestRejection` 兼容还在，但语义三处收窄：** ① 旧包把 `requestRejection` 返回的任意状态码原样回给请求（实测 429 → 旧 429 / 新 **401**；新闸只映射 401/403/503）；② 优先级翻转：旧包 `requestRejection` 优先于 peer（实测 403+peer：旧 403 / 新 **200**，新闸先看 peer）；③ 旧包**每次请求**现读 `ctx.connection`，新代码在 `registerHttp` 时**一次性**读取（实测注册后再把 rejection 挂上：旧 403 / 新 **401**）。DSH 0.3 上无害：0.3 的 connection 服务（`dsh-client-connection` 的 node 半边 `ctx.provide("connection", …)`）句柄里**没有** `requestRejection`，grep 全包只在升级文档里出现；且两代 DSH 不会同时有 peer 与 requestRejection。**对 DSH 0.2 是真风险**：`inject` 从 `['webServer','connection']` 收窄成 `['webServer']` 后，Cordis 不再等 connection——探针实测 `inject=['webServer','connection']` 在只给 webServer 时 apply **不被调用**，`['webServer']` 会调用；若 apply 时 connection 还没 active，`ctx.get('connection')` 返回 undefined（探针 B），`requestRejection` 永远接不上，0.2 上所有请求 fail-closed **401**。0.2.2-rc.5 的 web profile 行序是 webserver(182)→connection(237)、两者都只 inject webStartup，且 connection 的 provide 是同步的，方向上大概率赶得上，但那是行序巧合不是 Cordis 保证。 | `run-diff.mjs` `AUTH[0.2 rejection 429 …] / [0.2 rejection 403 + peer present] / [rejection wired late (after register)]` 三条 status 差异；`iso/cordis-probe.mjs` 输出（A/B/C）；`grep requestRejection /home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai` 只命中 docs；0.2.2-rc.5 的 `dsh-web-app/cordis.patch.yml:182,237` |
| L4 | **`/catalog` 两处边角差异（真 DSH 不可达）：** ① skill 快照缺字段时，新实现把 `description`/`whenToUse`/`path`/`provider` 补成空串，旧实现省掉这些 key（实测 8 键 vs 11 键）；② `provider === ''` 的 plugin skill 分组的键：旧 `""` / 新 `"未知来源"`。隔离 DSH 实测真目录 10 条 skill **全部**带 `description/whenToUse/path/provider`，且没有空 provider，所以线上 `/catalog` 逐字节相同（对拍的主场景也一致）。 | `run-diff.mjs` KNOWN `EDGE[catalogMinimalSkill]` / `EDGE[catalogEmptyProvider]`；`last-run.txt` §5 C 「真 DSH 的 skill 条目都带 … n=10」 |
| L5 | **入口测试「单页抛错不中断」只锁行为、不锁单层实现：** 把内层 `slots.register` 的 try/catch 单独去掉，测试**仍绿**（外层每页 try/catch 还在循环里兜底）；把内层 + 外层都去掉才红（1 条）。关行过滤失效（`selectPages` 忽略 activeModules）会红 3 条。行为上「一页失败不打断后面」是真的被守住的（任意一层都能保住），只是「每页各自 try/catch」这个实现细节没有单层变异保护。 | `reverse/reverse-entry.mjs`：E1 变异后 13/13、E2 12/1、E3 10/3；`last-run.txt` §4 |
| L6 | **发布/迁移注意（不是 CT1 代码缺陷）：** 旧 `dsh-context-domains` 与新 `dsh-harness` **不能同时装**——两者都注册 prefix `/context-domains/api`，DSH webserver `register` 对同 path 直接 `throw new Error("webserver: duplicate prefix route …")`；旧包仍在仓库、旧 profile 里也还可能有它。CT3 删旧包/迁移时须确保旧行先移除，否则新行可能直接挂不上（任务书已知「同名路由会撞」，但 BLOCKED 的交接清单没写这条）。同理页面 key 也会撞（keyed 插槽先到先得）。 | `dsh-host-webserver/lib/index.js:378-380`；`packages/dsh-context-domains/cordis.patch.yml` 仍 `insert id: context-domains`；`docs/plan/worklog/ct1/BLOCKED.md` |
| L7 | **（小）日志变少：** kernel 闸不再为 401/503 打 warn（旧包会打 `request admission context unavailable` / `request rejection check failed`）；其余 warn 逐条相同。排障时少一条现场日志。 | `run-diff.mjs` KNOWN `warnings`（旧包多出的行全部是这两类 + 不可迭代 body 的 1 条） |

---

## 二、重点探测逐条

### 1. 行为等价：旧 `lib/*.js` vs 新 `src/host/**`（对拍）

做法：`check/diff/probe.mjs` 在各自独立 `DSH_HOME` 下，用**同一份种子**（v7 state.json 含旧字段 `hidden`、用户 skill、disabled 目录）和同一组假服务（skills / agentPresets / pluginManager / llm），分别 import 旧 `packages/dsh-context-domains/lib/{http,store,compaction}.js` 与新 `modules/context-domains/src/host/...`（Node 26 直接跑 `.ts`），跑 **28 条 HTTP 请求**（`/health`、`/catalog?cwd=`、`/presets?sessionId=`、`POST /compaction` ×3、`/presets/save` ×3、`/presets/delete` ×2、`/session-preset` ×2、`/preset-skills/toggle` ×2、`/skills/toggle` ×3、`/plugins/toggle` ×2、`/plugins/link`、`/skill/read` ×5、未知路由、坏 JSON、600KiB 超大 body）——覆盖 task 书的 12 个端点加 404/400/409/413/500、**11 条鉴权组合**（no creds / peer / 0.2 rejection 401/403/429/undefined/throw / 403+peer / 晚挂 / connection undefined），以及边角（缺字段 skill、空 provider、非对象 body、不可迭代 body）。状态、响应头（key 排序归一）、响应体、落盘 `state.json` 原始字节（只归一时间戳与生成的 preset id）、权限、目录树、`clampBudgetTokens`/`budgetOf` 逐项比较。

结果（`last-run.txt` §2）：

```
差异总数 24；已解释 24；未解释 0
```

主场景 **28 条 HTTP 的状态/头/体全等**（`/health` 只有 version 字段被掩码，见 L1）；`/health` 的 `stateFile`、`compaction` 等全等；`state.json 权限` 与 `落盘目录树` 相同；`effects 标签序列` 相同；预算函数 11 个输入 + 6 个文档全等。24 条差异就是 L1–L4、L7 里列的类别（`route` 多了显式 `auth:'required'`、拒绝体/头、3 条 status 语义、2 条 catalog 边角、1 条不可迭代 body、warnings），逐条在脚本里按内容分类，不是白名单放行。

落盘格式另做一份对拍（`check/diff/compare-store.mjs`）：

```
emptyDocument 一致: true
OK normalizeDocument(null/number/array/emptyObj/v1/v6_hidden/v7_full/v8_future)
load 场景一致: true
```

`load` 场景覆盖：坏 JSON（文件被改名为 `state.json.bad-4242`、内容原样保留、空文档起步）、缺失文件（不建文件）、>v7（`readOnly`，`mutate` 抛 `read-only` 且文件不变）、v1 老文件（`domains`/`sessions` 丢弃、`compaction` 保留后写出）——旧/新逐字节一致。旧包的 13 个测试文件与新的 13 个 `.test.mjs` **只差 import 路径**（`diff -u` 逐文件确认，见 §3 的命令），即 83 条断言原样搬。

### 2. 冻结面

- **`state.json` v7**：`normalizeDocument`/`emptyDocument` 输出字符串全等（8 份文档对拍）；写盘字段顺序 `["version","compaction","disabledSkills","disabledPlugins","providerPlugins","hiddenPresetSkills","skillPresets","sessionPresets","updatedAt"]`；`0600`（对拍 + 隔离实测 `600`）；末尾换行（新 `context-domains.host.test.mjs:237`）；写盘字节对拍除 `Date.now()` 毫秒外一致；无临时文件残留（目录树对拍）。
- **`disabled/<root>/<name>/`**：对拍后目录树完全一致；隔离 DSH 真搬：关 → `$DSH_HOME/context-domains/disabled/dsh/demo-skill/SKILL.md`、原位置消失、state 记账；开 → 搬回、记录清掉；越界名 400。
- **旧 `domains`/`sessions` 丢弃、`hidden` 读作 `keep`、>v7 只读、坏文件留证**：store 对拍 + 旧测试原样搬 + 自主变异 R1（2 红）/R2（2 红）证明测试真在守（见 §4 第 4 条）。
- **12 个路由与鉴权级别**：新 `router.ts` 是 `{kind:'prefix', path:'/context-domains/api', auth:'required'}`；旧包注册对象没有 `auth` 字段（`run-diff` 唯一 route 差异），但 DSH 0.3 `dsh-host-webserver/lib/index.js:653-654` 是 `auth ?? "required"`，行为同；实测 DSH 匿名 401 / cookie 200。旧/新 12 个端点路径、方法、错误码在 28 条对拍里全等。
- **`requestRejection` 兼容**：仍在（`router.ts` 按 `connection?.requestRejection` 传入 kernel 闸），旧 6 条鉴权测试（含 0.2 三条）原样绿；语义差异和 0.2 时序风险见 L3。
- **`inject` 收窄是否真安全**：`index.ts` 的 `apply` 只用到 `ctx.logger` / `ctx.get` / `ctx.effect` / `ctx.on` / `ctx.webServer` / 可选 `ctx.connection`，而 `connectionOf` 把 `ctx.connection` 访问包在 try/catch、失败回落 `ctx.get('connection')`。Cordis 4.2 源码 `lib/index.js:1114` 明确「未 inject 读服务属性会 throw `cannot get property "connection" without inject`」；探针实测 B：属性访问确实抛、`ctx.get('connection')` 返回 undefined 而不崩；C：若 connection 已 provide，则两者都能拿到（`requestRejection` 是 function）。**隔离 DSH 实测该行 ACTIVE、启动日志没有任何 connection/context-domains 相关 warn、`/health` 200**，所以 0.3 上不声明 `connection` 不会抛错/挂不上；0.2 上的风险见 L3。

### 3. 隔离 DSH（13208，只装 `dsh-harness`）

脚本 `check/iso/run-iso.mjs`（开头无条件 `DSH_HOME=<chk-ct1>/iso/home`，非隔离直接 exit 2；只 `plugin add` 上一节镜像里从当前源码重建的 `packages/dsh-harness`，profile 依赖实测 `["dsh-harness"]`、bundles 有 `dsh-harness`、无旧包）。结果 **53 PASS / 0 FAIL**：

- 注册表：`{"id":"harness-context","name":"dsh-harness/context","moduleId":"context-domains","fiberState":"ACTIVE","active":true}`；`activeModules` 含 `context-domains`；registry 无旧包行。
- 鉴权：无凭据 `GET /health` → 401（DSH webserver 回 `unauthorized`）；带 cookie 200 `ok:true`；`cache-control: no-store`、`content-type` JSON；`stateFile` 指向隔离目录。
- 老数据：v7 + `hidden` 读作 `keep`；10 条 skill；预算 300000；compaction.status `engines: 5`（接管已装上）。
- 压缩阈值：`{tokens:4}` → 400000 落盘；`{budgetTokens:1}` → 夹到 200000；缺字段 400。
- skill 搬运：关/开/越界名 3 条全过。
- 技能预设/会话预设：新建 → 会话选择 → `GET /presets?sessionId` → 同名 409 → 不存在 404。
- 预设级软隐藏：hide/show/非法名。
- 插件启停：挑 `dsh-harness/memory` 关 → `application:"applied"` → state 记账 → 开 → 清掉；解绑 200。
- 控制台：Playwright headless chrome 打开首页，**0 error**。
- 落盘：`state.json` v7、0600、key 顺序正确；没有 `$DSH_HOME/dsh-harness/modules/context-domains/`；disabled 无残留；启动日志无异常 warn；端口 13208 已释放。

### 4. 测试真假与反向验证

- 94 条里**没有** `skip`/`todo`/`only`、没有 `|| true`（`grep` 实测 `(none)`）。开发脚本 `isolated-dsh.mjs` 里唯一的 `|| true` 是收尾 `ss -ltnp | grep :PORT || true` 的诊断输出，不参与断言（它自己的断言用 `portListening()`），不算吞失败。
- 结构：83 条 = 13 个旧测试文件原样搬（只改 import 路径）；4 条 `context-domains.module.test.mjs`（清单/装配产物/源码冻结字面量/模块边界，属静态契约）；7 条 `context-domains.host.test.mjs`（行形状、路由冻结面、信封与错误码、apply 可重入、数据目录、state 落盘形状——其中 5 条真发请求/真写盘）。
- **自主反向验证**（不复用开发的存储键 / health plugin 字段 / auth anonymous 三组；`check/reverse/reverse-modules.mjs`，在 `chk-ct1/` 镜像里改）：

```
baseline: tests=94 pass=94 fail=0
R1 去掉 hidden→keep 兼容读:           红 92/2，绿 94/0
R2 去掉 >v7 只读标记:                红 92/2，绿 94/0
R3 断开 connection.requestRejection: 红 91/3，绿 94/0
R4 disabled 目录改成 disabled2:       红 90/4，绿 94/0
R5 路由 auth required→anonymous:     红 88/6，绿 94/0
```

红掉的用例名见 `last-run.txt` §3（R1 命中「旧版本字段（v3–v6）…hidden 一律读作 keep」等 2 条；R3 命中 0.2 三条；R4 命中 4 条落盘/搬运；R5 命中「路由冻结面…required」等 6 条）。

### 5. 入口测试改动（`packages/dsh-harness/test/entry.test.mjs`）

- 两处改动（`:454` 改成所有非 shell 模块页面的并集；`:572` 改成 `withPages = ALL_MODULES.filter(id => pagesOf(id).length > 0)` 取前两个）在**合入提交 `9b39161`** 里与 CT1 版**逐字节一致**（`git diff 9b39161 HEAD -- packages/dsh-harness/test/entry.test.mjs` 为空；合并前 refactor 分支 `ba802fb` 在 `:454` 已经是并集——AR1 的 `c38c3cb` 也改了同一处，合并取 CT1 版只是保留了注释文案）。
- 原意仍守住：`:454` 关 shell 行后期望 = 所有非 shell 模块页面的精确并集（现分支 `harness-memory`；合入态加 `archify-projects`，仍动态成立，`assert.ok(shellPages.length > 0)` 与逐页「shell 页不在登记表」断言都在）；`:572` 抛错页是登记顺序里第一个**有页面**的模块（现分支 memory；合入态 archify），后面那个有页面的模块（shell / memory）必须照常登记，`assert.ok(firstPage && laterPage)` 保留。
- 反向（`check/reverse/reverse-entry.mjs`，镜像里改 `src` → 重建 `tools/harness-manifest/build.mjs` → 跑 `entry.test.mjs`）：E2 去掉内层+外层 per-page try/catch → **红 12/1**（「单页登记抛错不中断其余页面」）；E3 关行过滤失效 → **红 10/3**（含「关掉模块行：它的页面不被登记、块不被请求」）；E1 只去内层 catch → 仍绿 13/13（外层 catch 兜底，见 L5）；还原全绿 13/13。基线 13/13（`packages/dsh-harness/test` 另 8 条 kernel 测试，合计 30）。

### 6. 遗留（CT1 BLOCKED 的交接项）

- `contract-guard` 41 条不可变 0 失败；context-domains 的 4 条不可变里 2 条仍指旧包（`packages/dsh-context-domains/lib/http.js:15` / `lib/paths.js:13`），2 条页面 key 指旧 `client.js:1817/1829`，旧包还在所以绿；新模块源码里能匹配到同样字面量（`src/host/http/types.ts:15`、`src/host/paths.ts:19`），CT3 改 `source.file:line` 的落点与 BLOCKED 写的一致。
- 合入态基线：`git show d3530c3:tools/baseline/record.mjs` 含 `'mod-context-domains': 94` 与 `EXPECTED_TOTALS {tests: 1362}`，`verify-baseline.json` totals 1362，包列表 11 个（含 `mod-context-domains`、`mod-archify`）——与 lead 的说明一致（我没有在别人的工作树里重跑 `agent:verify`）。
- CT2 页面 key：`module.json` 的 `pages` 为空；`context-domains` / `context-domains-presets` 的不可变标识只在旧 `client.js`，新模块未提前占用；BLOCKED 已写明 CT2 必须保持这两个 key。
- **DSH 0.3 之外**：0.3 的 host `connection` 服务句柄没有 `requestRejection`（`grep` 全 `@deepseek-ai` 只在 upgrade-guide 文档命中），所以这条兼容在 0.3 是死代码；0.2 上则受 L3 的 apply 时序影响，且我**没有**真的起一个 DSH 0.2 跑（上游只有 0.3 的运行环境；`node_modules.old-0.2.2-rc.5` 只做了静态看行序）。若 M3/M4 还要跑 0.2：要么把 `connection` 加回 `inject`，要么改成每请求读 `ctx.get('connection')`。
- L6 的双装路由冲突要在迁移/发布时明确处理。

### 7. 地界与残留

- 旧包 `packages/dsh-context-domains/**` 在 `8637895..HEAD` **0 行改动**；CT1 改动路径全部落在任务书允许范围（`modules/context-domains/`、`docs/plan/worklog/ct1/`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`、`libs/dsh-api/{api-inventory.json,dsh-api.md}`、授权的 `entry.test.mjs`；加我的 `docs/plan/checks/ct1/`）。
- 源码单文件最大 `compaction.ts` 361 行（≤400）；模块测试 94 条、旧包 83 条、装配包 30 条全 0 失败 0 跳过。
- 端口：`ss -ltnp | grep -E ':1320[48]'` → 无监听；`pgrep -af` 我的模式 → 无残留进程；临时区在收尾时删除。

---

## 三、读脚本找假检查（逐条判断）

| 位置 | 判断 |
| --- | --- |
| 13 个搬来的测试 | 真行为测试（调函数/发请求/读落盘），与旧文件只差 import 路径，断言未放宽；无 skip/todo |
| 4 条模块契约测试 | 静态检查（manifest/装配产物/源码字面量/import 形状）——本身就只该是文本/文件检查；不冒充行为测试 |
| 7 条宿主冻结面测试 | 5 条真调 `registerHttp`/真写盘；行形状与 dataDir 2 条是常量/路径断言；无 `assert.ok(任何东西)` 式放行 |
| `isolated-dsh.mjs`（开发） | 真起 DSH（13204、隔离 home、拒绝非隔离）；`|| true` 只用于收尾 `ss` 诊断；断言是条件表达式计数，没有吞失败 |
| `reverse-verify.mjs`（开发） | 在真实工作树里改坏再还原；有 `try/finally` 还原；不复用于我的结论 |
| `check/run-check.sh`（我） | 每条要么 `test`/`grep -q` 精确比对，要么跑对应脚本；`grep … || true` 只出现在「找越界路径」的管道里（空结果合法），不吞断言失败；开头强制 `CHK_TMP` 以 `/chk-ct1` 结尾 |

---

## 四、给主会话的建议

1. 把 L1（`/health.version` 变成 harness 包版本 0.0.0）写进迁移说明；如果希望 `/health` 继续报「插件」版本，要在 `version.ts` 里显式指明读哪个包，别靠「向上找最近的 package.json」。
2. 发布前确保旧 `dsh-context-domains` 已从用户 profile / 仓库移除（CT3），否则同装会因同名 prefix 路由让 DSH webserver throw（L6）；迁移脚本/说明里写明这一点。
3. 若 M3/M4 还要支持 DSH 0.2：把 `connection` 放回 `inject`（或每请求读 `ctx.get('connection')`），否则 0.2 上可能整棵 `/context-domains/api` 变 401（L3）；不打算支持 0.2 就把 BLOCKED 里「0.2 兼容路径仍保留」的措辞改成「代码保留但未在 0.2 验证」。
4. 鉴权拒绝响应体（L2）如无外部依赖，可以维持现状；但若契约清单要管「响应形状」，在冻结表里注明「拒绝体不是 JSON 信封，旧空体 → 新文本」。
5. 入口测试可以再补一条「延迟槽登记」场景（`slots.inject` 的回调在循环外被调用时抛错），这样内层 try/catch 才有单层变异保护（L5）；当前它没有回归风险，只是覆盖不到。
6. CT2 搬页面时注意别把 `/catalog` 的缺字段补空串行为依赖成「字段永远存在」；CT3 改 `identifiers.json` 时按 BLOCKED 给的落点更新 `source.file:line`，并顺手确认 `README` 的「12 个端点」与新代码一致。
