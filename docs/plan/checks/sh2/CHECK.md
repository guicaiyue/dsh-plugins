# SH2 · CHECK

**要加限定条件**：SH2 工作包本身的 7 项探测全部复核通过（结论站得住）；但合入态 `refactor/harness`
有一处与主会话说法不符——`modules/shell/module.json` 的 SH2 描述在 SH3 合入时被改回旧文案——以及一处
跨包语义待裁决（shell 两行时 `activeModules` 用 `every` 还是 `some`），见 §10，不推翻 SH2 本包结论。

- 被检查工作树：`/home/xirizhi/work/worktrees/dsh-plugins/sh2`（`wp/sh2`；开发提交 `d1ed6c0`、`402d96f`、`5b2609a`）。
- 检查提交：`80d5a9b`（4 个检查脚本）、`546de60`（run-check 落转录）；本文件随后提交。
- 写入范围：只有本工作树的 `docs/plan/checks/sh2/**` 与 `/home/xirizhi/work/tmp/2026-12-23/chk-sh2/**`；
  未改任何开发文件，未写 `/home/xirizhi/Projects/dsh-plugins`，未读 `~/.dsh`，未碰 `dsh-dev`，未访问
  13080 / 3080，未 push。
- 复跑：`bash docs/plan/checks/sh2/check/run-check.sh`（从零复制到临时目录、固定端口 13197、
  `DSH_HOME=<临时目录>/iso/home`，开头 `export` 并拒绝非隔离；最后一次运行 `exit=0`，160 行转录在
  临时目录 `run-check.log`，关键输出逐条贴在下面）。
- 最终收尾：`git status --porcelain | wc -l` → 0；`ss -ltn | grep ':13197 '` → 空；
  `pgrep -af "dsh/lib/bin.js web" | grep -- "--port 13197"` → 无；临时目录已删。

## 逐条结论（对应检查任务 7 项探测）

| # | 探测 | 结论 |
| --- | --- | --- |
| 1 | 注册表驱动是不是真 | 是。标签页列表来自 `/api/harness/registry` 的 `modules` + `activeModules` + 根行状态，不读 `cockpit.page` 条目；独立 vm 桩 9/9（含 order、同 key 去重、rootActive:false、槽里多一条不显示）。 |
| 2 | 旧包契约 | 旧 `dsh-cockpit` 15/15；八个旧包 902/902；旧包 `git diff` 为空；新实现 `.dwc-*` 旧类名全在，K13 入口的 `.dwc-root/.dwc-tab/.dwc-content` 与 `data-dsh-cockpit` 不变（新增 `dwc-missing`；样式标签属性/locale 命名空间有变化，逐条解释见 §2）。 |
| 3 | SH2 越界通道 | 约定 `modules/<id>/src/client/install.ts` 生效；假模块自动收进唯一入口；入口只有一份 `dist/client.js`（`__ModuleLoader__.load({id:"dsh-harness"})`）；`require.async` 严格计数 2 = 页面数 2；`bundle.test` 16 条绿。 |
| 4 | 隔离 DSH（13197） | 29 PASS / 0 FAIL。只装 `dsh-harness`：标签 = 模块清单（设计系统、Memory），两页都渲染，关 `harness-shell` 后标签只剩 Memory、设计系统块没请求、0 console error；只装旧 `dsh-cockpit`：旧驾驶舱打开、空状态、0 error；端口释放。 |
| 5 | 测试真假 | 无 skip/todo/only；18 条驾驶舱测试跑真实 `dist/client.js`（node:vm），纯逻辑测试直接 import TS；我独立重做两处反向验证（去同 key 去重、order 排序方向改反）都红，还原后绿。 |
| 6 | 产物与清单 | `manifest:check`、`build`、`lib/` 可 require、`inventory:check`（126 uses / 51 names）、`eslint modules`、design lint（0）、`deps`（1529 模块 0 违规）、`contract-guard`（41 条 0 失败）全过；dist 块 = `client.js` + `client.DesignSystemPage.js` + `client.MemoryPage.js`。 |
| 7 | 地界与残留 | 旧包在 SH2 提交范围一行未改；工作树干净；13197 与进程清干净。 |

---

## 1. 注册表驱动是不是真

**代码路径**（只读确认）：

