# F1b · RESULT

分支 `wp/f1b`（基于 `99e287f`），工作树 `/home/xirizhi/work/worktrees/dsh-plugins/f1b`。
提交：`9d00da6`（kernel 共享层）、`677c3df`（entry/shell 迁移 + 测试 + 文档 + inventory + worklog）。
任务书：`docs/plan/briefs/F1b.md`。端口 13334（K13）/ 13336（check-isolated）；隔离
`/home/xirizhi/work/tmp/2026-12-23/iso-f1b/…`。`modules/memory`、`modules/credentials`、
`modules/distribution` 未改（只读）。

## 1. 结构变化（model-the-domain + subtract-before-you-add + migrate-callers）

新增共享内核文件 **`libs/kernel/src/registry-payload.ts`**（从 `libs/kernel/src/browser.ts` 导出，
`@dsh-harness/kernel/browser` 的既有导出面只增不改）：

| 符号 | 收敛了什么 | 原位置 |
| --- | --- | --- |
| `readActiveModules` | 活跃模块 id 列表的容错解析 | entry `entry/pages.ts` + shell `cockpit/registry.ts`（两份） |
| `readRowActive` | 载荷行活跃判定：带 `fiberState`/`fiber`/`disabled`/`options` 时交给 `loader-state.ts` 的 `isRowActive`；只有旧形状布尔 `active` 才读它 | 两处手写 `active === true` |
| `readRootActive` | 根行（`rows` 里 `moduleId === null`）活跃判定；缺 `rows`/缺根行按活跃 | entry + shell（两份） |
| `readModules` | 载荷里的 `MODULES`（泛型，形状不对给空） | shell（entry 不需要） |
| `activePagesOf` | 「活跃模块 → 页面」的唯一遍历（只留活跃模块、key 非空、同 key 留第一条、保持清单顺序） | entry `selectPages` 的遍历 + shell `pagesFromModules` 的遍历（两份） |
| `fetchRegistryPayload` | 注册表 `no-store` 读取；**同路径并发读取只发一次请求**（`inflight`），请求结束即清（不缓存实时行状态）；非 2xx 抛 `registry HTTP <n>` | entry `apply.ts` 的内联 fetch + shell `fetchRegistry`（两次请求） |

调用方（旧实现全部删除，无兼容壳）：

- `packages/dsh-harness/src/client/entry/pages.ts`：删 `readActiveModules`/`readRootActive`；`selectPages`
  变成 `activePagesOf(...).map(...)` 的适配。
- `packages/dsh-harness/src/client/entry/apply.ts`：import 共享 `readActiveModules`/`readRootActive`/
  `fetchRegistryPayload`；删内联 fetch 与 `response.ok` 检查。
- `modules/shell/src/client/cockpit/registry.ts`：删 `readActiveModules`/`readRootActive`/`readModules`/
  `fetchRegistry`/`RegistryPayload`/`FetchRegistryOptions`；只剩 `createCockpitSources`（合并状态机）与
  `createPageTitleLookup`。
- `modules/shell/src/client/cockpit/install.ts`：import 共享 `fetchRegistryPayload`/`readActiveModules`/
  `readModules`/`readRootActive`。
- `modules/shell/src/client/cockpit/pages.ts`：`pagesFromModules` 改用 `activePagesOf`，只叠驾驶舱自己的
  形状（`pageLabel` 兜底、order 缺省 0、slot 缺省 `cockpit.page`、`comparePages` 排序）。
- 注释/文档：`entry/labels.ts` 的过期 tsconfig 注释改正；`modules/shell/README.md` 的
  「各自读一次注册表（收口是 SH4 的活）」与 `registry.ts` 职责说明更新；`packages/dsh-harness/README.md`
  目录表补 `src/client/entry/` 一行。
- `libs/dsh-api/{api-inventory.json,dsh-api.md}`：`inventory.mjs --write` 重录（71 uses / 37 names；
  仅 `modules/shell/src/client/cockpit/install.ts` 的 4 处 slot 行号平移，+6/-6）。

**双 fetch 评估（任务书第 4 条）**：entry 与 shell 原先各发一次 `GET /api/harness/registry`
（同一页面、同一路径、`no-store`）。现在 `fetchRegistryPayload` 用模块级 `inflight` 做**并发去重**：
两个消费者同在一个 `dist/client.js` 里（shell 的 install 由入口的虚拟模块静态收进），第一个调用方
（shell install）发起请求，入口复用同一 promise；请求 settle 即清记录，所以重新 apply / 重进页面仍读实时
行状态。收益：每次页面加载 **2 → 1 次注册表请求**，并删掉两段 fetch 代码（entry 15 行 + shell 12 行）。
代价：两个消费者共用第一个调用方的 `AbortSignal`（它们本来就挂在同一个客户端卸载上），已在代码注释写明。
没有做跨页面/跨 apply 的结果缓存（`no-store` 语义不变）。

## 2. pin（哪些测试 / 实测钉住行为）

新增 / 加强：

