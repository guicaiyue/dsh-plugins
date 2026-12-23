# CR1 检查报告（凭证 · 宿主：旧 `dsh-credentials-vaultwarden` 宿主搬进 `modules/credentials`，V6 门面）

**总判断：要加限定条件。** 交付主体站得住：旧宿主逻辑 1:1 搬到 `modules/credentials/src/host/lib/**`（旧 99 条测试逐条同名同体迁入，124 条 0 失败 0 跳过 0 todo；旧包仍 110/110）；V6 门面在真 DSH 0.3.0-rc.1 上按设计工作 —— 常开行 `harness-credentials` 占住 `credentials` 服务名，`backend` 是 `.volatile()`（用户层补丁改配置不重启行：fiber 全程 2、generation 1→2→3），9 个接口方法逐个转发，内置 local 后端挂在 `ctx.isolate('credentials')` 子 fiber，写请求与后端切换共用一条串行队列，失败保留旧后端并把原因写进 `backendError`，切后端换 record 空间（vaultwarden 写的 ref 切回 local 读不到）；旧实现 ↔ 新实现 105 项行为对拍 0 差异；我另做的 7 组反向验证全部红→绿；隔离 DSH（13225，只装 `dsh-harness`）里 local→vaultwarden（mock）→local→坏配置、冷启动缺配置、浏览器控制台 0 error 都实测过；旧包一行未改、工作树干净。

**但有 8 条限定/缺陷必须交接**（按重要度，详见 §一）：
1. **默认装配不自洽**：只装 `dsh-harness`、没有用户层补丁时，内置 `credentials` 行**没有**被模块补丁停用，门面行与它抢同一个服务名 —— 每次启动日志打 `Error: service "credentials" has been registered at <harness-credentials>` + `dsh: warning: 1 entry did not activate`（内置行 fiber=3）；门面本身照常工作（web 就绪、9 方法、读种子值、控制台 0 error），所以是「带错但不致命」。`check-isolated.mjs` 只看 `dsh-harness/*` 行与 activeModules，**不看启动日志**，这道门禁抓不到。
2. **门面自检读的是错的 DSH 声明版本**：`credentials.self-check.test.mjs` 解析到仓内 `@deepseek-ai/dsh-credentials@0.1.1-rc.2`（`dsh-mobile-plugin` 依赖被 hoist 到根 `node_modules`），而 DSH 运行时是 `0.3.0-rc.1`。两版今天恰好都是 9 个抽象方法，所以测试绿；但「DSH 加第 10 个方法会红」这个保证在读错版本时不成立。
3. **`check-isolated` 不检查启动日志**（与 1 同源）：默认装配的这条 cordis 报错是绿的。
4. **契约守卫里 4 行 credentials 标识的 `source` 仍指旧包**（`BLOCKED.md` 没列）：CR2 删旧包前必须改到 `modules/credentials/src/host/lib/{http,config}.ts`（新文件里的字面量/表达式与 match 正则仍匹配，我核过）。
5. **「单文件 ≤ 400 行」没做到**：`session.ts` 423 行、`provider.ts` 545 行；`PROGRESS.md:21` 写 `session.ts(388)`、`:24` 写「单文件都 ≤ 400 行」，与实际不符；`provider.ts` 未拆。
6. **`@deepseek-ai/dsh-credentials-local` 运行时解析依赖 DSH 的 flat 安装布局**：当前机器可用（`dsh-base` 声明它、被 hoist 到 `upstream/dsh/node_modules` 顶层），但 `@deepseek-ai/dsh` 自身不声明它；换 pnpm 严格/嵌套布局、或 `argv[1]` 不是 DSH bin 时会解析失败 → local 后端建不起来 → 冷启动 `CREDENTIALS_NO_BACKEND`。
7. **「默认关」在现有清单模型里不可表达**，且与「停用内置行」互相牵扯（CR2 必须先定口径）。
8. **`modules/credentials/AGENTS.md` 的对外标识表是生成器骨架**（`AGENTS.md:31-33` 写 `页面 key harness-credentials`、`/api/harness/credentials/info`、`$DSH_HOME/dsh-harness/modules/credentials/`，CR1 都没有：`pages: []`、无 `INFO_PATH`、vaultwarden 数据实际在 `$DSH_HOME/state/credentials-vaultwarden/`）；`README.md:40`「local 与 vaultwarden 不共享记录空间」在 local→vaultwarden 方向被 legacy 导入桥接一次（`BLOCKED.md §6` 自己也写了）。