- `modules/shell/src/client/cockpit/install.ts:90-111`：`fetchRegistry({path: REGISTRY_PATH})` → `readRootActive` /
  `readActiveModules` / `readModules` → `store.set({ pages: rootActive ? pagesFromModules(modules, active) : [] })`。
- `pages.ts:63-89`：遍历注册表载荷的 `modules[]`，只留 `activeModules` 里的模块；`key` 空丢、同 key 只留
  第一条（`:80`）；`order` 非有限数按 0；排序 `order 升序 → label → key`（`:87`）；没有 `entriesOfSlot`。
- `CockpitPanel.tsx:45-48,59-64`：标签列表只读 `store` 快照；渲染只按当前页 `key` 调
  `renderSlot(page.slot, {}, {entryKey})`；页内条目仍由唯一入口登记进 `cockpit.page`（渲染通道，不是
  标签列表来源）。
- 构建产物 `dist/client.js` 里 `entriesOfSlot` 出现 0 次（run-check 第 16 行）；`data-dsh-design-system`
  在入口出现 0 次。

**独立 vm 桩（不走开发测试）**：`docs/plan/checks/sh2/check/registry-probe.mjs` 直接喂
`{modules, activeModules, rows}`，从真实 `dist/client.js` 渲染，9 条全过：

```
PASS 标签栏按 order 升序显示清单里的页面（设计系统 order5 在 Memory order91 前） —— [["design-system","设计系统"],["harness-memory","Memory"]]
PASS 改载荷里的 label / 加一页 → 标签栏跟着载荷变（不是读产物里写死的 MODULES） —— ["探针页","改过的标签","Memory"]
PASS 载荷 modules 顺序颠倒 → 标签仍按 order 排 —— design-system, harness-memory
PASS 同 key 只留一条（先出现者胜）、同 order 按 label、非活跃模块不出页 —— [["dup","Z"],["tie-a","A"],["tie-b","B"]]
PASS rootActive:false → 一页都不显示（status ready、detail root-row-inactive、空状态） —— {"detail":"root-row-inactive","tabs":0,"empty":1}
PASS 载荷缺 activeModules → 一页都不显示（不猜活跃） —— pages=0
PASS cockpit.page 插槽里多一条清单外页面 → 标签栏不出现它；产物不读 entriesOfSlot —— phantom 未出现；dist 无 entriesOfSlot
PASS 载荷缺 rows → 按根行活跃处理，页面照常显示 —— design-system, harness-memory
PASS 模块清单为空 → 空状态（不白屏、不抛错） —— empty state

结果：9 PASS / 0 FAIL
```

**真实 DSH（隔离 13197）**：`/api/harness/registry` 200 + no-store；`activeModules` = `["memory","shell"]`；
`modules` 的页面 = `modules/*/module.json` 的页面；UI 标签 `["设计系统","Memory"]`（见 §4）。

**判断**：不是仍偷看 `cockpit.page` 插槽。标签清单是 `modules` + `activeModules` + 根行状态算出来的；
`cockpit.page` 只负责把「清单说在本页」的组件按需块渲染出来。边界（order、同 key、rootActive:false）在
副本桩里各造了一次，行为正确。`rootActive:false` 在真实 DSH 里不可观测（根行关掉入口本身不加载），
所以用桩验证是合适的；`packages/dsh-harness/src/kernel.ts:115-128` 的根行 `active` 与
`cockpit/registry.ts:39-45` 的读法一致。

**一个设计事实（非缺陷）**：页面组件仍登记到 `cockpit.page`（`entry.tsx` 按 `MODULES` + `activeModules`
登记），所以「清单驱动」改的是标签列表与登记开关；旧八个插件的字符串插槽登记方式在旧包里保持不变。

## 2. 旧包契约与选择器

**八个旧包测试（NODE_ENV=test）**：

```
PASS 旧包 dsh-cockpit：tests=15 pass=15（基线 15）
PASS 旧包 dsh-leftpanel：tests=69 pass=69（基线 69）
PASS 旧包 dsh-design-system：tests=14 pass=14（基线 14）
PASS 旧包 dsh-context-domains：tests=83 pass=83（基线 83）
PASS 旧包 dsh-horon：tests=360 pass=360（基线 360）
PASS 旧包 dsh-plugin-updater：tests=34 pass=34（基线 34）
PASS 旧包 dsh-credentials-vaultwarden：tests=110 pass=110（基线 110）
PASS 旧包 dsh-archify-projects：tests=217 pass=217（基线 217）
PASS 八个旧包合计 tests=902（902）
```

