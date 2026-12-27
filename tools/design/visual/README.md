# tools/design/visual —— 12 页视觉矩阵 + 可选 axe（DSG7 阶段 5）

把设计系统「真实渲染长什么样」拍下来并逐项对齐期望值：**12 个驾驶舱页面**（从
`modules/*/module.json` 自动生成的 `targets.json`，不是手写清单）× **3 套设计**
（`stone` / `mist` / `paper`）× **2 种明暗**（`light` / `dark`）× 视口，出截图、期望样式表与差异报告。

**定位**：这是 3080 测试台上的迭代/取证工具，**不是合入证据**——真实安装包（Release 安装后的页面）
以 **K13 页面测试**为准。本工具不接 `pnpm run verify` / Nx / CI，依赖也不写进 `package.json`
（动态 import，缺 playwright 才退出 2，见下）。`tools/design/cli.mjs` 的 AST 设计检查仍是默认门禁；
这里补的是「浏览器里实际渲染出的 token、组件计算样式、页面错误、可访问性」。

- 默认矩阵：`12 页 × 3 设计 × 2 明暗 × 1 视口（1440x900）` = **72 张截图**。
- 每个 (设计, 明暗) 组合一个全新浏览器 context：**设计走 localStorage 偏好 + 冷启动**，
  **明暗走宿主 theme 服务（colorScheme + 本 context 内 settings/describe 偏好改写）**，
  不手改 `dataset`/`body` 属性，也不改 3080 的 profile 文件。

## 1. 前置

### 依赖（不进 package.json）

```bash
# 必需：仓库根的 playwright 1.66.1（根 devDependencies 已有）+ 本机 Chrome /usr/bin/google-chrome-stable
# 可选：axe（没有就跳过，不算失败）
pnpm add -D -w @axe-core/playwright
```

- 缺 **playwright** 或缺 Chrome：打印原因并以 **退出码 2** 结束。
- 缺 **`@axe-core/playwright`**：`axe` 记为 `skipped`（`diff-report.json` 的 `axe.reason` 写明），
  其余断言照常跑，**不**把退出码变成 2。装好后下次自动启用。

### 跑着的 3080 测试台 + 登录 cookie

```bash
~/Projects/dsh-docker/dev-url.sh --check        # 输出 cookie valid
node tools/design/visual/check.mjs --help
```

- 默认地址 `http://127.0.0.1:3080`（`--base-url` / `$DSH_VISUAL_BASE_URL` 可改）。
- **cookie 默认**：`~/.local/state/dsh-dev/cookies.txt`（存在才用；读取其中 `dsh-auth-*` 行，含
  `#HttpOnly_` 前缀）。也可 `--cookie-file <file>`、`--cookie 'dsh-auth-xxx=…'`
  （`$DSH_VISUAL_COOKIE_FILE` / `$DSH_VISUAL_COOKIE`）。
- 开跑前会 `GET /api/harness/registry` 做 **preflight**：cookie 失效（401/403）、3080 不可达、
  响应不是 JSON → 直接报明确原因并以 **退出码 2** 结束（不会拿一屏登录页当结果）。
- 改 `libs/ui` / `modules` 后要**自己重新构建** harness 并让 3080 提供新构建（本工具不构建）。
  `report.json` 的 `env.fingerprint` 记录了 `packages/dsh-harness/dist/client.js` 等文件的
  sha256 前 16 位 + mtime + HEAD；多个 agent 并行改代码时，先对指纹再判断「断言红了」还是「构建换了」。

## 2. 跑

```bash
# 全量默认：12 页 × 3 设计 × 2 明暗 = 72 张，输出到 tools/design/visual/out/
node tools/design/visual/check.mjs

# 只跑某个设计/明暗/页面（调试）
node tools/design/visual/check.mjs --designs paper --themes dark --pages design-system,archify-projects

# 两个视口 = 72 × 2 = 144 张（文件名加 __<WxH>）
node tools/design/visual/check.mjs --viewports 1440x900,390x844

# 输出到证据目录（out/ 被 .gitignore 忽略；证据目录按团队约定保留摘要/清单）
node tools/design/visual/check.mjs --out docs/plan/design-system/evidence/constraints/visual/out

# 目标清单与 module.json 一致性（第三处入口一致性）
node tools/design/visual/targets.mjs --check
node tools/design/visual/targets.mjs --write     # module.json 加页/改标签后重写 targets.json

# 首次或有意改版：写基线（axe/断言仍会判失败）
node tools/design/visual/check.mjs --update
```