| 位置 | 钉住什么 |
| --- | --- |
| `libs/kernel/test/registry-payload.test.ts`（新，+7） | `readActiveModules`/`readModules` 容错；`readRowActive` 与 `isRowActive` **双入口一致**（同一行两种形状给同一结论，原始状态字段优先于布尔 `active`）；`readRootActive` 根行定位与缺省；`activePagesOf` 过滤/去重/顺序；`fetchRegistryPayload` 并发只发一次、settle 后重发、不同路径不共用、非 2xx 抛错、无 fetch 拒绝 |
| `packages/dsh-harness/test/entry.test.mjs`（+1，另 +1 断言） | 「首屏只引入口」加**注册表只读一次**断言；新增「跨包耦合」：同 key 槽页默认 priority 0 被入口的 `<0` 优先级遮蔽（渲染取最低 = PageHost）、停用模块的槽页残留不进标签栏并 warn（含 key）、仅扩展 key 保留 |
| `modules/shell/test/shell.cockpit.test.mjs`（+1，另 +1 断言 + 1 夹具修正） | 「标签栏来自模块清单」加**注册表只读一次**断言；新增「跨包耦合」（真实 `dist/client.js`）：注册表页 priority `< 0`、槽页 `0`、keyed 槽最低者渲染 = 注册表页；停用模块槽页残留屏蔽 + warn；同 key 只留注册表页；仅扩展 key 保留。旧「根行不活跃」夹具从「只翻 `active:false`」改成真实载荷形状（`disabled:true, fiberState:'ACTIVE', active:false`），并补「原始状态字段优先（`disabled:false,fiberState:'ACTIVE',active:false` → 活跃）」断言——断言只增不减 |
| K13（隔离 DSH，`K13_PORT=13334`） | **17 passed**（2.1m）：12 页顺序/标签 vs baseline、每页打开 0 console error / 0 未捕获 / 0 失败请求、默认装配自洽、凭证库页；证明共享解析 + 单次 fetch + 新页面遍历没有改变页面基线 |
| `check-isolated`（link 模式，`HARNESS_CHECK_PORT=13336`） | **81 PASS / 0 FAIL**：8 行加载、注册表路由、12 页逐个打开、停用 `harness-shell` 后设计系统页消失且其它页仍在、启动日志干净、端口/进程清理 |

## 3. 等价证明

- **单测层**：`readRowActive` 用 `loader-state.ts` 的同一 `isRowActive` 判原始状态（测试里成对喂
  `{fiberState:'ACTIVE'}` 与 `{fiber:{state:2}}` 断言结论一致）；`readRootActive`/`readActiveModules`/
  `readModules` 与旧实现逐条对拍（旧断言全部保留，只把 import 从两处私有实现换成共享内核）。
- **页面层**：K13 17 条与 baseline（12 页 key/顺序/标签/选择器/白名单 0 条）逐条一致；check-isolated
  81 条（含停用 shell 行后的残留屏蔽、扩展页、各页 DOM 选择器）全过。`pagesFromModules` 换用
  `activePagesOf` 后，shell 侧 `mergePageSources`/`declaredPageKeys`/排序逻辑未动，页面列表断言不变。
- **请求层**：K13/check-isolated 真机跑通；entry/shell 单测都断言注册表路径只被 fetch 一次，失败场景仍是
  入口与驾驶舱各 warn 一次（shell 测试 `consoleWarns.length === 2` 未放宽）。
- **反向红→绿**（两组）：
  1. **活跃判定**：把 `readRowActive` 改回 `return candidate.active === true`（忽略 loader 原始状态）→
     `node --test libs/kernel/test/registry-payload.test.ts` **5 pass / 2 fail**（`readRowActive`、`readRootActive` 红），
     `node --test modules/shell/test` **94 pass / 1 fail**（「注册表载荷解析」红）；还原 → kernel **7/7**、
     shell **95/95** 绿。
  2. **页面优先级耦合**：把 `PAGE_REPLACES_SLOT_PRIORITY` 从 `-1` 改成 `0` 并 `dsh-harness:build` →
     entry `entry.test.mjs` **12 pass / 2 fail**（「注册表优先」「跨包耦合」红）、shell
     `shell.cockpit.test.mjs` **20 pass / 1 fail**（「跨包耦合」红）；还原 `-1` 并 rebuild → entry **14/14**、
     shell **21/21** 绿。

## 4. reader-load 前后行数

| 文件 | 前 | 后 | 变化 |
| --- | --- | --- | --- |
| `packages/dsh-harness/src/client/entry/pages.ts` | 78 | 48 | -30（+19 / -49） |
| `packages/dsh-harness/src/client/entry/apply.ts` | 206 | 198 | -8（+10 / -18） |
| `modules/shell/src/client/cockpit/registry.ts` | 266 | 212 | -54（+6 / -60） |
| `modules/shell/src/client/cockpit/pages.ts` | 284 | 275 | -9（+10 / -19） |
| `modules/shell/src/client/cockpit/install.ts` | 148 | 155 | +7（共享 import 与注释） |
| **合计（消费者侧）** | 982 | 888 | **-94** |
| `libs/kernel/src/registry-payload.ts`（新，共享） | — | 188 | 含 40 行文档注释、`fetchRegistryPayload` 与 `activePagesOf` |