`packages/dsh-cockpit/test` 的 15 条单独看：

```
ℹ tests 15
ℹ pass 15
ℹ fail 0
ℹ skipped 0
ℹ todo 0
```

（`NODE_ENV=test` 是必须的：本会话环境是 `NODE_ENV=production`，archify 的 React 组件测试用
`react-dom/test-utils` 会因 `React.act` 在 production 构建缺失而假红；设 `NODE_ENV=test` 后 217/217。这不是
任何一个包的产品缺陷，是运行环境；run-check 只对旧八包的测试加 `NODE_ENV=test`。）

**旧包一行未改**：`git diff --name-only e2dc11c..HEAD -- packages/dsh-cockpit … 八个旧包` 为空
（run-check 第 151-152 行）；SH2 的提交也没有碰旧包。

**选择器对照**（`selectors-probe.mjs`，输出见 run-check 第 46-54 行）：

```
旧包 .dwc-* 类名：dwc-content, dwc-count, dwc-empty, dwc-empty-hint, dwc-empty-title, dwc-eyebrow, dwc-header, dwc-heading, dwc-root, dwc-sub, dwc-tab, dwc-tabs, dwc-title
新实现 .dwc-* 类名：... dwc-missing ...（旧类名全在；新加 dwc-missing）
PASS 旧类名全在；新加：dwc-missing
旧 data-*：data-dsh-cockpit；新 data-*：data-dsh-cockpit, data-dsh-cockpit-missing, data-dsh-cockpit-status, data-dsh-harness-cockpit
NOTE style 标记属性：旧 data-dsh-cockpit=true → 新 data-dsh-harness-cockpit=true（K13 不选它；新样式仍挂在 document.head）
NOTE locale 命名空间：旧 dsh-cockpit=true → 新 dsh-harness:cockpit=true（不与旧包同时装时无影响）
```

差异逐条解释（都能落到源码行）：

| 项 | 旧包 | 新实现 | 影响 |
| --- | --- | --- | --- |
| `.dwc-*` 类名 | 13 个 | 全部保留 + 新增 `dwc-missing`（`CockpitPanel.tsx:68` 的占位） | K13 的 `.dwc-root/.dwc-tab/.dwc-content` 不变；新增是增量 |
| 根属性 | `data-dsh-cockpit=""`（`packages/dsh-cockpit/client.js:184`） | `data-dsh-cockpit=""`（`CockpitPanel.tsx:120`） | 不变 |
| 状态占位 | 只有 `.dwc-empty` | 新增 `data-dsh-cockpit-status` / `data-dsh-cockpit-missing` | 增量；旧 `.dwc-empty` 仍在 |
| `<style>` 标记 | `data-dsh-cockpit`（旧 `client.js:234`） | `data-dsh-harness-cockpit`（`cockpit/install.ts:81`） | K13 不选样式标签；新样式仍挂在 `document.head`；若外部按 `style[data-dsh-cockpit]` 找它，会找不到（未在冻结契约中） |
| locale 命名空间 | `dsh-cockpit`（旧 `client.js:25`） | `dsh-harness:cockpit`（`constants.ts:26`） | 不与旧包同时装时无影响；驾驶舱自己的文案仍 zh/en；页面标签是清单字符串（见 BLOCKED §4） |
| 侧栏入口 / main key | `cockpit` / `cockpit` / order 10 | `PANEL_ID='cockpit'`、order 10、main key `cockpit`（`constants.ts:14,23`，`install.ts:118-140`） | 不变（契约守卫 `sidebar.panel.cockpit`） |
| 存储键 | `dsh-cockpit:active` | 同 | 不变（契约守卫 `storage.cockpit.active`） |

K13 `baseline.json` 的入口选择器（`collectionRow`、`flyItem`、`root`、`tab`、`content`、`slotWrapper`）里，
驾驶舱自身负责的是 `.dwc-root`、`.dwc-tab`、`.dwc-content` 与 `renderSlot` 的宿主包装；新实现都保留。
`flyItem` 是 leftpanel 的 DOM（旧 leftpanel 未改；新 leftpanel 是 SH3 的活）。`slotWrapper`
（`.dwc-content > [data-plugin][data-slot="cockpit.page"]`）由宿主 renderSlot 生成，新实现调用
`renderSlot(activePage.slot, {}, { entryKey: activePage.key })`，与旧包
`props.renderSlot(PAGE_SLOT, {}, { entryKey: active })` 同形。**K13 浏览器 spec 本检查没有重跑**（它装八个旧包；
主会话说设计三件全绿），我复核的是它依赖的旧包行为（15/15、902）、DOM 选择器与旧包未改。

