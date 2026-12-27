# 阶段 0 · 盘点与防回退（STAGE0）

> 任务书：`docs/plan/design-system/briefs/DSG0.md`；方案：`docs/plan/dsh-design-system.md`。
> 快照：2026-12-26 14:53–15:08（Asia/Shanghai，run1–run4 四次运行），`git HEAD=5df8818`，
> 3080 的 `dsh-dev` 容器加载本仓 `packages/dsh-harness`（`link:`），本次结果对应
> `dist/client.js` sha256 前 16 位 `e92f26759d91b830`（mtime 14:30:31）。
> **阶段 0 只做测试台、盘点与失败用例；没有改产品源码。**
>
> **阶段 1 后复跑（2026-12-26 15:5x；dist `962a1bfd…`，16:02–16:11 CST 本地复跑三次）**：
> `node tools/design/system/run-cases.mjs --out docs/plan/design-system/evidence/stage0/after-stage1` → **退出码 0，3/3 绿**。
> 本文 §3 保留阶段 0 红基线（旧证据在 `evidence/stage0/` 根）；§3.6 记录阶段 1 绿结果、两处测试台修正与摘除基础样式的自证。

## 0. 结论

- **阶段 0 基线（2026-12-26 15:0x）三条失败用例全部红**：`node tools/design/system/run-cases.mjs` → **退出码 1**，`passedCount=0 / failedCount=3`。
  - `business-page-direct`：17 项检查（3 过 / 14 红 / 0 evidence）
  - `leave-design-system-page`：20 项检查（4 过 / 14 红 / 2 evidence）
  - `host-theme-not-applied`：14 项检查（2 过 / 12 红 / 0 evidence）
- **盘点完成**：`module.json` 真源 **12 页 / 6 模块**；页面浏览器文件 80 个、非页面浏览器贡献 50 个（盘点快照 15:08；并行开发中数字会变，以 `INVENTORY.md` 为准）；
  12/12 页有 `data-harness-page="moduleId:key"` 根标记、12/12 页根带 `.dsh-ds`；与 K13 `PAGE_CATALOG` 的 key 顺序/标签/order 全部一致。
- **运行稳定**：连续四次运行（run1–run4）失败断言集合逐条一致（见 §3.5）。
- 三个红点分别对应方案「已核实的缺口」第 1 条（展示页拥有样式，卸载即删）、第 2 条（宿主覆盖没接回），
  以及「实施次序与验收」阶段 0 要求的三个失败用例。
- **阶段 1 后（2026-12-26 16:02 CST）**：三条用例 **3/3 绿**（exit 0；17/17、18/20+2 evidence、14/14）；新证据 `evidence/stage0/after-stage1/`，见 §3.6。

## 1. 交付物

| 文件 | 作用 |
| --- | --- |
| `tools/design/system/inventory.mjs` | 静态盘点：页面清单、每页浏览器文件图、信号命中位置、非页面贡献、K13 交叉核对；写 `docs/plan/design-system/{inventory.json,INVENTORY.md}`（确定性输出，无时间戳） |
| `docs/plan/design-system/INVENTORY.md` | 人读盘点：总览、12 页清单、每页信号明细、非页面贡献、K13 对照、阶段 1/2/3 使用清单 |
| `docs/plan/design-system/inventory.json` | 机器可读：`pages[]`、`files{}`（含每处 `line`）、`nonPageContributions[]`、`totals`、`k13CrossCheck` |
| `tools/design/system/run-cases.mjs` | 顺序跑三个用例，聚合 `summary.json`；`--case` 可筛，`--out` 改输出目录 |
| `tools/design/system/cases/business-page-direct.mjs` | 新 context **不经过设计系统页**，直接进业务页（插件更新），断言根变量/计算样式/kit；证据：样式块、marker、计算样式、截图 |
| `tools/design/system/cases/leave-design-system-page.mjs` | 进设计系统页 → 切业务页；证据记录样式块（同时认旧 `data-dsh-design-system` 与阶段 1 的 `data-dsh-design-base`），断言根变量与计算样式是否还在 |
| `tools/design/system/cases/host-theme-not-applied.mjs` | 先记录宿主默认值 → localStorage 写 `paper` → 冷启动 → 设计页选「纸本」→ 切业务页；断言 `html[data-ds-design]`、宿主 body/侧栏 `--dsw-*`、body 计算背景 |
| `tools/design/system/lib/{design-data,browser,asserts,case}.mjs` | 期望值计算（从 `libs/ui/design/**`；`expectedDesign` 角色/阶梯 + `expectedComponent` recipe 组件值）、Playwright 会话/驾驶舱导航/探针/指纹、变量与计算样式断言、CLI/result.json |
| `tools/design/system/README.md` | 测试台简明用法 |
| `docs/plan/design-system/TESTBED.md` | 环境、构建/刷新、登录、驾驶舱导航、已知坑、干净复现步骤 |
| `docs/plan/design-system/evidence/stage0/summary.json` | **阶段 0 红基线**（run4）聚合结果（0/3） |
| `docs/plan/design-system/evidence/stage0/<case>/result.json` | 阶段 0 红基线：断言（期望/实际/通过）、证据、截图路径、`env.fingerprint` |
| `docs/plan/design-system/evidence/stage0/<case>/*.png` | 阶段 0 红基线 9 张截图（1440×900 视口） |
| `docs/plan/design-system/evidence/stage0/after-stage1/summary.json` | **阶段 1 后绿**（2026-12-26 16:02 CST）聚合结果（3/3） |
| `docs/plan/design-system/evidence/stage0/after-stage1/<case>/{result.json,*.png}` | 阶段 1 后绿：三案 result.json + 9 张截图 |

