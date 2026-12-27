# 视觉矩阵证据（DSG7 阶段 5 / tools/design/visual）

- 结论：**72/72 张截图**，**5316 项断言全部通过**（失败 0），失败项 0，缺口 **180**（不计失败），页面错误 0，console.error 0；axe 跳过（`@axe-core/playwright` 未安装）；退出码 0；耗时 **80.0s**。
- 命令：`node tools/design/visual/check.mjs --designs stone,mist,paper --themes light,dark`（12 页 × 3 设计 × 2 明暗 × 1 视口 = 72 张；输出 `tools/design/visual/out/`）
- 运行时间：2026-12-26T12:51:13.358Z（UTC）／耗时 80042 ms；完整终端日志见 [run.log](run.log)。
- 环境：3080 测试台 `http://127.0.0.1:3080`；HEAD `5df8818`；node v26.15.1；playwright 1.66.1；Chrome `/usr/bin/google-chrome-stable`（存在）。
- 被测构建指纹：`packages/dsh-harness/dist/client.js` sha256 前 16 位 **`7c2a7b8cd708e401`**，485113 B，mtime `2026-12-26T12:35:32.250Z`（`env.fingerprint` 另记录 design-data 等文件；多次运行 sha 不变，mtime 被重建刷新）。
- 登录态：cookies 文件 `~/.local/state/dsh-dev/cookies.txt`（source=`cookies.txt`，1 条 `dsh-auth-*`；报告不记录 cookie 值/名字）；preflight `GET /api/harness/registry` 成功：package `dsh-harness`，6 模块，12 页 → cookie 有效。
- 目标来源：`tools/design/visual/targets.json`；`targets.json` 与 `modules/*/module.json` 一致（12 页 / 6 模块，missing/extra/changed 均为空）。

## 矩阵与计数

- 12 页 × 3 设计（stone/mist/paper）× 2 明暗（light/dark）× 1 视口（1440x900）= **72 张截图**。
- 每组合（design/mode）12 页共 **886** 项断言，6 组合共 **5316** 项：

| 组合 | 检查项 |
|---|---:|
| stone/light | 886 |
| stone/dark | 886 |
| mist/light | 886 |
| mist/dark | 886 |
| paper/light | 886 |
| paper/dark | 886 |

每页构成（stone/light 为例；6 组合一致）：

| 页面 key | 检查项 | 缺口 |
|---|---:|---|
| design-system | 79 | select（在隐藏的组件面板里，见下） |
| archify-projects | 73 | input, select |
| dsh-horon | 68 | input, select, card, badge |
| horon-graph | 73 | button-primary, card, badge |
| horon-settings | 80 | card, badge |
| credentials-vaultwarden | 77 | select, card |
| horon-maintenance | 80 | card, badge |
| horon-review | 73 | input, select |
| horon-dissection | 73 | button-primary, card, badge |
| context-domains | 71 | button-primary, select, card |
| context-domains-presets | 72 | input, select, card |
| plugin-updater | 67 | button-primary, input, select |

每页断言 = 设计/明暗生效 3 + 宿主 token 6 + 根标记/类 3 + 页面根 token 44（20 角色 + 24 阶梯）+ 代表元素计算样式（找到的元素越多项数越多；horon-settings / horon-maintenance 80 项最多，plugin-updater 67 项最少）。

## 失败页 / 页面错误

- **无失败页**：`failures[]` 为空；`pageErrors`（未捕获异常 / HTTP>=400 / 失败请求）为 0；`consoleErrors` 为 0。
- axe：`available=false`、`skipped=true`，原因：`@axe-core/playwright 未安装（可选依赖：pnpm add -D -w @axe-core/playwright 后自动启用）`（未安装，不判失败；安装 `@axe-core/playwright` 后自动启用）。

## 缺口（gaps，不算失败）

**180 条 = 每组合 30 条 × 6 组合**（6 组合完全一致）。按种类：`select` 48、`card` 48、`input` 30、`badge` 30、`button-primary` 24；按原因：174 条「页面根内没有匹配元素」+ 6 条「匹配元素不可见」（设计系统页的 `.ds-select` 在隐藏的组件面板里，整页唯独这 1 条是「不可见」而非「没有」）。

