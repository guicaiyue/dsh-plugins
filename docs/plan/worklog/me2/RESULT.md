# ME2 · RESULT

工作树 `~/work/worktrees/dsh-plugins/me2`，分支 `wp/me2`。旧包 `packages/dsh-horon` **未改**；`tools/baseline/**` 未跑未改；未读写 `~/.dsh`、未碰 `dsh-dev`、未访问 `:13080` / `:3080`、未 push、未全局安装。

## 做了什么

1. **拆**（`modules/memory/src/client/**`，所有源码文件 ≤ 400 行）：
   - `install.ts`：浏览器入口（样式注入 `installStyles()` 挂 `ctx.effect`、`dsh-horon` 文案字典注册、发布套件 `globalThis.__dshMemoryKit`；入口里没有页面代码）
   - `styles.ts`：旧 `client.js` 的 CSS 逐字搬入（`.dshhw-*` 全保留），注入改 `data-plugin="dsh-horon"` + `data-plugin-css="dsh-horon/plugin.css"`，实例卸载时 `style.remove()`
   - `kit/`：`messages-zh.ts` / `messages-en.ts`（旧包 zh/en 文案逐字搬，key/原文案不变）、`translate.ts`（优先 `ctx.locale.bind('dsh-horon')`，无 locale 退回中文内置表并做 `{name}` 插值）、`api.ts`（`/dsh-horon/_dsh` 请求层逐字搬）、`atoms.tsx`（Field / TextField / TextArea / SelectField / LocalStatus）、`result.tsx`（MaintenanceResult）、`commands.ts`（tokensOf / commandPreview / commandSummary / maintenanceRun）、`index.ts`（套件构造与发布/摘除）、`types.ts`
   - `ConsolePage.tsx`：「Horon 记忆」（key `dsh-horon`，order 20）——旧 `Console`；`data-harness-page="memory:dsh-horon"`
   - `GraphPage.tsx` + `graph/{data,select,view,canvas}.ts(x)`：「Horon 图谱」（key `horon-graph`，order 22）——旧 `GraphPage`；归一/布局/派生计算/过滤条/图例/详情/画布逐条搬；`data-harness-page="memory:horon-graph"`；根仍 `dshhw-page dshhw-graph-page dsh-ds`（K13）
   - `SettingsPage.tsx`：「Horon 配置」（key `horon-settings`，order 25）——旧 `ConfigPage`；`data-harness-page="memory:horon-settings"`
   - `MaintenancePage.tsx` + `maintenance/{constants,writes,state,actions,model,fields,panels}.ts(x)` + `sections-{manual,nodes,edit,tags,edges,history}.tsx`：「Horon 维护」（key `horon-maintenance`，order 30）——旧 `MaintenancePage` 状态/行为拆 hook（`state.ts` 状态、`model.ts` effect/请求/确认执行、`actions.ts` 写入口、`panels.tsx` 确认面板/写反馈），九段 JSX 逐个搬；参数校验/二次确认/历史/禁用逻辑逐字保留；`data-harness-page="memory:horon-maintenance"`；单文件最大 377 行（`model.ts`）
   - 每页 h3 标题仍走旧文案 key（`title` / `graphTitle` / `sectionTitle` / `maintTitle`），K13 `text-is` 四个标题不变
   - 各页自带套件桥（`globalThis.__dshMemoryKit` 字面量读取），不共用一个无 React 的模块（bundle.test 要求每块都 require react）
   - 拆件后最大源码文件 377 行（`maintenance/model.ts`），全部 ≤400 行；无模块级副作用，离页卸载 effect 清定时器/样式
