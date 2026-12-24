# K5b 独立检查 · 通过（附 5 条非阻塞说明）

检查对象：集成分支 `refactor/harness` HEAD `9084971`（含 K5b `60be2b0` + 文档 `7cfcec3` 的合并 `4a7b757`）。
检查人：`k5b-check`（没写过被检查的代码）。工作根 `/home/xirizhi/work/tmp/2026-12-23/chk-k5b/`，干净克隆目录名 `dsh-plugins`，未提交、未 push、未打标签、未碰主工作区。
复跑：`bash /home/xirizhi/work/tmp/2026-12-23/chk-k5b/out/check/run-check.sh`（最后运行输出见 `out/check/run-check.out`）。

**总判断：通过。** 六模块自检、匿名脱敏诊断路由、`harness_diagnostics` 工具、本地 span 在真实隔离 DSH（源码 link 81/0、发布态 tarball 90/0）与 1295 条测试上都能复现；反向改坏 2 组都能红、还原都绿。下面的 5 条说明不改变“通过”，但其中第 1 条是 K5 任务书字面上的一处小缺口。

## 1. 匿名脱敏（`GET /api/harness/diagnostics`）

- 两种安装形态都实测 200、`auth: 'anonymous'`、不带令牌；link/tarball 的原始响应分别存 `evidence/iso-link/diagnostics-anon.json`、`evidence/iso-tb/diagnostics-anon.json`。
- 响应原文 2374 字节；顶层只有 `{ok, value}`；`value` = `ok / generatedAt / selfChecks / tracing / spans`；`moduleCount=8`；模块 id 顺序 `kernel, tracing, archify, context-domains, credentials, distribution, memory, shell`。
- 每模块键 `{id,name,ok,itemCount,hasError,items}`；每检查项键**只有** `name / ok`（全开时没有 `skipped`）。直接 grep 原文：`/home/`、`/home/xirizhi`、`DSH_HOME`、`node_modules`、`chk-k5b`、`iso/link`、`horon.db`、`.dsh`、`detail`、`absoluteFile`、`password/token/secret` 全部 **false**（`Error` 只命中 `lastErrorPresent` 这个键名，不是错误文本）。
- `tracing` 段只有计数 + `fileLabel=spans.jsonl` / `dirLabel=harness-spans`（basename）+ `globalProvider=ProxyTracerProvider`；`spans` 段只有 `bytes/lines/malformed/statusCodes/lastErrorPresent`，没有记录数组。
- 默认选项确实脱敏：`createDiagnosticsRoute({ selfChecks })` 不传 `itemNames` 时匿名摘要不带 `items`（`libs/kernel/test/harness-wiring.test.ts:125-129` 守着；`itemNames` 默认 `false` 在 `diagnostics.ts:294-304`）。根行显式 `itemNames: true`（`packages/dsh-harness/src/index.ts:90-94`），与实际响应一致。
- 测试守得住（独立反向）：把 `detail` 塞回 `toAnonymousSummary` 的 items → `node --test packages/dsh-harness/test/diagnostics.test.mjs` = **3 pass / 4 fail**（含两条匿名脱敏用例）→ 还原重建 **7/7 pass**（`evidence/redaction-reverse-*.log`）。
- 真实故障也能表达：隔离 DSH 里临时把 distribution `api-base` 改成失败 → 匿名响应仍 200，`value.ok=false`、`failureCount=1`、`distribution.api-base.ok=false`，且失败原因文本没有进匿名响应（`evidence/diagnostics-shell-off.json` 是同一轮最后状态，见第 3 条的关行探测）。

## 2. `harness_diagnostics` 工具

- 注册在装配入口 owner 侧：`packages/dsh-harness/src/index.ts:104-141`，`ctx.inject(['tools'], …)` → `tools.register(definition)`；参数只有 `spanTail`（integer，`minimum:0`），`additionalProperties:false`（`libs/kernel/src/diagnostics.ts:466-499`）。
- **真实宿主里确实触发**：临时给隔离 profile 里安装后的 `dsh-harness/lib/index.js` 加一行注册日志，重启隔离 DSH（13289）后 boot log 出现 `K5B-PROBE-TOOL-REGISTERED harness_diagnostics function`（`tools.register` 被调用且返回 disposer）；日志里没有工具注册 warning。补丁已还原（`evidence/installed-lib-index.js.bak`）。
- 返回内容由假 ctx 测试证明（`packages/dsh-harness/test/diagnostics.test.mjs`）：`execute({spanTail:5})` 返回 JSON 文本，`snapshot.tracing.absoluteFile` 是 span 文件绝对路径、`snapshot.spans.lines>=1`、每项有 `detail`；`snapshot` 是完整快照。
- 静态断言（check-isolated 只 grep 安装包 `lib/index.js` 里出现 `harness_diagnostics`）单独不足以证明注册；与上面的真实宿主日志 + 假 ctx 测试合起来才成立。**模型级调用没有 HTTP/CLI 触发面**，本机无法从外部调，这一点与开发自报一致。