## 2. 复跑命令

```bash
cd /home/xirizhi/Projects/dsh-plugins
~/Projects/dsh-docker/dev-url.sh --check            # 前置：cookie valid（退出 0）
node tools/design/system/run-cases.mjs              # 阶段 0 红基线：退出码 1，0/3；阶段 1 后应为退出码 0，3/3
node tools/design/system/run-cases.mjs --out docs/plan/design-system/evidence/stage0/after-stage1  # 阶段 1 绿证据
node tools/design/system/run-cases.mjs --case business-page-direct --out /tmp/dsg0/out --headed
node tools/design/system/inventory.mjs              # 盘点；连跑两次应逐字节相同
```

- 退出码：`0` 全过、`1` 有断言失败、`2` 脚本/环境错误（3080 不可达、cookie 失效、Chrome/Playwright 起不来）。
- 环境与构建前置（容器 link、`build.mjs`、`/api/harness/registry`、`/api/harness/shell/info`、cookie 登录）见 `TESTBED.md`。
- 复跑前先看 `packages/dsh-harness/dist` 的 mtime 与 sha256；`result.json` 的 `env.fingerprint` 记录本次测的构建。
  阶段 0 执行期间其他代理在改 `libs/ui`、`modules/shell/src/client/theme/**`、`modules/shell/src/host` 等（`git status` 可见），但阶段 0 四次运行用的 dist 未变（`e92f2675…`）；
  阶段 1 后绿证据绑定 `962a1bfd…`（15:55 构建）。
- 注意：不带 `--out` 会覆盖 `evidence/stage0/` 根下的阶段 0 红基线；阶段 1 绿证据在 `after-stage1/`，复跑时建议另给 `--out`。

## 3. 阶段 0 红 / 阶段 1 绿输出

### 3.1 汇总（run4，`evidence/stage0/summary.json`）

| case | checks | 通过 | 失败断言 | evidence | 退出码 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `business-page-direct` | 17 | 3 | 14 | 0 | 1 |
| `leave-design-system-page` | 20 | 4 | 14 | 2 | 1 |
| `host-theme-not-applied` | 14 | 2 | 12 | 0 | 1 |
| **合计** | **51** | **9** | **40** | **2** | **1** |

`consoleErrors` 三个用例均为 `[]`；`error` 均为 `null`。失败是断言不满足，不是脚本/环境错误。

### 3.2 `business-page-direct`（业务页直达缺样式）

流程：新 context → `/` → 直接进驾驶舱「插件更新」页（不打开设计系统页）；全程记录页面 marker。

- **绿（3）**：`design-system-never-mounted`（`observedPageMarkers` 只有 `["distribution:plugin-updater"]`）、
  `page-root-marker`（`distribution:plugin-updater`）、`page-root-has-ds`（`true`）。
- **红（14）**：

| 断言 | 期望 | 实际 |
| --- | --- | --- |
| `page-root:--bg` / `--bg-elev` / `--text` / `--accent` / `--border` | `#fcfcfb` / `#ffffff` / `#1d1c1a` / `#2b2723` / `#e7e5e1` | 全部 `""`（未定义） |
| `page-root:--fs-sm` / `--fs-md` / `--sp-3` | `13px` / `14px` / `12px` | 全部 `""` |
| `updater-content:color`（`.dsh-pu`） | `#1d1c1a` | `rgb(15, 17, 21)`（宿主默认） |
| `updater-title:fontSize`（`.dsh-pu-title`） | `14px` | `13px` |
| `ds-btn:borderRadius` / `fontSize` / `height` / `color` | `6px` / `12px` / `28px` / `#1d1c1a` | `0px` / `13.3333px` / `25px` / `rgb(0, 0, 0)` |

- **证据**：`designStyle = {present:false, length:0}`；`styleTags = [data-dsh-harness-cockpit (2928), data-dsh-plugin-updater (3614)]`
  —— 没有 `data-dsh-design-system`；页面根 `hasDsClass=true` 但变量为空；截图
  `evidence/stage0/business-page-direct/01-plugin-updater-direct.png`、`02-plugin-updater-content.png`。
- 读法：业务页的 `.dsh-ds` 根在、但设计变量与 `.ds-btn` 规则都没来，因为设计 CSS 只由设计系统页挂载时注入。
- 注（2026-12-26 16:00 修正）：当时 `ds-btn:borderRadius` / `ds-btn:fontSize` 的期望写成了通用阶梯 `--r-sm`(6px) / `--fs-xs`(12px)，
  这是**测试台期望错误**；按 stone 的 `recipes.button.md`（radius pill、fs 2xs）正确期望是 `999px` / `11px`（见 §3.6）。
  阶段 0 的红来自根变量全空与 kit 未注入；修正这两条期望后，根变量/其它 `.ds-btn` 断言仍能拦住缺样式。