## 3. SH2 的越界通道（install.ts + 虚拟模块 + 入口循环）

- 约定文件：`modules/shell/src/client/install.ts`（`install(ctx)` → `installCockpit(ctx)`）。
  wp/sh2 里 `find modules -path '*/src/client/install.ts'` 只有这一份；`modules/memory` 没有，虚拟模块
  `readModules().filter(existsSync(install.ts))` 自动跳过它。
- `packages/dsh-harness/tsdown.client.config.mjs:98-123`：`virtual:harness-client-modules` 静态收集
  每个模块的 `src/client/install.ts`，生成 `moduleClients`；`entry.tsx:101-104` 按生成的 `MODULES`
  顺序调用 `client.install(ctx)`。
- **假模块实测**（run-check §7）：在副本里加 `modules/zz-probe`（有 `module.json` + `install.ts` 标记），
  不手改任何构建配置 → `generate` + `build` 后：

```
PASS 假模块的 install.ts 自动收进入口（标记 1 次；清单 2 行；require.async 仍 2 = 页面数 2）
harness build ok: lib/index.js + 3 个模块行入口；dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处
```

  即：没有漏收一个 `install.ts`；且非页面贡献不会被误拆成新块。
- **唯一浏览器入口**：dist 里只有 `client.js` 不带 chunk；`client.js` 的 `__ModuleLoader__.load`
  `id:"dsh-harness"`；块只有 `client.DesignSystemPage.js`、`client.MemoryPage.js`。`bundle.test` 的
  「入口只有一个 / 每页一个块 / require.async 次数 = 页面数 / 不重复 React」16 条全过。
- **require.async 计数**：strict regex 计数 2，页面数 2（run-check 第 15 行）。注意 `grep -o
  'require.async('` 会数出 3，因为 `entry.tsx` 的文件头注释「构建插件把它改写成 `require.async(...)`」被
  rolldown 留在 `dist/client.js` 的注释里；`bundle.test.mjs` 用的是带 `./client.<...>.js` 的严格正则，
  不受影响。

**合并态补充（非 SH2 缺陷，交接给 SH4）**：在 lead 的 `refactor/harness` 快照里，
`modules/shell/src/client/install.ts:17,24` 仍只 `installCockpit`，SH3 的 `leftpanel` 还没有被入口挂载；
这是 SH4 任务书「左侧面板挂载」的活。`module.json` 没有声明 `install.ts` 的字段（SH2 BLOCKED §2），
约定靠文件名；建议在更多模块接入前把它升为清单字段。

## 4. 隔离 DSH（13197，`chk-sh2/iso/home`）

命令：`node docs/plan/checks/sh2/check/isolated-probe.mjs <副本仓库>`；脚本开头无条件
`process.env.DSH_HOME = ISO_HOME`，每个子进程前 `requireIsolatedHome()` 复核 `DSH_HOME`、前缀
`/home/xirizhi/work/tmp/2026-12-23/chk-sh2/iso/` 且拒绝 `/home/xirizhi/.dsh`；DSH 是
`/home/xirizhi/work/upstream/dsh/.../bin.js`，端口 13197，Playwright Chrome headless。

