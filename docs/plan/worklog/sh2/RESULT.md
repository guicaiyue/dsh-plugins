# SH2 · RESULT

## 一句话

驾驶舱从旧包 `packages/dsh-cockpit` 搬进 `modules/shell`（界面 / locale / 样式 / 侧栏入口 / `main` 面板），
页面清单从「运行时 `cockpit.page` 字符串插槽」改成「根行匿名注册表里的模块清单」：只显示活跃模块的页面，
关掉模块行后它的标签消失、按需块也不再请求。`mod-shell:verify` 15 → **33** 测试全绿，
`dsh-harness:verify` **16**、八包 **902/0/0**、`agent:verify` 7/7（12 包 1068，基线 1050 → 1068 是 mod-shell 涨的），
隔离 DSH（13193，只装 `dsh-harness`）**30 PASS / 0 FAIL**，端口与进程清干净。
提交：`d1ed6c0`（搬）、`402d96f`（改）、`docs(SH2)`（本工作记录）。

## 产物

| 路径 | 说明 |
| --- | --- |
| `modules/shell/src/client/cockpit/` | 驾驶舱实现，按职责拆 10 个文件（`constants` / `messages` / `styles` / `pages` / `store` / `registry` / `CockpitPanel` / `PanelIcon` / `install` / `index`），最大源文件 146 行（测试 766 行） |
| `modules/shell/src/client/install.ts` | 模块的浏览器贡献入口：`install(ctx)`（约定 `modules/<id>/src/client/install.ts`） |
| `modules/shell/module.json` | `client.inject` 加 `locale`，描述更新（驾驶舱 + 注册表） |
| `packages/dsh-harness/tsdown.client.config.mjs` | 新增虚拟模块 `virtual:harness-client-modules`（把各模块的 `install.ts` 静态收进唯一入口） |
| `packages/dsh-harness/src/client/entry.tsx` | `apply` 里按生成的 `MODULES` 顺序调用各模块的 `install(ctx)`（+7 行） |
| `packages/dsh-harness/src/client/virtual-harness-client-modules.d.ts` | 虚拟模块的类型声明 |
| `modules/shell/test/shell.cockpit.test.mjs` | 18 条（搬的那一步是旧包 15 条行为的移植；改完按注册表协议重写并加严） |
| `docs/plan/worklog/sh2/check-isolated.mjs`、`probe-both.mjs`、`evidence/` | 隔离验证脚本与全部原始输出 |

## 验收逐项

### 1. `mod-shell:verify` 退出码 0，测试数 > 15，0 失败 0 跳过

```
$ pnpm -s nx run mod-shell:verify --skip-nx-cache
 NX   Running target verify for project mod-shell and 4 tasks it depends on:
ℹ tests 33
ℹ pass 33
ℹ fail 0
ℹ skipped 0
ℹ todo 0
 NX   Successfully ran target verify for project mod-shell and 4 tasks it depends on
exit=0
```

（15 条是 SH1 的模块/宿主/设计系统页测试，+18 是驾驶舱；`evidence/mod-shell-verify.log`）

### 2. 八包 verify 仍 902/0/0；`dsh-harness:verify` 退出码 0（16 条）

```
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；12 个包 1068 个测试（fail=0, skipped=0）
  package      dsh-archify-projects  — tests=217 · 基线 217
  package      dsh-cockpit  — tests=15 · 基线 15
  package      dsh-context-domains  — tests=83 · 基线 83
  package      dsh-credentials-vaultwarden  — tests=110 · 基线 110
  package      dsh-design-system  — tests=14 · 基线 14
  package      dsh-harness  — tests=16 · 基线 16
  package      dsh-horon  — tests=360 · 基线 360
  package      dsh-leftpanel  — tests=69 · 基线 69
  package      dsh-plugin-updater  — tests=34 · 基线 34
  package      kernel  — tests=104 · 基线 104
  package      mod-shell  — tests=33 · 基线 15，+18（基线可更新）
  package      ui  — tests=13 · 基线 13
  baseline     [info] … 当前实际合计 1068 · 基线文件记的是 1050 · 1 个包实际数大于基线（mod-shell 15→33） · 数字只许长不许退
exit=0
```

老八包合计 902（217+15+83+110+14+360+69+34），一条没少；`packages/dsh-cockpit` 一行没改。

```
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache
harness-manifest:check ok（… 均与模块清单一致）
harness build ok: lib/index.js + 2 个模块行入口；dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处
ℹ tests 16 · pass 16 · fail 0 · skipped 0
harness typecheck ok: packages/dsh-harness/tsconfig.json / modules/memory / modules/shell
 NX   Successfully ran target verify for project dsh-harness and 10 tasks it depends on
exit=0
```