| 选项 | 默认 | 说明 |
|---|---|---|
| `--base-url` | `http://127.0.0.1:3080` | DSH Web 地址 |
| `--targets <file>` | `tools/design/visual/targets.json` | 页面目标 JSON（12 页自动生成） |
| `--routes <spec>` | — | **旧用法**：逗号分隔 URL 路径（`/,/settings`）或 targets JSON；传了它就不读 `--targets` |
| `--from-manifest` | 关 | 从 `modules/*/module.json` 现算页面清单（仍比对 `targets.json` 是否过期） |
| `--designs` | `stone,mist,paper` | 设计（逗号分隔） |
| `--themes` | `light,dark` | **明暗**（逗号分隔）。⚠️ v1 的 `--themes` 指设计，现在改用 `--designs`；传设计名会报错并指引 |
| `--viewports` | `1440x900` | 视口（`宽x高`，逗号分隔）；多视口时截图/基线文件名加 `__<WxH>` |
| `--pages` | — | 只跑指定页面 `key`（逗号分隔；调试用，证据请跑全量） |
| `--out` | `tools/design/visual/out` | 输出目录 |
| `--baseline-dir` | `tools/design/visual/baseline` | 基线目录 |
| `--update` | 关 | 把本次截图写入基线；axe/断言/页面错误仍会让退出码为 1 |
| `--no-axe` | 关 | 跳过 axe（`@axe-core/playwright` 未安装时自动跳过） |
| `--cookie-file` | `~/.local/state/dsh-dev/cookies.txt`（存在时） | Netscape cookies.txt |
| `--cookie` | `$DSH_VISUAL_COOKIE` | `name=value`，优先于 `--cookie-file` |
| `-h, --help` | — | 帮助 |

**退出码**：`0` 全过（允许 `new` 基线 / axe 跳过）；`1` 有断言失败 / 截图差异 / 页面错误 /
axe 违规 / `targets.json` 与 module.json 不一致；`2` 环境或用法问题（缺 playwright 或 Chrome、
cookie 失效、3080 不可达、参数错误）。

## 3. 目标：12 页从 `module.json` 自动生成

`tools/design/visual/targets.mjs` 用 `tools/design/system/lib/design-data.mjs` 的 `loadPages()`
（读 `modules/*/module.json` 的 `pages[]`）生成 `targets.json`，**页面表只有 module.json 一份**。
模块加页/改标签/改 order 后跑 `--write`；`--check` 不一致退出 1（`missing` / `extra` / `changed`）。

`targets.json`（version 2）形状：

```json
{
  "version": 2,
  "generatedBy": "node tools/design/visual/targets.mjs --write",
  "source": "modules/*/module.json（tools/design/system/lib/design-data.mjs loadPages）",
  "coverage": { "pages": 12, "modules": 6, "byModule": { "archify": 1, "context-domains": 2, "credentials": 1, "distribution": 1, "memory": 6, "shell": 1 } },
  "targets": [
    {
      "key": "design-system",
      "module": "shell",
      "label": "设计系统",
      "order": 5,
      "selector": "[data-harness-page=\"shell:design-system\"]",
      "marker": "shell:design-system",
      "route": "/",
      "package": "dsh-harness"
    }
  ]
}
```

- 每条页面目标必须带 `key` + `module` + `label` + `order`（入口一致性检查拿它们比对，
  `parseTargetsDocument` 缺字段直接报错）；`selector` 是稳定的页面根标记
  `[data-harness-page="<module>:<key>"]`（`marker` 字段是等号右边的值）。
- 顺序按 `loadPages()`：`order` 升序、同 `order` 按 key（当前：design-system 5、
  archify-projects 16、dsh-horon 20、horon-graph 22、horon-settings 25、
  credentials-vaultwarden 30、horon-maintenance 30、horon-review 31、horon-dissection 32、
  context-domains 35、context-domains-presets 36、plugin-updater 40）。
- `check.mjs` 每次开跑都会现算一遍并与所用清单 `compareTargets`：不一致记
  `failures[]` 的 `targets-drift` 并以退出码 1 结束（先跑 `targets.mjs --write`）。
- **旧 `--routes` 仍兼容**：逗号路由（如 `--routes /,/settings`）生成「路由目标」（`key` 为空），
  直接 `goto(route)`、可选 `click`/`waitFor`；只做设计/明暗/宿主 token 检查，不要求页面根。
  旧格式 targets JSON（`{package,route,label,click,waitFor}`）也按路由目标处理。