```
PASS plugin add dsh-harness 退出码 0 —— exit=0
   .. --dump-config 里的相关行：["dsh-harness","dsh-harness/memory","dsh-harness/shell"]
PASS GET /api/harness/registry 200 且 no-store —— status=200 cc=no-store
PASS activeModules = memory, shell（按模块声明顺序） —— ["memory","shell"]
PASS 注册表 modules 的页面 = modules/*/module.json 的页面 —— [{"moduleId":"memory","key":"harness-memory","label":"Memory","order":91},{"moduleId":"shell","key":"design-system","label":"设计系统","order":5}]
PASS 驾驶舱存在（旧包没装，驾驶舱来自 dsh-harness）
PASS 标签栏 = 活跃模块清单（顺序 / 文案一致） —— tabs=["设计系统","Memory"]
PASS 标签栏有「设计系统」与「Memory」两页 —— ["设计系统","Memory"]
PASS 设计系统页渲染 —— 设计系统 |  | 规范定「有什么」，设计定「长什么样」。...
PASS Memory 页渲染 —— Memory 模块（M1 空壳） |  | 宿主行 dsh-harness/memory 与页面已装配；...
   .. 页面块请求：["/plugins/dsh-harness/client.DesignSystemPage.js","/plugins/dsh-harness/client.MemoryPage.js"]
PASS 两个页面块都被请求（按需块） —— ["/plugins/dsh-harness/client.DesignSystemPage.js","/plugins/dsh-harness/client.MemoryPage.js"]
PASS 驾驶舱界面不在额外块里（入口 client.js 自带） —— [...]
PASS 浏览器 0 console error / 0 未捕获异常（全开） —— []
PASS 关 shell 行后 activeModules 只剩 memory —— ["memory"]
PASS 关 shell 行后 modules 里 shell 仍在（只是不活跃）
   .. 关 shell 行后：标签 ["Memory"]；块请求 ["/plugins/dsh-harness/client.MemoryPage.js"]
PASS 关掉 shell 行后「设计系统」标签消失 —— ["Memory"]
PASS 关行后标签 = 剩余活跃模块清单 —— tabs=["Memory"] expected=["Memory"]
PASS 关行后设计系统的按需块没被请求 —— ["/plugins/dsh-harness/client.MemoryPage.js"]
PASS 关行后 Memory 按需块被请求（默认页） —— ["/plugins/dsh-harness/client.MemoryPage.js"]
PASS 关行后浏览器 0 error —— []
PASS harness：端口 13197 已释放 —— listening=false
```

只装旧 `dsh-cockpit`（场景 B）：

```
PASS --dump-config 只有旧 dsh-cockpit 相关行 —— ["dsh-cockpit"]
   .. 旧驾驶舱：标签 []；空状态 1 个
PASS 旧驾驶舱能打开（.dwc-root[data-dsh-cockpit] 在）
PASS 没有页面源时显示空状态（不白屏） —— {"tabs":[],"empty":1}
PASS 旧驾驶舱浏览器 0 error —— []
PASS cockpit：端口 13197 已释放 —— listening=false

结果：29 PASS / 0 FAIL
```

**判断**：验收 5 的三件事（标签来自清单、两页可开、关行后标签消失且块不请求、0 console error）都成立；
旧包在只装旧包时仍能打开。关 `harness-shell` 后驾驶舱框架仍在、只有标签消失，是 SH2 BLOCKED §6 已记录的
设计决定（不是遗漏）；真实 DSH 里根行关掉时入口不会加载，`rootActive:false` 的「一页不显示」由 §1 的桩覆盖。

## 5. 测试真假与反向验证

- 测试文件与条数：`shell.cockpit.test.mjs` 18、`shell.host.test.mjs` 4、`shell.module.test.mjs` 5、
  `shell.page.test.mjs` 6 → `mod-shell` 33；`dsh-harness` + `harness-manifest` 16。`grep -E
  'test\.(skip|todo|only)|\.skip|\.todo|\.only'` 在 `modules/shell/test/` 无命中。
- 断言强度：`shell.cockpit.test.mjs` 17 处 `assert.ok(`（大多是「必须存在 / 不得出现 / 长度」类条件），
  111 处 `assert.equal/deepEqual/match/doesNotThrow`（精确值/结构断言）。没有「只断言退出码」「只 exists」
  或 `|| true` 吞失败。`assert.ok(x)` 全部是带具体条件的检查（如 `!keys.includes('design-system')`、
  `tabs.length === 0`），不是放任式 `assert.ok(x)`。
- **真跑产物**：`loadBundle()` 读 `packages/dsh-harness/dist/client.js` 并在 `node:vm` 里执行
  `__ModuleLoader__.load` 的 factory、`plugin.apply(ctx)`；纯逻辑测试（`pages.ts`、`store.ts`、
  `registry.ts`）直接 import TS 源。18 条里 7 条纯逻辑 + 11 条产物级（按我阅读的 `test(` 标题）。