### 3.3 `leave-design-system-page`（离开展示页样式消失）

流程：新 context → 进设计系统页（记录设计样式节点：旧 `data-dsh-design-system` / 阶段 1 `data-dsh-design-base`，以及根变量）→ 切「插件更新」页 → 再探针。

- **绿（4）**：`design-page-root:--bg`（`#fcfcfb`）、`design-page-root:--text`（`#1d1c1a`）、
  `after-leave-marker`（`distribution:plugin-updater`）、`after-leave-has-ds`（`true`）。
- **红（14）**：`after-leave-root:--bg/--bg-elev/--text/--accent/--border/--fs-sm/--fs-md/--sp-3` 全部 `""`；
  `after-leave-content:color` `rgb(15, 17, 21)`（期望 `#1d1c1a`）；`after-leave-title:fontSize` `13px`（期望 `14px`）；
  `after-leave-ds-btn:*` 同 §3.2。
- **evidence（不参与 passed，2）**：`design-sheet-on-design-page`（`true`/`true`）；
  `design-sheet-after-leave`（期望 `true`、实际 `false`；`designStyle = {present:false, length:0}`，设计页上为 `{present:true, length:120061}`）。
- 截图：`01-design-system-page.png`、`02-plugin-updater-after-leave.png`、`03-plugin-updater-content-after-leave.png`。
- 说明：`design-sheet-after-leave` 故意设为 `evidence`——阶段 1 可能换标签名/注入方式（如根入口常驻），
  我们不想把「必须保留同一个 `style[data-dsh-design-system]` 标签」写死成断言；可观察结果（根变量与计算样式）已由 14 条断言覆盖。
- 注：与 §3.2 相同，`after-leave-ds-btn:borderRadius` / `fontSize` 的旧期望也是测试台错误（`6px`/`12px` → 应为 `999px`/`11px`，§3.6）。

### 3.4 `host-theme-not-applied`（宿主没被接管）

流程：记录初始宿主值 → `localStorage['dsh-design-system:design']='paper'` → 冷启动（新 context）→ 设计系统页点「纸本」牌面卡 → 切插件更新页。

- **绿（2）**：`design-page:html-design-attr = "paper"`、`business-page:html-design-attr = "paper"`（store 确实写了 `html[data-ds-design]`）。
- **红（12）**：

| 断言 | 期望 | 实际 |
| --- | --- | --- |
| `cold:html-design-attr` | `paper` | `null`（冷启动后 store 未把偏好写回 html） |
| `cold:host-body:--dsw-alias-bg-base` / `bg-layer-1` / `border-l1` / `brand-primary` / `radius-panel` | `#f6f1e8` / `#fffdf8` / `#e2d9ca` / `#a85c24` / `26px` | `#fff` / `#fff` / `#0000000a` / `#0f1115` / `28px` |
| `cold:body-computed-background` | `#f6f1e8` | `rgb(255, 255, 255)` |
| `cold:host-sidebar:--dsw-alias-bg-base` | `#f6f1e8` | `#fff` |
| `design-page:host-body:--dsw-alias-bg-base` / `brand-primary` | `#f6f1e8` / `#a85c24` | `#fff` / `#0f1115` |
| `business-page:host-body:--dsw-alias-bg-base` / `brand-primary` | `#f6f1e8` / `#a85c24` | `#fff` / `#0f1115` |

- **证据**：初始与冷启动的宿主值相同（`--dsw-alias-bg-base:#fff`、`--dsw-alias-bg-layer-1:#fff`、
  `--dsw-alias-border-l1:#0000000a`、`--dsw-alias-brand-primary:#0f1115`、`--dsw-radius-panel:28px`）；
  冷启动 `designState = {stored:"paper", htmlAttr:null}`；`designPageSelection = {cardClicked:true, paperName:"纸本"}`；
  点完牌面卡后 `html[data-ds-design]` 变 `paper`，但宿主 `--dsw-*` 与 body 背景仍是默认；
  截图 `01-home-default-stone.png`、`02-home-after-reload-paper.png`（两张字节数相同——宿主看起来完全没变）、
  `03-design-system-paper.png`、`04-plugin-updater-paper.png`。
- 说明：方案里「设置 → 通用」选 Paper 是最终入口；阶段 0 当时设计系统页的牌面卡（`.dsg-set-card`，文本「纸本」）
  是实际可点的选择入口。**冷启动断言直接写 localStorage**，不依赖 UI 入口；牌面卡点击只用于额外证明「选了也没接管宿主」。

### 3.5 稳定性（四次运行）