2. **换页**：`modules/memory/module.json` 的 `pages` 去掉 `harness-memory`，加四页（key/label/order/component/export 见上）；删 `src/client/MemoryPage.tsx`；`modules/memory/project.json` test 目标 `dependsOn: ["dsh-harness:build"]`；`pnpm -s nx run dsh-harness:manifest:write` → 只重写 `packages/dsh-harness/src/generated/modules.ts`；`dsh-harness:build` 出现四个块 `client.{ConsolePage,GraphPage,SettingsPage,MaintenancePage}.js`（各块只 `require("react")`）
3. **测试**（`modules/memory/test/`，+14 条 → 374）：`pages.test.mjs`（9 条：入口样式/字典/套件+卸载清理、en 文案、按需加载、四页挂载/K13 类名/`data-harness-page`/请求/错误态 + 交互：记忆页准备运行时、配置页保存/还原/准备 + 降级、图谱页选节点/读正文/关闭/失败/搜索/角色过滤/Tag 连线开关/空图/加载/失败重试、维护页九段/说明书切换/只读命令+历史/创建 Tag 二次确认/取消/参数校验/危险提示/删除失败反馈）、`pages-contract.test.mjs`（5 条：四页 key/标签/order/组件/导出/标记、生成物一致、九页相对顺序、K13 类名与文案、模块边界）、`_client-harness.mjs`（node:vm 跑真实 dist 块的最小运行时，搬自 context-domains 并加 interval unref / unmount / locale 注入）
4. **隔离 DSH**：`docs/plan/worklog/me2/isolated-dsh.mjs`（端口 13217、`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-me2/home`，开头无条件 export + 子进程核对 + 非隔离 REFUSE；只装 `dsh-harness`，**不装旧 `dsh-horon`**；Python 桩运行时，dataDir 隔离）。输出：`evidence/isolated-dsh.txt`（最终拆件代码上重跑：PASS 48 / FAIL 0）、`evidence/page-horon.json`、`evidence/registry.json`
5. **文档**：`modules/memory/README.md` 更新四页/客户端结构/冻结面；本目录 `PROGRESS.md`、`BLOCKED.md`、`RESULT.md`、`evidence/**`

## 共享测试改动（lead 明确授权；都是 K6 占位页 `harness-memory`/「Memory」写死的断言，未放宽）

**`packages/dsh-harness/test/entry.test.mjs`**（tests 30 不变）：
- `:543`（关 shell 行）：`offPages.includes('harness-memory')` → 按生成表逐个断言 `ALL_PAGES.filter(p => p.moduleId !== 'shell')` 的 key 都在 `offPages`
- `:562`（同 key 冲突后其它页照常）：`keys.includes('harness-memory')` → 从 `ALL_PAGES` 取 `moduleId !== 'shell' && key !== shellPage.key` 的 `other`，断言 `keys.includes(other.key)`
- `:629`（en 标签兜底）：改为按内核文案表推导 `expectedOtherLabel = KERNEL_MESSAGES['page.<other.key>.title']?.en ?? other.label` 并断言；**「内核表没有的页退回 module.json label」原意**用入口同一个 `createPageLabeler(en.ctx)` 对合成页 key `not-in-kernel-table` 断言 `label === 'Fallback Label'` 单独覆盖（当前模块清单里所有真实模块页都在内核文案表里，没有现成的缺词条真实页 —— 与授权消息里「dsh-horon 不在内核表」的假设不同，已按真实内核表处理）

**`modules/shell/test/shell.cockpit.test.mjs`**（tests 84 不变）：
- `:587`：`tabs.some(label==='Memory')` → 用本测试 `registryPayload()` 的 `expectedKeys` 推导「至少有一个非 design-system 的模块页面在标签栏上」
- `:665`：入口登记顺序与 `expectedKeys` 的 `deepEqual` 改为集合比较（`entryKeys.slice().sort()` 对 `expectedKeys(withoutShell).slice().sort()`）；标签栏显示顺序仍由上方 `keys` 的 `deepEqual expectedKeys(withoutShell)` 守住（入口按 MODULES 顺序登记、驾驶舱按 order 排，单页占位时代相等只是巧合；未改 `selectPages` 源码）
- `:739`：`enTabs.includes('Memory')` → 新增 `expectedLabelsFor(payload, lang)`（内核表有词条取 en 标题、没有的退回 `module.json` label），断言 `enTabs` 全等 + 每个 label 非空

## 反向验证（红 → 绿，原样输出见 `evidence/reverse.txt`）