- **我复核的假检查风险**：
  1. `registryPayload()` 在测试里按 `module.json` 拼出与 `packages/dsh-harness/src/kernel.ts` 同形的
     载荷；如果 kernel 载荷形状变了而测试不更新，测试不会红。但真实 DSH 的 `/api/harness/registry`
     已在 §4 验证，且 `dsh-harness` 的 kernel 测试覆盖载荷形状。结论：是覆盖重叠，不是假断言。
  2. `expectedKeys()` 与实现都做「order 升序、同 order 按 label」，像是镜像；但 `pages[0]===design-system`
     等常量断言与我自己的 order 反向验证（下面）都能让它红，不是自证。
  3. `loadBundle` 的 React 桩 `useState` 不重渲染；点击标签测试只断言 `localStorage` 写入，不断言视觉
     切换后的选中态。旧包测试也是这个口径；不构成「假过」，但属于测试桩的限制。
  4. 开发脚本 `docs/plan/worklog/sh2/check-isolated.mjs` 的残留进程检查用
     `pgrep … || true` 只做展示，不是断言；它后面的「端口 13197 已释放」是硬断言。`probe-both.mjs` 是
     两个同时装的现象记录（任务书要求不要同时装），不参与验收。
- **我自己重做的反向验证（不用开发那三组：改 order/key/活跃过滤）**：
  - R-A：把 `pages.ts:80` 的「同 key 只留第一条」去掉（`seen.has(key)` 判断删掉），重建后
    `node --test modules/shell/test` → `exit=1`，唯一红的用例是「坏形状的清单只丢坏项…」：

    ```
    ✖ pagesFromModules：坏形状的清单只丢坏项，不抛错（key 空 / 重复 / order 非有限数 / 非活跃）
    actual: [ 'alpha', 'second', 'second', 'beta' ]  expected: [ 'alpha', 'second', 'beta' ]
    ```
  - R-B：把 `pages.ts:87` 排序改成 `b.order - a.order`（方向反），重建后 → `exit=1`，5 条红：
    「只留活跃模块的页面…」「坏形状的清单…」「构建产物：标签栏来自模块清单…」
    「构建产物：点开标签用 renderSlot…」「构建产物：清单说页面在…」。
  - 两次都 `cp` 回原文件 + `build` 后重跑 → `ℹ tests 33 / pass 33 / fail 0`（run-check §6 的
    `PASS 反向[...] 还原后变绿`）。
- **是否写用户目录**：测试源码无 `/home`、`homedir`、`~/.dsh`、`~/.horon`、`mkdtemp` 等路径；
  我的 DSH 两次都 `DSH_HOME=<chk-sh2>/iso/home*`，隔离脚本拒绝非隔离目录；没有读写 `~/.dsh`。
- **旧测试没有被改松/删除**：旧 `packages/dsh-cockpit/test/*` 15 条未动（旧包 diff 为空）；新测试没有
  覆盖旧包测试，而是单独在 `modules/shell/test/`。

## 6. 产物与清单

run-check §1、§8、§6 的原始输出（节选）：

```
PASS manifest:check
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）
PASS build
harness build ok: lib/index.js + 2 个模块行入口；dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处
dist 块：client.DesignSystemPage.js client.js client.MemoryPage.js
lib 行入口：index.js memory.js shell.js
PASS dist 入口的 require.async 计数（2）= 页面数（2）
entriesOfSlot 在 dist/client.js 里出现次数：0
页面专有标记 data-dsh-design-system 在入口里出现次数：0
PASS lib/index.js 与两个模块行入口可 require
{"index":["apply","inject","name"],"shell":["INFO_PATH","apply","inject","name"],"memory":["INFO_PATH","apply","inject","name"]}
```

```
PASS eslint modules packages/dsh-harness（exit 0）
PASS inventory:check
dsh-api inventory: 126 uses / 51 names (uses: service 27, inject 36, event 13, slot 40, page 10; names: service 13, inject 12, event 9, slot 7, page 10); roots=packages,modules,libs
inventory:check ok
PASS design lint --project modules/shell
  "total": 0,
  "issues": []
PASS dependency-cruiser（deps）0 违规
✔ no dependency violations found (1529 modules, 6147 dependencies cruised)
PASS contract-guard:verify
contract-guard: 不可变 41 条（失败 0 条），允许变更 14 条，随 M4 搬走 8 条（后两组不参与失败判定）。
contract-guard: PASS
```

