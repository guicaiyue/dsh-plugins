# tools/design/system —— 设计系统改造的回归测试台

> 服务「设计系统改造」：**盘点** + **三条防回退用例**（业务页直达缺样式 / 离开设计页样式消失 / 宿主未换肤）。
> 阶段 0（2026-12-26 15:0x 前）三条均为红；阶段 1 落地后（2026-12-26 15:5x 构建、16:02–16:11 复跑三次）**3/3 绿**。
> 不改产品源码；改产品的是阶段 1/2/3/4。

## 目录

```
tools/design/system/
  inventory.mjs                 页面盘点 → docs/plan/design-system/{inventory.json,INVENTORY.md}
  run-cases.mjs                 顺序跑三个用例，聚合 summary.json
  cases/
    business-page-direct.mjs    新 context 直接打开业务页：设计 token/样式/kit 是否在
    leave-design-system-page.mjs 设计系统页卸载后：样式与 token 是否还在
    host-theme-not-applied.mjs   冷启动 + 选「纸本」：宿主 --dsw-* / 背景是否变
  lib/
    design-data.mjs             从 libs/ui/design + modules/*/module.json 算期望值
    browser.mjs                 Playwright 会话、cookie、驾驶舱导航、探针、指纹
    asserts.mjs                 变量/计算样式断言
    case.mjs                    CLI 解析、ctx、result.json 输出
```

## 用法

```bash
# 前置：3080 的 dsh-dev 容器在跑、cookie 有效、本地构建是新的（见 docs/plan/design-system/TESTBED.md）
~/Projects/dsh-docker/dev-url.sh --check

# 三个用例（默认写 docs/plan/design-system/evidence/stage0/；退出码 0 = 全过，1 = 有断言失败，2 = 环境/脚本错误）
node tools/design/system/run-cases.mjs

# 单用例 / 换输出目录 / 有头调试
node tools/design/system/run-cases.mjs --case business-page-direct --out /tmp/dsg0/out --headed

# 页面盘点（确定性输出，无时间戳）
node tools/design/system/inventory.mjs
```

每个用例写 `<out>/<case>/result.json`（断言、实际值、证据、截图路径、环境指纹），
`run-cases.mjs` 汇总为 `<out>/summary.json`。

当前证据目录（2026-12-26）：

- `docs/plan/design-system/evidence/stage0/`（根）：**阶段 0 红基线**（`summary.json` + 三案 `result.json`/截图，0/3，失败 14/14/12；构建 `e92f2675…`）。
- `docs/plan/design-system/evidence/stage0/after-stage1/`：**阶段 1 后绿**（3/3；构建 `962a1bfd…`，16:02 起复跑三次）。
- 复跑建议带 `--out`（如 `--out /tmp/dsg-checks` 或 `--out docs/plan/design-system/evidence/stage0/after-stage1`）；
  **不带 `--out` 会覆盖根下的阶段 0 红基线**。

## 约定

- **断言是防回退基线**：阶段 0 红 → 阶段 1 后绿；不许为了变绿而放宽断言（只修正错误的期望/探针）。
  若根入口常驻基础样式被卸载、或宿主 `theme.overrideTokens` 断开，这些用例应重新变红。
- 期望值由 `lib/design-data.mjs` 从 `libs/ui/design/**` 计算，不在用例里硬编码颜色/字号：
  角色/阶梯用 `expectedDesign(...)`；组件按 `recipes` 用 `expectedComponent(designId, componentId, size)`。
- 每个用例用**全新 browser context**，localStorage 不串味；驾驶舱激活键 `dsh-cockpit:active` 在点击前写。
- 浏览器/环境常量集中在 `lib/browser.mjs` 顶部：`DEFAULT_BASE_URL`、`DEFAULT_COOKIE_FILE`、`CHROME_PATH`。
  换机器改常量，不要改用例逻辑。
- 证据/文档不许出现 cookie 值；截图不含凭证明文。
- `inventory.mjs` 只做文本级静态扫描；弱信号（Modal/Popover 组件名、状态变量名、类名）标注「需人工」，以阶段 4 运行时核对为准。

## 供阶段 3/5 复用（其它代理/生成器怎么接）

### `run-cases.mjs` 复用与 CI

```bash
# 只跑某几条（逗号分隔；未知 name 退出码 2）
node tools/design/system/run-cases.mjs --case business-page-direct,host-theme-not-applied --out /tmp/dsg-checks
# 调试：有头 + 换 base-url/cookie
node tools/design/system/run-cases.mjs --headed --base-url http://127.0.0.1:3080 --cookie-file ~/.local/state/dsh-dev/cookies.txt
```