1) 改坏 `ConsolePage.tsx` 的 `data-harness-page` 为 `memory:broken`：
   - 源码契约：`✖ module.json：四页 key / 标签 / order / 组件 / 导出名…`，`AssertionError: src/client/ConsolePage.tsx 根元素缺 data-harness-page="memory:dsh-horon"`（`pass 4, fail 1`）
   - 重构建后真实产物：`✖ 记忆页：挂载渲染…`，`AssertionError: 页面标记是「模块 id:页面 key」`（`pass 8, fail 1`）
   - 还原 + 重构建：`pass 14, fail 0`
2) 改 `module.json` 的 order 20→21（不重生成）：
   - `manifest:check`：`harness-manifest:check failed —— … packages/dsh-harness/src/generated/modules.ts: 内容与模块清单不一致（未重新生成）`
   - 契约测试：`✖ module.json：四页 key / 标签 / order / 组件 / 导出名…`（`AssertionError: 页面 key / 标签 / order 必须与旧包一致（MEM2 冻结面）`）
   - 还原：`harness-manifest:check ok…`；`pass 5, fail 0`
3) 去掉 `styles.ts` 里 `style.remove()` 的卸载清理：
   - 重构建后 `✖ 入口：注入一份 dsh-horon 样式…卸载时样式与套件一起摘掉`，`AssertionError: 卸载时把样式整块移除`（`pass 8, fail 1`）
   - 还原 + 重构建：`pass 9, fail 0`

## 验收命令与输出（本会话实跑）

- `pnpm -s nx run mod-memory:verify --skip-nx-cache` → **exit 0**，`tests 374 / pass 374 / fail 0 / skipped 0`（360 宿主 + 14 页面）
- `pnpm -s nx run dsh-horon:verify`（实际 `dsh-horon:verify --skip-nx-cache`）→ **exit 0**，360 条基线保持
- `pnpm -s nx run dsh-harness:verify --skip-nx-cache` → **exit 0**（`dsh-harness:test` 30/0/0 + `tools/harness-manifest/test` 9/0/0；manifest:check / build / typecheck / boundaries / dsh-compat / deps / mobile-runtime / selftest / dsh-api:verify 全过）
- `pnpm -s nx run mod-shell:verify`（测试已含在 `agent:verify`）→ `mod-shell:test` 84/0/0
- `pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache` → **exit 0**
- `pnpm -s nx run dsh-api:inventory:check --skip-nx-cache` → **exit 0**
- `pnpm exec eslint --no-error-on-unmatched-pattern modules` → **exit 0**（无输出）
- `pnpm -s nx run workspace-tools:deps --skip-nx-cache` → **exit 0**
- `pnpm -s nx run workspace-tools:boundaries --skip-nx-cache` → **exit 0**
- 设计三件：`node tools/design/cli.mjs lint --all --fail`（exit 0，baseline ok 0/0）、`node tools/design/cli.mjs baseline --check`（`基线 0 条；当前 0 条；无变化`）、`node tools/design/tokens.mjs audit`（`Token 审计通过`）
- `pnpm -s nx run contract-guard:verify --skip-nx-cache` → **exit 0**
- `pnpm agent:verify` → **OK 7/7**，`10 个包 1496 个测试（fail=0, skipped=0）`；`mod-memory 374（基线 360，+14，基线可更新）`，其余包不降（`dsh-credentials-vaultwarden 110`、`dsh-harness 30`、`dsh-horon 360`、`kernel 104`、`mod-archify 238`、`mod-context-domains 134`、`mod-distribution 49`、`mod-shell 84`、`ui 13`）；输出存 `evidence/agent-verify.txt`
- 隔离 DSH（见上）：`结果：PASS 48，FAIL 0`、`端口 13217 已释放（ss -ltn 无 13217）`、`DSH 进程已退出 —— exit=0`
- 提交：`e0a41a1 feat(memory): 驾驶舱四页拆进 modules/memory/src/client（替换 K6 占位页）`；工作记录提交见 `git log --oneline`

## 未做 / 留给主会话

见 `BLOCKED.md`：`tools/harness-manifest/check-isolated.mjs` 占位页断言、`packages/dsh-harness/tests/pages/baseline.json` 的 source/plugin、`tools/baseline/**` 重录（mod-memory 374、合计 1496）。这些不在 ME2 地界。