- `packages/dsh-harness/dist` 只有 3 个 `.js`（含 map 6 个文件）；块名 `client.DesignSystemPage.js` /
  `client.MemoryPage.js`，入口 `client.js` 不带 chunk；`bundle.test` 的三条产物断言全过。
- `lib/index.js`、`lib/modules/shell/shell.js`、`lib/modules/memory/memory.js` 都能 `require`。
- `libs/dsh-api` 的 `api-inventory.json` / `dsh-api.md` 与源码一致（`inventory:check`）；SH2 的越界重生成
  已记在 BLOCKED §3，数值 `126 / 51` 与结果一致。
- `modules/shell` 源文件均 ≤ 146 行，满足「单文件 ≤ 400 行」；测试文件 766 行另计。
- `deps` 在本工作树是 1529 个模块（合入态主会话报 1553，合入后多出 SH3 的文件），本包 0 违规。

## 7. 地界与残留

```
PASS 八个旧包在 SH2 提交范围（e2dc11c..HEAD）一行未改
PASS packages/dsh-cockpit/** git diff 为空
PASS 工作树 /home/xirizhi/work/worktrees/dsh-plugins/sh2 干净（git status --porcelain = 0）
PASS 端口 13197 已释放
PASS 没有 13197 的 DSH 残留进程
（本次检查未读写 ~/.dsh；DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-sh2/iso/home；未访问 13080/3080，未 push）
```

- 复核时我看到的 `pgrep -af "dsh/lib/bin.js web"` 只有主会话自己的 13080 DSH（以及 pgrep 自身），
  没有 13197；我没有杀它、没有访问它。所有我起的 DSH/Chrome 都在 `finally` 里按进程组结束。
- 旧包 diff 为空；`git log e2dc11c..HEAD -- packages/dsh-cockpit …` 为空。
- 临时目录 `chk-sh2` 结束时删除（`rm -rf`）；`run-check.sh` 会从零重建它。

## 8. 开发说的 vs 我核到的

- RESULT 说 `mod-shell:verify` 33、`dsh-harness:verify` 16、八包 902、`agent:verify` 7/7（12 包 1068），
  我复核了前三个数（33/16/902）与 12 包里的旧八包、kernel/ui/mod-shell 由 902+104+16+13+33 = 1068
  可对上；`agent:verify` 整体未重复跑（主会话已确认）。
- RESULT 说 `manifest:check`/`build`/`eslint`/`deps` 绿；我复核全过（`deps` 1529 模块 0 违规）。
- RESULT 说 pageLabel try/catch 修了；新 `pages.ts:45-53` 确认有 try/catch，且我在测试与产物里看到坏
  label 返回 key；旧包仍保留无 try/catch 的旧实现（SH5 才删），旧包 15 条仍过。
- RESULT 说「关掉 harness-shell 行后标签消失、块不请求、0 error」；隔离 DSH 独立复现通过。
- RESULT 说「两个同时装观测不到双驾驶舱」；我没有复现场景 C（任务书要求不要同时装）；只复核其
  BLOCKED 记录里的事实与旧包能单独打开。若主会话要依赖「同时装无害」的结论，需要另跑；当前证据
  只支持「不要同时装」。

## 9. 合入态 `refactor/harness` 的额外发现（主会话关注）

以下不在 `wp/sh2` 里（我未写 lead 工作树），但在主会话声称的合入态上实测/读码可见：

1. **`modules/shell/module.json` 的 SH2 描述在最终合入态丢了**。主会话说「合并时 `modules/shell/module.json`
   取了 SH2 的描述 + SH3 的 leftpanel 行」；合并提交 `692d402` 确实如此，但后续 SH3 合并 `34a695a` 把
   description 取回了旧文案。当前 `refactor/harness`（`e1aa3f1`）第 5 行是：

   ```
   "description": "外壳模块：驾驶舱「设计系统」陈列页（cockpit.page key design-system，order 5）与 dsh-design skill；..."
   ```

   而 `git diff 5b2609a refactor/harness -- modules/shell/module.json` 显示 SH2 的描述被去掉；
   `packages/dsh-harness/src/generated/modules.ts:44` 也同步落成旧描述。功能无影响、测试不拦，但
   清单与工作记录不一致，建议主会话恢复 SH2 描述并 `manifest:write`。
