# CR2 检查报告（凭证 · 页面与收尾：凭证库页进 `modules/credentials`、删最后一个旧包 `dsh-credentials-vaultwarden`、清单 `disableRows` 关内置 `credentials` 行、K13 只装 `dsh-harness`）

**总判断：要加限定条件。** 主体站得住：旧 `client.js`（1764 行）的页面半边搬进 `modules/credentials/src/client/` 后，zh/en 文案 141 条逐字节与旧表相同（另加 6 个 `backend*` 键）、CSS 整段 11064 字节逐字节相同、8 条冻结路由/选择器/无障碍属性都在；旧 `ui-selfcheck` 的 8 条页面行为逐条搬入且断言没有变弱（86 → 88 条断言），2 条结构测试按新架构（清单单一真源）改写成等价断言；`mod-credentials` 143 / 0 失败 / 0 跳过 / 0 todo（我自己跑过）。`disableRows` 是清单层通用能力（生成器用合成模块 `cave` 测过，不硬编码 credentials），默认装配只装 `dsh-harness` 时内置 `credentials` 行 `disabled: true`、8 行全 ACTIVE、启动日志无 `did not activate` / `has been registered`；**去掉 `disableRows` 重新生成后，启动日志真的复现** `dsh: warning: 1 entry did not activate` + `credentials (@deepseek-ai/dsh-credentials-local): Error: service "credentials" has been registered at <harness-credentials>`。门面自检读的是 DSH 运行时自带那份 `@deepseek-ai/dsh-credentials@0.3.0-rc.1`（不是 hoist 的 `0.1.1-rc.2`），测试钉住了同版本且不是 hoist。隔离 DSH（13231，只装 `dsh-harness`，DSH_HOME/HOME 都隔离）默认装配下 `/api/credentials-vaultwarden/state` 匿名 401、cookie 200 且 `backend: local`、`state: unconfigured`、`writable: false`，凭证库页可开、0 console error；再打用户层补丁配 mock Vaultwarden（`backend: vaultwarden` + 三字段）后状态 `ready`，**写值/列表/读值/删除走通**。合并树（`refactor/harness`，12 页）上 K13 **17 passed**、`check-isolated` **50 PASS / 0 FAIL** 我都复现了；旧包 `git ls-files` 为空、磁盘无残留；credentials 4 条不可变契约 `value`/`match` 未变、`source` 行真的声明了标识。

**但有 5 条限定必须交接**（按重要度，详见 §一）：
1. **默认关口径在页面与三处文档没有统一**：默认 `local` 后端下，页面同时显示正确的 `backendOffHint`（「把 backend 设为 vaultwarden 并配置三字段」）**和**旧的 `unconfiguredHint` 顶部横幅（「请先在 profile 中配置 serverUrl、account、password」——漏了 `backend` 条件）；`module.json` description（并生成进 `modules.ts`）、根 `AGENTS.md`、`docs/dsh-0.3-compat.md` 也仍只写「配了三字段才切」。门面本身的行为是对的（不写 `backend: vaultwarden` 不会切），是文案/文档口径不一致。
2. **`vaultwarden` 后端的 `/state` 响应没有 CR2 新增的 `backend` 字段**：`PageState` 接口把 `backend` 声明为必填，`page-core` 单测的假状态也带了 `backend: 'vaultwarden'`，但真实后端 `status()` 原样转发，响应里只有 `state/configured/serverUrl/...`，没有 `backend`。页面靠 `isBackendOff() = (backend === 'local')`，「缺字段」被当作「不是 local」兜住了；副作用是加载中/无后端（`backend: null`）时连接设置对话框仍显示「后端 vaultwarden」，而新增的 `backendUnavailableTitle` 没有任何代码引用；无后端时凭证面板仍显示空态「还没有凭证」。
3. **回退文档的「停用/卸载整个 bundle 就没有 provider」不成立**：`modules/credentials/README.md:27-28`、`AGENTS.md:52`、根 `README.md:84` 都这么写。我实测不装 `dsh-harness`（即卸载/移除整个 bundle）时，base 的 `credentials` 行恢复启用（没有 `disabled: true`），DSH web 仍能启动并打印带 token 的地址（内置 credentials 可用）。只有「停用 `harness-credentials` 行（bundle 补丁仍在停用内置行）」才真的没有 provider。回退建议要区分这两种路径。
4. **`disableRows` 的实际生效没有快速门禁**：去掉 `module.json` 的 `disableRows` 并重新生成后，`harness-manifest:check` 仍通过、`mod-credentials` 143 条仍全绿；只有 K13 与 `check-isolated` 这两个重型隔离脚本会因启动日志/`--dump-config` 而红。`check-isolated.mjs`/`pages.spec.mjs` 不是 `pnpm agent:verify` 的常规门禁。
5. **K13 的「默认装配自洽」仍带着 Vaultwarden 用户层补丁；两个官方隔离脚本都不点默认 `local` 后端的凭证库页**：K13 第 15 条断言的是 assembly（只装 `dsh-harness`）下的 bundle patch/日志/registry，环境里同时有 `harness-credentials` 的 `backend: vaultwarden` 补丁；`check-isolated` 只验证 12 个标签包含凭证库、实际点开的是设计系统与六页 Horon。默认 `local` 下凭证库页面的端到端渲染（包括上面第 1 条的旧横幅）是我自写探针补的，不是官方脚本覆盖的。