| 运行 | 开始（UTC） | 耗时 | 结果 | dist `client.js` sha16 | `design-data.ts` sha16 |
| --- | --- | ---: | --- | --- | --- |
| run1 | 2026-12-26T06:53:04Z | 27.8s | exit 1，0/3 passed | `e92f26759d91b830` | `ab68244406f922e0` |
| run2 | 2026-12-26T06:58:27Z | 27.0s | exit 1，0/3 passed | `e92f26759d91b830` | `ab68244406f922e0` |
| run3 | 2026-12-26T07:07:34Z | 28.2s | exit 1，0/3 passed | `e92f26759d91b830` | `ab68244406f922e0` |
| run4 | 2026-12-26T07:08:08Z | 27.9s | exit 1，0/3 passed | `e92f26759d91b830` | `ab68244406f922e0` |

- 四次 `summary.json` 的 `cases[].checks` 完全一致；失败断言集合逐条相同（`business-page-direct` 14 条、
  `leave-design-system-page` 14 条 + 2 条 evidence、`host-theme-not-applied` 12 条）。
  run1/run2 是初版证据；之后给 `probePage` 增加了 `designBaseStyle`/`designStyleAny`（同时认阶段 1 的 `data-dsh-design-base`），
  run3/run4 是修改后的连续两次，结果与 run1/run2 相同。
- `evidence/stage0/` 根下是 **run4** 的产物（阶段 0 红基线）；`evidence/stage0/after-stage1/` 是阶段 1 后绿产物（§3.6）。`inventory.mjs` 连跑两次输出逐字节相同（无时间戳）。
- 运行期间 `libs/ui`、`modules/shell/src/host` 等被其他代理改动，但 **dist 未变**（仍是 14:30 的构建），
  所以结果稳定；一旦 dist 变化，先比对指纹再比较结果（见 §7）。

### 3.6 阶段 1 后复跑（2026-12-26 15:5x 构建，16:02–16:11 CST 本地复跑三次）—— 3/3 绿

```bash
cd /home/xirizhi/Projects/dsh-plugins
node tools/design/system/run-cases.mjs --out docs/plan/design-system/evidence/stage0/after-stage1
# → exit 0，passedCount=3 / failedCount=0
```

| case | checks | 通过 | 失败断言 | evidence | 退出码 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `business-page-direct` | 17 | 17 | 0 | 0 | 0 |
| `leave-design-system-page` | 20 | 18 | 0 | 2 | 0 |
| `host-theme-not-applied` | 14 | 14 | 0 | 0 | 0 |
| **合计** | **51** | **49** | **0** | **2** | **0** |

- 构建/时间：`git HEAD=5df8818`；`dist/client.js` sha16 `962a1bfdf5ccfc33`（证据记录 mtime 2026-12-26 15:55:18 CST，字节 494299；16:09 又重建一次、内容相同同 sha）；
  证据生成 16:02:48 CST（`summary.json.startedAt=2026-12-26T08:02:48.941Z`，耗时 20.7s）；
  16:04:23 与 16:11:28 CST 又各复跑一次（dist 16:09 重建同 sha），三次 `cases[].checks` 逐条相同（稳定性）。`consoleErrors` 三案均 `[]`。
- 新证据：`docs/plan/design-system/evidence/stage0/after-stage1/{summary.json,<case>/{result.json,*.png}}`（9 张截图）；
  **阶段 0 红基线仍保留在 `evidence/stage0/` 根**（`summary.json` + 三案目录）。lead 复跑见 `/tmp/lead-stage0b`（修前 1/3）。

**两处测试台修正（只改期望/探针，不放宽断言）**

1. **`probePage` 的页面根变量缺阶梯变量**（`lib/browser.mjs`）：原 `page.vars` 只读 `ROLE_VARS`（`--bg…--on-accent`），
   而用例断言了 `--fs-sm` / `--fs-md` / `--sp-3`，所以 actual 恒为 `""`。修法：`probePage(page, { scaleVars })`
   把传入的阶梯变量名（用例传 `Object.keys(expectedDesign(...).scales)`）**只并入页面根**的采集；
   `ROLE_VARS` 常量、`elements[].vars`（角色变量）与 `host.vars`（`HOST_VARS`）都不变。
   修后实际值：`--fs-sm=13px`、`--fs-md=14px`、`--sp-3=12px`（与 stone 的 `scales` 一致）。
2. **`.ds-btn` 期望写成了通用阶梯**（`lib/design-data.mjs` + 两案）：kit 按 `recipes` 输出
   `--ds-btn-md-{height,radius,fs,padx}: var(--ctl-md / --r-pill / --fs-2xs / --sp-6)`；
   stone 的 `recipes.button.md` 是 `radius:"pill"`、`fs:"2xs"`、`height:"md"`、`padx:"6"`。
   新增 `expectedComponent(designId, componentId, size)`：按 `ui-spec.json` 的 `slots` 映射与 `designs/*.json` 的 `recipes`
   解析出 `{ height:'28px', borderRadius:'999px', fontSize:'11px', paddingX:'32px', slots:{…token…} }`（不硬编码）。
   两案改用 `expectedComponent('stone','button','md')` 的 `borderRadius`/`fontSize`/`height`（`height` 仍是 28px）；
   `updater-content:color`、`title:fontSize`、`ds-btn:color` 保留。旧期望 `--r-sm`(6px) / `--fs-xs`(12px) 是错的，
   实际 999px/11px 才是 kit 的 recipe 结果；证据里 `dsBtnExpectation` 记录了 recipe step 与 token。