## 3. 六模块自检

- 逐模块核对（全开隔离 DSH 的匿名响应 + 源码）：
  - `memory` 3：`bundled-source`（Horon 源码可解析）、`local-runtime`（uv venv / 配置 Python）、`local-db`（`<dataDir>/horon.db` 存在且 16 字节可读）；
  - `credentials` 3：`row`（`harness-credentials` ACTIVE，loader 优先、harness 注册表兜底）、`backend`（local/vaultwarden）、`backend-ready`（`backendError`/`unsupportedMethods`，原因经 `sanitizeReason` 去掉 URL / `password=…` 等）；
  - `context-domains` 2：`state-file`（临时探针写删 + `state.json` 可读/坏 JSON 判失败）、`catalog`（真实 `readSkillCatalog`）；
  - `archify` 2：`data-dir`（探针写删）、`project-ledger`（`readJsonFile`，不调用会改名备份的 `ProjectStore.load()`）；
  - `distribution` 2：`managed`（受管条目恰 1 条 = `dsh-harness`）、`api-base`（`new URL(apiBase).host`，只主机名，测试断言 detail 不含 `http(s)://`、查询串、token）；
  - `shell` 2：`root-row`（`harness-shell` ACTIVE）、`cockpit-pages`（模块清单 pages 总数 > 0）。
- 只读/可回滚：唯一写入是 context-domains 与 archify 的探针文件，`finally` 里删除。隔离 home 里 `context-domains/` 与 `dsh-archify-projects/` 只剩模块自己的目录，**没有探针残留**。所有自检都 `try/catch`（含异步），没有未捕获异常。
- 行未启用 → `skipped`（真隔离 DSH 实测）：check-isolated 的 shell-off 场景把 profile 的 `harness-shell` 改成 `disabled: true` 后，我重启隔离 DSH（13289）抓诊断：`status=200 moduleCount=8`，`shell` 只有 `module-row:skipped`，其余六模块（含 kernel/tracing）全是真自检且 ok，响应无泄漏（`evidence/probe-shell-off.log`、`evidence/diagnostics-shell-off.json`）。不是 ok、也不是失败。
- 反向：把 `shell` 的 `root-row` 改成 `failItem` → `node --test modules/shell/test/harness-self-check.test.mjs` = **4 pass / 4 fail** → 还原 **8/8 pass**（`evidence/reverse-shell-selfcheck-{red,green}.log`）。

## 4. 本地 span

- 落 `$DSH_HOME/harness-spans/spans.jsonl`；link 11 行 / tarball 12 行，调用后非空（`evidence/iso-link|iso-tb/harness-spans.jsonl`）。
- 路由覆盖（两种形态都齐）：`/api/harness/registry`、`/api/harness/diagnostics`、`/dsh-horon/_dsh/*`（6 条）、`/dsh-horon/api/*`（2 条）、`/context-domains/api/*`（1–2 条）。工具 span 由假 ctx 测试证明（`tool harness_diagnostics`，属性 `harness.tool.name/ok`）。
- 字段正确：`attributes` = `http.route` / `http.request.method` / `http.response.status_code` / `harness.module`；`source=kernel`；`status.code=1`（200）；`startTimeUnixNano` 纳秒字符串 + `durationMicros`；例如 registry span：GET / 200 / source kernel。
- 不记参数值：原始 span 原文 grep `spanTail`、`query`、`body`、`password`、`token`、`secret`、`/home/`、`DSH_HOME`、`node_modules` 全 false；工具参数 `spanTail=3` 在 `diagnostics.test.mjs` 里也断言不出现在任何属性里。
- 轮转/上限：`libs/kernel/src/span-file.ts` 的 `DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024`、`DEFAULT_MAX_ROTATED_FILES = 3`；运行态匿名响应回显 `maxFileBytes=4194304`、`maxRotatedFiles=3`。轮转行为由 kernel 既有 `test/span-file.test.ts` 覆盖（109 条全绿）。
- `check-no-global-tracer` 豁免只挡构建产物：`packages/dsh-harness/lib/`。实测 `lib/` 里放 `setGlobalTracerProvider` → guard 绿（构建产物里的 `registerGlobal` 确有，`lib/chunks/tracing-*.js`）；`src/` 里放同一违规 → guard **exit 1** 并精确报 `packages/dsh-harness/src/violation-probe.ts:2:1`；清掉后绿（`evidence/guard-src-violation.log`）。没有盖住源码。