检查对象：工作树 `/home/xirizhi/work/worktrees/dsh-plugins/cr2`（分支 `wp/cr2`，HEAD `2863f81`；提交 `08279b0` → `d70c2a3` → `e281286` → `1348441` → `43d2a94` → `2863f81`）。K13/check-isolated 的数字来自 `refactor/harness` 的合并快照（`c41dd25`，含 CR2 合入 `bc08655` 与 ME3 的审核/解剖两页；`wp/cr2` 分支本身还是 10 页 / K13 15 条 / check-isolated 48 条，开发自报）。DSH 版本 `0.3.0-rc.1`；端口**13231**；隔离目录 `/home/xirizhi/work/tmp/2026-12-23/chk-cr2/`。没有写过被检查的代码；我的提交只含 `docs/plan/checks/cr2/**`。

复跑：`bash docs/plan/checks/cr2/check/run-check.sh`（从零删掉自己的临时目录后重跑；结尾自动清进程/端口/临时目录）。脚本只写 `chk-cr2/` 与工作树 `docs/plan/checks/cr2/`；构建产物 `lib/dist` 是 `.gitignore` 的。最后一次运行的完整输出见 §四，退出码 0。

---

## 一、限定条件与缺陷

| # | 限定条件 | 证据（我跑出来的） |
| --- | --- | --- |
| L1 | **默认关口径在页面和三处文档不统一。** `CredentialsPage.tsx:93-97` 无条件在 `stateName === 'unconfigured'` 时渲染 `unconfiguredHint`（`messages.ts:48`「请先在 profile 中配置 serverUrl、account、password。」）；默认 `local` 后端 `/state` 故意返回 `state:'unconfigured'`，于是页面同时出现这条旧横幅和正确的 `backendOffTitle`/`backendOffHint`（`messages.ts:159-160`）。同样漏掉 `backend` 条件的还有 `modules/credentials/module.json:5`（生成进 `packages/dsh-harness/src/generated/modules.ts:49` 的 `description`）、根 `AGENTS.md:30`、`docs/dsh-0.3-compat.md:20`；精确口径只在 `README.md:20,84`、`modules/credentials/README.md:15-21`、`AGENTS.md` 前半段和门面代码里。门面行为正确（`facade.ts` 的 `backend` 缺省 `local`，只配三字段不切），所以这是文案/文档缺陷，不是功能缺陷。 | 默认装配页文本：`未配置 | 连接设置 | 刷新 | 请先在 profile 中配置 serverUrl、account、password。 | … | Vaultwarden 后端未启用 | 默认后端是 DSH 内置的 local 凭证…在 profile 里把 backend 设为 vaultwarden 并配置 serverUrl、account、password 后…`；探针输出原样见 §二·5；`static-checks.mjs` 的三条 OBSERVE；§二·1、§二·5 |
| L2 | **`vaultwarden` 后端的 `/state` 实际没有 `backend` 字段；`PageState` 声明与实现不一致，导致边界态误显示。** `page-api.ts:31` 把 `backend` 声明为必填，`page-api.ts:126-128` 的 `status()` 直接转发后端 `status()`；真实 Vaultwarden 后端（`session-lifecycle.ts`）的 `status()` 不返回 `backend`。`view.ts:147-150` 的 `isBackendOff` 只判 `=== 'local'`，缺失值被当成「非 local」；`SettingsDialog.tsx:41-42` 据此在 `backend` 为 `null`（无后端/错误）时也显示 `backendVaultwarden`。新增的 `messages.ts:161` `backendUnavailableTitle` 在 `src/` 里无任何引用；无后端时 `CredentialsPanel` 因 `listCredentials()` 返回 `[]` 仍走 `emptyTitle`「还没有凭证」（配案：RESULT/BLOCKED 已声明「state 失败但列表为空仍显空态 + 顶部错误横幅」，但这不是 state/列表双双失败那一种）。`page-core.test.mjs:139` 的假 `vwStatus` 自带 `backend: 'vaultwarden'`，所以单测看不到这个缺口。 | vaultwarden 探针的 state 输出：`{"state":"ready","configured":true,...,"counts":{...},"credentialFormatVersion":1,...}`（无 `backend`，原样见 §二·5）；默认 local 的 state 输出有 `"backend":"local"`；`grep backendUnavailableTitle` 只在 `messages.ts` 与测试里出现；§二·5、§二·4 |
| L3 | **回退文档说「停用/卸载整个 bundle 就没有任何 provider」不成立。** `modules/credentials/README.md:27-28`、`AGENTS.md:52`、根 `README.md:84`。实测不装 `dsh-harness`（profile 只剩 `@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-web-app`）：`--dump-config` 的 `- id: credentials / name: '@deepseek-ai/dsh-credentials-local'` 后**没有** `disabled: true`；DSH web 正常打印 `?token=`（内置 local provider 可用）。停用 `harness-credentials` 行（bundle 补丁仍在）才是「没有任何 provider」。旧的「整个 bundle 回退」口径在 V6 门面下应改成「卸载/移除 bundle 会恢复内置 local 行（页面随之消失）；只想换回 local 请改 `backend`」。 | `run-check.sh` §6b 输出（`--dump-config` 的 credentials 行 2 行、无 disabled；`PASS: 不装 bundle 时 DSH web 仍打印带 token 地址`）；§二·5 |
| L4 | **`disableRows` 的实际生效没有快速门禁。** 去掉 `modules/credentials/module.json` 的 `disableRows` 并 `generate.mjs` 重新生成后：`harness-manifest:check` 输出 `ok`；`mod-credentials` **143/143**、0 fail；`tools/harness-manifest/test` 只用合成模块 `cave` 测生成器，不读真实 credentials 清单；`credentials.module.test.mjs` 对 `cordis.patch.yml` 只断言 `harness-credentials` 行，不断言 `- id: credentials / disabled: true`。只有 K13 与 `check-isolated` 会红，而两者不在 `pnpm agent:verify`。 | `run-check.sh` §6：`注意：去掉 disableRows 并重新生成后，manifest:check 仍通过` + `注意：去掉 disableRows 后 143 条 credentials 单元测试仍全绿` + `--expect-conflict` 的 2 条 PASS；§二·2、§二·4 |
| L5 | **默认 `local` 后端的凭证库页不在官方 E2E 覆盖里；K13「默认装配自洽」带 user patch。** `pages.spec.mjs` 的第 15 条（`默认装配自洽`）断言 bundle patch/日志/registry，但 `beforeAll` 已经写好 `harness-credentials` 的 `backend: vaultwarden` 用户层补丁；`check-isolated.mjs` 只核对 12 个标签（含「凭证库」）并实际点开设计系统 + 六页 Horon，不点开凭证库页。所以 L1 的旧横幅、L2 的缺失字段都没被官方隔离脚本发现。**合并后 K13 文档漂移**：`packages/dsh-harness/tests/pages/README.md`（合入 `c41dd25`）仍写「15 条测试」「10 个页面」、baseline 表的 Horon 页宿主列仍写 `dsh-horon`；`pages.spec.mjs` 头注释仍写「十个页面」；实际是 17 条 / 12 页 / `dsh-harness`。另外旧页面标签走 `ctx.locale`（en 为 `Credential vault`），新页面标签是 `module.json` 的单语字符串「凭证库」，**en 下标签不再本地化**；页面内容虽按 `<html lang>` 取 en 字典，但没有真实 DSH 的 en 端到端验证。 | K13 的 `beforeAll` 注释/`start-dsh.mjs:313-333`；`check-isolated` 日志只列 12 标签、点开的是设计系统与六页 Horon；`git show refactor/harness:packages/dsh-harness/tests/pages/README.md` 的 `15 条`/`10 个页面`/`dsh-horon`；§二·6 |