- 检查项数量与 id 未减少：仍为 17 / 20 / 14 项（其中 `leave` 的 20 项含 2 条 evidence）；`design-sheet-*` 仍只是 evidence（阶段 1 后 `designStyle` 旧节点为 `false`、
  `designBaseStyle` 为 `true`（130097 字符），`designStyleAny=true`，两条 evidence 均 `true`）。
- 阶段 1 绿的关键值：业务页根 `--bg #fcfcfb`、`--text #1d1c1a`、`--fs-sm 13px`、`--fs-md 14px`、`--sp-3 12px`；
  `.dsh-pu` color `rgb(29,28,26)`（= `#1d1c1a`）、标题 14px；`.ds-btn` 999px/11px/28px/rgb(29,28,26)；
  离开设计页后同样成立（`style[data-dsh-design-base]` 仍在，`styleTags=[data-dsh-design-base, data-dsh-harness-cockpit, data-dsh-plugin-updater]`）；
  冷启动 `html[data-ds-design]=paper`、宿主 `--dsw-alias-bg-base:#f6f1e8`、`bg-layer-1:#fffdf8`、`border-l1:#e2d9ca`、
  `brand-primary:#a85c24`、`radius-panel:26px`、body 背景 `rgb(246,241,232)`、侧栏同色；`designPageSelection.cardClicked=true`。

**自证仍能拦住缺样式（临时摘掉基础样式，不改产品源码）**

用临时脚本（`/tmp/dsg1/red-proof.mjs`，未入库）直达「插件更新」页后执行
`document.querySelector('style[data-dsh-design-base]').remove()`，再探针：

| 指标 | 摘除前（阶段 1） | 摘除后 |
| --- | --- | --- |
| `designBaseStyle` | `{present:true, length:130097}` | `{present:false, length:0}` |
| 页面根 `--bg/--text/--fs-sm/--sp-3` | `#fcfcfb` / `#1d1c1a` / `13px` / `12px` | 全部 `""` |
| `.ds-btn` borderRadius / fontSize / height / color | `999px` / `11px` / `28px` / `rgb(29,28,26)` | `0px` / `13.3333px` / `25px` / `rgb(0,0,0)` |

即阶段 1 后若基础样式不再常驻/被卸载，`business-page-direct` 与 `leave-design-system-page` 的根变量与 `.ds-btn` 断言会重新变红。
注：摘除后 `updater-content:color` 仍为 `rgb(29,28,26)`（宿主主题覆盖已把 body 文本映射为 stone，单看该条不足以证明基础样式在）；
根变量与 `.ds-btn` 会变红，仍能拦住缺基础样式。
`host-theme-not-applied` 的 14 条宿主/冷启动断言未改动（`HOST_VARS` 与期望仍来自 `dsh-map.json`），阶段 1 通过
`ctx.theme.overrideTokens('dsh-harness', HOST_TOKENS[id])` 与根入口读偏好转绿；若宿主覆盖断开，`cold:host-body:*` 等会回退到默认值而变红。

## 4. 断言 / 证据 ↔ 方案条款

| 用例断言/证据 | 方案出处 | 说明 |
| --- | --- | --- |
| `design-system-never-mounted`、`designStyle.present=false`、`styleTags` 无设计 sheet | 已核实缺口 1；阶段 0 退出条件「业务页直达缺样式」 | 证明失败不是测试路径经过设计页造成的 |
| `page-root:--bg/--text/--fs-*/--sp-*`、`updater-*`、`ds-btn:*` | 已核实缺口 1「其他页面即使已有 `.dsh-ds` 和 `.ds-btn`，仍会缺变量或样式」；阶段 1「根浏览器入口在业务页渲染前安装一次限定作用域的基础样式」 | 断言用的是**可观察结果**（根变量、计算样式），不是某个样式标签名 |
| `design-sheet-on-design-page` / `design-sheet-after-leave`（均为 evidence）、`after-leave-*` 14 条 | 已核实缺口 1「挂载时才注入……离开即一起删除」；阶段 1「离开设计页只卸载该页专用内容」 | 两个 evidence 同时认旧 `data-dsh-design-system` 与阶段 1 的 `data-dsh-design-base`，不写死注入方式；硬断言在 14 条变量/计算样式上 |
| `cold:html-design-attr`、`cold:host-body:*`、`cold:body-computed-background`、`cold:host-sidebar:*` | 已核实缺口 2「生成器已产出三套 `HOST_TOKENS`……宿主覆盖没有接回」；阶段 1 第 4 步「用固定来源调用 `ctx.theme.overrideTokens(source, HOST_TOKENS[id])`」；用户可见结果「直接刷新进入凭证库也能拿到 Paper」 | 冷启动直接写 localStorage 后刷新，不依赖设计页/设置页 UI |
| `design-page:host-body:*`、`business-page:host-body:*` | 用户可见结果「在设置→通用选 Paper，当前会话、侧栏、设置、驾驶舱和已打开的业务弹窗同步变化」；阶段 1「设置和设计页只提供主题选择与预览」 | 阶段 0 红：选完只改 `html` 属性，宿主不变；阶段 1 后宿主 `--dsw-*`/背景同步为 paper（§3.6），仍作回归断言 |
| `design-page:html-design-attr`、`business-page:html-design-attr` | 阶段 1「统一由 `dsh-design-system:design` 保存设计 ID」/「启动就读取偏好」 | 阶段 0 红：能写 html 属性但冷启动不恢复；阶段 1 后冷启动恢复 `paper`（§3.6），仍作回归断言 |
| `page-root-marker`、`page-root-has-ds`、`after-leave-marker`、`after-leave-has-ds` | 阶段 0 盘点（根标记/`.dsh-ds` 覆盖） | 保证红的是样式/变量缺失，不是页面没渲染或根类缺失 |
| `consoleErrors=[]` | 阶段 0「可重复运行」 | 断言失败不是运行时异常导致 |