| 页面 key | 缺的代表元素（每组合，与 6 组合一致） |
|---|---|
| design-system | select（不可见） |
| archify-projects | input, select |
| dsh-horon | input, select, card, badge |
| horon-graph | button-primary, card, badge |
| horon-settings | card, badge |
| credentials-vaultwarden | select, card |
| horon-maintenance | card, badge |
| horon-review | input, select |
| horon-dissection | button-primary, card, badge |
| context-domains | button-primary, select, card |
| context-domains-presets | input, select, card |
| plugin-updater | button-primary, input, select |

说明：工具对每页固定探 6 个代表种类（`input`/`select`/`card`/`badge`/`button`/`button-primary`），**该页首屏本来没有这类控件就记 gap，不失败**。缺口 240 → 180 是阶段 4 迁移带来的（`input` 60 → 30、`select` 66 → 48、`button-primary` 30 → 24、`card` 48 不变、`badge` 36 → 30）；剩余与 K13 空库矩阵的探针命中一致（没有该控件的页 = 记缺口；有控件的页命中并硬断言 recipe）。**缺口不入基线、不放宽断言**；页面在 3080 开发数据下显示的数据驱动控件（如预设行徽标、审核卡片）不计入缺口也不依赖它。

## 本轮工具修正：首屏内容等待必须限定在页面根内（`lib/session.mjs`）

- 原先「切页后等任一代表元素出现（5s）」在**整份文档**里用 `document.querySelector` 找。shell 迁移（DSG6）后驾驶舱标签栏自己就是 `.ds-tabs__tab`（在代表探针清单里），等待立刻被壳的 `.ds-*` 满足 → `plugin-updater` 在「检查中…」时就被取快照，6 个代表元素全记成缺口（checks 56 而非 67）。本轮第一次跑就是 192 缺口、4/6 组合里 plugin-updater 全缺。
- 改为**只在当前页面根 `target.selector` 内**等任一代表元素出现；复跑后 6 组合缺口一致（192 → 180），plugin-updater 稳定 67/67、缺口 3（button-primary/input/select）。这是修工具等待范围，不是放宽断言。
- 历史记录：更早加固时（迁移前）用「等任一代表元素出现」确实解决了 plugin-updater 的瞬态（当时 3 连跑均 67/67、827 项一致）；本次只是把同一逻辑限定到页面根内，让它不被壳的 `.ds-*` 提前满足。

## 关键环境发现：3080 profile 的 `ui-theme.preference=light`

3080 profile 的 `cordis.patch.yml` 把 `ui-theme` 配成 `preference: light`（user 层覆盖，base 是 system），`POST /api/settings/describe` 返回 `value.preference="light"`。因此单用 `colorScheme: dark` 不会让宿主变暗（实测 `html[data-ds-theme-source]="light"`、`body[data-ds-dark-theme]=false`）。

工具的处理（不改 3080 profile、不手改 DOM）：在**每个 context 内**拦截 `POST /api/settings/describe`，把 `ui-theme.value.preference` 与 `ui-theme.user.preference` 改写成 `system`，让宿主 theme 服务按 `prefers-color-scheme` 解析 → `body[data-ds-dark-theme]` → harness 主题层取 dark 色板；设计走 `localStorage['dsh-design-system:design']` + 冷启动真实路径。每次组合的 `themeLog` 与 `env.settingsPreferenceOverride` 有记录。若环境 preference 本来就是 `system`，改写是 no-op。

## 截图与基线

- 72 张 PNG 位于 `tools/design/visual/out/screenshots/<design>__<mode>/<key>.png`（`tools/design/visual/out/` 被 .gitignore 忽略，**不进仓**）；逐张路径/bytes/sha256/基线状态见 [screenshots.json](screenshots.json)。
- 本轮 `baseline/` 为空，全部记为 `new`（不算失败）；首次或有意改版用 `node tools/design/visual/check.mjs --update` 生成基线（已在临时目录验证 update→pass 的字节一致路径）。**本轮未跑 `--update`**。

## 并发/瞬态说明

- 跑全量期间不要与其它 3080 测试并发；本轮单独跑（无并发）。
- 工具对真正缺元素的页面仍按缺口如实记录、不伪造断言。

## 文件

- [report.json](report.json)：完整报告（env / config / counts / summary / 72 条 results）
- [diff-report.json](diff-report.json)：失败项/缺口/页面错误/截图清单/axe（本轮 failures 为空）
- [expected-styles.json](expected-styles.json)：每组合 token 期望、组件 recipe 期望、每页代表元素期望（由 `expectedDesign()`/recipes 现算）
- [screenshots.json](screenshots.json)：72 张截图的路径/bytes/sha256/基线状态
- [run.log](run.log)：本次运行的完整终端日志