其他观察（不阻塞，部分已在 `BLOCKED.md`）：
- `tools/agent/README.md:209` 的示例命令仍指向已删旧包（`BLOCKED.md §2`，`tools/agent/**` 归主会话）。
- 可变契约 `package.dsh-credentials-vaultwarden` 保留，`source` 改成 `packages/dsh-harness/package.json:2`，该行不含旧包名；`contract-guard` 记为「允许变更/来源已移动」，不失败（与 SH5 对已删 `package.*` 的做法一致）。不可变 4 条的 `value`/`match` 未变、`source` 行确实声明了标识（我逐条核过）。
- `credentials.module.test.mjs:23` 还留着「凭证页面留 CR2；本轮清单只有宿主行，页面列表为空是刻意的」旧注释；`start-dsh.mjs:306-307,322` 仍说不配 Vaultwarden 时 DSH 不打印 token（CR2 默认 `local` 下实测能打印）。
- `docs/mobile/{architecture-review,local-dsh-plan}.md` 里旧包名属历史规划文档；`tools/mobile/test/check-mobile-runtime.test.mjs` 的合成 fixture 仍叫旧包（单测替身，不是现役引用）。
- 任务书说页面 `install.ts` 可清理注入；实现没有 `install.ts`，样式注入在 `CredentialsPage.tsx` 的 `useEffect`（卸载移除，`credentials.client-selfcheck` 的 `first paint...unmount removes it` 断言了）。功能等价，只是与措辞有偏差。

---

## 二、按重点探测逐条

### 1. 页面搬运保真

命令与输出（我自己的 `check/compare-page.mjs`，从 `git show 2e08b36:packages/dsh-credentials-vaultwarden/client/client.js` 取旧文）：

```text
$ node docs/plan/checks/cr2/check/compare-page.mjs
PASS 旧 client.js 存在且 1764 行 :: 1764
PASS 老文案 zh 141 键全部在新表（键集 = 旧 141 + CR2 新增 6） :: old=141 new=147
PASS CR2 新增 6 个 backend* 键 :: ["backendLabel","backendLocal","backendOffHint","backendOffTitle","backendUnavailableTitle","backendVaultwarden"]
PASS zh 文案 141 条逐字节与旧表相同 :: diffs=0
PASS en 文案 141 条逐字节与旧表相同 :: diffs=0
PASS 新表 zh/en 键集相等
PASS 旧 CSS 整段与新 styles.ts 逐字节相同 :: old=11064 new=11064
PASS client 文件均 ≤ 400 行 :: max=useVault.ts:336；files=14
PASS 页面根元素 .dsh-cv-page.dsh-ds + data-harness-page
PASS api.ts 只有 8 条冻结路由 :: [...8 条...]
PASS module.json 页面 key/label/order/component/export :: {"key":"credentials-vaultwarden","label":"凭证库","order":30,...}
PASS module.json disableRows 停用内置 credentials 行（通用字段，不是硬编码） :: [{"id":"credentials","name":"@deepseek-ai/dsh-credentials-local"}]
+ 7 条新页面源码行为标记 PASS
compare-page: all PASS
```