- **阶段 0 退出条件**：「从 `module.json` 生成页面清单，补充插槽、浮层、非 React DOM、SVG、iframe 和加载失败态。先写出业务页直达缺样式、离开展示页样式消失、宿主无变化的失败用例。」
  - 页面清单与六类线索 → `INVENTORY.md` / `inventory.json`（§6）；
  - 三条失败用例 → `cases/` 三份：阶段 0 均红，阶段 1 后 3/3 绿（§3.6）；
  - 「建立仅减少的历史例外清单」不在 DSG0 交付物里（阶段 5 / 后续波次），本盘点把弱信号与需人工项列出来作为输入。
- **用户可见结果映射**：
  - 「直接刷新进入凭证库也能拿到 Paper，无需打开设计系统」→ `business-page-direct` 用**插件更新页**做代表（brief 允许「凭证库或插件更新」）。
    凭证库与插件更新页共享同一根因（设计 CSS 只由设计系统页挂载注入）；阶段 1 后建议把该 case 扩到 `credentials:credentials-vaultwarden`（`switchPage` 已支持该 key）。
  - 「设置→通用选 Paper 同步变化」→ 阶段 0 时「设置→通用」入口尚不存在，`host-theme-not-applied` 用设计页牌面卡代替；阶段 1 已注册 `settings.general.item`（`modules/shell/src/client/theme/install.ts`），本用例仍走牌面卡，冷启动断言不依赖入口。

## 5. 如何从红转绿（阶段 1 的改动点，断言不动）

**状态（2026-12-26 16:02 CST）**：阶段 1 已落地，三条用例 3/3 绿（§3.6）；除修正两处测试台错误期望/探针（§3.6）外，
断言 id/数量/严重级别与判据未放宽。以下是阶段 0 写的转绿路径，保留作追溯。

1. **`business-page-direct`**：让设计运行时在根浏览器入口启动时就装（不依赖设计系统页挂载）：
   在业务页渲染前注入限定作用域的变量/kit 样式，并让 12 页的 `.dsh-ds` 根拿到变量（`--bg/--text/--fs-*/--sp-*`）。
   之后根变量断言与 `.ds-btn` 断言自然转绿；实测 `updater-*`（`.dsh-pu` 的 color、标题 fontSize）在阶段 1 也已绿（业务页已有语义变量）。
2. **`leave-design-system-page`**：样式所有权从 `DesignSystemPage` 挪到根上下文后，离开设计页不再删基础样式；
   14 条 `after-leave-*` 转绿。`design-sheet-after-leave` 仍只作 evidence（可保留，或阶段 1 确认标签后升级为 assert）。
3. **`host-theme-not-applied`**：
   - 冷启动：`initDesign()`/主题入口要在首屏前读取 `dsh-design-system:design` 并写 `html[data-ds-design]`；
   - 宿主：用 `ctx.theme.overrideTokens('dsh-harness', HOST_TOKENS[id])`（或等价公开主题接口）把 paper 映射到 body/侧栏的 `--dsw-*` 与背景；
   - 设计页/设置页选择：同一状态实例，选完立即更新覆盖层（`design-page:host-body:*`、`business-page:host-body:*`）。
4. **不要改的**：三条用例的断言 id/严重级别语义与判据（`design-sheet-after-leave` 可只升 severity）；`design-data.mjs` 自动跟 `libs/ui/design/**`。
   阶段 1 后只修正了两处**错误的期望/探针**（`probePage` 缺阶梯变量、`.ds-btn` 期望误用通用阶梯；§3.6），没有删/弱化断言。
   交互入口若被 DSG1/DSG3 改动（驾驶舱入口、牌面卡），只改 `lib/browser.mjs` 的选择器，见 `TESTBED.md` §7。

## 6. 盘点摘要（详见 `INVENTORY.md` / `inventory.json`）

