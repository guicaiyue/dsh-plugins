# SH4 · RESULT（外壳 · 浏览器入口 + 驾驶舱双来源 + 页面标签 i18n）

分支 `wp/sh4`，代码提交 **`508fe66`**（工作记录另提交）；基于 `e1aa3f1`（SH1/SH1b/SH2/SH3 已合入）。

## 做了什么

| 文件 | 变化 |
| ---- | ---- |
| `packages/dsh-harness/src/client/entry.tsx`（30 行） | 顶层只留 `name` / `inject` / `apply`；`apply` 只调 `applyHarness(ctx, { modules, moduleClients, pageLoaders })` |
| `packages/dsh-harness/src/client/entry/apply.ts`（189） | 装模块贡献 + 读注册表登记活跃模块页面；每页各自 try/catch；同 key 被占 → 跳过 + warn（不中断循环）；`slots.inject` 释放句柄 + `ctx.effect` 清理；标签 thunk 绑定 `dsh-harness:pages` |
| `packages/dsh-harness/src/client/entry/pages.ts`（78） | 纯逻辑：`readActiveModules` / `readRootActive` / `selectPages` / `pageLoaderKey` |
| `packages/dsh-harness/src/client/entry/page-host.tsx`（61） | `PageHost`：渲染时才 `require.async` 本页块；加载/错误占位（`data-harness-page-loading/error`） |
| `packages/dsh-harness/src/client/entry/labels.ts`（50） | 入口标签 thunk：`ctx.locale.bind('dsh-harness:pages')`，没有就退回 module.json 的 label（不引内核，避免 tsc `.ts` 后缀问题） |
| `packages/dsh-harness/src/client/entry/types.ts`（62） | 入口 ctx / 清单 / 加载器类型面 |
| `modules/shell/src/client/install.ts`（41） | 外壳浏览器贡献 = 驾驶舱 + **`mountLeftpanel(ctx)` 一次**（`ctx.effect` 里挂 `handle.dispose()`；`type:app` 不能静态 import `modules/*`，所以只能经 `virtual:harness-client-modules` 的 `install(ctx)` 由入口调用） |
| `modules/shell/src/client/cockpit/pages.ts`（207） | 新增 `pagesFromSlotEntries`（旧插件 `cockpit.page` 条目）、`mergePages`（**先到优先**，统一 order/label/key 排序）、`pageTitleKey` / `localizePageLabels` |
| `modules/shell/src/client/cockpit/registry.ts`（239） | 新增 `createCockpitSources`：双来源合并进 store（订阅 `slots.subscribe('cockpit.page')` + `locale.subscribe`）、页面标题字典 `dsh-harness:pages`（内核 `KERNEL_MESSAGES` 的 `page.<key>.title`）与注册表那半的本地化 |
| `modules/shell/src/client/cockpit/constants.ts` | 加 `PAGE_TITLES_NAMESPACE = 'dsh-harness:pages'` |
| `modules/shell/src/client/cockpit/install.ts` | 行数不变的接线：`const sources = createCockpitSources(ctx, store)`，fetch 成功后 `sources.setRegistry({rootActive, pages})` / 失败 `sources.setError(detail)`（保持 `slots.inject('main'/'sidebar.panellist')` 行号，见 BLOCKED §2） |
| `modules/shell/module.json` + `src/generated/modules.ts` | `client.inject` 加 `layout`（`ctx.layout` 未声明 inject 时 Cordis 直接抛 `cannot get property "layout" without inject`，SH4 隔离实测）；`CLIENT_INJECT = ["slots","locale","layout"]`（`manifest:write` 生成） |
| `modules/shell/src/client/leftpanel/mount.ts` | 常量 `LEFTPANEL_CLIENT_INJECT` 同步加 `layout`（注释一行等价，行号不变） |
| `packages/dsh-harness/test/entry.test.mjs`（新增，13 条） | 纯逻辑 2 条 + vm 跑真实 `dist/client.js` 11 条：首屏只入口、页面块按需、关行、根行不活跃、注册表失败、双来源（并存/同 key 冲突/关行只掉模块页）、单页抛错不中断、locale 标签（zh/en/无 locale）、可重入 |
| `modules/shell/test/shell.cockpit.test.mjs` | **SH2 的测试**随 SH4 入口 compose 变化同步 3 处期望（见下） |

入口相关单文件最大 **189 行**（< 400）；入口产物 `dist/client.js` 只 `require("react")` / `require("react/jsx-runtime")`，2 处 `require.async`，无页面 DOM 标记。