- **文案**：旧 `client.js` 里的 `zh`/`en` 各 141 键，新的 `src/shared/messages.ts` 是 147（旧 141 逐字节相同 + 6 个新的 `backend*`）；旧 `locale/{zh,en}.json` 与旧客户端字典本来同源（旧 ui-selfcheck 测过），所以旧包 locale 删掉不丢文案。`backendUnavailableTitle` 只定义未使用（见 L2）。
- **CSS**：旧 `CSS` 模板 11064 字节与 `styles.ts` 的 `CREDENTIALS_CSS` 完全相等；`.dsh-cv-*`、`--dsw-alias-*`、`@media (max-width:720px)` 都在；新检查测试断言 CSS 无字面色（设计 lint 0 也由主会话复跑）。
- **交互**：旧的 8 条页面行为测试（加载→掩码→POST reveal→切标签清明文 / 搜索只匹配 key+描述 / 只读禁写保留 reveal+copy / 连接设置含状态+legacy+只读开关+刷新 / 创建+删除含软删除说明 / Escape 关对话框+列表失败可重试不显空态 / reveal 失败保持掩码 / 标签键盘+脏表单放弃确认）在新 `credentials.client-selfcheck.test.mjs` 里同名同序保留；我数了旧 8 条的断言 86 条、新文件对应部分 88 条，旧断言没有删，只有把旧的 `t('key')` 字面量改成真实 `zh.*` 文案（更强）。新文件另加 4 条：默认 `local` 显示 backend-off 而非空态 + 设置里有「后端」行、首屏/样式注入与卸载、按需块、state 读取失败。旧 2 条结构测试（注册 cockpit.page / require 只有 react + locale 键同步）按新架构改写成：`module.json` 是唯一登记源、`pages` 只有一条、`client.slot === 'cockpit.page'`、构建块只 require react / react/jsx-runtime、`store` 类名与 `data-harness-page` 等；旧结构测试里对 `ctx.locale` 注册的断言由「`zh`/`en` 键集（TypeScript `Record<MessageKey,string>` 直接查）」+ README 诚实说明替代，已在 `RESULT.md`/`BLOCKED.md §4` 声明。**没有测试被 skip/删除/放宽。**
- **旧 `ui-selfcheck` 10 条搬入的对不对**：8 条行为是等价搬迁；2 条结构断言换成了清单/构建产物断言，语义等价且覆盖了旧断言里「不注册 sidebar/main」「只 require react」「8 条路由」「无 localStorage/cookie/console/导航」「无障碍角色」「CSS 无字面色」的每一条。**唯一丢的是旧 `ctx.locale` 的 en 标签**（L5 的 i18n 限定）。
- **未做**：没有做逐像素/截图视觉对比；CSS 字节相同 + 行为测试 + 隔离 DSH 渲染是覆盖面。

### 2. `disableRows` 能力

- **通用性**：`tools/harness-manifest/lib.mjs` 把 `disableRows` 解析/校验为 `[{id,name?}]`（`raw.disableRows` 通用分支，非 credentials 特判）；`renderPatch` 在 `- insert:` 之前写 `- id / name / disabled: true`，`@` 开头用 `yamlScalar` 加单引号；校验：不能停用根行 `dsh-harness`、不能停用任何模块声明的宿主行、重复停用报错、未知字段报错。`module.schema.json` 已加可选 `disableRows`。`tools/harness-manifest/test/manifest.test.mjs:158-186` 用合成模块 `cave` 覆盖生成位置/引号/三种报错，`node --test tools/harness-manifest/test` → **10 tests / 10 pass / 0 fail**。所以不是硬编码 credentials。
- **生成形态**（`packages/dsh-harness/cordis.patch.yml` 顶部）：

```yaml
- id: credentials
  name: '@deepseek-ai/dsh-credentials-local'
  disabled: true

- insert:
    - id: dsh-harness
      ...
```

- **正向默认装配实测**（`probe-dsh.mjs`，合并树、端口 13231）：

```text
内置 credentials 行：["- id: credentials","  name: '@deepseek-ai/dsh-credentials-local'","  disabled: true",...]
PASS 启动日志没有 did not activate
PASS 启动日志没有 has been registered
PASS 8 行全 present / active / ACTIVE :: ["dsh-harness:ACTIVE","dsh-harness/archify:ACTIVE",...,"dsh-harness/leftpanel:ACTIVE"]
PASS activeModules 含 credentials :: ["archify","context-domains","credentials","distribution","memory","shell"]
PASS 匿名 GET /state → 401 :: status=401
PASS 带 cookie GET /state → 200 :: status=200
PASS state.backend = local :: "local"
PASS state.state = unconfigured :: "unconfigured"
PASS state.writable = false :: false
```