- 选项：`--case <a,b>`、`--out <dir>`（相对 cwd 解析；CI 用临时目录，避免把证据写进仓库）、`--headed`、`--base-url`、`--cookie-file`。单用例脚本同样接受 `--out/--base-url/--cookie-file/--headed`。
- 退出码：**0 = 全过（可作 CI 门禁）**；1 = 有断言失败；2 = 脚本/环境错误。阶段 0 基线是 1。
- `summary.json`（stdout 同内容）结构：`{ suite, startedAt, durationMs, passed, total, passedCount, failedCount, cases[], env }`；
  `cases[] = { case, title, passed, failedAssertions[], checks: { total, passed, failed, evidence }, screenshots[], error, exitCode, resultFile }`；
  `env = { baseUrl, node, gitHead, fingerprint }`。
- CI 建议断言：退出码 + `cases[].failedAssertions` 为空；归档 `summary.json` 与 `env.fingerprint`（`dist/client*.js` 的 sha16/mtime），回跑对比构建。
- 每条 `check`：`{ id, description, expected, actual, kind, severity, pass, note? }`；`severity: 'evidence'` 不计入 `passed`/`failed`，只是记录。

### `inventory.mjs` 的机器 JSON（供 `usage.ts` 等生成器）

```bash
node tools/design/system/inventory.mjs --stdout > /tmp/inventory.json   # 完整 JSON 到 stdout，不写文件（只读、无副作用）
node tools/design/system/inventory.mjs                                  # 写 docs/plan/design-system/{inventory.json,INVENTORY.md}
node tools/design/system/inventory.mjs --out-json <file> --out-md <file>
```

- 也可直接 import（纯 ESM、无副作用，只有 `if (isMain)` 时才写文件）：
  `import { buildInventory, renderMarkdown, collectBrowserFiles, scanFile, extractImportSpecifiers } from './tools/design/system/inventory.mjs'`。
- `--stdout`/默认输出均为确定性 JSON（无时间戳；同一源码树连跑两次逐字节相同），适合缓存/提交/做 diff。
- 顶层结构（`schemaVersion: 1`，字段变更多半会 bump）：
  - `generator`、`sources`：来源说明（`modules/<id>/module.json` → `pages[]`、`src/client/**`、K13 目录）。
  - `modules[]`：`{ id, name, manifest, slot, inject[], pageKeys[], nonPageFiles[] }`。
  - `pages[]`：`{ moduleId, key, label, order, slot, component, exportName, manifestPath, marker, entry, browserFiles[], browserFileCount, markerFound, markerLocations[], signalSummary, signalBreakdown }`。
    - `signalSummary`：`pageMarkers, dsScope, slotCalls, slotNames, overlaysStrong, overlaysMedium, overlaysWeak, nonReactDom, svg, iframe, statesStrong, statesWeak, styleInjection, dataAttrs[], storageKeys[], hostTokens[], externalImports[]`。
    - `signalBreakdown`：按信号名的计数（`overlays{}, nonReactDom{}, svg{}, iframe{}, states{}, styleInjection{}`；浮层 breakdown 只计 weak）。
  - `nonPageContributions[]`：`{ moduleId, clientFileCount, nonPageFileCount, files[], signalSummary, signalBreakdown }`（`src/client/**` 中不在任何页面 import 图里的文件）。
  - `files{}`（按路径排序）：`{ bytes, externalImports[], signals: { pageMarkers[], dsScope[], slots[], slotNames[], overlays[], nonReactDom[], svg[], iframe[], states[], styleInjection[], dataAttrs[], storageKeys[], hostTokens[] } }`；
    信号项形如 `{ line, signal?, value?, strength?, snippet? }`（`strength` 只有浮层/状态用：`strong|medium|weak`；`dataAttrs/storageKeys/hostTokens` 按值去重并保留首现行号）。
  - `totals`：总览计数（`pages, pageBrowserFiles, nonPageBrowserFiles, pagesWithRootMarker, pagesWithoutRootMarker[], pagesWithDsScopeClass, pagesWithoutDsScopeClass[], overlaysStrong, overlaysWeak, pagesWithOverlays[], nonReactDom, pagesWithNonReactDom[], svg, iframe, pagesWithIframe[], statesStrong, statesWeak, styleInjection, pagesWithStyleInjection[], nonPageStyleInjection, nonPageNonReactDom`）。
  - `k13CrossCheck`：`{ catalogFile, available, keysMatch, orderMatch, onlyInModuleJson[], onlyInK13[], cockpitEntry, rows[{ key, label, order, k13Selector, k13Label, k13DeclaredOrder, k13Source, present, labelMatch, orderMatch }] }`。
