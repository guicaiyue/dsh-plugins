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