- **反向去掉 `disableRows`**：`rev-nodisable` 副本里删掉字段 → `generate.mjs` 重写 patch → 构建 → 起隔离 DSH（无用户层补丁）：

```text
PASS 反向（去掉 disableRows）：内置 credentials 行没有 disabled: true
启动日志命中：["dsh: warning: 1 entry did not activate","credentials (@deepseek-ai/dsh-credentials-local): Error: service \"credentials\" has been registered at <harness-credentials>"]
PASS 反向（去掉 disableRows）：启动日志复现 did not activate
PASS 反向（去掉 disableRows）：启动日志复现 has been registered
```

同时确认：去掉后 `generate.mjs --check` 通过（生成物与清单一致）、`mod-credentials` 143 全绿（见 L4）。这就是「能力真的在起作用」的独立红→绿证据，且用的是我自己的探针，不是开发的 `run-13222.sh`。
- **门面 9 方法仍工作**：门面行为测试 12 条（`credentials.facade.test.mjs`）全过；Dsh 默认装配/`vaultwarden` 模式下状态与页面 API 可用（见 §5）；`harness-credentials` 行在 8 行中 ACTIVE。
- **生成器适用边界**：`disableRows` 只能停用「未被模块清单声明」的行（停用模块行/根行会报错）；没有校验「目标行在 DSH base 里真的存在」，写错 id 只会生成一个没人用的停用项（不会报错）；这是能力边界，不是 credentials 特例。

### 3. 门面自检读的是 DSH 运行时那份

```text
$ DSH_MODULE_ROOT=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js node ...
resolved: /home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-credentials/lib/types/index.d.ts
dsh-credentials version: 0.3.0-rc.1
dsh version: 0.3.0-rc.1
hoisted: /home/xirizhi/work/worktrees/dsh-plugins/cr2/node_modules/@deepseek-ai/dsh-credentials/package.json
hoisted version: 0.1.1-rc.2
```

- 测试 `credentials.self-check.test.mjs` 的 6 条里，第 1 条断言声明路径在 DSH 安装目录下、`dsh-credentials` 与 DSH 的 `package.json` 版本相等、且不等于 hoisted 的那份；第 2 条把 DSH 声明里的 `abstract` 方法面与 `CREDENTIAL_METHODS` 9 个逐项比较（DSH 加第 10 个方法会红）；`node --test modules/credentials/test` 的 143 条包含这 6 条，全过。
- 解析顺序：`DSH_MODULE_ROOT` / `DSH_ENTRY` / `DSH_BIN` 优先，然后 `process.argv[1]`，最后 `process.execPath`；真实 DSH 进程里没有前三个变量时走 `argv[1]`（`lib/bin.js`），解析到 DSH 安装目录。**测试钉住了「同版本、不是 hoist」；但默认 DSH_BIN 是绝对路径 `/home/xirizhi/work/upstream/dsh/...`**：换机器/换 DSH 安装路径时，`mod-credentials:verify` 会红（报错信息会提示用 `DSH_BIN`/`K13_DSH_BIN`），不会静默读错；换 DSH 版本时若抽象方法变了会红，若只是版本号变、方法面不变则通过并读新版本。`DSH_MODULE_ROOT` 等显式变量优先于 `argv[1]` 是有意的测试/离线钩子（DSH 本身不设这些变量）。
- 一个小限制：`@deepseek-ai/dsh-credentials-local` 的运行时解析同样依赖 DSH 安装布局（hoist 到 DSH 顶层）；CR1 报告已有此限定，CR2 未改变。

### 4. 测试真假

- `node --test modules/credentials/test` → **tests 143 / pass 143 / fail 0 / skipped 0 / todo 0**（20.8s，我在 wp/cr2 工作树里直接跑，不是 nx 缓存）。`node --test tools/harness-manifest/test` → **10/10**。`node --test modules/memory/test/pages-contract.test.mjs`（合并树）→ **5/5**，其中「十二个驾驶舱页的顺序…」断言了 `credentials-vaultwarden` 在 `horon-maintenance` 之前。
- 未发现 `.skip/.todo/.only`/`test.only(`（grep 三个测试目录无命中；node 输出 `skipped 0 / todo 0`）。
- 反向（不复用开发的 3 段，我自己做）：
  - **A：页面 order 30→29、不重生成**：`generate.mjs --check` 退出 1（`modules.ts: 内容与模块清单不一致`）；`credentials.client-selfcheck.test.mjs` 退出 1（`tests 14 / pass 13 / fail 1`，`page 结构` 那条因 manifest order 不为 30 而红）。
  - **B：改坏 `api.ts` 的 state 路径再重建**：`dsh-harness build` 成功；`client-selfcheck` 退出 1（`tests 14 / pass 7 / fail 7`，源码 8 路由断言 + 6 条页面行为断言红），说明测试既看源码也真的渲染构建产物。
  - **C：去掉 `disableRows`**：`generate --check` 通过、143 单测通过（快速门禁抓不到，见 L4）；但 `probe-dsh --expect-conflict` 在真实 DSH 上红（`did not activate` + `has been registered`，见 §2）。**因此这条只有在 K13/`check-isolated`（或我的探针）里才会被拦住**。