本报告所有数字来自我自己的运行。检查对象：`/home/xirizhi/work/worktrees/dsh-plugins/cr1`（分支 `wp/cr1`，HEAD `7d72408`，提交 `e652ba4`/`7033be6`/`7d72408`）；DSH `0.3.0-rc.1`；端口 **13225**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/chk-cr1/`。我没有写过被检查的代码；我的提交只含 `docs/plan/checks/cr1/**`。

复跑：`bash docs/plan/checks/cr1/check/run-check.sh`（最后一次 **0 失败 / 8 GAP**，exit 0；完整输出 `check/evidence/last-run.txt`，原始输出 `check/evidence/*`）。脚本从零重建一份 `dsh-harness` 到临时副本再跑 DSH，**不改开发工作树一个字节**；结束前杀自己起的进程、删临时目录（`KEEP=1` 可保留）。

---

## 一、限定条件与缺陷

| # | 限定条件 | 证据（我跑出来的） |
| --- | --- | --- |
| L1 | **默认装配不自洽：内置 `credentials` 行没被停用，启动日志报服务冲突。** `modules/credentials/module.json` 的 `hostRows` 只能 insert 行；生成的 `packages/dsh-harness/cordis.patch.yml` 只有 `- insert:` 的 8 行，没有 `- id: credentials / disabled: true`。隔离 DSH 只装 `dsh-harness`（无用户层补丁）实测：`--dump-config` 同时有内置 `credentials` 行与 `harness-credentials` 行，内置行 `disabled: false`；启动后内置行 `fiber: 3`（未激活），日志 `credentials (@deepseek-ai/dsh-credentials-local): Error: service "credentials" has been registered at <harness-credentials>` 与 `dsh: warning: 1 entry did not activate`。门面本身不受影响（`harness-credentials` fiber=2，服务 9 方法，读到 `.credentials.yaml` 种子值，浏览器 0 console error），web 仍就绪。这是开发 `BLOCKED.md §1` 已知的事，但**没有任何门禁会红**（见 L3），CR2 删旧包后它会成为默认装配的常态。 | `check/evidence/dsh-probe.out:11-19`（4 条 GAP）；`check/evidence/dump-default.txt`；`check/evidence/boot-default.log.txt` |
| L2 | **自检读的不是 DSH 运行时那份 `@deepseek-ai/dsh-credentials`。** `modules/credentials/test/credentials.self-check.test.mjs:22-34` 用 `createRequire(import.meta.url)` 解析 `@deepseek-ai/dsh-credentials/package.json`；仓内 hoist 到根的是 **0.1.1-rc.2**（来自 `dsh-mobile-plugin` 的依赖链，`pnpm-lock.yaml:1660`），DSH 安装里是 **0.3.0-rc.1**；`libs/dsh-api` 自己那份 0.3.0-rc.1 在 `libs/dsh-api/node_modules` 下，测试没解析到它。两版抽象方法清单都是同样 9 个，所以今天绿；DSH 升级加方法时，这个测试比对的是旧版声明，不会红。 | `check/evidence/last-run.txt:10`；`node -e` 解析结果见 §二.5 |
| L3 | **`check-isolated.mjs` 不检查启动日志。** 合入后的 `tools/harness-manifest/check-isolated.mjs` 里 `did not activate` 出现 **0 次**；它只断言 `EXPECTED_ROWS` 里 `dsh-harness/*` 行 present/ACTIVE、`activeModules`、页面与匿名路由。默认装配的 `credentials` 服务冲突不在这些断言里，所以它会是绿的（我的默认装配实测里 web 就绪、门面也正常）。 | `grep -c 'did not activate' tools/harness-manifest/check-isolated.mjs` → 0（合入后的 lead 工作树同样 0）；`check/evidence/last-run.txt:15` |
| L4 | **CR2 删旧包前要先改 contract-guard 的 4 行 `source`。** `tools/contract-guard/identifiers.json:95`（`route.credentials-vaultwarden.prefix` → `packages/dsh-credentials-vaultwarden/lib/http.js`）、`:173`/`:186`（`data.credentials-vaultwarden.state-dir` / `legacy-yaml` → `.../lib/config.js`），以及 `:192` 的 verification 文本。CR1 地界不许动 `tools/**`，但 `BLOCKED.md` 的 5 条里没有这条；删包后这 3 条会报「声明源码文件不存在」。新位置 `modules/credentials/src/host/lib/{http,config}.ts` 的字面量与 match 正则经我核对仍匹配（`STATE_PATH`、`path.join(home ?? defaultDshHome(), 'state', 'credentials-vaultwarden')`、`path.join(home ?? defaultDshHome(), '.credentials.yaml')`）。 | `check/evidence/last-run.txt:17`；`grep -n 'credentials-vaultwarden/lib' tools/contract-guard/identifiers.json` → 95/173/186/192 |
| L5 | **宿主单文件超过任务书的 400 行。** `session.ts` 423 行、`provider.ts` 545 行（`wc -l`）；任务书 CR1「单文件 ≤ 400 行；拆 `session.js` 1254 行为多文件」。`PROGRESS.md:21` 的 `session.ts(388)` 与 `:24`「单文件都 ≤ 400 行」、`RESULT.md:108`「session.js 拆 7 个 ≤400 行的文件」都不准确；`provider.ts`（旧包 545 行）原样搬过来没拆。 | `wc -l modules/credentials/src/host/lib/{session,provider}.ts`；`check/evidence/last-run.txt:13` |
| L6 | **`dsh-credentials-local` 的运行时解析依赖 DSH 安装布局。** `src/host/dsh-modules.ts:20-42` 的候选根顺序是 `process.argv[1]` → `DSH_MODULE_ROOT` → `DSH_ENTRY` → `process.execPath`，然后用 `createRequire(root).resolve(pkg)`。当前机器上 `process.argv[1]` 是 `/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js`，解析成功；但 `@deepseek-ai/dsh` 的 `package.json` 并不声明 `@deepseek-ai/dsh-credentials-local`（它由 `@deepseek-ai/dsh-base` 声明，恰好被 hoist 到 DSH 安装根 `node_modules`）。若 DSH 改用 pnpm 严格/嵌套布局、或启动器把 `argv[1]` 换成包装脚本/单文件产物，解析就落到 `import(name)`（从插件自己的作用域，通常解析不到），local 后端建不起来 → 门面冷启动 `CREDENTIALS_NO_BACKEND`，凭证全断。V6 要求「local 用内置 provider」，这是该方案最脆的一环。 | `src/host/dsh-modules.ts:20-42`；`node -e "createRequire(<dsh bin>).resolve('@deepseek-ai/dsh-credentials-local')"` → `/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-credentials-local/lib/index.js`；`upstream/dsh/node_modules/@deepseek-ai/dsh/package.json` 的 dependencies 不含它 |
| L7 | **「默认关」不可表达，且与「停用内置行」冲突。** `tools/harness-manifest/module.schema.json` 的 `hostRows` 只有 `subpath/id/entry/config`，没有 `enabled/default` 一类字段；`module.json` 也没有。M2-RULES 与 CR1 都说「凭证模块默认关（CR2）」，但门面方案要求这一行常开并占住 `credentials` 服务名，同时还要停用内置 `credentials` 行；如果 CR2 把模块默认关（行不生效），内置 `credentials` 行就必须**保持启用**，这与 `BLOCKED.md §1` 建议的「让 patch 自动带上 `disabled: true`」直接矛盾。`README.md:76` 只写「CR2 剩余：…默认关」，没定义它是什么；`backend` 默认 `local`（`index.ts:29`）与「默认关」的语义也要一起定。 | `module.schema.json`；`modules/credentials/module.json`；`README.md:76`；`docs/plan/worklog/cr1/BLOCKED.md:6-19` |
| L8 | **模块文档有与实现不符的冻结值 / 过度声明。** `modules/credentials/AGENTS.md:31-33`（生成器骨架）写 `页面 key harness-credentials`、`匿名信息路由 /api/harness/credentials/info`（`INFO_PATH`）、`数据目录 $DSH_HOME/dsh-harness/modules/credentials/`（`resolveModuleDataDir('credentials')`）；CR1 实际 `pages: []`、模块源码里 `INFO_PATH`/`resolveModuleDataDir` 0 命中、vaultwarden 数据落 `$DSH_HOME/state/credentials-vaultwarden/`（`config.ts:101-104`）。`README.md:40`「`local` 与 `vaultwarden` 不共享记录空间」在 local→vaultwarden 方向不成立（legacy 导入会把 `.credentials.yaml` 的 refs 导一次；`BLOCKED.md §6` 自己写了）。`PROGRESS/RESULT` 的 388 行见 L5。 | `grep -rn 'INFO_PATH\|resolveModuleDataDir' modules/credentials/src` → 0；`modules/credentials/module.json` 的 `pages: []`；`README.md:40` |

---

## 二、按任务书「重点探测」逐条

### 1. V6 门面逐条核（源码 + 实测）

| 要求 | 结论 | 证据 |
| --- | --- | --- |
| 常开行占 `credentials` 服务名 | 成立：`index.ts:61-70` `ctx.effect(() => ctx.provide('credentials', facade.service))`；真 DSH 里 `ctx.inject(['credentials'])` 拿到的服务有 `harnessStatus`（=`isFacade:true`）且 9 方法齐全。 | `dsh-probe.out` 的 `PASS credentials 服务由门面提供（9 方法、backend=local、generation=1）` |
| `backend` `.volatile()` 真生效 | 成立：`Config` 四字段都 `.volatile()`（`index.ts:38-43`；单测断言 `meta.volatile`）；真 DSH 里写用户层补丁切后端，门面行 **fiber 全程 2**、`generation` 1→2→3，说明 Loader 没重启这一行，是收到 `loader/volatile-update` 后原地重建后端。 | `PASS 切后端后门面行不重启（fiber 仍 2、未停用）`；`PASS 切到 vaultwarden：…generation=2`；`PASS 切回 local（generation=3）` |
| 内置 local 后端挂 `ctx.isolate('credentials')` | 成立：`backends.ts:55` `deps.ctx.isolate('credentials')`，子 fiber 里起 `LocalCredentialProvider`，实例用 `iso.get('credentials', false)` 取回；真 DSH 里 root ctx 没有 `credentials`（被门面占）；坏掉后单测红。 | `backends.ts:55-75`；反向验证「本地后端不挂 isolate」→ `credentials.backends.test.mjs exit=1 fail=1`，还原 exit=0 |
| 9 个接口方法逐个真转发 | 成立：`types.ts:9-19` 清单 + `facade.ts:232-240` 按清单建转发；真 DSH 里 9 个方法都在，读写/列记录/改记录/删记录都走通（vaultwarden 后端 `set`/`resolve` 与单测的 9 方法逐项转发）。DSH 0.3.0-rc.1 的 `CredentialProvider` 除这 9 个抽象方法外只有 `protected notifyUpdated/ notifyRecordUpdated` 与 private `fanOut`，门面以 public 方法补了通知，**没有第 10 个 public 接口方法**。漏一个的后果：单测里 `listRecords` 不转发 → 测试 `fail=2`（`exit=1`）；生产里消费者拿到 `undefined` 调用即 TypeError（`unsupportedMethods` 只检查后端实现、不检查门面转发表，门面表由测试守）。 | `facade.ts:232-240`；反向验证「漏转发 listRecords」红→绿；DSH 类型声明 `@deepseek-ai/dsh-credentials/lib/types/index.d.ts` |
| `await` 后端初始化 | 成立：`index.ts:81` `await facade.ready()`；把 `await` 改成 `void` → `credentials.facade.test.mjs exit=1 fail=1`（单测在 `apply` 返回后立刻读 `backendError`），还原绿。服务在 `apply` 里先 provide 再 `await`，所以初始化失败时行仍 ACTIVE、服务仍在（冷启动实测 `backend=null` + `CREDENTIALS_NO_BACKEND`）。 | 反向验证「apply 不 await 后端初始化」；`index.ts:61-81` |
| 写请求串行化并排空 | 成立：`facade.ts:121-126` 一条 `queue`，写方法与 `activate`（切换）共用；反向验证把写方法改成不走队列 → `fail=2`，还原绿；单测「切换后端排在在途写之后：旧后端在写完成后才被 dispose」通过。 | `facade.ts:120-126,162-209,232-239`；反向验证 |
| 切后端整体换 record 空间 | 成立（方向性）：vaultwarden 写的 `CHK_VAULT_KEY` 切回 local 后 `resolve` 为 `null`；local 的种子值切回后仍在。反方向 local→vaultwarden 被旧包 legacy 导入桥接一次（旧语义，`BLOCKED.md §6`），不是共享空间而是「导入源」。 | `PASS 切回 local：vaultwarden 写的 ref 读不到（换 record 空间）`；`PASS 切回 local：local 种子值读得到` |
| 第 10 个方法自检 | 机制在（`self-check.ts:20-27` 读 DSH 类型声明里的 `abstract` 方法，`credentials.self-check.test.mjs:22-34` 比对 9 个；把正则改失效 → 测试 `fail=2`，还原绿），**但取源版本不对**（L2）。 | 反向验证「自检正则失效」；`last-run.txt:10` |

### 2. 旧行为等价（旧 `index.js`/`lib/*.js` ↔ 新 `src/host/**`）

- **对拍**：我另写 `check/diff-equiv.mjs`，同一组输入分别喂旧实现与新实现，**105 项全部一致**（0 不一致）。覆盖：`normalizeConfig`（9 组含坏配置/缺字段/空 password）、`normalizeServerUrl`（7）、`deriveDeviceIdentifier`、常量表、`maskCredential`（7）、`resolveEnvFallback`（6）、记录校验（`assert*`/`is*`/`normalize*` 的错误码与文案 19 项）、`ERROR_CODES` 全表、`safeErrorView`/`isTransientError`/`asVaultwardenError`、`parseLegacyDocument`（5）、编解码跨实现（旧加密→新解密、新加密→旧解密、folder roundtrip）；**provider 真 mock vault 行为**：`resolve`(env/stored/unset)、`describe`、`readRecord`/`describeRecord`/`listRecords` 空与有值、`set`/`unset`/`modifyRecord`(grant/api-key)/`deleteRecord`、非法名/空值/坏 kind 的错误码、`status`（归一化端口与时间戳后）、事件序列；**未配置（坏配置）**：`resolve` 走 env、`set/unset/modifyRecord/deleteRecord` 全部 `VAULTWARDEN_UNCONFIGURED`、`status`；**legacy 数据读取**：`resolve`/`record`/`listRecords`/`status`。
- **旧 99 条逐条对得上**：14 个测试文件 99 条，旧/新 `test(...)` 标题逐字相同；测试体 diff 后只差 import 路径（`../lib/x.js` → `../src/host/lib/x.ts`），`helpers.mjs`/`mock-vault.mjs`/`concurrent-writer.mjs` 与旧包逐字节相同（只差 import 路径）。断言没有放宽。
- **旧 110 里没搬的 11 条**：`ui-selfcheck.test.mjs` 10 条测的是 `client/client.js`（页面/稳定 key 集/明文只进内存），CR1 按任务书不搬 client → CR2 搬页面时一起搬，合理；`pack.test.mjs` 1 条测旧 npm 包产物（`npm pack --dry-run` 文件清单/peerDeps/exports），随旧包删除没有对应物，合理。数字对：110 = 99 + 10 + 1。

### 3. 测试真假

- 124 条：`tests 124 / pass 124 / fail 0 / skipped 0 / todo 0`（我自己跑 `node --test modules/credentials/test`）；grep `skip|todo|.only` 只命中测试标题里的普通单词（「readOnly skips …」），没有跳过/只跑。
- 新增 25 条是真行为：`credentials.facade.test.mjs` 12 条（9 方法转发、volatile 元数据、切换/失败保留旧后端、配置字段触发重建、写串行化、切换排在在途写之后、dispose 排空、缺方法点名、notifier 语义、`apply` 接线）；`credentials.backends.test.mjs` 6 条（后端分派、Vaultwarden 配置校验、设了 `ctx.isolate` 子 fiber 的实例/卸载/两个实例并存、模块缺导出、`dsh-modules` 解析缓存、默认模块名）；`credentials.self-check.test.mjs` 5 条；`credentials.module.test.mjs` 2 条（清单 ↔ 产物）。
- **我自己的反向验证**（`check/reverse.mjs`，在 `chk-cr1/mut` 副本里改幸福，**不复用开发的 5 组**；7 组全部红→绿）：
  1. 漏转发 `listRecords` → facade `exit=1 fail=2`；
  2. `password` 不是 `.volatile()` → `fail=1`；
  3. 写方法不走串行队列（`CREDENTIAL_WRITE_METHODS` 分支恒 false）→ `fail=2`；
  4. 本地后端不挂 `ctx.isolate('credentials')` → backends `fail=1`；
  5. 自检的 `abstract` 正则失效 → self-check `fail=2`；
  6. `apply` 不 `await facade.ready()` → facade `fail=1`；
  7. 本地后端不 `await fiber` → backends `fail=1`。
  每次还原后都绿；副本整包 124 条绿；`git status -- modules packages libs tools` 空（开发源码零残留）。
- 旧包自己的 110 条**一条没删、没 skip、没放宽**（`node --test` 110/110）。

### 4. 真 DSH 实测（我的隔离环境：端口 13225、`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-cr1/iso/home`、`HOME=…/iso/user-home`）

观察者包 `check/probe`（我自己写的 `cr1-chk-probe`，只走 `ctx.inject(['credentials'])` 公开路径与 `ctx.get('loader')`），profile 只装 `dsh-harness`（从当前源码在临时副本现构建）+ 观察者，**不装旧凭证包**。全程 0 fail / 35 PASS / 4 GAP（GAP 即 L1）：

- **默认装配（无用户层补丁）**：`--dump-config` 同时有内置 `credentials` 与 `harness-credentials` 行；DSH web 就绪（打印带 token 地址）；`credentials` 服务由门面提供（9 方法，`backend=local`，generation 1），读到种子值；浏览器控制台 **0 error**；**但**内置行 `disabled:false / fiber:3`，启动日志 `Error: service "credentials" has been registered at <harness-credentials>` + `dsh: warning: 1 entry did not activate`（4 条 GAP）。
- **用户层补丁停用内置 `credentials` 行后**：loader 里 `credentials` 行 `disabled:true`、`harness-credentials` 行 `fiber:2`；local 读种子 `chk-seed-secret`；set→resolve→unset 走通；切 vaultwarden（mock，HTTPS 自签）`generation=2`、写/读 `chk-vault-secret` 走通；切回 local `generation=3`、种子值回得来、vaultwarden 写的 ref 读不到；坏配置（vaultwarden 缺 password）不换指针：保留 local + `backendError` 写明缺什么、仍读得到值；事件扇出（ref 4 / record 2）；**门面行 fiber 全程 2**；日志无 `did not activate`；浏览器控制台 **0 error**。
- **冷启动 `backend=vaultwarden` 缺配置**：门面仍提供 9 方法服务、`backend=null`、`backendError` 可读、`resolve` 得 `CREDENTIALS_NO_BACKEND`（不静默回退到 env）；门面行 ACTIVE、内置行停用；**web 不进就绪**（与 `BLOCKED.md §5`、V6 限定条件 2 一致；不是 CR1 引入的退化）。
- **数据与隔离**：状态落在隔离 home（`.credentials.yaml`、`state/credentials-vaultwarden/`）；没有设过 `~/.dsh`（脚本开头无条件 export + 子进程复核 `REFUSE`）；真实 `~/.horon` 的 mtime 仍是 `2026-12-19 13:14`（本次没读它）；收尾端口 13225 空闲、无本次残留 DSH 进程。

### 5. `@deepseek-ai/dsh-credentials-local` 运行时解析 + `backend` 默认值/「默认关」

- **结论**：本机可用，但**依赖 DSH 的 flat 安装布局**（见 L6）。`@deepseek-ai/dsh` 自己并不声明它，是 `dsh-base` 声明后被 hoist 到 DSH 安装根；`dsh-modules.ts` 从 `process.argv[1]`（DSH bin）解析。建议至少把 `@deepseek-ai/dsh-base`（或 DSH 安装根）加入候选根，并在全部失败时打一条可操作的 warn/日志（现在只有 `CREDENTIALS_NO_BACKEND` 的通用错误）；更稳的做法是让主会话在根 devDeps 固定 `@deepseek-ai/dsh-credentials-local@0.3.0-rc.1` 走静态 import（`BLOCKED.md §4` 已提），但打包会带进 DSH 内部实例，需要主会话定。
- **`backend` 默认值**：`DEFAULT_BACKEND='local'`（`index.ts:29`），与停用内置行之前的行为一致；README 写 `local`（默认）。口径本身清楚。
- **「默认关」**：不清（L7）。`module.schema.json` 没法表达，README 只写「CR2 剩余：默认关」；且与「门面行常开 + 停用内置行」互相牵扯 —— CR2 必须先把「默认关」定义成可验收的一件事（行禁用不插入？backend 默认值？patch 是否 conditionally 停用内置行？），否则 CR2 会卡在这里。

### 6. 整合风险

- **`harness-credentials` 与旧包 `credentials-vaultwarden` 抢服务名**：主会话 K13 用用户层补丁关 `harness-credentials`（`packages/dsh-harness/tests/pages/start-dsh.mjs`），主会话报 K13 13 passed（我没有重跑 K13，13214 是主会话的端口）；CR1 的模块与旧包同装会两边都提供 `credentials`（与 CT2 记录的同前缀路由同类风险），K13 当前靠用户层补丁避开了。
- **默认装配（只装 `dsh-harness`）不自洽**：L1/L3 —— 内置行未被模块 patch 关掉、启动有 cordis 报错，且 `check-isolated` 抓不到。**这是 CR2 之前最需要主会话决定的一条**。
- **`check-isolated.mjs` 对行/服务的期望**：合入后的版本用 `EXPECTED_ROWS` 从清单推导：根行 + 7 个模块行 = **8 行**（`modules` 6 个：archify / context-domains / credentials / distribution / memory / shell，其中 shell 两行）并断言全部 present/ACTIVE；它不包含内置 `credentials` 行，也不看启动日志，所以默认装配下 L1 的报错仍能通过；`pages: []` 的 credentials 不贡献页面。在只装 `dsh-harness` 时这些期望**仍成立**（我的默认装配实测 web 就绪、门面行 ACTIVE），只是带一条启动错；`check-isolated` 不会因此变红。
- **测试工具链与契约守卫**：`@deepseek-ai/cordis`/`@deepseek-ai/dsh-credentials`/schemastery 在仓内可解析（`libs/dsh-api` 声明了 0.3.0-rc.1、`dsh-mobile-plugin` 带来 0.1.1-rc.2；`pnpm-workspace.yaml` 是 `nodeLinker: hoisted`），CR1 测试全绿；但 L2 说明自检测的是 0.1.1-rc.2。`contract-guard` 41 条 immut 仍过（旧包文件还在），但 4 行 `source` 要在 CR2 前搬（L4）。
- **打包**：`credentials.js` 404 KB，含 bundled 的 `@deepseek-ai/schemastery` 与 `@deepseek-ai/dsh-launch-environment`。`schemastery` 用 `Symbol.for("schemastery")`（跨实例兼容，真 DSH 里 `Config` 生效/volatile 更新正常）；`launchEnvironmentOf(ctx)` 用 `ctx.get("launchEnvironment")`（字符串键，跨实例兼容）。没有发现「两份实例」问题。

### 7. 地界与残留

- 旧包 `packages/dsh-credentials-vaultwarden/**`：`git diff 26fa3d9..HEAD -- packages/dsh-credentials-vaultwarden` **空**；旧包测试 110/110。
- 只动地界内：`modules/credentials/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`、`docs/plan/worklog/cr1/**`；`git status --porcelain` 我的提交前只有 `?? docs/plan/checks/cr1/`。
- 检查过程没有改开发文件一个字节：反向验证全在 `chk-cr1/mut` 副本；DSH 构建在 `chk-cr1/buildroot` 副本。
- 端口 13225 已释放；没有本次残留 DSH 进程；临时目录 `chk-cr1` 已删（证据抄到 `check/evidence/`）。

---

## 三、已核过、不算问题的点

- 旧 99 条测试逐条同名同体、强断言；新增 25 条是真行为（不是只测常量/存在性）；124 条 0 skip/todo/only。
- 旧 110 里 11 条（ui-selfcheck 10 + pack 1）的归属成立。
- 门面 9 方法、`.volatile()`、`ctx.isolate`、写串行化、失败保留旧后端、`CREDENTIALS_NO_BACKEND`、事件扇出（含 `INVARIANT` 重抛语义，单测）都在；真 DSH 里都验证过。
- `dsh-launch-environment` / `schemastery` 被打进产物但跨实例兼容（字符串键 / `Symbol.for`），实际 DSH 里工作正常。
- `module.json` 的 `pages: []` 与模板测试「pages 是数组」是刻意的（CR1 只有宿主），已在 `BLOCKED.md §3` 记录。
- 主会话已确认的 124/110/30/13/41 等数字与我抽验一致（我另跑：mod 124、旧包 110、`tsc` exit 0、harness build exit 0）。

---

## 四、给主会话的建议（每条一句）

1. **先解决「默认装配不自洽」**：给模块清单加「停用内置行」能力（或让用户层/装配层无条件停用内置 `credentials` 行），否则只装 `dsh-harness` 时每次启动都有一条 cordis 报错 + `did not activate`（门面虽能用）；在 `check-isolated` 里加一条「启动日志无 `did not activate` / 无 `has been registered`」的断言，让这类问题会红。
2. **修自检测源码**：`credentials.self-check.test.mjs` 改从 DSH 安装位置解析 `@deepseek-ai/dsh-credentials`（或从 `libs/dsh-api` 的 0.3.0-rc.1），并断言解析到的版本 = DSH 运行时版本 —— 否则「DSH 加第 10 个方法会红」是空保证。
3. **CR2 删旧包前搬 4 行 contract-guard `source`**（`identifiers.json:95/173/186/192` → `modules/credentials/src/host/lib/{http,config}.ts`），并把这条写进 CR2 任务书（CR1 的 BLOCKED 没列）。
4. **把「默认关」定义成可验收的东西**（行是否插入/patch 是否停用内置行/`backend` 默认值），并解决它与「门面常开 + 停用内置行」的冲突；现在 `module.schema.json` 没有表达它的字段。
5. **给 `dsh-modules.ts` 加解析根/失败日志**（至少 `@deepseek-ai/dsh-base` 与 DSH 安装根），或在根 devDeps 固定 `@deepseek-ai/dsh-credentials-local@0.3.0-rc.1` 走静态 import —— 别让 local 后端只在 flat 安装下成立。
6. **把 `session.ts`、`provider.ts` 拆到 ≤ 400 行**，或改任务书口径并更正 `PROGRESS.md:21/24`、`RESULT.md:108` 的 388/「都 ≤ 400」。
7. **更新 `modules/credentials/AGENTS.md` 的对外标识表**（去掉不存在的页面 key/`INFO_PATH`/`resolveModuleDataDir` 数据目录，写实际 `$DSH_HOME/state/credentials-vaultwarden/` 与 `$DSH_HOME/.credentials.yaml`），并修正 `README.md:40`「不共享记录空间」的措辞（local→vaultwarden 有一次性 legacy 导入）。
8. **`BLOCKED.md §3` 的「模板 bug」建议主会话修一次**（生成的模块测试断言 `.mjs` 与 exports `.js` 不一致、`pages` 至少一个），否则每个新模块一出生就红。
9. 别把 `modules/credentials/AGENTS.md` 生成器骨架里的 `harness-credentials` 页面 key 当真：CR1 实际 `pages: []`，CR2 填页面时再定 key（并同步 contract-guard/K13）。

---

## 五、证据与复跑

- 复跑：`bash docs/plan/checks/cr1/check/run-check.sh`（从零删临时目录也能跑；最后一次 **0 失败 / 8 GAP**，exit 0）。
- 我新增/修改的只有：`docs/plan/checks/cr1/CHECK.md`、`docs/plan/checks/cr1/check/{run-check.sh,diff-equiv.mjs,reverse.mjs,dsh-probe.mjs,probe/**}`、`docs/plan/checks/cr1/check/evidence/**`。
- 证据：`check/evidence/last-run.txt`（最后一次完整输出）、`check/evidence/dsh-probe.out`（隔离 DSH 全部断言与 GAP）、`check/evidence/diff-equiv.out`（105 项对拍）、`check/evidence/reverse.out`（7 组红→绿）、`check/evidence/{boot-default,boot-patched,boot-coldstart}.log`、`check/evidence/{probe-default,probe-patched,probe-coldstart}.json`、`check/evidence/{browser-default,browser-patched}.json`、`check/evidence/dump-default.txt`、`check/evidence/{mod-test,old-test,tsc,build}.log`。
- 端口与进程：最后一次运行末尾 `PASS 端口 13225 已释放`、`PASS 没有本次检查的残留 DSH 进程`、`已删除临时目录 /home/xirizhi/work/tmp/2026-12-23/chk-cr1`。