## 5. 越界改动核对

- `packages/dsh-harness/tsconfig.json`：`types:["node"]` + `allowImportingTsExtensions:true`。继承的 `tsconfig.harness.json` 是 `noEmit:true`，后者合法；与 `modules/*/tsconfig.json` 同配置；`dsh-harness:typecheck` exit 0。属必要最小改动，但 `types:["node"]` 会把 node 全局类型带进同包浏览器入口的类型面（运行期仍由打包器把关）——记为说明，不算放宽门禁。
- `libs/kernel/scripts/check-no-global-tracer.mjs`：只新增 `packages/dsh-harness/lib/` 一条前缀；已用上面正反两测证明只挡构建产物。
- 5 个既有 M2 测试断言改动（逐条看过 diff）：
  - `packages/dsh-harness/test/kernel.test.mjs`：`routes.length 1→2` + 断言诊断路由 `auth:'anonymous'`，并把 `DSH_HOME` 钉到临时目录（防写用户 `~/.dsh`）——更严，不放宽；
  - `modules/context-domains/test/context-domains.host.test.mjs`：effects labels 多一条自检且顺序对，disposer 下标顺移——同步新行为；
  - `modules/credentials/test/credentials.facade.test.mjs`：`disposers.length 2→3` + 断言第三条 label——同步；
  - `modules/distribution/test/distribution.host.test.mjs`：`inject` 列表多 `['harness']`——同步；
  - `modules/shell/test/shell.host.test.mjs`：effects 1→2、inject 多 `['harness']`——同步。
  没有 skip/todo（`modules/memory/test/self-check.test.mjs` 只有一条 **root 身份下**的 `t.skip`，本机非 root，agent:verify 报 skipped=0），没有删测试、没有改阈值。
- `context-domains` 的 `apply` 保持“同步挂 effect、直接返回 `createRuntime` 的 Promise”（`modules/context-domains/src/host/index.ts:30-40`）；隔离 DSH 的 boot log 里没有 `Invalid effect` / `did not activate` / `has been registered`，注册表里 8 行全 `ACTIVE`（`evidence/iso-link/boot-all-on.log`、`registry-all-on.json`）。

## 6. `check-isolated`

- 源码 link（13288，iso/link）：**81 PASS / 0 FAIL**，端口自己释放；发布态 tarball（13290，iso/tb）：**90 PASS / 0 FAIL**。pack 254 文件 / 186 资产，与自报一致。
- 新增「2b. 诊断面」段是真断言（不是 grep 文本）：匿名 200 / 生成时间与计数 / 8 个模块 id / 六模块无 skipped / 每项只有 name+ok / 原文无隔离根·`/home/`·`DSH_HOME`·`node_modules`·堆栈 / 匿名 tracing·spans 段无 `absoluteFile` 与记录 / span 文件非空 / registry span 字段 / memory 与 context-domains 路由 span / 安装包里有 `harness_diagnostics`。我用它产出的 `diagnostics-anon.json` 与 `harness-spans.jsonl` 又独立 grep/解析了一遍，结论相同。
- 排序次键已从 `label` 改为 `key`（`compareKey`，`check-isolated.mjs:96-98`），与 `modules/shell/src/client/cockpit/pages.ts:67-69` 的 `comparePages`（order → key）同口径；`git diff dfe7316..60be2b0` 里该文件**只删了旧排序一行**，没有删任何断言。
- 首次跑 link 时 11 条红是缺 `horon-src`（H1 的发布生成物）；按检查说明先 `assemble-horon.mjs --repo …/iso-h1/horon-repo`（锁定 99ae275e）后复跑 81/0。这不是 K5b 的缺陷，但复跑必须先组装。