- 测试的「真」与「弱」：`client-selfcheck` 用 `node:vm` 加载构建后的 `client.CredentialsPage.js` 块（不是只 grep 源码），用一个小型 React-hook 渲染器驱动按钮/输入/fetch，断言 POST body、DOM 文案、reveal 生命周期、失败/重试、样式注入与卸载；`page-core` 直接调 `createPageCore()` / `registerStateRoute()` 校验 10 个页面方法、8 条路由与 `cache-control: no-store`；`credentials.facade` 12 条覆盖 9 方法转发/volatile/切换/队列/失败保留旧后端/自检/通知；`page-api` 7 条覆盖 CRUD 脱敏、错误码、只读、私有状态只读、冲突映射。**弱点**：`page-core` 的假 vaultwarden 状态带了真实运行时不存在的 `backend: 'vaultwarden'`（L2）；`manifest.test` 的 `disableRows` 用合成 `cave` 模块，`credentials.module.test` 不看实际 patch 的 `disabled: true`（L4）。
- 旧测试有没有被改松：`ui-selfcheck` 10 条的搬迁对照见 §1；`credentials.self-check` 由旧 1 条变 6 条（增加了读真实 DSH 声明与版本钉），没有删断言；`config.test` 等 CR1 测试未动（本轮 diff 未碰旧断言，仅 path 相关的 `pages-contract` 与 K13 基线同步）。

### 5. 隔离 DSH（13231，只装 `dsh-harness`）

**默认装配（无用户层补丁）**——`check/probe-dsh.mjs --mode default`，合并树快照 + 自己的隔离目录：

```text
PASS plugin add dsh-harness 退出码 0
内置 credentials 行：["- id: credentials","  name: '@deepseek-ai/dsh-credentials-local'","  disabled: true",...]
PASS 启动日志没有 did not activate / has been registered
PASS GET /api/harness/registry 200
PASS 8 行全 present / active / ACTIVE :: ["dsh-harness:ACTIVE",...,"dsh-harness/credentials:ACTIVE",...]
PASS activeModules 含 credentials
PASS 匿名 GET /state → 401
PASS 带 cookie GET /state → 200 ; cache-control: no-store
PASS state.backend = local; state.state = unconfigured; state.writable = false
PASS 默认装配 GET /credentials → []; GET /private-records → []
PASS 默认装配下凭证库页打开且未抛异常 :: []
PASS 默认装配下凭证库页 console error = 0 :: []
PASS 默认装配下凭证库页无失败请求 :: []
PASS 凭证库页显示「Vaultwarden 后端未启用」 :: 凭证库 | ... | 请先在 profile 中配置 serverUrl、account、password。 | ... | Vaultwarden 后端未启用 | 默认后端是 DSH 内置的 local 凭证...
已停止 DSH（pid ...）；PASS 端口 13231 已释放
```

页面文本同时出现 L1 的旧横幅与正确的 backend-off 提示；这就是我判定 L1 的现场证据。

**用户层补丁 + mock Vaultwarden**——`probe-dsh.mjs --mode vaultwarden`（`backend: vaultwarden` + `serverUrl/account/password`，假服务用的是 `modules/credentials/test/mock-vault.mjs` 外套自签 HTTPS）：

```text
假 Vaultwarden：https://127.0.0.1:39525（account tester@example.com）
启动日志没有 did not activate / has been registered
state: {"state":"ready","configured":true,"serverUrl":"https://127.0.0.1:39525","account":"tester@example.com","writable":true,...}
OBSERVE state.backend 字段在 vaultwarden 后端下缺失（PageState 声明为必填；页面靠 !== local 判定）
PASS 写值 POST /credentials/create → 200 ok :: ...{"key":"CHK_CR2_WRITE_PROBE",...}
PASS 列表读回刚写入的 key :: ["CHK_CR2_WRITE_PROBE"]
PASS 列表不含明文 value
PASS 读值 POST /credentials/reveal 返回哨兵值 :: {"ok":true,"value":{"key":"CHK_CR2_WRITE_PROBE","value":"CHK-SENTINEL-VALUE"}}
PASS 删除 POST /credentials/delete → 200 ok
PASS 删除后列表不再含该 key :: []
已停止 DSH / 假 Vaultwarden；PASS 端口 13231 已释放
```

- 隔离：脚本开头无条件 `export DSH_HOME=.../chk-cr2/...`、`HOME=.../chk-cr2/...`（都在 `chk-cr2/` 下，拒绝其他值），子进程 `/proc/<pid>/environ` 复核 DSH 自己拿到的 `DSH_HOME`；没有用 `~/.dsh`、没有用真实 `HOME`。`check-isolated` 的合并版自身也设了 `HOME`（ME2 修复），我在脚本里同样显式传。
- 没有连接真实 Vaultwarden、没有访问 13080/:3080、没有 push/全局安装。
- 没有做：不配置 `backend: vaultwarden` 但配三字段的 DSH 实测（门面测试/代码已证明不会切；这也是 README 的验收形状）；没有真实多用户/并发切换的 DSH 端到端（单测覆盖队列/切换）。

### 6. K13 / `check-isolated` 口径