2. **shell 两行的 `activeModules` 语义与 `libs/kernel` 不一致**（SH2 单行工作树里不可见，合入 SH3 后
   才出现）。`packages/dsh-harness/src/kernel.ts:133` 用
   `module.rowNames.every(activeSet.has)`；`libs/kernel/src/registry.ts:263-266` 的 `getActiveModules`
   是 `activeRows.length > 0`（K4 文档 `docs/plan/worklog/k4/BLOCKED.md:52` 也写「至少一行 ACTIVE」）。
   用 lead 已构建的 `packages/dsh-harness/lib/index.js` 对当前 `refactor/harness` 做只读探针（不动任何
   文件），关掉任一行：

   ```
   all rows active -> activeModules: ["memory","shell"]
   harness-leftpanel disabled -> activeModules: ["memory"]
   harness-shell disabled -> activeModules: ["memory"]
   ```

   即：关掉 `harness-leftpanel` 也会让 shell 的 `design-system` 页消失（因为 shell 从 `activeModules`
   掉了）。如果主会话要的是「关掉模块的任一 shell 行 → 页面消失」（与 SH4 任务书字面一致），需要把
   libs/kernel 文档/口径改成 `every` 并补一条「关非首行」的测试；如果要的是 K4 的「至少一行 active」，
   则 `kernel.ts` 应改成 `.some`。当前两处定义矛盾，且 `kernel.test.mjs` 的「关 shell 行」只用
   `HOST_ROWS.find(...)` 取第一行，测不到 `harness-leftpanel` 被关的情况。
3. **`modules/shell/src/client/install.ts` 在合入态仍只装驾驶舱**（`grep leftpanel` 无命中）；SH3 的左侧
   面板还没有浏览器入口，按 SH4 任务书是下一包的「左侧面板挂载」。我复核的 SH2 隔离 DSH 是单行
   `wp/sh2`；合入态两行 + leftpanel 的 DSH 场景需要 SH4 收口后再跑。
4. K13 页面 spec 没有在本次重跑（它装八个旧包；主会话报全绿）。我做了：旧包 902/15、旧包 diff 为空、
   选择器与 baseline entry 逐项对照、K10 contract 复核。
5. `packages/dsh-cockpit` 的 `storage.cockpit.active` / `sidebar.panel.cockpit` 契约源指针仍指向旧包
   （`tools/contract-guard/identifiers.json:208-218,455-465`）；SH5 删旧包时要一起改新模块的
   `constants.ts:14,20` 来源，否则 contract-guard 会红（这是 SH5 的活，不是 SH2）。

## 10. 给主会话的建议（必须遵守的规矩，每条一句）

1. 先修合入态的 `modules/shell/module.json` description（恢复 SH2 文案并 `manifest:write`），别让清单与
   SH2 结论/工作记录不一致。
2. 明确 `activeModules` 的「模块活跃」口径：`kernel.ts:133` 的 `every` 与 `libs/kernel/src/registry.ts:266`
   的 `some` 只能留一个，并在 `dsh-harness/test/kernel.test.mjs` 补一条「关非首行（harness-leftpanel）」。
3. `modules/shell/src/client/install.ts` 的 `install.ts` 约定必须在 SH4 收口时保留（一个入口、`MODULES`
   顺序、`ctx.effect` 可清理）；SH4 挂 leftpanel 时不要另开第二个浏览器入口。
4. 页面 key / 标签 / order / 存储键 / 侧栏入口 id / 页面选择器继续冻结；不要重命名 `.dwc-*`、
   `data-dsh-cockpit`、`dsh-cockpit:active`、`cockpit.page`。
5. 新测试只许加，不许改松旧 `packages/dsh-cockpit/test` 与 K13 baseline；旧包在 SH5 删除前继续保留。
6. 任何改动后重跑 `bash docs/plan/checks/sh2/check/run-check.sh`；它不写工作树，临时目录与 13197 端口
   自行清理，旧八包测试记得 `NODE_ENV=test`。
7. 把 `module.json` 的 `client` 加 `install`/`contributions` 字段（SH2 BLOCKED §2）排到 SH4 之前或同包
   处理，避免 `install.ts` 只靠文件名约定、新增模块无声漏接。
8. 合入态的数字（`mod-shell:verify` 101、12 包 1136、`agent:verify` 7/7、deps 1553）来自主会话；本次
   检查只复核了 SH2 分支的 33/16/902 与上述合入态差异，不把这些数字当作我跑过的。