Horon 的六个目标共用顶层「Horon 记忆」标签。工具通过工作台导航打开总览、图谱、配置、维护、审核和解剖，窄屏从工作台菜单切换，仍按各页的根标记采集结果。维护截图进入默认的节点浏览；审核截图等待列表、空态或加载错误。

## 4. 矩阵怎么切主题（真实路径）

每个 (设计, 明暗) 组合用**全新 context**（cookie、localStorage、色板互不污染）：

1. **设计**：`addInitScript` 在页面脚本执行前写
   `localStorage['dsh-design-system:design'] = <design>`，再 `goto /`。这是根入口启动时读取持久化
   偏好的真实路径（等价于用户存过偏好后刷新/冷启动），落点是 `html[data-ds-design]`。
   **不要**只改 `document.documentElement.dataset.dsDesign`——那绕过了持久化与入口逻辑。
2. **明暗**：`newContext({ colorScheme: mode })` 让 `prefers-color-scheme` 生效，宿主 theme 服务
   解析后落成 `body[data-ds-dark-theme]`，harness 主题层再按 `HOST_TOKENS[design][dark]` 覆盖
   `--dsw-*`。

### ⚠️ 3080 profile 的实测发现（与 brief 假设不一致）

3080 profile 的 `/data/dsh/profiles/web/cordis.patch.yml` 里把 `ui-theme` 配置为
`preference: light`（**user 层覆盖**，base 是 `system`）。`POST /api/settings/describe` 应答里
`ui-theme` 命名空间：`base.preference="system"`、`user.preference="light"`、`value.preference="light"`。
因此**单用** `emulateMedia({ colorScheme: 'dark' })` / `newContext({ colorScheme: 'dark' })`
**不会**让宿主变暗：实测 `html[data-ds-theme-source]="light"`、`body[data-ds-dark-theme]=false`、
宿主 `--dsw-*` 仍是 light。

本工具的做法（已实测）：在**本 context 内**拦截 `**/api/settings/describe`，把响应的
`ui-theme.value.preference` 与 `ui-theme.user.preference` 改写成 `system`，再让宿主自己的
theme 服务 + `colorScheme` 解析。等价于「用户把宿主外观设为跟随系统」。它**不改** 3080 profile、
**不手改** `body[data-ds-dark-theme]`；若环境本来就是 `system`，改写是 no-op，同样兼容。
`report.json` 的 `env.settingsPreferenceOverride` 与每次组合的 `themeLog` 都记录了这件事。

## 5. 断言、缺口与页面错误

每个页面（每组合、每视口）检查：

- **设计/明暗生效**：`html[data-ds-design] == design`、`body[data-ds-dark-theme] == (mode==='dark')`、
  `style[data-dsh-design-base]` 存在。