- **12 页顺序**：合并树 `modules/memory/test/pages-contract.test.mjs` 通过，期望顺序 `design-system, archify-projects, dsh-horon, horon-graph, horon-settings, credentials-vaultwarden, horon-maintenance, horon-review, horon-dissection, context-domains, context-domains-presets, plugin-updater`，与 K13 baseline 的 position 5/6/7/8 逐项一致；`check-isolated` 运行期标签数组也正是这个顺序（`凭证库` 在 `Horon 维护` 之前）。
- **K13 17 条**：在合并树副本里 `K13_PORT=13231 K13_ISO_ROOT=.../iso-k13 pnpm exec playwright test` → **`17 passed (2.1m)`**，退出 0；控制台 error 合计 0、未捕获异常 0、失败请求 0（白名单 8 条命中）。其中 `默认装配自洽：只装 dsh-harness，凭证门面行 harness-credentials ACTIVE，日志无未激活/重复注册` 通过；`凭证库` 页测试打开成功（`打开 78ms；控制台 error 0`）。
- **`check-isolated` 50 条**：合并树副本里 `HARNESS_CHECK_PORT=13231 HARNESS_CHECK_ISO_ROOT=.../iso-check` → **`结果：50 PASS / 0 FAIL`**，退出 0；输出含：`PASS 8 个行都在`、`PASS 内置 credentials 行在 --dump-config 里 disabled: true（模块清单 disableRows 生效）`、`PASS 启动日志没有 did not activate`、`PASS 启动日志没有 has been registered`、`PASS 8 个行都 present 且 ACTIVE`、`PASS activeModules = ... credentials ...`、`PASS 驾驶舱出现 12 个页面且按 order 顺序`。
- **口径注意**：`wp/cr2` 分支自身是 10 页 / K13 15 条 / `check-isolated` 48 条（开发自报，我没有单独把 wp/cr2 版本再跑一遍；我复跑的是合并后被主会话接受的 12 页 / 17 / 50）。合并后的 `packages/dsh-harness/tests/pages/README.md` 仍写 15 条/10 页、Host 列 `dsh-horon`（L5）。

### 7. 全仓引用与地界

```text
PASS git ls-files 旧包为空
PASS 磁盘上没有 packages/dsh-credentials-vaultwarden
PASS packages/ 下没有旧凭证包目录 :: ["devtools","dsh-harness","dsh-horon","dsh-mobile-plugin","protocol","remote-engine","test-fixtures"]
PASS 不可变 credentials 条目仍是 4 条
PASS 契约 cockpit.page.credentials-vaultwarden: value/match/immutable 未变; source 行真的声明了该标识（modules/credentials/module.json:22）
PASS 契约 data.credentials-vaultwarden.legacy-yaml: ... config.ts:109
PASS 契约 data.credentials-vaultwarden.state-dir: ... config.ts:104
PASS 契约 route.credentials-vaultwarden.prefix: ... http.ts:24
```

- `tools/contract-guard/check.mjs`（我跑过）→ `contract-guard: 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条`；`PASS`。
- 旧包名残留（排除 `docs/plan`）53 行 / 27 文件；逐类看：README/AGENTS/兼容文档的历史说明（CR2 删包记录）、`modules/credentials/**` 的注释/README/冻结值（device name `dsh-credentials-vaultwarden`、`data-dsh-credentials-vaultwarden`、模块描述）、`tools/baseline/{record,README,verify-baseline}`（verify-baseline 在 `wp/cr2` 仍未重录，合并树已重录）、契约守卫的 verification 文本、`tools/agent/README.md:209`（BLOCKED，主会话）、`docs/mobile/*`（历史规划）、`tools/mobile/test` 合成 fixture、生成的 `modules.ts`/模块描述。**现役配置/产物**（`package.json`、`pnpm-lock.yaml`、`tools/eslint.boundaries.config.mjs`、`tools/design/install-targets.mjs`、`tools/mobile/check-mobile-runtime.mjs`、`cordis.patch.yml`、`dsh-harness/package.json`）都不含旧包名。
- 工作树干净：最后一次 run-check 的收尾 `git status --porcelain -- . ':(exclude)docs/plan/checks/cr2'` 输出为空（我的提交只加 `docs/plan/checks/cr2/**`）；开发文件没有改动（构建产物 `lib/dist` 是 `.gitignore`）。
- 端口/进程：最后一次 run 收尾 `13231 端口：空闲`、`pgrep`（按 chk-cr2 路径过滤）`无`；`ss -ltn` 无 13231 监听；临时目录已删除（默认 `CHK_KEEP=0`）。
- 我起过的进程：全部由 `probe-dsh.mjs` 用自己记录的 PID/进程组停掉；没有用按命令行模糊匹配的 `pkill -f`；没有动 `me4` 的 13229、没有动 13080 的常驻 DSH。

---

## 三、给主会话的建议（必须遵守）

