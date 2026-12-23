# SH4 检查报告

**总判断：要加限定条件（产物行为站得住：首屏只入口、一页一块、关行消失、双来源、同 key 冲突只 warn 且不中断、i18n、反向验证都真绿；但开发的三句结论/测试有两处站不住：①「运行中根行关→开不能热恢复」实测不成立——客户端模块会自动重装，再点一次驾驶舱就恢复且不重复注入；②`entry.test.mjs` 证明不了「每页 try/catch 不中断后续页面登记」，把 try/catch 去掉 13 条仍全绿；另有可重入单测用的是新沙箱而非同一 ctx 二次 apply、文档数字漂移、关行只关页面不关模块的客户端贡献等限定）。**

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/sh4`（分支 `wp/sh4`；被检查的代码 HEAD `5cbc848`，代码提交 `508fe66`，父提交 `ae8861d`；本次检查提交在其后）。我没有写过这些代码。开发的文件一个字节没改（我的提交只含 `docs/plan/checks/sh4/**`）。

本报告所有「我跑的输出」来自 `bash docs/plan/checks/sh4/check/run-check.sh`（完整输出 `check/last-run.txt`，最后一次 **31 PASS / 0 FAIL**；另有 1 条 GAP 在反向验证里）。环境：端口 **13202**、隔离在 `/home/xirizhi/work/tmp/2026-12-23/chk-sh4/`（`iso/` 五个 home），所有会写/会改坏的操作都在 `chk-sh4/repo` 的副本里做（副本 = 工作树的 reflink 拷贝；`run-check.sh` 复制后**把副本的 `.git` 换成一个独立仓库**，避免沿用 worktree 共享 gitdir 改到真实工作树的 HEAD）。另有一条**合入分支 `refactor/harness` 的实测**（第四节），它在 `chk-sh4/merged-test`（detach 到 `49ed675`）里跑，不是 `run-check.sh` 的固定部分（依赖合并分支现状）。

---

## 一、限定条件（按重要度）

| # | 条件 | 证据 |
| --- | --- | --- |
| L1 | **「运行中（不刷新）根行关→开不能恢复」不成立。** 关根行后客户端上下文被销毁（驾驶舱 style / 面板 / 侧栏入口全 0）；再开根行 4s 后模块被自动重装（`cockpitStyles=1, leftpanelStyles=1, sidebarButtons=1`），**再点一次侧栏「驾驶舱」**就恢复面板与两个标签（`cockpitRoots=1, tabs=["设计系统","Memory"]`）、0 error、无重复注入。开发只数了 `.dwc-root`（面板不会自动重新打开）就写成「浏览器不会自动重放客户端模块，恢复走重新加载」，并把 M0 V1 的「页面缓存不自动更新」结论套上来。**主会话别把这句写进交接结论。** | `browser-probe2` 场景 F（`check/evidence/chk-live-root-toggle.json`） |
| L2 | **`entry.test.mjs` 证不了「单页失败不中断后续页面登记」。** 我按任务书建议的第三种反向验证（去掉 `apply.ts` 每页 try/catch）改坏副本 → 13 条**仍然全绿**（exit=0）。原因：抛错页 `shell:design-system` 是 `MODULES` 顺序里的最后一页，循环被中断也看不出来；且重抛后被 `applyHarness` 外层 catch 记的 `登记页面失败：keyed slot "cockpit.page" already has an entry for key "design-system"` 恰好同时含 `登记页面` 与 key，两条 warn 断言都放行。**代码行为本身是对的**：我的独立探测把冲突/抛错放到第一页（`memory`）后，后面的 `design-system` 照常登记（`vm-probes` 12/12）。同 key 冲突的「不中断」在隔离 DSH 里也成立（场景 C）。 | `reverse-probe.sh` R2 输出 `GAP`；`vm-probes.mjs` 第 1/2 段 |
| L3 | **可重入单测覆盖的是「新建沙箱再 apply」，不是同一 ctx 二次 apply。** `entry.test.mjs` 的可重入用例第二段用的是 `loadEntry()`（新 vm/新 ctx），第一段 `disposeAll()` 之后的「再 apply 一次」并未在同一 ctx 上发生（注释写「同一份入口产物再 apply 一次」）。真实浏览器里同一 ctx 的二次 apply 不会发生（DSH 会先 dispose 再 apply）；我实测的重放（L1）没有重复注入。这个限制不构成 bug，但单测不能声称证明了同 ctx 可重入。 | `entry.test.mjs:642-696` |
| L4 | **关掉模块行只关「页面登记」，不关该模块的客户端贡献。** 入口 `installModuleClients` 对所有 `MODULES` 无条件 `install(ctx)`，不按 `activeModules` 过滤；所以关掉 `harness-shell` 后，shell 的驾驶舱容器与左侧面板仍随入口装着，只是 shell 的页面（设计系统）不再登记（实测关行后驾驶舱仍在、标签 `["插件更新","Memory"]`）。这符合 SH4 任务书的「标签与页面」口径（以及「旧插件页照常」），但不要外推成「关掉模块行=该模块浏览器代码不加载」。 | 隔离场景 B 关行后标签与块；`entry/apply.ts:52-62` |
| L5 | **文档数字/哈希漂移（不影响功能，交接前建议修）：** `BLOCKED.md §1` 写「16 → 27（+11）」、`PROGRESS.md` 写「16 → 27 条」「单文件最大 150 行」「根行关掉 → 入口不请求」；`RESULT.md` 写 29 条、实际 `apply.ts` 189 行。`RESULT.md` 首行「基于 `e1aa3f1`」，实际 `508fe66` 的父提交是 `ae8861d`（`git log -1 --format=%P 508fe66`）。`PROGRESS` 的「入口不请求」还与 `BLOCKED §4`（合批 URL 仍会下载入口、只是不生效）自相矛盾。 | 见 `worklog/sh4/{PROGRESS,BLOCKED,RESULT}.md` |
| L6 | **`wp/sh4` 的「模块活跃」是 every，合入后的 `refactor/harness` 是 some → 合并后 SH4 的「关掉 harness-shell 后设计系统标签消失」不再成立。** `wp/sh4` 的 `packages/dsh-harness/src/kernel.ts:135` 用 `module.rowNames.every(...)`；`refactor/harness`（`060f86f`，合入前就在主线）改成 `module.rowNames.some(...)`（与 `libs/kernel/src/registry.ts:264` 的 any 口径对齐）。shell 模块有两行（`harness-shell`/`harness-leftpanel`），所以：**在 wp/sh4 上**关 `harness-shell` → `activeModules=["memory"]`、设计系统标签消失（我场景 B 实测）；**在合并分支上**关 `harness-shell` → `activeModules=["memory","shell"]`、标签仍是 `["设计系统","Memory"]`（我实测，见第四节）。合并后验收这条要么改成「两行都关」，要么把 `harness-shell` 与 `harness-leftpanel` 拆成两个模块，要么改回 every 并处理与 libs/kernel 的口径差。 | 第四节实测；`kernel.ts` 两分支 diff |
| L7 | **收尾口径**：我起过的 DSH/Chrome 都已退出，端口 13202 空（`run-check.sh` 第 8 节自查）；临时目录 `/home/xirizhi/work/tmp/2026-12-23/chk-sh4/` 已清掉，断言用的 JSON 与合并分支原始输出抄进了 `check/evidence/`。开发自己的 `/home/xirizhi/work/tmp/2026-12-23/iso-sh4` 我没动。 | `last-run.txt` 第 8 节 |

站得住的部分（详见第三节）：首屏 0 页面块、点开才请求且一页一块（恰好 2 块）；关行/根行消失；双来源并存与顺序；同 key 冲突实测「旧插件赢 + 一条 warn + 后续页面照常」且 0 error；英文界面页标签 `Design system` / `Memory`（真浏览器）；无 locale 服务回落（单测）；`module.json` 加 `layout` 确有必要（不声明时 `ctx.layout` 抛 `cannot get property "layout" without inject`）；3 处测试期望同步逐条核过、没有放宽；反向验证红→绿 5 种；门禁全绿。

---

## 二、每个包都要做的三件事

### 1. 读脚本找假检查

| 检查点 | 判断 |
| --- | --- |
| `packages/dsh-harness/test/entry.test.mjs` 13 条 | 11 条在 `node:vm` 里跑**真实 `dist/client.js`**（不是读源码文本）：我 R1 只改 `dist/client.js` 里的 warn 文案、不改源码，`注册表读不到` 那条立刻红（exit=1），还原绿。纯逻辑 2 条直接 import `entry/pages.ts` 与 `generated/modules.ts`。无 skip/todo、无 `|| true`、没有只 grep 文本的断言。 |
| 弱断言 | `首屏只引入口` 里有 `styles.length >= 1`、`dictionaries.size >= 1`（宽松），但同条里 `required`/`fetches`/`asyncChunks`/`pageEntries().length` 都是严格值；可接受。无 `assert.ok(x)` 式放过。 |
| 期望值来源 | 页面 key / 块名 / 导出名都从 `generated/modules.ts` 推导，没有写死页面清单。 |
| `modules/shell/test/shell.cockpit.test.mjs` 3 处 + import | 逐条见第三节 7。没有删测试、没有 skip、没有改其它 98 条；测试数仍 101。 |
| `tools/harness-manifest/test/bundle.test.mjs` | 未改（`git show 508fe66` 不含 `tools/**`）；它是清单驱动的。我 R4 让入口失去 `require.async`，它确实红（exit=1，`require.async`/页面块）。 |
| 开发的反向验证脚本 | `reverse-sync-import.mjs` 自己搭临时骨架跑真实 `bundle.test`，不是假检查；我另做了一遍（R4，见第三节 4）。 |
| 隔离实测脚本 | 真起 DSH（13195）+ Playwright + 真请求清单；请求断言用 `page.on('request')` 真事件；关行用用户层补丁而非改源码。没有假造。 |

### 2. 对照 SH4 任务书验收

| 验收 | 开发贴的证据 | 我的复核 | 结论 |
| --- | --- | --- | --- |
| 1. `dsh-harness:verify` exit 0，测试数 >16、0 fail 0 skip | RESULT：29/0/0 | 副本 `node --test tools/harness-manifest/test packages/dsh-harness/test` → **29 pass / 0 fail**（entry.test 13 条） | 成立（数字是 29，不是 BLOCKED/PROGRESS 写的 27） |
| 2. `manifest:check` / `build` / `eslint` exit 0 | RESULT 贴了 exit=0 | 副本里分别 exit=0（门禁节）；`eslint modules libs packages/dsh-harness` exit=0 | 成立 |
| 3. 八包 902/0/0、`agent:verify` exit 0（基线 12 包，dsh-harness 变大允许） | RESULT：7/7、12 包 1149 | 我没跑 `agent:verify`（会重跑 12 包，主会话说已确认）；我跑了 `mod-shell` 101/0/0 与 `dsh-harness` 29/0/0；工作树里八旧包无改动（`git show --stat 508fe66` 不含旧包） | 成立（agent:verify 沿用主会话确认；数字差异见第五节第 7 条） |
| 4. 隔离 DSH：首屏只入口、点开才请求块、关行消失且块不请求、根行关→开可重入、0 error、端口释放 | isolated-dsh.out 54 PASS | 我自己写的 3 场景 + 2 场景浏览器探测：**53/0** 与 **17/0**，端口 13202 每次释放；**根行「再打开」的真实行为与开发结论不同（L1）**；**合入分支上「关 harness-shell 标签消失」不成立（L6/第四节）** | 在 `wp/sh4` 上成立；合入分支上「关行消失」要按 L6 重验 |
| 5. 反向验证红→绿两段 | sync-import 5 PASS、场景 A/B 关行 | 我重做 6 种破坏：只改 dist、去 try/catch、mergePages 模块优先、同步 import、命名空间改错、关行过滤失效；**除「去 try/catch」外都红且红在预期那条**（L2） | 部分成立（红→绿能力真实；去 try/catch 这条测试抓不住） |

### 3. 地界与提交

`git show --stat 508fe66` 只动：`packages/dsh-harness/src/client/**`（入口）、`packages/dsh-harness/test/entry.test.mjs`、`modules/shell/src/client/**`（驾驶舱 + 左侧面板接口）、`modules/shell/module.json`、`modules/shell/test/shell.cockpit.test.mjs`、`packages/dsh-harness/src/generated/modules.ts`。未动 `tools/**`、`libs/**`、旧包、`packages/dsh-harness/tests/pages/**`、`kernel.test.mjs`。`5cbc848` 只含 `docs/plan/worklog/sh4/**`。**地界成立。**

---

## 三、重点探测逐条（我跑的）

### 1. 首屏真的只有入口、点开才一页一块（场景 A，端口 13202，只装 `dsh-harness`）

```
.. 首屏（未点驾驶舱）dsh-harness 请求 —— ["/plugins/??…,dsh-harness/client.js,…&rev=…"]
.. 首屏全部页面块 —— []
PASS 首屏请求了入口（合批 URL 里含 dsh-harness/client.js）
PASS 首屏没有任何 dsh-harness 页面块 —— []
PASS 首屏控制台 0 error —— []
..
PASS 驾驶舱存在且标签 = 注册表模块页 —— ["设计系统","Memory"]
PASS 点开驾驶舱后默认标签的块被请求 —— ["/plugins/dsh-harness/client.DesignSystemPage.js"]
PASS 还没点 Memory 时 Memory 的块未被请求 —— ["/plugins/dsh-harness/client.DesignSystemPage.js"]
PASS 设计系统页渲染（新页面标记 data-harness-page="shell:design-system"）
PASS 点 Memory 标签后才请求 Memory 的块 —— ["…client.DesignSystemPage.js","…client.MemoryPage.js"]
PASS 一页一块：恰好两页的块各请求一次，没有多余块
PASS 入口只加载一次（client.js 请求数 1）
```
入口是 DSH 的**合批 URL**（不是单独请求），首屏 0 个 `client.<Name>.js`；一页一块、无多余块。源码层面：`dist/client.js` 只 `require("react")`/`require("react/jsx-runtime")` 2 处、`require.async` 恰好 2 处（= 页面数 2）、不含 `data-harness-page": "` / `data-dsh-design-system` 页面标记（静态节）。

### 2. 双来源 + 关行消失（场景 B：`dsh-harness` + 旧 `dsh-plugin-updater`）

```
.. 双来源标签栏 —— ["设计系统","插件更新","Memory"]
PASS 标签栏同时有模块页（设计系统 / Memory）
PASS 标签栏同时有旧插件页（插件更新）
PASS 标签顺序按 order（设计系统 5 < 插件更新 40 < Memory 91）
PASS 旧插件页（插件更新）能点开并渲染
PASS 模块页（设计系统）能点开并渲染（新页面标记）
PASS 模块页（Memory）能点开并渲染
-->
.. 关 harness-shell 后 activeModules —— ["memory"]
.. 关 harness-shell 后标签栏 —— ["插件更新","Memory"]
PASS 关 harness-shell 后「设计系统」模块页消失
PASS 关 harness-shell 后旧插件页「插件更新」仍在
PASS 关 harness-shell 后 Memory 模块页仍在
PASS 关 harness-shell 后设计系统的块没有被请求 —— []
PASS 关 harness-shell 后 Memory 的块按需被请求（点 Memory 标签后才请求）
PASS 关 harness-shell 后旧插件页仍能点开渲染
PASS 关 harness-shell 后 Memory 页能渲染
PASS 关 harness-shell 后控制台 0 error
```
（我第一版脚本在关行页里没点 Memory 就断言它的块被请求，那次失败是我脚本的错——默认标签是「插件更新」（order 40 < Memory 91），已修正为点 Memory 后再断言；产品行为正确。）

### 3. 同 key 冲突（场景 C：`dsh-harness` + 旧 `dsh-design-system`，两者都注册 `cockpit.page` key `design-system`）

```
.. 注册表 activeModules —— ["memory","shell"]
.. 同 key 冲突标签栏 —— ["设计系统","Memory"]
.. 同 key 场景：控制台 warning —— ["[dsh-harness] 页面 shell:design-system 已被同 key 的既有登记占用（插槽/旧插件优先），跳过模块页面"]
.. 同 key 场景：控制台 error —— []
.. 点 design-system 后页面里的标记 —— {"newPage":0,"dsRoot":1,"dsgOldMarker":2}
PASS 同 key 冲突不中断后续页面登记：Memory 标签存在
PASS 同 key 冲突后 Memory 页能点开并渲染
PASS 同 key 冲突：控制台 0 error
PASS 同 key 冲突：没有「读取模块注册表失败」
```
**lead 问的两条都成立**：旧插件（先注册）赢，新模块页被跳过、**只有一条 warn**、没有 `keyed slot … already has an entry` 的 error、旧页真的渲染（`newPage=0`）、**Memory 仍登记且能渲染**（循环没被中断）、不再误报「读取模块注册表失败」。我另外用 `vm-probes` 把冲突/抛错**放到第一页**（旧插件占 `harness-memory`、或让第一页 register 抛错），后面的 `design-system` 都照常登记（12/12，包括 warn 与「不误报注册表失败」）。

### 4. 可重入（场景 A4 + F；根行 = 用户层补丁 `- id: dsh-harness / disabled: true`，Loader 自己重合成）

运行中关根行（不刷新）3.5s 后：
```
{"cockpitRoots":0,"cockpitStyles":0,"leftpanelStyles":0,"sidebarButtons":0,"tabs":[]}
PASS 运行中关根行 → 驾驶舱与侧栏入口消失
```
再开根行（删补丁），**不刷新**：
```
.. 再打开后 activeModules —— ["memory","shell"]
.. 运行中再开根行 4s 后（未点侧栏） —— {"cockpitRoots":0,"cockpitStyles":1,"leftpanelStyles":1,"sidebarButtons":1,"tabs":[]}
.. 再开根行后点侧栏入口 —— clicked=驾驶舱 snapshot={"cockpitRoots":1,"cockpitStyles":1,"leftpanelStyles":1,"sidebarButtons":1,"tabs":["设计系统","Memory"]}
PASS 运行中关根行再打开（不刷新）后：点侧栏入口能恢复驾驶舱
PASS 运行中关/开根行没有控制台 error（含 SyntaxError）
PASS 如果恢复了，注入不重复（style 各 1 个）
```
即：**客户端模块被重新 apply（style 各 1、侧栏入口 1、左侧面板 1），再点一下驾驶舱就恢复面板与标签，无 `SyntaxError`、无重复注入**。开发的「运行中热恢复不行、恢复走重新加载」（RESULT 第 153-155 行）不准确（L1）。重新加载后同样恢复：`{"cockpitStyles":1,"leftpanelStyles":1,"cockpitRoots":1,"sidebarCockpit":1}`、标签 `["设计系统","Memory"]`、0 error。

### 5. 测试真假（副本里改坏 → 红 → 还原；`reverse-probe.sh`）

```
R1 只改 dist/client.js（不改源码）            → entry.test exit=1，红在「注册表读不到」；还原 exit=0
R3 mergePages 改「模块优先」                 → exit=1，红在「同 key 冲突…」；还原 exit=0
R4 页面改同步 import（tsdown 虚拟模块）        → 构建 exit=1（dist/client.js 只有 0 处 require.async，少于页面数 2）
                                              → bundle.test exit=1（require.async/页面块）；entry.test exit=1（3 条红）；还原全绿
R5 入口标签命名空间改成错的名字               → exit=1，红在「页面标签走 locale…」；还原 exit=0
R6 selectPages 不再按 activeModules 过滤      → exit=1，红在「关掉模块行…」；还原 exit=0
R2 去掉每页 try/catch                        → entry.test 仍 exit=0  ← GAP（L2）
```
结论：`entry.test.mjs` 真跑 `dist`、反向能力真实；但**「每页 try/catch 不中断」这条测试抓不住**（R2）。同 ctx 二次 apply 未由单测覆盖（L3）。

### 6. i18n

- `libs/kernel/src/locale.ts:49` 有 `'page.design-system.title': text('设计系统','Design system')`，`:54` 有 `'page.plugin-updater.title'`；`Memory` 页 key `harness-memory` 不在表里 → 回退 `module.json` 的 `Memory`（符合设计）。
- 命名空间两侧一致：`entry/labels.ts` `PAGE_TITLES_NAMESPACE = 'dsh-harness:pages'` == `cockpit/constants.ts` 同名常量。
- 单测覆盖 zh / en / 无 locale 服务三态（`entry.test.mjs` 最后一条；`noLocale` 时走内核 `createTranslator` 默认中文）。
- **英文真浏览器实测（开发没做）**：Playwright `context locale='en-US'`，只装 `dsh-harness`：`html lang=en`，标签栏 `["Design system","Memory"]`，无残留中文，点开渲染，0 error，无「读取模块注册表失败」warn。
- 字典注册/清理：`createPageTitleLookup` 用 `ctx.effect(() => locale.register(...))`；真实 DSH 的 `locale.register` 对同一 `(ns, locale)` 重复注册会抛错，但重放路径（F）先清理再注册，实测无错、无重复。

### 7. 地界与改动逐条

- `entry.tsx` 拆分：`entry.tsx` 30 行；子文件最大 189 行（`apply.ts`），全部 ≤ 400。
- `modules/shell/test/shell.cockpit.test.mjs` 3 处（`git show 508fe66`）：
  1. styles：`bundle.styles.length===1` → 按标记各断言恰好 1 个（`data-dsh-harness-cockpit` 1 个 + `data-plugin=dsh-leftpanel` 1 个）。入口确实注入 2 个 style，**等价且总数为 2**；小盲点：没有断言「不带这两个标记的多余 style」，但在该 vm 里只有这两个生产者。
  2. 存储键：`[...keys]===[ACTIVE_KEY]` → 过滤掉 `dsh-leftpanel:hidden`/`dsh-leftpanel:collection` 后断言 `[ACTIVE_KEY]`，即「全部键恰好是这 3 个」。比原来**更严**，不是放宽；小盲点：不区分键是谁写的（驾驶舱若写 `dsh-leftpanel:hidden` 仍过）。
  3. locale 用例：旧断言「en 下页标签仍是设计系统」→ 新断言 en 为 `KERNEL_MESSAGES['page.design-system.title'].en`（`Design system`）、Memory 仍 `Memory`、zh 为中文，并 `import { KERNEL_MESSAGES }`。这是 lead 20:50 的 i18n 要求（旧断言与新要求相反），属**期望方向变更**，不是放宽；我另在真浏览器验了同一行为（第 6 节）。
- `modules/shell/module.json` 的 `client.inject` 加 `layout`：**必要**。`mount.ts:78` 读 `ctx.layout`；真实 Cordis（`@deepseek-ai/cordis/src/reflect.ts:196`）对未 inject 的服务访问抛 `cannot get property "layout" without inject`。我用 Cordis 风格 ctx 代理跑真实 `dist/client.js`：声明含 `layout` → 0 安装失败；把 `layout` 从 inject 拿掉 → `[dsh-harness] 模块 shell 的浏览器贡献安装失败：Error: cannot get property "layout" without inject`（且驾驶舱已装上、只有左侧面板失败）。`package.json` 的 `dsh.client.inject` 原本就有 `@deepseek-ai/dsh-client-ui-layout`。

### 8. 残留 / 门禁（副本里跑）

```
PASS 工作树除 docs/plan/checks/sh4/ 外干净
PASS 门禁 manifest-check exit=0
PASS 门禁 build exit=0
PASS 门禁 inventory-check exit=0   （130 uses / 54 names）
PASS 门禁 contract-guard exit=0    （不可变 41 条失败 0）
PASS 门禁 deps exit=0              （1559 modules，0 violations）
PASS 门禁 eslint exit=0
PASS 门禁 design-baseline / design-lint / design-tokens exit=0
PASS 端口 13202 未监听
PASS 没有残留的本端口 DSH 进程（dsh/lib/bin.js web --port 13202）
```
说明：我没有在**工作树**里跑 `manifest:check`/`build`/门禁（会写 `dist/`、`.nx` 缓存）；这些都在 `chk-sh4/repo` 副本里跑，副本由工作树 reflink 复制，结果等价。工作树自己的 `dist` 与提交一致（我核对过 `dist/client.js` 的形状：2 处 `require.async`、2 个页面块、只 require react）。

---

## 四、合入分支 `refactor/harness` 实测（合并时多看一眼）

在一份工作树拷贝（`chk-sh4/merged-test`，`git checkout -f --detach refactor/harness` → `49ed675`，再 `build`；注意：那份拷贝沿用共享 gitdir，`git checkout` 会动到真实工作树的 HEAD——我踩过一次，已把真实工作树切回 `wp/sh4` 并核对 `git status` 为空；`run-check.sh` 现在用独立 git 仓库，不再有这个问题）里只装合并分支的 `dsh-harness`，做了一次最小隔离实测（端口 13202，`iso/home-merged`，原始输出 `check/evidence/merged-branch-*.out`；脚本是一次性的，没入库，复现步骤见本节末）：

```
plugin add exit 0
before: activeModules= ["memory","shell"]
after harness-shell disabled: activeModules= ["memory","shell"]
tabs after harness-shell disabled (merged branch)= ["设计系统","Memory"]
port still listening: false
```
也就是说，**合并分支上单独关 `harness-shell` 不会让设计系统标签消失**（`kernel.ts` 已改成 `some`，`harness-leftpanel` 行还活跃 → shell 仍算活跃）。把两行都关掉时：

```
after harness-shell disabled: activeModules= ["memory"]
cockpitRoots= 0 styles= 1
sidebar nav buttons= ["集合","插件","驾驶舱",…]
```
（两行都关 → shell 不活跃、`activeModules=["memory"]`；驾驶舱 style 仍 1 个，说明外壳的客户端贡献仍随入口装——与 L4 一致。该次 `tabs` 为空是我那段脚本点入口的自动化问题（集合模式下的按钮名），不是产品行为。）

结论：`wp/sh4` 的验收 4「关掉 harness-shell 标签消失」只在 `wp/sh4`（every）成立；**合并后要么把测试改成关两行、要么拆模块、要么改回 every**（L6）。另外合并后测试数变成 dsh-harness 30 / mod-shell 84 / 基线 1133：与 `wp/sh4` 的 29 / 101 不同，来源是合并分支上 `modules/shell/test/shell.leftpanel.host.test.mjs` 被更早的 `2309110`（「删重复宿主测试」）删掉、以及 `kernel.test.mjs` 随 `060f86f` 多 1 条——不是 SH4 引入的差异。

**安全复现（不要再在拷贝里 `git checkout` 分支——共享 gitdir 会改真实工作树的 HEAD）：**
1. `cp -a <wp/sh4 工作树> /home/xirizhi/work/tmp/2026-12-23/chk-sh4/merged-test`；
2. 只覆盖合并分支相对 `wp/sh4` 不同的 5 个文件（`git -C /home/xirizhi/Projects/dsh-plugins diff --stat wp/sh4 refactor/harness -- modules packages/dsh-harness` 的结果）：
   `git -C /home/xirizhi/Projects/dsh-plugins show 49ed675:<file> > <copy>/<file>`（`kernel.ts`/`kernel.test.mjs`/`modules.ts`/`module.json`），再 `rm <copy>/modules/shell/test/shell.leftpanel.host.test.mjs`；
3. `cd <copy> && node tools/harness-manifest/build.mjs`；
4. 隔离 home 里 `node <dsh>/lib/bin.js plugin --profile web add <copy>/packages/dsh-harness`，写用户层补丁 `- id: harness-shell / disabled: true`，起 DSH（`--port 13202`），读 `GET /api/harness/registry` 的 `activeModules`，Playwright 开驾驶舱读 `.dwc-tab`。我得到的就是上面两段输出。

## 五、给主会话的建议（每条一句）

1. 交接结论里把「运行中根行关→开不能热恢复、要刷新」改成：**运行中关根行界面消失；再开根行模块自动重装（不重复注入、0 error），再点一次驾驶舱即恢复**（L1）——别写成 M0 V1 的「页面缓存不自动更新」。
2. 在 SH4 的验收/交接里给「每页 try/catch 不中断后续页面登记」加限定：**行为已用隔离 DSH（同 key 冲突）与独立 vm 探测（第一页冲突/抛错）验证成立，但 `entry.test.mjs` 现有 13 条抓不住它**（L2）；下次改这段时要么把失败页放第一页、要么加一个「后面还有一页」的断言。
3. 不要引用 `BLOCKED.md`/`PROGRESS.md` 的 27 条与「150 行」；实际是 **dsh-harness 29 条（16+13）、entry 最大 189 行**；`RESULT.md` 的基线哈希应是 `ae8861d`（L5）。
4. 可重入的「同一 ctx 二次 apply」目前只有浏览器重放这一层实证，单测只覆盖新沙箱（L3）；如果后续要改入口的清理逻辑，请补一条同 ctx dispose→apply 的测试（或明确 DSH 不会走这条路）。
5. 关掉模块行只关页面登记，不关模块客户端贡献（L4）；写文档时别外推成「模块的浏览器代码不加载」。
6. **合并后立刻重验「关行消失」**：`refactor/harness` 的 `kernel.ts` 已是 `some`（L6），单独关 `harness-shell` 不会让设计系统标签消失（实测 `activeModules=["memory","shell"]`、标签 `["设计系统","Memory"]`）；要按 SH4 验收 4 的口径测，得把 `harness-shell` 与 `harness-leftpanel` 两行都关，或者把 leftpanel 拆成独立模块，或者决定回到 every（后者会与 `libs/kernel` 的 any 口径不一致）。
7. 基线重录按 `BLOCKED §1` 由主会话做：`dsh-harness` 16 → 29（`tools/baseline/verify-baseline.json` 还是 1136；RESULT 说 agent:verify 实际 1149）。合入后数字（dsh-harness 30 / mod-shell 84 / 基线 1133）与 `wp/sh4`（29 / 101）的差已核对来源：`modules/shell/test/shell.leftpanel.host.test.mjs` 在主线更早的 `2309110` 被删（17 条）、`kernel.test.mjs` 随 `060f86f` 多 1 条——不是 SH4 的问题。
8. `dsh-api` 行号：`inventory:check` 在 `5cbc848` 上绿（130 uses / 54 names），但 `BLOCKED §2` 说得很对——任何在 `modules/shell/src/client/cockpit/install.ts` 的 115/118、132/135 行之前增删代码，或改 `leftpanel/mount.ts` 的 78 行，都要重跑 `--write`；合并时若 rebase 挪了行号请重生成而不是手改。
9. 主会话合并时如果动了 `modules/*/module.json` 的 `client.inject`，请保留 `layout`（见第三节 7），否则左侧面板会在真实 DSH 里安装失败（只 warn、界面少半边）。

---

## 六、交付

- 检查脚本：`docs/plan/checks/sh4/check/run-check.sh`（总入口，从零重跑；删掉 `chk-sh4` 也能跑）、`reverse-probe.sh`、`vm-probes.mjs`、`isolated-probe.mjs`、`browser-probe2.mjs`；合并分支那条是一次性实测（输出在 `check/evidence/merged-branch-*.out`）。
- 最后一次 `run-check.sh` 输出：`docs/plan/checks/sh4/check/last-run.txt`（`31 PASS / 0 FAIL`，另有 1 条 GAP 在反向验证 R2）。
- 断言证据：`docs/plan/checks/sh4/check/evidence/`（首屏/一页一块/关行/双来源/同 key/根行关开/英文界面/合并分支的 JSON 与原始输出）。临时目录 `/home/xirizhi/work/tmp/2026-12-23/chk-sh4/` 已整体删除；端口 13202 与 `dsh/lib/bin.js web --port 13202` 进程已清空（见 `last-run.txt` 末尾）。
- 未改开发文件一个字节；未 push、未打 tag、未全局安装、未读写 `~/.dsh`、未访问 13080/3080、未碰 `dsh-dev` 容器、未跑 `tools/baseline/record.mjs`。