- **宿主 token**（`body` 计算样式）：`--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、
  `--dsw-alias-bg-module-platform`、`--dsw-alias-border-l1`、`--dsw-alias-brand-primary`、
  `--dsw-radius-panel` 与 `expectedDesign(design, mode).host` 一致。
- **页面根 token**（`[data-harness-page="<module>:<key>"]`）：20 个角色（`--bg`、`--text`、`--accent`、
  `--on-accent`、…）与 24 个阶梯（`--fs-*`、`--r-*`、`--sp-*`、`--ctl-*`）逐个与
  `expectedDesign()` 一致；根有 `.dsh-ds` 类、`data-harness-page` 等于 target 的 marker。
- **代表元素计算样式**（页面根内找第一个可见匹配；颜色/字号/圆角/高度，不测 padding/布局）：

  | kind | 选择器 | 断言 | 期望来源 |
  |---|---|---|---|
  | button | `.ds-btn` | height、borderRadius、fontSize、color、fontWeight；primary 加 backgroundColor=accent / color=on-accent / 600 | `recipes.button[sm|md]` + kit.css |
  | button-primary | `.ds-btn--primary` | 同上（必按 primary） | 同上 |
  | input | `.ds-input` | height、borderRadius、fontSize、backgroundColor=bg-input、color=text、borderTopColor=border-strong | `recipes.text-field` |
  | select | `.ds-select` | 同上（`recipes.select`） | `recipes.select` |
  | card | `.ds-card` | borderRadius、color；`--raised` 才断言 backgroundColor=bg-elev | `recipes.card` |
  | badge | `.ds-badge` | borderRadius、fontSize；默认 color=text-2 + backgroundColor=bg-menu；`--accent/--ok/--warn/--danger` 只断言 color | `recipes.badge` |

  说明：`color-mix()` 产出的默认按钮/卡片/色调徽标背景不在这层断言（避免把 CSS 混色算法抄第二遍）；
  `--danger` 颜色是 color-mix，只测尺寸/圆角/字号（`.is-solid` 除外：断言 danger/bg/600）。
  `recipes` 里的 **padding（padx/pad）不参与断言**——它属于布局间距，业务页可能有意覆盖；
  断言范围限定在 brief 要求的颜色/字号/圆角/高度（外加 fontWeight/边框色/背景色）。
- **缺口（gap，不算失败）**：页面根内找不到代表元素（阶段 4 迁移未完成或该页没有这类控件），
  或匹配元素不可见 → 记 `gaps[]`（`kind`、`selector`、`reason`），继续跑其它检查。
  打开页面后会先等任一代表元素出现再取快照（最多 5s），避免把「检查中…」加载空态误记为缺口；
  5s 后仍没有就按缺口如实记录。
  当前已知缺口：`.ds-input` 只在设计系统页有；`.ds-select` 极少；`.ds-card` 只在设计系统/架构建模/
  审核/插件更新等页；`.ds-badge` 在设计系统/架构建模/凭证库/审核/技能预设等页——这些都是
  **如实记录**，不是工具失败。
- **页面错误（失败）**：`pageerror`（未捕获异常）、HTTP `>=400`（忽略 favicon）、`requestfailed`
  （忽略 `ERR_ABORTED`）。`console.error` 只记 `consoleErrors[]` 警告，不单独判失败。
- **截图基线**：默认对比 `baseline/<design>__<mode>/<key>.png`；无基线记 `new`（不算失败），
  逐字节不同记 `diff`（失败，报 `bytes/firstDiffIndex`）。`--update` 写基线并记 `updated`。
- **axe**（可选）：`@axe-core/playwright` 存在时每页跑 `wcag2a` + `wcag2aa`，每条违规记
  `axe` 分类失败并进 `diff-report.json` 的 `axe.violations[]`；未安装记 `axe.skipped`，不算失败。
- **targets 一致性**：见第 3 节；不一致 → `targets-drift` 失败。

## 6. 输出与报告

```
tools/design/visual/
├─ targets.mjs / targets.json          # 12 页目标生成器 + 生成物（入库）
├─ lib/expect.mjs                      # 期望值推导（只读 design-data/recipes/kit 映射）
├─ lib/session.mjs                     # 浏览器会话、context 切换、settings 偏好改写、快照
├─ check.mjs                           # CLI 入口
├─ baseline/<design>__<mode>/<key>.png # 入库基线（多视口加 __<WxH>）
├─ out/                                # git 忽略（见 .gitignore）
│  ├─ screenshots/<design>__<mode>/<key>.png
│  ├─ report.json
│  ├─ expected-styles.json
│  └─ diff-report.json
```

- **截图路径**：`out/screenshots/<design>__<mode>/<key>.png`（默认单视口；多视口时
  `<key>__<WxH>.png`）。默认 72 张 = 12 × 3 × 2；`--viewports` 每多一个视口翻一倍；
  `--pages` 会减少页数。
- **`report.json`**（主报告，向后兼容的 summary + results 语义）：
  `env`（HEAD、dist 指纹、playwright、cookie 名、preflight、settings 改写说明、耗时）→
  `config`、`counts`、`summary`（checks/failures/gaps/pageErrors/screenshots/axe/exitCode）→
  `results[]`（每条含 design/mode/viewport/key/status/checks 计数/failures/gaps/elements/
  errors/screenshot/axe）。
- **`expected-styles.json`**：每组合的 `tokens`（roles/scales/host，全部期望值）+
  `components`（三套 recipe 解析出的 button/input/select/card/badge 期望）+ 每页的
  `expected.rootVars` 与 `representative`（baseStyle + 说明「运行时按 class 解析修饰符」）。
  数值全由 `expectedDesign()` / `recipes` 现算，不手写第二份颜色表。
- **`diff-report.json`**：只放「哪里不一样」——`failures[]`（每项带 design/mode/viewport/key/
  check/expected/actual/kind；含 `token:--bg`、`host:…`、`element:button:height`、`baseline:diff`、
  `pageerror`、`http-error`、`axe:<id>`、`targets-drift`）、`gaps[]`、`pageErrors[]`、
  `consoleErrors[]`、`screenshots[]`（路径/bytes/sha256/baseline 状态与 diff 信息）、`axe`
  （`skipped/reason/violations/errors`）、`env`、`config`、`summary`、`targetsDrift`。
- **读报告的顺序**：`summary.exitCode` → `failures[]` 按 `category` 分组 → `gaps[]` 看哪些页
  缺代表元素 → `axe.violations[]` 按 `impact` 排优先级 → `env.fingerprint` 对构建。
- **证据入库**：`out/` 被 `.gitignore` 忽略。约束证据放
  `docs/plan/design-system/evidence/constraints/visual/`，通常保留 `report.json`（或摘要）、
  `diff-report.json`、`screenshots` 清单（路径/bytes/sha256/状态）、运行命令与耗时；72 张 PNG
  不必都进仓。`--update` 的 `baseline/` 是否入库看团队约定：截图受字体/缩放/构建影响，
  **只在固定环境生成并确认后再入库**；首次跑全量前 `baseline/` 为空，全为 `new`（不算失败）。

## 7. 已知限制（请先读）

- **3080 结果不是合入证据**：真实安装包以 **K13**（安装 Release 后跑页面测试）为准；本工具只证明
  「3080 当前构建 + 当前 profile」下的渲染与 token 一致性。3080 的 profile、插件/模块状态、构建
  时点都可能与 Release 不同，`report.json` 的 `env` 会记录这些指纹。
- **profile 固定 `ui-theme.preference=light`**：见第 4 节；工具在 context 内改写
  `settings/describe` 来让 `colorScheme` 生效。若你看的是「真实用户的主题切换路径」，
  这层改写本身改变了设置应答——它只用于隔离明暗模拟，不验证设置 UI；设置 UI 的保存/回读由
  K13 和其他检查覆盖。若环境 preference 本来就是 `system`，改写 no-op。
- **阶段 4 迁移进行中**：未迁移的页面可能缺 `.ds-input`/`.ds-select`/`.ds-card`/`.ds-badge`
  （记为 `gaps`，不算失败）；若 token 与 `expectedDesign()` 不符，则是真实的红，报告里会给出
  expected/actual。跑前确认 `libs/ui` 构建与 3080 服务是同一版（看指纹）。
- **并发改动**：其他 agent 同时在改页面/主题/构建时，`dist/client.js` 指纹可能变化；先对
  `env.fingerprint`，再判断红是自己引入的还是别人/构建问题。`targets.json` 与 module.json
  不一致会直接判失败（先跑 `targets.mjs --write`）。
- **cookie 失效/401**：preflight 会以退出码 2 结束并提示跑 `dev-url.sh` 重新取 token；不会静默
  用登录页出图。cookie 文件只读 `dsh-auth-*`。
- **HMR / 构建刷新**：工具每次新建 context、重新加载当前 3080 提供的构建；它不触发构建，
  也不会等 HMR 完成。改完代码请重建 + 确认 `dist/client.js` 指纹更新后再跑。
- **截图稳定性**：context 设 `reducedMotion: 'reduce'`、`locale: zh-CN`、`deviceScaleFactor: 1`，
  截图传 `animations: 'disabled'`；但字体/抗锯齿/滚动条差异仍可能让字节 diff。基线只适合同一
  环境；`baseline:diff` 是「变没变」的门禁，不是像素级对比（未来迁 `@playwright/test` 可用
  `toHaveScreenshot`）。基线对比只报字节差异（`bytes`/`firstDiffIndex`）。
- **旧 `--routes` 模式**只能做设计/明暗/宿主 token + 页面错误检查，没有页面根 token 与代表元素
  断言；单页应用里页面挂在驾驶舱标签，默认应走 `targets.json`。
- **`--pages` 子集**：仍会做 targets 一致性检查，但 `report.json`/`diff-report.json` 只覆盖所选
  页面；全量证据跑默认（无 `--pages`）。

## 8. 约束与不接线

- 不接 `pnpm run verify` / Nx / GitHub Actions；不改 `tools/design/cli.mjs`、根 `package.json`、
  任何 workflow。
- 清单来自 `tools/design/system/lib/design-data.mjs`，驾驶舱导航复用 `tools/design/system/lib/browser.mjs`。期望值推导只在
  `tools/design/visual/lib/expect.mjs` 里编码「kit.css 类 → 角色/阶梯」的映射，数值现算。
- `out/` 已被本目录 `.gitignore` 忽略；`baseline/` 需要入库（如果团队要固定环境基线）。
- 测试：`node --test tools/design/test/visual-targets.test.mjs`（目标生成/校验、targets.json 一致性、
  缺页/多页/字段变更、expect 推导；不需要 3080/浏览器）。