1. **统一默认关头口径**：`CredentialsPage.tsx` 在 `stateName === 'unconfigured'` 时，若 `isBackendOff(stateValue)` 就别渲 `unconfiguredHint`（或把文案改成「backend 设为 vaultwarden 且配齐三字段」）；同步改 `modules/credentials/module.json` description、根 `AGENTS.md:30`、`docs/dsh-0.3-compat.md:20`，再重生成 `generated/modules.ts`。
2. **让 `/state` 的 `backend` 与 `PageState` 一致**：`page-api.ts` 转发 vaultwarden 状态时补 `backend:'vaultwarden'`（并让 `page-core.test` 用真实形状）；或者把 `PageState.backend` 改可选，同时把 `SettingsDialog` 的「未知/无后端」与 `local`/`vaultwarden` 分开，并把 `backendUnavailableTitle` 用起来（无后端别显示 `emptyTitle`）。
3. **改回退文案**：`README.md:84`、`modules/credentials/README.md:27-28`、`AGENTS.md:52` 改成「停用 `harness-credentials` 行 → 没有 provider；卸载/移除整个 `dsh-harness` bundle → 内置 `credentials` 行恢复（页面随包消失）」；不要把「整个 bundle」和「这一行」混成同一条后果。
4. **给 `disableRows` 加一条快速门禁**：在 `modules/credentials/test/credentials.module.test.mjs`（或 `tools/harness-manifest/test` 读真实清单）断言 `packages/dsh-harness/cordis.patch.yml` 含 `- id: credentials` / `name: '@deepseek-ai/dsh-credentials-local'` / `disabled: true` 且在 `- insert:` 之前；别让这条只靠 K13/`check-isolated`（它们不在 `agent:verify`）。
5. **K13 侧**：把「默认装配自洽」的注释/命名写清是「只装 `dsh-harness`（带 Vaultwarden 用户层补丁）」；另外补一条**无用户层补丁**的默认 `local` 页断言（哪怕只是打开凭证库页、等 `Vaultwarden 后端未启用` 出现、0 console error），这样 L1 这类文案回归会被官方脚本抓到。
6. **合并后的 K13 文档同步**：`packages/dsh-harness/tests/pages/README.md` 的 15 条/10 页/`dsh-horon` 宿主列、`pages.spec.mjs`/`page-catalog.mjs`/`start-dsh.mjs` 的「十个页面」注释，统一成 17 条/12 页/`dsh-harness`（这是 ME3 合入后的漂移，不是 CR2 提交本身引入，但合入后 HEAD 仍如此）。
7. **收尾引用**：把 `tools/agent/README.md:209` 的示例路径换成现役包；删掉 `credentials.module.test.mjs:23` 的「页面留 CR2」旧注释和 `start-dsh.mjs` 里「不配 Vaultwarden 就不打印 token」的过时注释；en 标签仍固定中文这一点如果用户会在 en 下用，建议在 K13 里明说限制或在 cockpit 侧支持 label 本地化。
8. **保留现有隔离规范**：`check-isolated.mjs` 的 `HOME` 隔离（合并树版本已有）和 `start-dsh` 的 `/proc` 核对别回退；`DSH_BIN` 默认绝对路径在换机器/CI 上是硬依赖，文档里要点明可用环境变量覆盖。

---

## 四、最后一次 `run-check.sh` 运行（节选）

最后一次运行：`bash docs/plan/checks/cr2/check/run-check.sh`（**退出码 0**，默认清理临时目录）。关键输出：

```text
== 1. 静态对照 ... compare-page: all PASS / static-checks: all PASS；OBSERVE 9 条（L1×3、L2、可变契约与残留引用说明）
== 2. credentials tests: ℹ tests 143 / pass 143 / fail 0 / skipped 0 / todo 0；manifest tests: tests 10 / pass 10
== 4. order 30→29 不重生成：EXPECTED_RED manifest:check exit=1；EXPECTED_RED client-selfcheck exit=1（tests 14 / pass 13 / fail 1）
== 5. 改坏 state API 路径并重建：EXPECTED_RED client-selfcheck exit=1（tests 14 / pass 7 / fail 7）
== 6. 去掉 disableRows：manifest:check 仍 ok、143 单测仍全绿；--expect-conflict：
     启动日志命中：["dsh: warning: 1 entry did not activate","credentials (@deepseek-ai/dsh-credentials-local): Error: service \"credentials\" has been registered at <harness-credentials>"]
     PASS 反向 ... did not activate / has been registered；PASS 端口 13231 已释放
== 6b. 不装 dsh-harness：
     81:- id: credentials
     82-  name: '@deepseek-ai/dsh-credentials-local'
     PASS: 不装 bundle 时内置 credentials 行启用（没有 disabled: true）
     PASS: 不装 bundle 时 DSH web 仍打印带 token 地址（内置 credentials 可用）
== 7. 默认探针：PASS 内置 credentials 行 disabled: true / 启动日志无 did not activate / has been registered /
     8 行全 ACTIVE / activeModules 含 credentials / 匿名 401 / cookie 200 / state.backend=local /
     state=unconfigured / writable=false / 凭证库页 0 error、无失败请求、显示「Vaultwarden 后端未启用」
== 8. vaultwarden 探针：state=ready / writable=true / OBSERVE state.backend 缺失 / create→list→reveal→delete 全 PASS
== 9. check-isolated：结果：50 PASS / 0 FAIL / 隔离 DSH 验证通过
== 10. K13：17 passed (2.1m)
== 11. 收尾：13231 端口：空闲；pgrep 自己的 DSH/mock：无；git 工作树（排除 docs/plan/checks/cr2）：空
== 已删除临时目录：/home/xirizhi/work/tmp/2026-12-23/chk-cr2
```