去重后的**唯一实现**：`readActiveModules` 2→1、`readRootActive` 2→1、`readModules` 1（搬走）、
「活跃模块 → 页面」遍历 2→1、注册表 fetch 2→1。读「注册表怎么解析 / 活跃怎么判 / 页面怎么选 /
请求怎么发」现在只需读 `registry-payload.ts` 一份，而不是 entry/shell 两套。

## 5. 命令与数字（本工作树，node v26.15.1）

| 命令 | 结果 |
| --- | --- |
| `pnpm -s nx run kernel:verify --skip-nx-cache` | tsc + guard 绿；`tests 121 / pass 121 / fail 0`（改前 114，+7） |
| `pnpm -s nx run dsh-harness:verify --skip-nx-cache` | typecheck 绿；`tests 44 / pass 44 / fail 0`（改前 43，+1）；含 build / boundaries / dsh-compat / deps / mobile-runtime / selftest / dsh-api:verify |
| `pnpm -s nx run mod-shell:verify --skip-nx-cache` | typecheck 绿；`tests 95 / pass 95 / fail 0`（改前 94，+1） |
| `pnpm -s nx run dsh-harness:build` | `lib/index.js + 7 模块行入口；dist client.js + 12 块；require.async 12 处；模块资产 114 文件`（entry 现在把内核 `registry-payload.ts` 打进 `dist/client.js`，构建成功） |
| `pnpm -s agent:verify` | **OK**，7/7 门禁；9 包 **1325** 测试（基线 1316，+9：dsh-harness 43→44、kernel 114→121、mod-shell 94→95） |
| `node tools/contract-guard/check.mjs` | 不可变 **41 条 / 失败 0**；允许变更 11；M4 搬走 8；PASS |
| `pnpm -s nx run contract-guard:verify --skip-nx-cache` | exit 0 |
| `pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache` | exit 0 |
| `node libs/dsh-api/scripts/inventory.mjs --check` | `inventory:check ok`（71 uses / 37 names） |
| `pnpm -s nx run workspace-tools:boundaries --skip-nx-cache` | exit 0（`check-workspace-protocol` + eslint） |
| `pnpm -s nx run workspace-tools:deps --skip-nx-cache` | exit 0（depcruise） |
| 设计三件：`node tools/design/cli.mjs lint --all --fail` / `baseline --check` / `tokens.mjs audit` | 全过（基线 0 条；3 设计 / 20 角色 / 66 项对比 66/66） |
| K13：`K13_ISO_ROOT=…/iso-f1b/k13 K13_PORT=13334 pnpm exec playwright test`（`packages/dsh-harness`） | **17 passed (2.1m)**，exit 0；12 页 0 console error / 0 未捕获 / 0 失败请求；收尾端口 13334 空闲 |
| `HARNESS_CHECK_PORT=13336 HARNESS_CHECK_ISO_ROOT=…/iso-f1b/isolated node tools/harness-manifest/check-isolated.mjs` | **81 PASS / 0 FAIL**，exit 0；`残留进程（13336）：无` |
| `pnpm -s run verify`（全仓 18 项目） | 仅 **`devtools:verify` 1 条失败**，非本包：`packages/devtools/test/devtools.test.mjs` 断言 `repoPaths().root.endsWith('dsh-plugins')`，而本工作树根是 `…/dsh-plugins/f1b`（任何 `wp/*` 工作树都会红；未改它，见 `BLOCKED.md`）。其余任务（含 9 个 verify 包、lint:design）通过 |

## 6. 遗留 / 观察（未做，非本包）

- **`devtools:verify` 在 `wp/*` 工作树恒红**：`packages/devtools/test/devtools.test.mjs:28` 用
  `root.endsWith('dsh-plugins')` 判 monorepo 布局，工作树目录名是包号（`f1b`）就不满足。属
  `packages/devtools` 地界（且不在本任务书路径内），未改；合入 lead 主工作区后应恢复。`BLOCKED.md` 已记。
- **`tools/baseline/verify-baseline.json`**：`agent:verify` 提示 3 个包实际数大于基线（43→44、114→121、
  94→95），基线 JSON 归主会话（K1 地界），未改；`agent:verify` 本身 OK（数字只涨即通过）。
- **`pageTitleKey` / `PAGE_TITLES_NAMESPACE`** 仍在 entry `labels.ts` 与 shell `constants.ts`/`pages.ts`
  各有一份（同一字符串，测试钉住一致）。它们不是注册表解析 / 活跃判定 / 页面合并，本轮未动以免扩大改动面；
  若后续再收，可随 `@dsh-harness/kernel/browser` 的文案表一起搬。
- **`packages/dsh-harness/project.json` / `modules/shell/project.json` 的 Nx inputs** 未把
  `libs/kernel/src/**` 列进 test 的 inputs（既有状况）：改了 kernel 后跑 Nx 缓存可能命中旧结果。本轮验收
  全部用 `--skip-nx-cache` 或直跑 `node --test` 规避；是否补 inputs 归共享件/工具链维护者。