## 补记（合入后尾巴）：`check-isolated.mjs` 更新到现役装配

合并 `refactor/harness`（基线 1496、K13 装配只剩 `dsh-harness` + `dsh-credentials-vaultwarden`、四页 horon 归模块）后，把 `tools/harness-manifest/check-isolated.mjs` 从 K6 占位页口径改到现役装配：

- 期望值不再写死：行 / 页面 / 标签 / 块名从 `modules/*/module.json`（`loadManifestsStrict`）推导 —— 7 行（根行 + archify / context / distribution / memory / shell / leftpanel）、9 页顺序与标签、memory 四页各自块名（`client.ConsolePage.js` / `GraphPage.js` / `SettingsPage.js` / `MaintenancePage.js`）；页面根选择器来自 K13 `page-catalog.mjs`。
- memory 行在真实 cordis ctx 走 `/dsh-horon/_dsh/*` 鉴权路由（`/api/harness/memory/info` 匿名路由只留给 K6 最小夹具），原「memory 匿名信息路由 200」两条断言改为 `/dsh-horon/_dsh/status`：匿名 401、带会话 cookie 200（全开与关 shell 行后各一次）。
- 浏览器检查改为 9 页 + 逐页点开四页 Horon（K13 选择器 + `data-harness-page="memory:<key>"`），断言的页面块只有 5 个（DesignSystemPage + 四页 Horon）；旧「Memory useState 计数 0→1」换成配置页点「还原」不报错（不触发写操作 / 运行时准备，不访问真实 `~/.horon`）。
- 反向验证：关 `harness-shell` 行后 `activeModules = archify, context-domains, distribution, memory`；标签 8 页（设计系统消失），默认页 `client.ArchifyPage.js`，点「Horon 记忆」请求 `client.ConsolePage.js` 且页面照常渲染；浏览器 0 报错、0 ≥400 响应。
- 允许失败与 K13 `baseline.json` 的 `allowedFailures` 同口径：工作树没有 horon-src → 图谱 `GET /_dsh/graph` 503、维护 `GET maintenance/manual` 404；只放行这两条资源加载 console error 与这两条 ≥400 响应，其余仍算失败。
- README 同步：`tools/harness-manifest/README.md`、`packages/dsh-harness/README.md`（行数 / 页数 / 块名 / 鉴权路由 / 允许失败 / 13219+iso-me2-chk 坐标）。
- 旧 `BLOCKED.md` 里留给主会话的三项（check-isolated 占位页断言、K13 baseline 的 plugin/source、`tools/baseline/**` 重录）均已在合并中由主会话处理。

命令与输出（exit 0，**45 PASS / 0 FAIL**；临时目录跑完已清，端口已释放）：