## 7. 全量门禁（本机独立复跑）

- 九包 verify（`--skip-nx-cache`，exit 0）：kernel **109** / dsh-harness **42** / ui **13** / mod-shell **93** / mod-context-domains **164** / mod-archify **248**（node 18 + vitest 230）/ mod-distribution **58** / mod-memory **410** / mod-credentials **158** = **1295**。
- `agent:verify`：**OK**，7/7 道门禁，9 个包 1295 tests / fail=0 / skipped=0；`tools/baseline/verify-baseline.json` 记录的每包数字与实跑逐一相等（集成分支 HEAD 已由 lead 录到 1295，K5b 自报“基线待重录”已不再成立）。
- `contract-guard:verify`：不可变 **41 条（失败 0 条）**，允许变更 11，随 M4 搬走 8 → **PASS**。
- `dsh-harness:manifest:check` ok；`dsh-api:inventory:check` ok；`dsh-harness:build` ok；`workspace-tools:boundaries`（eslint **0 error / 11 既有 warning**）、`deps`、`selftest`（5/5）、`dsh-compat` 全 exit 0；`tools:test`、`agent:test` exit 0。
- 设计三件：`lint:design` exit 0；baseline「0 条 → 0 条，无变化」；tokens「66/66 达标」。
- 整仓 `pnpm run verify`（克隆目录名是 `dsh-plugins`，所以 `devtools:verify` 的目录名断言正常通过）：**全绿**（44 个任务成功）。开发自报的 `dsh-mobile-plugin` 计时 flake 在我这里是另两个文件先挂（`lan-proxy-ipv6` / `mirror-push-recovery` / `mirror-tick-budget`），单跑 + 第二次整仓跑都绿/全绿；`git diff` 证实 K5b 没改 mobile/apps/tailcat-host。

## 8. 残留

最后一遍脚本输出：13288 / 13289 / 13290 / 13291 全部“已释放”，无 13288–13291 的 DSH 进程，`iso/`（link、tb、runner-home）已清，克隆 `git status --porcelain` = 0，HEAD 未变、HEAD 无标签、HEAD 之后没有新提交。用户 `~/.dsh/harness-spans` 不存在（没有写用户 DSH）。工作区 `/home/xirizhi/Projects/dsh-plugins` 全程未写。

## 9. 非阻塞说明（给主会话）

1. **版本号**：K5 任务书「做什么 1」写匿名摘要给“生成时间、版本”，实际响应没有 `version` 字段（README 与检查任务书都没要求）。对脱敏无影响；若要严格对齐任务书，可在匿名摘要加包版本（常量）或在任务书里删掉“版本”。
2. **shell `cockpit-pages` 是主机侧代理指标**：数的是模块清单里的 `pages` 总数，不是浏览器端实际注册的页面数（host 侧看不到 client 注册表）。作为“驾驶舱会不会为空”的检查成立，但不要当成运行时注册数。
3. **context-domains / archify 自检会 `mkdir -p` 自己的数据目录**（0700），属模块本来就会创建的目录；探针文件都删了。若要求“自检绝对零副作用”，需要改成“目录不存在就 skipped”。
4. **匿名路由的 500 catch 会把 `messageOf(error)` 原样返回**（`diagnostics.ts:400-402`）。`collectDiagnostics` 设计成 fail-soft，正常路径走不到；但这是唯一可能把异常文本带进匿名口的地方，建议后续加一条“错误路径也不含路径/异常原文”的测试。
5. **工具没有模型级/HTTP 触发面**，本机只能证明“真实宿主里注册被调用”（我加的临时日志）+ “假 ctx 里 execute 返回正确”。这与开发自报一致，不是缺陷，但别把 check-isolated 的静态 grep 当成“工具可用”的充分证据。

## 10. 复跑

```bash
bash /home/xirizhi/work/tmp/2026-12-23/chk-k5b/out/check/run-check.sh
```

脚本从克隆/依赖/组装 Horon 开始，依次跑九包 verify、其余门禁、agent:verify、check-isolated link+tarball、匿名 grep、真实宿主工具注册探测、关行 skipped 探测、span 解析、两组反向红绿、guard 豁免正反测、整仓 verify（只容忍未改包的 mobile 计时 flake，并单跑该文件确认）、残留检查；最后删 iso 并核对端口/进程/git。证据在 `out/check/evidence/`。