## 验收 1：`dsh-harness:verify`（16 → 29 条）

```
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache ; echo exit=$?
exit=0
$ node --test tools/harness-manifest/test packages/dsh-harness/test
ℹ tests 29  ℹ pass 29  ℹ fail 0  ℹ skipped 0
```

（`pnpm -s nx run dsh-harness:verify --skip-nx-cache` 的完整输出见 `/tmp/sh4-harness-verify.out`：
`Successfully ran target verify for project dsh-harness and 10 tasks they depend on`。）

## 验收 2：manifest:check / build / eslint

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache ; echo exit=$?   → exit=0
$ pnpm -s nx run dsh-harness:build --skip-nx-cache ; echo exit=$?            → exit=0
$ pnpm exec eslint packages/dsh-harness modules ; echo exit=$?               → exit=0（0 error 0 warning）
$ pnpm -s nx run dsh-harness:typecheck --skip-nx-cache ; echo exit=$?        → exit=0
$ node libs/dsh-api/scripts/inventory.mjs --check                            → inventory:check ok（130 uses / 54 names）
```

## 验收 3：八包 verify + `pnpm agent:verify`

```
$ pnpm -s nx run mod-shell:verify --skip-nx-cache ; echo exit=$?   → exit=0（101 条，0 fail）
$ pnpm agent:verify ; echo exit=$?
agent:verify → OK
摘要: 7/7 道门禁通过；12 个包 1149 个测试（fail=0, skipped=0）
  gate         nx-verify       — exit=0 · 12 个包 · 1149 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
  package      dsh-harness     — tests=29 · 基线 16，+13（基线可更新）
  package      mod-shell       — tests=101 · 基线 101
  package      dsh-cockpit/…   — 15 / 69 / 14 / 83 / 360 / 34 / 110 / 217（与基线一致，八包合计 902）
  baseline     [info] 当前实际合计 1149 · 基线文件记的是 1136 · 1 个包实际数大于基线（16→29）
