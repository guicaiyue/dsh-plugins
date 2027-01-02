---
name: dsh-design
description: 开发或修改 DSH 插件页面、组件与样式时使用：先查共享生产组件（@dsh-harness/ui-react / contracts.json），再查设计资料库；页面根加 .dsh-ds，用 .ds-* 组件与角色变量；不要写死颜色/字号/圆角/控件高度、不要自造按钮/弹窗、不要局部覆盖共享控件。
---

# 用设计系统做 DSH 插件页面

本设计系统移植自 cosyee：**规范**定「有什么」（颜色角色、阶梯、组件契约、版式、规则），**设计**定「长什么样」（stone / mist / paper 三套取值）。页面不是从零写样式，而是继承当前设计。

## 新页面/改布局：优先派设计系统子代理出原型

主会话（非子会话）做新页面、弹窗/复杂区块或改版面布局时，先通过 `preset_subagent` 派 `design-system` 子 Preset（名称「设计系统原型」）出**页面设计方案 + 组件原型代码**，你审核后再按本 skill 集成进业务源码；改文案或单行样式微调不必派。

- 步骤：调 `preset_subagent`（`action="list"`）确认 `id="design-system"` 可见 → 调 `preset_subagent`（`action="spawn"`, `id="design-system"`, `prompt="..."`）启动，`prompt` 写清场景、数据与操作、目标源码路径与约束。
- 该子 Preset 全局对主会话开放，只开放只读源码检索、`design_library`、`write`/`edit`（仅写原型产物，不改业务源码）与 `dsh-design`/`page-check` 技能；若当前主会话宿主允许名单不含 `preset_subagent`（如原生 chat），则由主会话自己按本 skill 设计。

合包后它住在共享件里：

- `libs/ui`（`@dsh-harness/ui`，`type:shared`）：规范与三套设计的数据、`.ds-*` kit、作用域 token 与陈列数据生成物；**轻量主题入口** `@dsh-harness/ui/theme`（`DESIGN_CSS` / `HOST_TOKENS` / `THEME_ROW_CSS` / 当前设计 id 读写）；`@dsh-harness/ui/gallery` 仍导出旧陈列 HTML，当前设计系统页不再引用。零运行时依赖。
- `libs/ui-react`（`@dsh-harness/ui-react`，Nx 项目 `ui-react`）：**共享生产组件库**，按 `ui-spec.json` 的 51 项契约（`src/contracts.json`：43 ready + 8 planned）实现 React 组件，行为复用宿主 `@deepseek-ai/dsh-client-ui-primitives`（`useModalLayer` 等）；`@dsh-harness/ui-react/styles` 是 kit 缺类的补充 CSS（根入口并入常驻基础样式，**页面不要自己 import**）。
- `modules/shell/src/client/theme/`：全局主题安装器（根入口调用），把常驻基础样式、宿主换肤、设置项、主题桥装上。

## 环境边界（动手前先看）

- **作用域是 `.dsh-ds`**：页面根元素加 `.dsh-ds`（同时保留页面自己的根类与 `data-harness-page="<moduleId>:<key>"` 根标记），子树里的角色变量与 `.ds-*` 组件才生效。全局主题由**根浏览器入口**常驻安装（`<style data-dsh-design-base>`，根入口 → `modules/shell/src/client/theme/install.ts`），**不需要打开「设计系统」页**；离开设计页样式也不会消失。
- **宿主换肤已接回**：入口用 `ctx.theme.overrideTokens('dsh-harness', HOST_TOKENS[design])` 把 DSH 的 `--dsw-*` 映射到当前设计（每个值带 light/dark）；宿主明暗由 DSH 的 `theme` 服务决定（`prefers-color-scheme` + 用户偏好），**本系统不新增明暗存储键**。`theme` 服务缺失时业务页照常启动，选择器显示「仅插件内生效」，服务恢复后自动重连。
- **主题切换有两个入口，共用同一份状态**：设置 → 通用 →「外观主题」（`settings.general.item` id `dsh-design-theme`，order 9，命名空间 `dsh-harness:theme`）与设计系统页「主题」视图的选择器（经 `globalThis[Symbol.for('dsh-harness.theme.bridge')]` 取同一个组件与同一份快照）。唯一持久化键仍是 `dsh-design-system:design`。
- **深浅色跟随宿主**：`body[data-ds-dark-theme]` 时用各设计的深色取值；设计写在 `html[data-ds-design="stone|mist|paper"]`。组件里的浅色微调已按 `body:not([data-ds-dark-theme])` 写好。
- **字体跟随 DSH**（没有 Inter）；不要覆盖 `--dsw-font-family`。
- **`@dsh-harness/ui-react` 有行为**：焦点进入/恢复、Tab 循环、Esc、错误关联、忙碌禁用、reduced-motion 已在共享组件里实现；不要自己再包一层或复制一份行为。非 React 页面用 `@dsh-harness/ui-react/behavior` 的纯 DOM 适配。
- **portal 到 `document.body` 的浮层根必须自带 `.dsh-ds`**（kit 与 token 限定在 `.dsh-ds` 子树；`html[data-ds-design]` 的设计切换对 body 下 portal 同样生效）。
- **`--dsw-*` 只映射了核心约 106 个**；layer / mask / chart / diff / markdown 等其余 token 保持 DSH 值。
- 页面在 cockpit/main 容器里，`Split` / `Surface` / `Drawer` 不要按整页 app shell 的宽度写死。