- **范围**：6 模块、12 页（`shell:design-system` 5、`archify:archify-projects` 16、`memory` 六页 20/22/25/30/31/32、
  `credentials:credentials-vaultwarden` 30、`context-domains` 两页 35/36、`distribution:plugin-updater` 40）。
  页面浏览器文件 80 个（含跨模块 `src/shared`）；`src/client/**` 里不属于任何页面图的有 50 个
  （其中 shell 33 个，包含 DSG1 进行中的 `modules/shell/src/client/theme/**` 5 个新文件；盘点快照 15:08，数字会随并行开发变化）。
- **根标记/作用域**：12/12 页命中 `data-harness-page="moduleId:key"`（archify 的标记在其 `page.tsx` 的 `.dap-page`，
  入口 `ArchifyPage.tsx` 只是转发）；12/12 页根带 `.dsh-ds`。→ 阶段 1 的根入口限定样式能直接命中全部页面。
- **浮层**：强信号 12 处（`role="dialog"`/`aria-modal`/`<dialog>`/`showModal()`），弱信号 66 处；涉及 4 页
  （archify、credentials、context-domains、context-domains-presets）。浮层/portal 需要单独核对主题根与 `.dsh-ds` 继承。
- **非 React DOM**：页面文件内 14 处（design-system、archify、credentials、plugin-updater）；非页面贡献里 60 处，
  主要是 shell `leftpanel/**` 的**纯 DOM 挂载**（`createElement`/`appendChild`/自注入 `style[data-plugin="dsh-leftpanel"]`）。
  阶段 1 的宿主换肤必须覆盖左侧栏/驾驶舱外壳，不能只覆盖 React 页面。
- **SVG / iframe**：SVG 4 处（archify `components.tsx`/`panel.tsx`、context-domains `SkillDock.tsx`）；
  iframe 3 处信号、仅 archify（`src/client/page.tsx` 的 `<iframe sandbox="allow-scripts allow-same-origin">`），
  内容为独立文档，token 不跨边界（阶段 4 逐页核对时看外框即可）。
- **加载/失败态**：强信号 69 处（`role=alert/status`、`aria-busy`、`aria-live`、状态变量），弱信号 59 处（class 名）；
  集中在 credentials（23 强/31 弱）、memory maintenance（13 强）、plugin-updater（9 强/5 弱）等。
- **样式注入**：页面文件内 4 处（design-system、archify、credentials、plugin-updater；`DesignSystemPage` 正被 DSG1 改为只注入自身 `PAGE_CSS`）；**非页面模块级 15 处**——
  `styles.ts` 随模块入口常驻（archify `data-plugin="dsh-archify-projects"`；memory `dsh-horon`；context-domains `context-domains`；
  cockpit `data-dsh-harness-cockpit`；leftpanel `data-plugin="dsh-leftpanel"`）。页面样式常常不在页面 import 图里，
  这是阶段 1/2 删重复样式时最容易误判的一点（`INVENTORY.md` 每页单列「模块级样式注入」）。
- **K13 交叉核对**：`inventory.json.k13CrossCheck.keysMatch=true`、`orderMatch=true`；12 个 key 的顺序、标签、order 与
  `packages/dsh-harness/tests/pages/page-catalog.mjs` 的 `PAGE_CATALOG` 一致；`COCKPIT_ENTRY` 选择器也记在 JSON 里。
- **信号口径**：文本级静态扫描；`.dsh-ds` 是整词出现次数；`createElement`/`appendChild` 等按调用点计数；浮层「弱」是组件名/标识符启发式；
  状态「弱」是 class 名/变量名启发式。**弱信号只作线索，阶段 4 以运行时为准**。

## 7. 风险、限制与未决

1. **并发代理让 3080 表现漂移**：阶段 0 期间 `libs/ui/src/store.ts`、`libs/ui/src/theme.ts`、`modules/shell/src/client/theme/**`（DSG1 新文件）、`modules/shell/src/client/DesignSystemPage.tsx`、`modules/shell/src/client/install.ts`、`modules/shell/src/host/**`（DSG3）等正在被并行修改。
   §3.1–3.5 的红基线绑定 run1–run4 的 dist 指纹（`e92f26759d91b830`，14:30 构建）；`INVENTORY.md` 是 **15:08 的源码树**（已含 DSG1 的 `theme/**`、改了 `DesignSystemPage`，但当时 dist 尚未重建），因此盘点数字与 3080 当前表现可能领先于构建。**任何一次新的 `build.mjs` 之后都要重跑并用 `env.fingerprint` 对齐**；
   若 dist 变了而红/绿集合也变了，先判断是不是阶段 1 的进展，不要当成 flaky。
   交付后 DSG1 于 15:12 重建（`b708c6793544db42`），lead 复跑 `/tmp/lead-stage0` 仍 0/3（失败 14/14/12）；
   阶段 1 落地后 15:55 再次构建（`962a1bfdf5ccfc33`，字节 494299；16:09 重建同 sha），16:02–16:11 三次复跑 3/3 绿（§3.6），checks 一致。