`kernel.test.mjs`、`tools/harness-manifest/test/bundle.test.mjs` 与 `dsh-api:verify` 都**没改期望**就绿了
（`bundle.test` 的入口断言仍成立：入口不带页面 DOM 标记、不新增 `require.async`）。

### 3. `manifest:check` / `build` / `eslint modules` / `workspace-tools:deps`

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）   exit=0

$ pnpm -s nx run dsh-harness:build --skip-nx-cache
harness build ok: … dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处   exit=0

$ pnpm exec eslint modules packages/dsh-harness
（无输出）   exit=0

$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
 NX   Successfully ran target deps for project workspace-tools   exit=0
```

设计门禁（`tools/design` 目前的扫描面不含 `modules/`，SH1 BLOCKED §6；手工按项目扫）：

```
$ node tools/design/cli.mjs lint --project modules/shell --json
{ "total": 0, "files": [12 个：DesignSystemPage.tsx + cockpit/*.ts(x) + install.ts], "byRule": {}, … }
```

### 4. `pnpm agent:verify` 退出码 0

见第 2 项：7/7 门禁（`agent:selftest`、`boundaries`、`dsh-compat`、`workspace-tools:selftest`、
`mobile-runtime`、`contract-guard:verify`、`nx-verify`），exit=0；基线 1050 → 1068 是 `mod-shell` 15→33
（允许「基线可更新」，主会话合并后重录 `tools/baseline/verify-baseline.json`）。

### 5. 隔离 DSH 实测（13193，`iso-sh2`）—— 30 PASS / 0 FAIL

脚本 `docs/plan/worklog/sh2/check-isolated.mjs`：开头无条件 `export DSH_HOME=<隔离目录>` 并让子进程回报、
每次起子进程前复核；全部输出见 `evidence/isolated-run.log`。

**A. 只装 `packages/dsh-harness`**（本包的正题）

```
--dump-config 行：… "dsh-harness","dsh-harness/memory","dsh-harness/shell"
PASS GET /api/harness/registry 200，且 no-store
PASS activeModules = memory, shell
PASS 根行 dsh-harness ACTIVE（浏览器模块装载）
   注册表里的页面（生成的 MODULES）：[{"moduleId":"memory","key":"harness-memory","label":"Memory","order":91},
                                    {"moduleId":"shell","key":"design-system","label":"设计系统","order":5}]
   驾驶舱标签：["设计系统","Memory"]（期望 ["设计系统","Memory"]）
PASS 驾驶舱存在（旧包没装，驾驶舱来自 dsh-harness）
PASS 标签栏 = 模块清单里的页面（顺序 / 文案一致）
PASS 设计系统页渲染（四段陈列 + 三张主题卡片）
PASS Memory 页渲染
   页面块请求：["/plugins/dsh-harness/client.DesignSystemPage.js","/plugins/dsh-harness/client.MemoryPage.js"]
PASS 页面按需块被请求（各一个）
PASS 驾驶舱自己的界面在入口 client.js 里（不是额外块）
PASS 浏览器 0 console error / 0 未捕获异常（全开）
PASS 关行后 activeModules 只剩 memory（Loader 自己重合成，不用重启）
   关 shell 行后：标签 ["Memory"]；块请求 ["/plugins/dsh-harness/client.MemoryPage.js"]
PASS 关掉 shell 行后「设计系统」标签消失
PASS 关行后「Memory」标签仍在
PASS 关行后设计系统的按需块没被请求
PASS 关行后浏览器 0 error
PASS harness：端口 13193 已释放
```

**B. 只装旧 `packages/dsh-cockpit`**（旧包没被改坏的旁证）

```
PASS 旧驾驶舱能打开（.dwc-root 在）
PASS 没有页面源时装空状态（不白屏） —— {"tabs":[],"empty":1}
PASS 旧驾驶舱浏览器 0 error
PASS cockpit：端口 13193 已释放
```

**C. 两个同时装（任务书说不要同时装；这里只为记录现象）**

```
PASS plugin add dsh-harness / dsh-cockpit 退出码 0
   驱动图里两个客户端模块都加载：["dsh-harness","dsh-cockpit"]
   「驾驶舱」入口按钮数：1；.dwc-root 数：1；标签：["设计系统","Memory"]；浏览器 error：[]
   文档里只有新驾驶舱的样式标签 data-dsh-harness-cockpit（旧包的 data-dsh-cockpit 不存在）
```

**冲突现象（如实记录）**：两个包同时装时，**观测不到**「两个驾驶舱同时渲染」或控制台报错——
侧栏入口 id 与 `main` key 都是 `cockpit`（旧值），旧包那一份被同 id/key 遮蔽；而且 DSH 的客户端
bundle 是惰性物化的（第一个用到才跑），旧驾驶舱的 `apply` 因此没有落地（没有它的 `<style>`）。
真正的 key 冲突要等旧 `dsh-design-system`（它也注册 `cockpit.page` key `design-system`）与
`dsh-harness` 同时装着才出现，那个包是 SH5 的删除对象，本轮没碰。**结论：本轮推荐只装
`dsh-harness`（场景 A 已验）；旧驾驶舱与新驾驶舱不要同时装。**

### 6. 反向验证（红 → 绿）

**R1 · 改坏页面 `order`（5 → 7，不重生成）** —— `evidence/reverse-order-red.log`

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check failed —— 以下生成物与模块清单不一致，请运行 `pnpm … manifest:write`：   exit=1
$ pnpm -s nx run mod-shell:verify --skip-nx-cache
 NX   Running target verify for project mod-shell and 4 tasks it depends on failed   exit=1
（还原后）
manifest:check exit=0；mod-shell:verify → tests 33 / pass 33 / fail 0，exit=0
```

**R2 · 改坏页面 `key`（`design-system` → `design-system-renamed`，不重生成）** —— `evidence/reverse-key-red.log`

```
manifest:check exit=1
$ node --test modules/shell/test
✖ pagesFromModules：只留活跃模块的页面；顺序 = order 升序、同 order 按标签
✖ 构建产物：入口按模块清单把页面登记进 cockpit.page（组件仍由入口按需加载）
✖ module.json 与目录名一致；宿主行仍是 harness-shell，页面是 design-system
✖ 页面 key / 标签 / 顺序与 K13 页面基线和 K10 契约守卫一致
$ pnpm -s nx run mod-shell:verify --skip-nx-cache   → failed，exit=1
（还原后）manifest:check exit=0；mod-shell:verify → tests 33 / pass 33 / fail 0，exit=0
```

**R3 · 结构性反向验证：去掉 `pages.ts` 里「只留活跃模块」的过滤**（这条直接打新逻辑）
—— `evidence/reverse-active-filter-red.log`

```
$ pnpm -s nx run dsh-harness:build --skip-nx-cache   （重建入口与块）
$ node --test modules/shell/test/shell.cockpit.test.mjs
✖ pagesFromModules：只留活跃模块的页面…
    actual: [ 'design-system', 'harness-memory' ]  expected: [ 'harness-memory' ]
✖ pagesFromModules：坏形状的清单只丢坏项…
    actual: [ 'inactive', 'alpha', 'second', 'beta' ]
✖ 构建产物：关掉模块行后它的标签消失（含根行关掉 → 一页都不显示）
ℹ tests 18 · pass 15 · fail 3     （exit=1）
（还原后重建）ℹ tests 18 · pass 18 · fail 0     （exit=0）
```

## 提交与收尾

| 提交 | 内容 |
| --- | --- |
| `d1ed6c0` | 搬：驾驶舱进 `modules/shell`（含入口装配通道 + 15 条行为测试移植） |
| `402d96f` | 改：页面清单改由模块清单注册表驱动（拆文件 / 用内核 / 修 `pageLabel` / 18 条测试） |
| `docs(SH2)` | 本工作记录与证据 |

- `git status --porcelain | wc -l` → 0（提交 docs 后复核）。
- `ss -ltn | grep 13193` → 空；`pgrep -af "dsh/lib/bin.js web" | grep 13193` → 无残留（三段场景各自收尾都 PASS）。
- 我自己起的进程（DSH web、Playwright Chrome）都在脚本的 `finally` 里按进程组杀掉。

## 已知限制 / 留给后续（详见 `BLOCKED.md`）

1. 越界改了 `packages/dsh-harness/src/{client/entry.tsx,client/virtual-harness-client-modules.d.ts}` 与
   `tsdown.client.config.mjs`（SH4 地界）：一条包只能有一个浏览器入口、`type:app` 不许 import
   `type:module`、`pages` 只收页面，驾驶舱（页面容器）没有别的通道能进浏览器。交接见 BLOCKED §1。
2. 越界重生成 `libs/dsh-api/{api-inventory.json,dsh-api.md}`（生成物；不重生成 `dsh-api:verify` 必红）。
3. `module.json` 没有「模块非页面浏览器贡献」字段：现在是构建期约定 `src/client/install.ts`，建议升级成清单字段。
4. 页面标签 = 清单里的单个字符串，不再随 locale 变（驾驶舱自身文案仍 zh/en）。
5. 入口与驾驶舱各读一次注册表（no-store 小 JSON）；收口成一次是 SH4 的活。
6. 关掉 `harness-shell` 行时驾驶舱框架仍在（标签消失）；「连框架一起消失」需要入口按 `activeModules`
   决定是否 `install(ctx)`，留给 SH4/主会话定。