## 先看哪里（顺序别反）

1. **先查生产组件目录**：`libs/ui-react/src/contracts.json`（契约 → 类名 → 导出组件 → ready/planned）与 `libs/ui-react/README.md` / `CONTRACTS.md`；能直接用就直接用，不要自造按钮/输入/开关/弹窗。
2. **再查设计资料库**：设计系统页的「设计库」视图（按场景/标签/同义词检索、适用/不适用、交互示例、提示词、JSON、已对应的生产组件；个人条目可管理），或宿主路由 `/api/harness/design-library/**`（`list`/`get`/`preview`/`tags`/`guide`/`status`，写接口 `create`/`update`/`delete`/`import`），或 agent 工具 `design_library`。**资料提示词只作参考**，不是规范真源；要落地成生产组件时按「新增/替换」流程走。
3. 规范与设计真源：`libs/ui/design/ui-spec.json`（角色 / 阶梯 / 组件契约 / 版式 / 规则）与 `libs/ui/design/designs/*.json`；`.ds-*` 外观在 `libs/ui/spec/kit.css`，`libs/ui-react/src/styles.ts` 补 kit 缺的类。
4. 设计系统页三标签（主题 / 组件与规范 / 设计库）；「组件与规范」内左目录分三段：组件浏览（51 项契约检索筛选、选中即看真实交互示例与契约详情，kit 缺类也在这里按契约标出）、基础规范（规则检索与分级，角色/刻度/模式/维护流程/检查命令放在折叠里）、页面检查（逐页用量、问题筛选分页与 file:line 检查详情）。

## 页面怎么接

1. **页面根加 `dsh-ds`**：`className: 'dwc-root dsh-ds'` 这一层开始，所有子元素继承设计 token；并带 `data-harness-page="<moduleId>:<key>"`。
2. **只用角色变量上色**：`--bg`、`--bg-elev`、`--bg-hover`、`--bg-input`、`--bg-menu`、`--bg-sidebar`、`--border`、`--border-strong`、`--text`、`--text-2`、`--text-3`、`--accent`、`--on-accent`、`--ok`、`--warn`、`--danger`。不写 hex / rgb / hsl / oklch（CSS、JSX style、SVG `fill`/`stroke`、DOM 写入都算）。
3. **尺寸只用阶梯**：字号 `--fs-3xs…--fs-xl`，圆角 `--r-xs…--r-pill`，间距 `--sp-1…--sp-6`，控件高 `--ctl-xs…--ctl-xl`。不写 `13px`、`10px` 这类字面量。
4. **控件用 `@dsh-harness/ui-react`**（不是自己写 `<button>`/`<input>`/`<select>`/`role="dialog"`，也不是只贴 `.ds-btn` 类）：`Button`、`IconButton`、`Input`/`Textarea`/`Select`、`Switch`/`Checkbox`/`Radio`、`Dialog`/`Drawer`/`ConfirmDialog`、`Card`、`List`、`Badge`/`Chip`、`Tabs`、`Menu`、`Field`、`EmptyState`、`Loading`/`Spinner`、`Toast`、`Table`、`Pagination`、`Breadcrumb`、`SettingsGroup`、`Text` 等（完整清单与状态看 `contracts.json`）。
5. **不要局部覆盖共享控件**：业务样式里不要给 `.ds-*` 写外观覆盖规则（颜色/背景/边框/圆角/字号/高度/阴影/字体/透明度），也不要局部重定义 `--bg`/`--text`/`--fs-*`/`--r-*` 等角色与阶梯变量（检查器规则 `no-shared-override`）。布局包裹（`width`/`max-width`/`margin`/`grid-*`/`flex-*`）允许；确实需要业务专用绘制时，用 `/* dsh-design-allow no-shared-override: <理由> */` 标在块内并说明范围，或在 `design/lint-allow.json` 登记（有 scope + reason + owner + until）。
6. **已有插件样式**：宿主 `--dsw-alias-*`、`--dsw-radius-*`、`--dsw-font-family` 在 `.dsh-ds` 子树里已经映射到本设计系统的角色与阶梯，旧样式会自动换色；新写的样式优先直接用角色变量与 `@dsh-harness/ui-react`。
7. **没有合适的组件时**：先补契约（`libs/ui/design/ui-spec.json` 的 `components` + 各设计 `recipes` + `libs/ui/spec/kit.css` 或 `libs/ui-react/src/styles.ts`），补行为/主题测试与文档，再回到页面使用；不在业务代码里自造 `.xxx-card`/`.xxx-btn`。**新增**先查生产目录与资料库；**替换**列出调用点、标明替代与行为差异、迁完验证后删旧实现。
8. **页面登记走清单**：模块的页面写在 `modules/<id>/module.json` 的 `pages`（`cockpit.page` key、标签、顺序、组件文件），不要手写补丁行或 `exports`。新入口还要同步：K13 `packages/dsh-harness/tests/pages/page-catalog.mjs`、`tools/design/visual/targets.json`（`node tools/design/cli.mjs entries --check` 会比对 module.json ↔ 根标记 ↔ catalog ↔ targets）。