2. **样式节点两条 evidence 不是 assert**：`design-sheet-on-design-page` / `design-sheet-after-leave` 同时认旧 `data-dsh-design-system` 与阶段 1 的 `data-dsh-design-base`。
   阶段 1 后实测两条均 `true`（`designStyle` 旧节点 `false`、`designBaseStyle` `true`/130097 字符、`designStyleAny` `true`，§3.6）；即使之后标签名再变，硬断言仍在 14 条根变量/计算样式上——这是有意的（不把注入实现写死）。
3. **`--dsw-specific-sidebar-fill` 不在 106 个 alias 映射里**：侧栏目前只断言 `--dsw-alias-bg-base`；不要拿未映射的变量加断言。
4. **「设置 → 通用」入口**：阶段 0 时不存在，`host-theme-not-applied` 的 UI 选择用设计页牌面卡 `.dsg-set-card`（文本「纸本」）；
   阶段 1 已在 `modules/shell/src/client/theme/install.ts` 注册 `settings.general.item`，但本用例未改走设置页（牌面卡仍可点，`cardClicked=true`）。
   阶段 1/3 若把选择器挪到设置页或改卡片结构，只改 `lib/browser.mjs`/该用例的选择器，冷启动硬断言不变。
5. **业务页直达只测了插件更新页**：凭证库页是方案「用户可见结果」的点名场景，但阶段 0 brief 允许「凭证库或插件更新」；
   两者共享同一根因。阶段 1 后该用例已绿，但仍只覆盖插件更新页；建议扩展到 `credentials:credentials-vaultwarden`（或由阶段 4 的 72 组合矩阵覆盖）。
6. **宿主默认值来自当前构建**（阶段 0 时 body 上 `--dsw-alias-bg-base:#fff` 等）：阶段 1 已接入 `HOST_TOKENS`，初始即 stone 覆盖值（`#fcfcfb` 等）、
   冷启动 paper 后为 paper 值（`#f6f1e8` 等，§3.6）；期望值来自 `libs/ui/design/designs/*.json`（`design-data.mjs` 计算），不需要手改。
   如果宿主把默认变量改到别的作用域（如 `:root`），`probePage` 的取法要跟着调整（见 `lib/browser.mjs`）。
7. **Chrome 路径/容器环境写死**：`/usr/bin/google-chrome-stable`、`127.0.0.1:3080`、cookie jar 路径是常量（`lib/browser.mjs` 顶部）；
   换机器/端口时改常量或传 `--base-url`/`--cookie-file`。
8. **盘点不是运行时验证**：`INVENTORY.md` 的「弱信号」可能包含注释/组件名噪声（例如 credentials 页的数十条弱浮层信号），
   阶段 4 的 12 页逐页核对与 72 组合矩阵才是最终依据。
9. **没有建立「仅减少的历史例外清单」**：不在 DSG0 交付物内（阶段 5/后续波次）；本盘点列出需人工项，可作为清单输入。
10. **没有改产品源码、没有重跑 `build.mjs`、没有改 profile**：阶段 0 交付时 red 是当时 3080 的现状；阶段 1 后 3080 已为 green（§3.6），
    本次 task-7 只改测试台（`lib/browser.mjs`、`lib/design-data.mjs`、两案与 README/本文/证据），未触碰 `libs/ui/**`、`modules/**` 或构建产物。

## 8. 退出条件自查

- [x] `inventory.mjs` 从 `modules/*/module.json` 生成页面清单（12 页，以生成结果为准），补充每页浏览器文件、插槽/浮层/非 React DOM/SVG/iframe/加载失败态线索并标命中位置；不确定项标「弱/需人工」。
- [x] 输出 `INVENTORY.md` + `inventory.json`（同目录）。
- [x] 浏览器测试工具：读 cookie 登录 3080、仓库 Playwright + 系统 Chrome `--no-sandbox`、打开驾驶舱并切页、识别 `[data-harness-page]`、读写设计、读计算样式、截图、结构化 JSON 到 stdout（`result.json` 同内容）。
- [x] 三条失败用例（业务页直达缺样式、离开展示页样式消失、宿主没被接管）阶段 0 均红（证据在 `evidence/stage0/` 根）；阶段 1 后 3/3 绿（`evidence/stage0/after-stage1/`，§3.6）。证据均含截图 + 计算样式 + DOM/样式块。
- [x] 运行稳定：阶段 0 连续四次、阶段 1 后连续三次，checks 与失败/通过断言集合逐条一致；`inventory.mjs` 确定性输出。
- [x] `STAGE0.md` 记录命令、阶段 0 红与阶段 1 绿两次输出、每条断言对应方案条款、两处测试台修正与摘基础样式自证。
- [x] task-7：只修正探针/期望（`probePage.scaleVars`、`expectedComponent`），未删/弱化断言；三条用例仍能拦住「业务页直达缺样式/离开设计页样式消失/宿主未换肤」。
- [x] `TESTBED.md` 记录 3080 链接状态、构建/重载/登录/截图、确认本地构建生效的方法、已知坑。
- [x] 写范围：`tools/design/system/**`、`docs/plan/design-system/{STAGE0.md,evidence/stage0/**}`（以及阶段 0 的 `INVENTORY.md`/`inventory.json`/`TESTBED.md`）；未改产品源码/profile/`evidence/theme/**`；未放宽断言。