- `usage.ts` 生成器的接法建议：读 `--stdout`（或 `inventory.json`）→ 用 `pages[].browserFiles` 归属页面 → 遍历 `files[path].signals` 做候选（`.dsh-ds`、`.ds-*` 类名、`--dsw-*`、`createElement`、样式注入等）；**不要解析 `INVENTORY.md`**。
  注意这是文本级静态扫描：`signals.*` 含行号可供定位，但**弱信号/类名出现次数不能直接当「使用率」判通过**（方案阶段 5 明确要求 AST/渲染结果 + 基线增量）；`usage.ts` 应把 inventory 当候选/交叉核对输入，最终分类结合 AST/运行时。
- 源码变了（尤其 `module.json`、`modules/*/src/client/**`）就重跑；`inventory.json` 与 `INVENTORY.md` 必须同一轮生成（默认一次生成两份）。

### 扩展点

- **新增 case**：在 `tools/design/system/cases/<name>.mjs` 写 `export const NAME/TITLE/SCHEME` + `export async function run(ctx)`；用 `ctx.expect(...)`（硬断言）/`ctx.record(...)`（证据）/`ctx.shot(...)`；底部 `if (isMainCase(import.meta.url)) process.exitCode = await runCaseModule({ name, title, scheme, run }, process.argv.slice(2))`。然后在 `run-cases.mjs` 的 `CASE_ORDER` 注册（否则 `--case` 会当未知用例）。输出自动落 `<out>/<name>/`。
- **`lib/browser.mjs`**：所有环境/选择器常量集中在顶部（`DEFAULT_BASE_URL`、`DEFAULT_COOKIE_FILE`、`CHROME_PATH`、`EVIDENCE_ROOT`、`DESIGN_STORAGE_KEY`、`COCKPIT_ACTIVE_KEY`、`PAGE_MARKER_ATTR`、`DESIGN_STYLE_ATTR`/`DESIGN_BASE_STYLE_ATTR`、`COCKPIT_*`、`ROLE_VARS`/`HOST_VARS`）。驾驶舱入口/设计页 UI 变了只改 `openCockpit`/`switchPage` 的选择器；新增探针字段加到 `probePage` 的返回对象（现有 `page/html/designStyle/designBaseStyle/designStyleAny/styleTags/elements/host/tabs`）；`probePage(page, { selectors, scaleVars })` 的 `scaleVars`（通常传 `Object.keys(expectedDesign(...).scales)`）只并入**页面根**的 `page.vars`，不改 `ROLE_VARS` 常量、`elements[].vars`（角色变量）与 `host.vars`（`HOST_VARS`）；`withSession` 负责 cookie、`--no-sandbox`、1440×900、console/pageerror 收集；`buildFingerprint` 的 `KEY_FILES` 决定记录哪些构建/源码指纹。
- **`lib/asserts.mjs`**：`expectVars(ctx, label, actualVars, expectedVars, { severity })` 按变量名自动判 kind（颜色/长度/字符串）生成 `label:--var` 检查；`expectComputed(ctx, prefix, element, prop, expected, kind)` 生成 `prefix:prop` 检查。新增断言类型放这里，保证 `actual/expected/kind` 可直接回放、id 可读。
- **`lib/case.mjs`**：`ctx` 提供 `expect(id, description, { expected, actual, kind, severity, pass, note })`、`record(key, value)`、`shot(name, page)`、`shotLocator(name, locator)`；`runCaseModule` 负责写 `result.json` + stdout JSON + 退出码；`parseCli` 是统一选项解析（新选项在 `parseCli` 加，`run-cases.mjs` 转发）。
- **`lib/design-data.mjs`**：期望值来源（`expectedDesign(designId, mode)` / `expectedComponent(designId, componentId, size)` / `loadPages()` / `pageByKey`），读 `libs/ui/design/**` 与 `modules/*/module.json`；**不要在 case 里硬编码颜色/字号/页面清单**，数据变了自动跟。
  `expectedComponent` 按 `ui-spec.json` 的 `components[id].slots` 与 `designs/*.json` 的 `recipes` 解析（如 `expectedComponent('stone','button','md')` → `{ height:'28px', borderRadius:'999px', fontSize:'11px', paddingX:'32px', slots:{height:{step:'md',token:'--ctl-md'},…} }`）；kit 的 `--<class>-<size>-<slot>` 就取对应 `var(--<scale.var>-<step>)`，所以断言的是 recipe 实际值（`--r-pill`），不是通用阶梯（`--r-sm`）。
- **`run-cases.mjs`**：`CASE_ORDER` 注册、子进程转发、`summary.json` 聚合；`--case/--out/--headed/--base-url/--cookie-file` 已支持。