## 主题 / 宿主换肤 / 设置项 的新事实（旧说法已过期）

- 旧的「宿主换装暂时没有搬过来」「切主题只在设计系统页」已过期：阶段 1 起根入口常驻安装全局主题、宿主 `theme` 服务覆盖、设置项与跨窗口同步。
- 读/切当前设计统一走 `@dsh-harness/ui/theme` 的 `getDesignId()` / `subscribeDesign()` / `setDesignId(id)`；不要自己读写 `localStorage`（绕过 store 订阅者收不到通知）。
- 设置项与设计页共享同一份状态实例（主题桥），不要在页面里再 `initDesign()` 一份。
- 设计系统页是**按需块**，不 import 入口模块；入口与页面之间只通过主题桥与 `@dsh-harness/ui/theme` 的纯数据通信。
- `UI_REACT_CSS` 由根入口并入常驻基础样式；页面不要 import `@dsh-harness/ui-react/styles`。

## 验证（交付前自己跑）

```bash
node libs/ui/scripts/build.mjs --check              # 生成物是否最新（design/ 或 spec/ 改了没重跑就红）
pnpm -s nx run ui:verify                            # 数据/生成物/规范校验
pnpm -s nx run ui-react:verify                      # 组件库 typecheck + 行为/契约测试 + inline 检查
pnpm -s run lint:design                             # 仓库级设计检查（新增违规会拦，基线只减不增）
node tools/design/cli.mjs baseline --check          # 基线新鲜度（CI 同款）
node tools/design/tokens.mjs audit                  # 主题/阶梯 parity + 对比度 + kit/UI_REACT_CSS 一致性
node tools/design/cli.mjs entries --check           # 新入口三处登记一致性
node --test tools/design/test/*.test.mjs            # 检查器反例/正例测试
node tools/design/visual/check.mjs --designs stone,mist,paper --themes light,dark   # 3080 迭代用视觉（12 页 × 6 = 72 张）
cd packages/dsh-harness && pnpm exec playwright test  # K13 真实安装包：72 组合 + 行为场景（权威）
```

改到页面样式后：起隔离 DSH 打开驾驶舱 → 设计系统页，确认三标签与「组件与规范」三个子段正常、切 stone/mist/paper 立即换装、console 无错误；再打开目标插件页确认跟随。真实安装包以 K13 为准；3080 的视觉检查用于迭代。

## 写完后自查

- **不要留下新违规**：本次改动引入的 `no-raw-color` / 阶梯 / `no-custom-component` / `no-inline-style-literal` / `no-fixed-width` / `no-shared-override` 违规都要改掉再交付；存量违规计数只能降不能升（基线只拦新增）。
- **禁止刷新基线放过新增项**：`baseline --update` 只用于「修掉了违规、把基线收紧」；放宽要 `--force` 并在 PR 写明理由、CODEOWNER 复核。确实结构上换不掉的才写 `design/lint-allow.json`，每条必须有 `reason` / `owner` / `until`，到期自动失效；格式见 `tools/design/docs/RULES.md`。
- 自动修复只处理静态、高置信度的声明（`fixable: true`），其余标 `fixable: false`，必须人改。
- 新页面/新入口要三处登记一致；页面增加时 K13 与视觉矩阵自动扩展（不硬编码页数）。

## 反例

- 硬编码颜色（`#17171a`、`rgba(...)`），包括 JSX `style`、SVG `fill`/`stroke`、`el.style.color`、`style.setProperty`、`setAttribute('fill', ...)`、模板字符串/`cssText`。
- 字号/圆角/控件高不在阶梯内（`font-size: 13px`、`border-radius: 10px`）。
- 自造组件类（`.cz-domain-card`、`.lp-card`）或自造控件（`<button>`、`createElement('button')`、`role="dialog"`），而不是用 `@dsh-harness/ui-react`。
- 局部覆盖共享控件：业务 CSS 写 `.ds-btn { color: ... }`、`.dsh-ds { --text: #... }`。
- 写死宽度（`width: 320px`），用 flex / grid / `max-width` / 百分比。
- 在页面里自己 `localStorage.setItem('dsh-design-system:design', ...)`（绕过 store，订阅者收不到通知）。
- 同一提示在标题、说明、占位里重复三处；一个视图出现两个主要按钮。
- 页面根漏 `data-harness-page` 或 `module.json` 加了页但 K13 catalog / visual targets 没登记。