```console
$ HARNESS_CHECK_PORT=13219 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me2-chk node tools/harness-manifest/check-isolated.mjs

== 0. 预检
   隔离根：/home/xirizhi/work/tmp/2026-12-23/iso-me2-chk（端口 13219）
   PASS DSH 0.3.0-rc.1 的 bin.js 存在 —— /home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js
   PASS dsh-harness 包存在且有 package.json
   PASS 端口 13219 空闲
   PASS 模块清单里 memory 是四页（Horon 记忆 / 图谱 / 配置 / 维护） —— ["client.ConsolePage.js","client.GraphPage.js","client.SettingsPage.js","client.MaintenancePage.js"]
   PASS 每个模块页面在 K13 页面目录里都有根选择器 —— []
   PASS 构建 dsh-harness（tools/harness-manifest/build.mjs）退出码 0 —— ℹ 20 files, total: 3.02 MB
✔ Build complete in 142ms
harness build ok: lib/index.js + 6 个模块行入口；dist 入口 client.js + 块 client.ArchifyPage.js, client.ConsolePage.js, client.DesignSystemPage.js, client.GraphPage.js, client.MaintenancePage.js, client.PluginUpdaterPage.js, client.SettingsPage.js, client.SkillPresetManagerPage.js, client.SkillsPage.js；页面 9 个，require.async 9 处
   PASS 构建产物存在：packages/dsh-harness/lib/index.js
   PASS 构建产物存在：packages/dsh-harness/dist/client.js
   隔离 DSH_HOME：/home/xirizhi/work/tmp/2026-12-23/iso-me2-chk/home

== 1. 装进隔离 profile（只装 dsh-harness；外壳三旧包 SH5 已删）
   PASS plugin add dsh-harness 退出码 0 —— exit=0
    Already up to date
    
    dependencies:
    + dsh-harness <- ../../../../../../worktrees/dsh-plugins/me2/packages/dsh-harness
    
    Done in 22ms using pnpm v12.16.1
   PASS profile bundles 含 dsh-harness —— ["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness"]
   PASS --dump-config 退出码 0 —— exit=0
    --dump-config 里的 dsh-harness 行：["dsh-harness","dsh-harness/archify","dsh-harness/context","dsh-harness/distribution","dsh-harness/memory","dsh-harness/shell","dsh-harness/leftpanel"]
   PASS 7 个行都在，行名统一为 包名 / 包名+子路径 —— ["dsh-harness","dsh-harness/archify","dsh-harness/context","dsh-harness/distribution","dsh-harness/memory","dsh-harness/shell","dsh-harness/leftpanel"]
    --dump-config 相关片段：
      # == dsh-harness
      - id: dsh-harness
        name: dsh-harness
      - id: harness-archify
        name: dsh-harness/archify
        config: {}
      - id: harness-context
        name: dsh-harness/context
        config: {}
      - id: harness-distribution
        name: dsh-harness/distribution
        config: {}
      - id: harness-memory
        name: dsh-harness/memory
        config: {}
      - id: harness-shell

== 2. 启动隔离 DSH（全开）
    http://127.0.0.1:13219/?token=<redacted>
   PASS DSH 打印带令牌的地址
   PASS 令牌换到浏览器会话 cookie
   PASS GET /api/harness/registry 200 —— status=200
   PASS 注册表响应带 no-store
   PASS 7 个行都 present 且 ACTIVE —— ["dsh-harness:ACTIVE","dsh-harness/archify:ACTIVE","dsh-harness/context:ACTIVE","dsh-harness/distribution:ACTIVE","dsh-harness/memory:ACTIVE","dsh-harness/shell:ACTIVE","dsh-harness/leftpanel:ACTIVE"]
   PASS activeModules = archify, context-domains, distribution, memory, shell —— ["archify","context-domains","distribution","memory","shell"]
   PASS shell 行匿名信息路由 200 —— {"ok":true,"module":"shell","rowId":"harness-shell","rowName":"dsh-harness/shell"}
   PASS memory 行状态路由在认证栅栏后面（匿名 401） —— status=401
   PASS memory 行状态路由带会话 cookie 200（且返回 local 状态） —— {"mode":"local","base":null,"serving":false,"deploying":false,"provisioning":false,"local":{"mode":"local","available":f
   PASS leftpanel 行的状态路由在认证栅栏后面（匿名 401） —— status=401

== 3. 浏览器端（全开）：引导图里只有一个 dsh-harness 模块，驾驶舱 9 页能打开，四页 Horon 块按需加载
    引导图里 id 含 dsh-harness 的条目：["dsh-harness"]
   PASS 引导图里 dsh-harness 只出现一个 client 模块 —— [{"id":"dsh-harness","url":"plugins/??dsh-harness/client.js&rev=818d4c9a9211","rev":"818d4c9a9211","inject":["@deepseek-ai/dsh-client-locale","@deepseek-ai/dsh-client-ui-layout","@deepseek-ai/dsh-client-ui-sidebar"],"immediately":true}]
   PASS 该模块 URL 是 plugins/??dsh-harness/client.js —— plugins/??dsh-harness/client.js&rev=818d4c9a9211
    打开驾驶舱后已请求的页面块：["/plugins/dsh-harness/client.DesignSystemPage.js"]
    驾驶舱标签页：["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","Horon 维护","技能","技能预设","插件更新"]
   PASS 驾驶舱出现 9 个页面且按 order 顺序（设计系统 / 架构建模 / Horon 记忆 / Horon 图谱 / Horon 配置 / Horon 维护 / 技能 / 技能预设 / 插件更新） —— ["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","Horon 维护","技能","技能预设","插件更新"]
   PASS 设计系统页渲染（根带 .dsh-ds 作用域 + K13 选择器属性） —— count=1
   PASS 设计系统页内容来自 libs/ui（含标题与颜色角色） —— 设计系统 |  | 规范定「有什么」，设计定「长什么样」。页面根元素加 .dsh-ds 就继承当前设计；这里陈列颜色角色、阶梯、组件与三套设计。 |  | 外观主题 | 直接选择一套主题；选择写入 dsh-design-system:des
    点开设计系统后已请求的页面块：["/plugins/dsh-harness/client.DesignSystemPage.js"]
   PASS 「Horon 记忆」页渲染（K13 选择器 .dshhw-page:has(h3:text-is("Horon 记忆")) + 页面标记 memory:dsh-horon） —— marker=1 selector=1 :: Horon 记忆 | `horon` 工具与生命周期 hooks 直接运行本地 Horon 运行时，不启动常驻服务。 | 找不到内置 Horon 源码（horon-src）；请安装发布包，或把 roo
   PASS 「Horon 图谱」页渲染（K13 选择器 .dshhw-graph-page + 页面标记 memory:horon-graph） —— marker=1 selector=1 :: Horon 图谱 | 加载图谱失败：Horon 运行时源码不存在（/home/xirizhi/work/worktrees/dsh-plugins/me2/packages/dsh-harness/l
   PASS 「Horon 配置」页渲染（K13 选择器 .dshhw-page:has(h3:text-is("Horon 配置")) + 页面标记 memory:horon-settings） —— marker=1 selector=1 :: Horon 配置 | 找不到内置 Horon 源码（horon-src）；请安装发布包，或把 root 指向 Horon 仓库。 | 数据与运行环境 | 所有数据（数据库、.env、运行时、tag 插
   PASS 「Horon 维护」页渲染（K13 选择器 .dshhw-page:has(h3:text-is("Horon 维护")) + 页面标记 memory:horon-maintenance） —— marker=1 selector=1 :: Horon 维护 | 维护工具只在驾驶舱里可用，不会注册为对话模型的工具或 skill。 | 找不到内置 Horon 源码（horon-src）；请安装发布包，或把 root 指向 Horon 仓库。
    四页 Horon 文本：{"dsh-horon":"Horon 记忆 | `horon` 工具与生命周期 hooks 直接运行本地 Horon 运行时，不启动常驻服务。 | 找不到内置 Horon 源码（horon-src）；请安装发布包，或把 root 指向 Horon 仓库。 | 准备 / 重试运行时","horon-graph":"Horon 图谱 | 加载图谱失败：Horon 运行时源码不存在（/home/xirizhi/work/worktrees/dsh-plugins/me2/packages/dsh-harness/lib/horon-src）；请安装带 horon-src 的发布包，或在配置里把 root 指向 Horon 仓库。 |","horon-settings":"Horon 配置 | 找不到内置 Horon 源码（horon-src）；请安装发布包，或把 root 指向 Horon 仓库。 | 数据与运行环境 | 所有数据（数据库、.env、运行时、tag 插件）都在这一个目录下。留空用默认值，可以写 ~。 | 数据目录 | 默认：/home/xirizhi/.horon | ","horon-maintenance":"Horon 维护 | 维护工具只在驾驶舱里可用，不会注册为对话模型的工具或 skill。 | 找不到内置 Horon 源码（horon-src）；请安装发布包，或把 root 指向 Horon 仓库。 | 运行时未就绪，维护命令暂不可用；请先到「Horon 记忆」页准备运行时。 | 说明书 | 读取当前运行时源码里的 "}
   PASS 配置页点「还原」不报错（页面 useState/useEffect 在宿主 React 上工作） —— errors=0
    点开设计系统 + 四页 Horon 后已请求的页面块：["/plugins/dsh-harness/client.DesignSystemPage.js","/plugins/dsh-harness/client.ConsolePage.js","/plugins/dsh-harness/client.GraphPage.js","/plugins/dsh-harness/client.SettingsPage.js","/plugins/dsh-harness/client.MaintenancePage.js"]
   PASS 每个页面块按需加载（设计系统 + 四页 Horon 的块都请求了，没有别的块） —— ["/plugins/dsh-harness/client.DesignSystemPage.js","/plugins/dsh-harness/client.ConsolePage.js","/plugins/dsh-harness/client.GraphPage.js","/plugins/dsh-harness/client.SettingsPage.js","/plugins/dsh-harness/client.MaintenancePage.js"]
   PASS 浏览器无未捕获异常；console error 只有 K13 允许失败的资源加载（graph 503 / manual 404） —— {"errors":["console: Failed to load resource: the server responded with a status of 503 (Service Unavailable)","console: Failed to load resource: the server responded with a status of 404 (Not Found)"],"badResponses":[{"status":503,"path":"/dsh-horon/_dsh/graph"},{"status":404,"path":"/dsh-horon/_dsh/maintenance/manual"}],"allowedBad":[{"status":503,"path":"/dsh-horon/_dsh/graph"},{"status":404,"path":"/dsh-horon/_dsh/maintenance/manual"}],"unexpectedBad":[]}

== 4. 反向验证：关掉 harness-shell 行 → 设计系统页消失，四页 Horon 与其它模块页照常
   PASS 关行后 activeModules 只剩非 shell 模块（archify, context-domains, distribution, memory） —— ["archify","context-domains","distribution","memory"]
   PASS 根行与 memory 行仍活跃；shell 行 present 但 disabled/non-active（左面板行仍 ACTIVE，但模块级开关是第一行） —— ["dsh-harness","dsh-harness/archify","dsh-harness/context","dsh-harness/distribution","dsh-harness/memory","dsh-harness/leftpanel"]
   PASS 关行后 shell 信息路由不再是 200 —— status=401
   PASS 关行后 memory 行状态路由仍匿名 401 —— status=401
   PASS 关行后 memory 行状态路由带会话 cookie 仍 200 —— status=200
    -- 关 shell 行后：标签页 ["架构建模","Horon 记忆","Horon 图谱","Horon 配置","Horon 维护","技能","技能预设","插件更新"]；dsh-harness boot 条目 ["dsh-harness"]
   PASS 设计系统页消失（标签页 = 8 个非 shell 模块页，含四页 Horon） —— ["架构建模","Horon 记忆","Horon 图谱","Horon 配置","Horon 维护","技能","技能预设","插件更新"]
    关 shell 行后已请求的页面块：["/plugins/dsh-harness/client.ArchifyPage.js","/plugins/dsh-harness/client.ConsolePage.js"]
   PASS Horon 记忆页照常渲染（关 shell 行不影响 memory 模块页面） —— Horon 记忆 | `horon` 工具与生命周期 hooks 直接运行本地 Horon 运行时，不启动常驻服务。 | 找不到内置 Horon 源码（horon-src）；请安装发布包，或把 roo
   PASS 关 shell 行后四页 Horon 的块仍按需加载（ConsolePage 请求了） —— ["/plugins/dsh-harness/client.ArchifyPage.js","/plugins/dsh-harness/client.ConsolePage.js"]
   PASS 设计系统页的按需块没有被请求 —— ["/plugins/dsh-harness/client.ArchifyPage.js","/plugins/dsh-harness/client.ConsolePage.js"]
   PASS 根行浏览器模块照常（引导图里仍只有一个 dsh-harness） —— ["dsh-harness"]
   PASS 关行后浏览器无报错、无 ≥400 响应 —— {"errors":[],"badResponses":[]}

== 收尾
   13219 端口已释放：true
   残留进程（13219）：无

结果：45 PASS / 0 FAIL
隔离 DSH 验证通过
```

证据：`evidence/check-isolated.txt`、`evidence/check-isolated/{page-all-on,page-shell-off,registry-all-on,registry-shell-off}.json`、`dump-config.txt`、`boot-all-on.log`。