```

八旧包没有改动（仍 902/0/0）；`mod-shell` 101（其中 3 条断言同步，见下）。

## 验收 4：隔离 DSH 实测（端口 13195 / `iso-sh4/home`）

脚本 `docs/plan/worklog/sh4/isolated-dsh.mjs`（开头无条件 `export DSH_HOME=<隔离目录>` 并逐子进程复核；
`ss -ltnp` 与 kill 进程组收尾）；输出 `isolated-dsh.out`，原始证据在
`/home/xirizhi/work/tmp/2026-12-23/iso-sh4/evidence/`。

```
$ node docs/plan/worklog/sh4/isolated-dsh.mjs
...
SH4 isolated: 54 PASS / 0 FAIL
```

### 首屏请求清单（场景 A：只装 dsh-harness；未点驾驶舱）

```
.. 首屏（未点驾驶舱）dsh-harness 请求 —— ["/plugins/??@deepseek-ai/dsh-client-ui-agent-team/client.js,…,dsh-harness/client.js,…,@deepseek-ai/dsh-deepseek-chat-import/client.js&rev=ca32764ef586"]
PASS 首屏请求了入口 client.js
PASS 首屏没有任何页面块请求 —— []
PASS 首屏控制台 0 error
```

入口是 DSH 的合批 URL `/plugins/??…,dsh-harness/client.js,…&rev=…`（客户端模块图按包预载）；**首屏没有任何
`client.<名字>.js` 页面块请求**（`first-screen-requests.json`）。

### 页面块按需（点开才请求）

```
.. 打开驾驶舱的路 —— direct
PASS 驾驶舱存在且标签 = 注册表模块页 —— ["设计系统","Memory"]
PASS 点开驾驶舱后默认标签（设计系统）的块被请求 —— ["/plugins/dsh-harness/client.DesignSystemPage.js"]
PASS 还没点 Memory，Memory 的块未被请求 —— ["/plugins/dsh-harness/client.DesignSystemPage.js"]
PASS 设计系统页渲染
PASS 点 Memory 标签后才请求 Memory 的块 —— ["/plugins/dsh-harness/client.DesignSystemPage.js","/plugins/dsh-harness/client.MemoryPage.js"]
PASS Memory 页渲染
PASS 入口只加载一次（client.js 请求数 1）
PASS A 全开：控制台 0 error
```

（`page-harness-all-on.json`；隔离 home 的左侧面板集合模式按宿主文件口径关掉：`left-panel.json` 的
`collection.enabled=false`，侧栏行直接可点——见 BLOCKED §4。）

### 关行消失（反向验证 B：用户层补丁 `disabled: true`）

用户层补丁 `- id: harness-shell` + `disabled: true`（不重启，Loader 自己重合成）：

```
PASS 关行后 activeModules 只剩 memory —— ["memory"]
.. 关 harness-shell 后标签 —— ["Memory"]
.. 关 harness-shell 后页面块请求 —— ["/plugins/dsh-harness/client.MemoryPage.js"]
PASS 关掉 harness-shell 后「设计系统」标签消失
PASS 关行后「Memory」标签仍在
PASS 关行后设计系统的块没有被请求
PASS 关行后 Memory 的块按需被请求
PASS 关行后控制台 0 error
```

（`page-harness-shell-off.json`；`registry-harness-shell-off.json`。）

### 根行关掉再打开（可重入）

根行关掉（用户层 `- id: dsh-harness` + `disabled: true`，等注册表路由真的 401 再开新页面）：

```
.. 根行关掉后 /api/harness/registry —— status=401
.. 根行关掉后 dsh-harness 请求 —— []
.. 根行关掉后页面里入口的痕迹 —— {"cockpitStyles":0,"leftpanelStyles":0,"cockpitRoots":0,"sidebarCockpitRows":0}
PASS 根行关掉后驾驶舱侧栏入口消失（界面全消失） —— entryCount=0
PASS 根行关掉后没有任何页面块请求 —— []
PASS 根行关掉后入口没有生效（无驾驶舱 style / 面板 / 侧栏入口 / 左侧面板注入）
PASS 根行关掉后控制台 0 error
```

删补丁再打开：

```
.. 根行关掉再打开后的注入计数 —— {"cockpitStyles":1,"leftpanelStyles":1,"cockpitRoots":1,"harnessStyles":2,"sidebarCockpitRows":1}
PASS 根行关掉再打开后驾驶舱恢复（标签回来） —— ["设计系统","Memory"]
PASS 再打开后控制台 0 error（无 SyntaxError / 未捕获异常）
PASS 驾驶舱 style 恰好 1 个（不重复注入）
PASS 左侧面板 style 恰好 1 个（不重复注入）
PASS 驾驶舱面板恰好 1 个
PASS 右侧栏入口「驾驶舱」只有 1 条（不重复登记）
PASS 入口注入的 style 合计 2 个（驾驶舱 1 + 左侧面板 1）
PASS 左侧面板挂载后与宿主对账（请求了 /api/left-panel/state）
```

（`root-row-reopen.json`。）

如实记录：**运行中（不刷新页面）关/开根行**——关掉 3s 后 `.dwc-root` 与侧栏入口消失（客户端卸载），
再打开 3s 后 `.dwc-root` 仍为 0（浏览器不会自动重放客户端模块；M0 V1「页面缓存不自动更新」的同一结论），
控制台 0 error。恢复走重新加载（上面的计数即重载后实测）。

### 双来源（场景 B：`dsh-harness` + 旧插件 `dsh-plugin-updater`）

```
.. 注册表里的模块页面标签 —— ["Memory","设计系统"]
.. 双来源标签栏 —— ["设计系统","插件更新","Memory"]
PASS 标签栏同时有模块页（设计系统 / Memory）
PASS 标签栏同时有旧插件页（插件更新，来自 cockpit.page 槽）
PASS 标签顺序按 order（设计系统 5 < 插件更新 40 < Memory 91）
PASS 旧插件页（插件更新）能点开并渲染
PASS 点开旧插件页没有新增任何 dsh-harness 页面块请求 —— before=["/plugins/dsh-harness/client.DesignSystemPage.js"] after=["/plugins/dsh-harness/client.DesignSystemPage.js"]
PASS 设计系统（模块页）能点开并渲染
PASS 设计系统的块按需请求
PASS Memory（模块页）能点开并渲染
PASS B 全开：控制台 0 error
PASS 关 harness-shell 后 activeModules 只剩 memory —— ["memory"]
.. 关 harness-shell 后双来源标签栏 —— ["插件更新","Memory"]
PASS 关模块行后只有模块页「设计系统」消失
PASS 关模块行后旧插件页「插件更新」仍在
PASS 关模块行后设计系统的块不再被请求 —— []
PASS 关模块行后旧插件页仍能点开渲染
PASS 关模块行后 Memory 页仍能点开
PASS 关模块行后控制台 0 error
```

（`dual-all-on.json` / `dual-shell-off.json` / `registry-dual.json`。）
「插件更新」不在注册表 `modules` 里（`registryLabels=["Memory","设计系统"]`），它来自旧插件在运行期
`ctx.slots.register({ name:'cockpit.page', key:'plugin-updater', order:40, label:()=>t('title') }, …)` 的条目；
关掉 `harness-shell` 行后只有模块页消失，旧插件页仍在。

## 验收 5：反向验证红 → 绿

### A. 把页面改成同步 import（副本）→ `bundle.test` 红 → 还原绿

`docs/plan/worklog/sh4/reverse-sync-import.mjs`（输出 `reverse-sync-import.out`）：抄一份
`tsdown.client.config.mjs` 到 `.sh4-reverse-sync.config.mjs`（跑完即删），只改 `virtualPages` 为静态
`import * as pageLoaderN` + `outDir` 到临时目录；再用最小临时仓库骨架跑真实的
`tools/harness-manifest/test/bundle.test.mjs`：

```
PASS 同步 import 副本构建成功（副本产物在临时目录） —— exit=0
PASS 副本产物确实是同步 import：入口没有 require.async 调用，也没有页面块 —— files=["client.js"]
✔ 浏览器端只有一个入口模块：client.js 是唯一不带 chunk 的产物
✖ 每个页面各占一个按需块，入口用 require.async 引用且不含页面专有内容
ℹ tests 3  ℹ pass 2  ℹ fail 1
PASS 同步 import 副本 → bundle.test 红（退出码非 0） —— exit=1
PASS 红的理由指向「缺少页面块 / 没有 require.async」（不是别的原因）
✔ 每个页面各占一个按需块，入口用 require.async 引用且不含页面专有内容
ℹ tests 3  ℹ pass 3  ℹ fail 0
PASS 真实产物 → bundle.test 绿（退出码 0） —— exit=0
SH4 reverse-sync-import: 5 PASS / 0 FAIL
```

红的具体断言：`AssertionError [ERR_ASSERTION]: 缺少页面块 client.DesignSystemPage.js（现有：client.js）`
（副本过不了清单的按需块检查）；把工作树真实 `dist` 拷进同一个骨架后 3/3 绿。

### B. 用户层补丁写 `disabled: true` → 标签消失、块不请求

见上面「关行消失」与「双来源 · 关 harness-shell」两段（场景 A / B 各一次实测）。

## 同 key 冲突与单页失败（lead 20:50 两条实据的修法）

- **优先级（lead 定）：插槽/旧插件优先、先注册者胜**。入口 `registerPages` 登记前先看
  `slots.entriesOfSlot(page.slot)` 有没有同 key 的既有条目 → 有就 `warn` 跳过模块页（诊断：
  `页面 shell:design-system 已被同 key 的既有登记占用（插槽/旧插件优先），跳过模块页面`），
  否则 `slots.register`；**每页各自 try/catch**，单页失败只 warn 并继续登记其余页面，不再整批中断，
  也不再被误报成「读取模块注册表失败」。驾驶舱 `mergePages(slotPages, registryPages)` 同 key 保留先到的。
- 单测：`双来源：同 key 冲突时插槽/旧插件优先；入口跳过该模块页并 warn，其余页面照常登记`、
  `单页登记抛错不中断其余页面（每页各自 try/catch）`（用 `registerThrowsForKey` 模拟
  `keyed slot "cockpit.page" already has an entry for key …`）。
- 隔离实测里 `dsh-harness` 与旧 `dsh-design-system` 同时装的情形由 lead/SH1 检查覆盖；这里用
  `dsh-plugin-updater`（不同 key）验证并存 + 用单测覆盖同 key 冲突。

## 页面标签 i18n（lead 20:50 第二条）

- 驾驶舱 `createCockpitSources` 把内核共享文案表 `KERNEL_MESSAGES` 里 `page.<key>.title`
  （旧包同口径：design-system / plugin-updater / … 中英都有）注册进 DSH `locale` 命名空间
  **`dsh-harness:pages`**（`ctx.effect` 可清理）；`bind` 出来的译者按当前语言取值；
  没有 locale 服务时退回内核 `createTranslator`（默认中文）。
- 入口登记的 `label: () => labelPage(page)` 绑定同一个命名空间（`entry/labels.ts`）：
  标签是 thunk，切语言时驾驶舱 `locale.subscribe` 重算。命名空间里没有这一页（例如 Memory 示例页）
  → 退回 `module.json` 的 label（`Memory`）。
- 注册表那一半（入口登记还没到位的窗口）也在 `createCockpitSources.publish` 里按同一张表本地化；
  槽里的旧插件页面保持它自己的 label（旧插件自己本地化）。
- 单测：`页面标签走 locale（驾驶舱合并页面时本地化）：en 下是 Design system…`（zh / en / 无 locale
  三态，且入口 label thunk 与驾驶舱命名空间常量一致才拿得到 en）；`shell.cockpit.test.mjs` 的
  locale 用例同步为 en 下 `Design system`、Memory 退回 `Memory`。
- 未做：隔离 DSH 里没有切到英文界面实测（浏览器默认 zh-CN；英文路径由两套单测覆盖）。

## 跨包改动（`modules/shell/test/shell.cockpit.test.mjs`，SH2 的测试；lead 授权）

入口现在同时挂左侧面板（SH3）并改写页标签，3 处期望同步（其余 98 条不动；都不是放宽）：

1. `bundle.styles.length === 1` → 按注入标记各断言恰好一个：
   `data-dsh-harness-cockpit` 的 style 1 个（原断言保留：tag/style、含 `.dwc-root`）+
   `data-plugin="dsh-leftpanel"` 的 style 1 个。理由：入口现在注入两个 style（驾驶舱 + 左侧面板），
   按标记分别断言比「合计 1 个」更严。
2. `[...bundle.storage.keys()] === [ACTIVE_KEY]` → 过滤掉左侧面板镜像键
   （`dsh-leftpanel:hidden` / `dsh-leftpanel:collection`，SH3 的已测行为）后断言驾驶舱写过的键
   **恰好 = `{dsh-cockpit:active}`**。理由：入口挂上左侧面板后它按 SH3 设计写两个镜像键；断言口径改为
   「驾驶舱只写自己的键」，不放松对驾驶舱的约束。
3. locale 用例最后一行的 `en 下标签仍是「设计系统」` → en 下 `KERNEL_MESSAGES['page.design-system.title'].en`
   （`Design system`）且 Memory 仍是 `Memory`；zh 下是中文。理由：lead 20:50 要求页标签走 locale、
   不写死中文，旧断言与新增要求相反。另在文件顶部加了 `import { KERNEL_MESSAGES } from '@dsh-harness/kernel/browser'`。

## 其它偏差 / 说明

- 入口拆分目录用 `packages/dsh-harness/src/client/entry/` 而不是任务书建议的 `src/client/lib/`：
  depcruise 的 host 规则把任意 `/lib/` 当宿主层（详见 `BLOCKED.md` §3）。
- 入口登记页面的标签不再直接写清单中文：`labels.ts` 只绑 locale 命名空间（不 import 内核，避免
  `packages/dsh-harness` tsconfig 缺 `allowImportingTsExtensions` 报 TS5097）。
- `modules/shell/module.json` 的 `client.inject` 加 `layout`（经 `manifest:write` 生成 `modules.ts`，
  `package.json` 的 `dsh.client.inject` 原本就有 `ui-layout`）。
- 没改 `packages/dsh-harness/test/kernel.test.mjs`、`tools/harness-manifest/test/bundle.test.mjs`、
  `tools/**`、`libs/**`、旧包、`packages/dsh-harness/tests/pages/**`。
- 遗留（不阻塞验收）：运行中开根行不会热恢复（重载恢复）；左侧面板集合模式的自动化点击不稳定，
  隔离实测按宿主文件口径关掉集合模式（见 BLOCKED §4）；英文界面未在隔离 DSH 实测。

## 清理输出

提交：
- 代码：`508fe66 refactor(SH4): 浏览器入口收口 + 驾驶舱双来源 + 左侧面板由入口挂载`
- 工作记录：`docs/plan/worklog/sh4/**`（本文件所在提交，`git log -- docs/plan/worklog/sh4` 可查前缀 `docs(plan): SH4 worklog`）

端口 / 进程 / 残留（提交后实测）：

```
$ ss -ltnp | grep 13195
(空)
$ pgrep -af "dsh/lib/bin.js web" | grep 13195 | grep -v pgrep
(无)
$ ls packages/dsh-harness/.sh4* .sh4-debug.mjs
(无)
$ git status --porcelain | wc -l
0
```

隔离 home 与证据保留在 `/home/xirizhi/work/tmp/2026-12-23/iso-sh4/`（`home` / `home-dual` / `evidence` /
`reverse-sync`）；工作树里没有 `.sh4-*` 临时文件。`~/.dsh` 未读写，未访问 13080 / 3080，未 push、未打标签、
未全局安装；未跑 `tools/baseline/record.mjs`。
