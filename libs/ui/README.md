# libs/ui（`@dsh-harness/ui`）

合包后的**设计系统共享件**（Nx 项目 `ui`，`type:shared`，零运行时依赖）。

搬自旧包 `packages/dsh-design-system` 的非 DSH 依赖部分：设计规范与三套设计的数据、
`.ds-*` 组件 kit、作用域 token 与陈列页 HTML 的生成脚本、当前设计 id 的读写，
以及**作者侧工具**（规范校验/生成器 `spec.mjs`、token 生成、kit 类型生成、语法检查、
task 的 model/tokens 数据）。SH5 已删除旧包 `dsh-design-system`：设计规范、三套设计与 kit
的唯一来源就是这里的 `design/` 与 `spec/`，`tools/design` 的 `DESIGN_SYSTEM_DIR`
（`tokens.mjs` / `cli.mjs` / `lib/model.mjs` 默认目录）也都指 `libs/ui`。
旧包 client 走宿主主题服务 `ctx.theme.overrideTokens` 的那部分依赖 DSH，没有搬过来
（见「没有搬过来的部分」）。

## 目录

```
libs/ui/
├── design/                  # 唯一来源：规范 + 三套设计 + active.json + dsh-map.json
│   ├── ui-spec.json         # 角色 / 阶梯 / 组件契约 / 版式 / 规则
│   ├── designs/*.json       # stone / mist / paper（palette + scales + recipes + passthrough）
│   ├── active.json          # 默认设计
│   ├── dsh-map.json         # DSH 宿主 token 映射（--dsw-alias-* → 角色 / 混合 / 字面量）
│   ├── model.json           # 机读模型（tools/design 的 model 生成；kit-types 的输入）
│   ├── tokens.css           # 角色变量与阶梯 CSS（spec gen 的产物）
│   ├── tokens.dtcg.json     # DTCG-like 导出（tools/design tokens dtcg 的产物）
│   ├── ui-spec.md           # 规范说明书（spec gen 的产物）
│   └── kit.d.ts             # .ds-* 类的 TS 联合类型（scripts/kit-types.mjs 的产物）
├── spec/
│   ├── kit.css              # .ds-* 组件外观（只引用角色变量与阶梯）
│   ├── samples.json         # 陈列页样本
│   ├── gallery.css          # 陈列页外壳与设计切换卡片的 .dsg-* 样式
│   ├── schema.json          # 规范/设计的 JSON Schema（作者用）
│   ├── presets/cosyee/      # spec init 的预设（= 当前规范与三套设计）
│   └── starter/             # spec init / extract 的最小起点
├── scripts/
│   ├── build.mjs            # design/ + spec/ → src/generated/design-data.ts（--check 只比对）
│   ├── spec.mjs + cli.mjs   # 作者侧规范工具：validate / gen / extract / lint / baseline / codegen
│   ├── kit-types.mjs        # design/model.json → design/kit.d.ts（--check 验新鲜度）
│   └── syntax-check.mjs     # 本包 .js/.mjs 的 node --check（旧包 verify 的遗留检查）
├── src/
│   ├── types.ts             # DesignCatalog / HostTokenMap 等公开类型
│   ├── store.ts             # 当前设计 id 的读写（唯一持久化键 + 作用域属性）
│   ├── generated/design-data.ts  # 生成物，不要手改
│   └── index.ts             # 公开入口
└── test/*.test.ts           # node --test（数据完整性、生成物新鲜度、设计切换语义）
```

## 硬约束

1. **改了 `design/` 或 `spec/kit.css` 就把三份生成物都重跑一遍**：`node libs/ui/scripts/build.mjs`
   （`ui:styles:check` 逐字节比对的 `src/generated/design-data.ts`）、`node tools/design/cli.mjs model`
   （`ui:model:check` 比对的 `design/model.json`）、`node libs/ui/scripts/kit-types.mjs`
   （`ui:kit-types:check` 比对的 `design/kit.d.ts`）；改的是 `design/ui-spec.json` 的文案/阶梯时还要
   `node libs/ui/scripts/cli.mjs spec gen --root libs/ui` 重生成 `design/tokens.css` 与 `design/ui-spec.md`。
2. **持久化键 `dsh-design-system:design` 不许改**（`tools/contract-guard/identifiers.json` 的
   `storage.design-system.design`）：改名会让用户已选主题重置。
3. **零运行时依赖**：这里只有数据、CSS 字符串与纯函数；不 import 任何插件包、不引 node 内置
   模块、模块顶层不碰 `document` / `localStorage`（副作用只在函数里）。
4. **只用角色变量与阶梯**：`design/` 与 `spec/kit.css` 里不写 hex/rgb/oklch、字号/圆角/控件高度
   不写死；新组件先补 `design/ui-spec.json` + 各设计 `recipes` + `spec/kit.css`，再 `build`。
5. **消费者只加 `.dsh-ds`**：页面根元素带上 `.dsh-ds` 就继承当前设计；换设计走
   `setDesignId()`（写 `html[data-ds-design]` + 存储键）。

## 没有搬过来的部分（旧包 SH5 已删，出处留作溯源）

| 部分 | 在哪 | 为什么 |
| --- | --- | --- |
| 宿主级换装 `ctx.theme.overrideTokens('dsh-design-system', tokens)` | `packages/dsh-design-system/src/client.js` | 依赖 DSH 宿主主题服务；合包后的浏览器入口只登记页面，没有把 `theme` 服务透给模块（见 `modules/shell/README.md`）。`HOST_TOKENS` 已在生成物里备着。 |
| 设置页「外观主题」三张卡片（`settings.general.item`） | 旧包 client（已删） | 合包后主题切换放在驾驶舱「设计系统」页的页头（`modules/shell/src/client/DesignSystemPage.tsx`）。 |


> **阶段 1 更新（2026-12-26）**：上表两项已由 `modules/shell/src/client/theme/` 的全局主题安装器接回——根入口常驻
> 安装 `<style data-dsh-design-base>`（含 `DESIGN_CSS` + `UI_REACT_CSS` + `THEME_ROW_CSS`）、宿主 `theme` 服务
> `overrideTokens('dsh-harness', HOST_TOKENS[design])` 换肤、设置 → 通用 `dsh-design-theme`（order 9）与跨窗口同步；
> 设计系统页页头与设置项共用同一份状态。上表保留作旧包溯源，**不再是现状**。详见 `docs/plan/design-system/THEME.md`
> 与 `modules/shell/src/client/theme/`。


## 命令

```bash
node libs/ui/scripts/build.mjs            # 重新生成 design-data.ts
node libs/ui/scripts/build.mjs --check    # 只比对（新鲜度门）
pnpm -s nx run ui:verify                  # typecheck + test + styles:check + model:check + spec:validate + kit-types:check + syntax:check

# 作者侧工具（SH5 从旧包搬来；validate / kit-types --check / syntax-check 已是 ui:verify 的门禁）
node libs/ui/scripts/cli.mjs spec validate --root libs/ui  # = nx run ui:spec:validate
node libs/ui/scripts/cli.mjs spec gen --root libs/ui        # 重生成 tokens.css / ui-spec.md
node libs/ui/scripts/kit-types.mjs --check                  # = nx run ui:kit-types:check（design/kit.d.ts 是否新鲜）
node libs/ui/scripts/syntax-check.mjs                       # = nx run ui:syntax:check（本包 .mjs 语法检查）
node tools/design/cli.mjs model --check                     # = nx run ui:model:check（design/model.json 是否新鲜）
node tools/design/cli.mjs model                             # 重生成 design/model.json
node tools/design/tokens.mjs dtcg                           # 重生成 design/tokens.dtcg.json
```

设计检查的门禁（`lint:design` / `baseline --check` / `tokens audit`）在 `tools/design`，
它们读的规范源就是本包的 `design/` 与 `spec/`。

旧 `dsh-design-system` 包 `verify` 里的四条检查在 SH5 删包后都还在门禁里：
`scripts/build.mjs --check`（`ui:styles:check`）、`scripts/kit-types.mjs --check`（`ui:kit-types:check`）、
`scripts/cli.mjs spec validate`（`ui:spec:validate`，规范/对比度校验）、`scripts/syntax-check.mjs`
（`ui:syntax:check`）；另外补了 `ui:model:check`（`tools/design/cli.mjs model --check`，`design/model.json`
新鲜度——kit-types 的输入，旧包 verify 没查它）。旧包的 14 条行为测试随包删除，等价覆盖在
`libs/ui/test`（13 条：数据完整性、生成物新鲜度、设计切换语义）与 `modules/shell/test`（84 条）。

## 检查器 / 规则 / skill / 页面模板入口（阶段 5 追加）

- **作者 skill**：`modules/shell/skills/dsh-design/SKILL.md`（先查 `libs/ui-react/src/contracts.json` 再查资料库；页面根 `.dsh-ds` + `data-harness-page`；全局主题/设置项/宿主换肤的新事实）。
- **页面模板与迁移清单**：`docs/plan/design-system/PAGE-TEMPLATE.md`（module.json → 根标记 → K13 catalog/baseline → visual targets 的自动扩展链路）。
- **检查器与规则**：`tools/design/docs/RULES.md`（规则语义、例外）；`tools/design/lib/contracts.mjs` 的 `RULES` 与
  `libs/ui/design/ui-spec.json` 的 `rules` 同源（`no-raw-color`、`fs-on-scale`、`radius-on-scale`、`ctl-on-scale`、
  `no-custom-component`、`no-inline-style-literal`、`no-tw-arbitrary`、`no-fixed-width`、`no-shared-override`）。
  `libs/ui` 与 `libs/ui-react` 是设计系统自身（业务规则白名单，`LIB_PROJECTS`）；但 `spec/kit.css` 仍受
  「无颜色字面量 / 角色与阶梯」约束（`node tools/design/tokens.mjs audit` 含 kit 与 `UI_REACT_CSS` 一致性检查）。
- **检查命令**：`node tools/design/cli.mjs lint --project libs/ui --fail`、`node tools/design/cli.mjs baseline --check`、
  `node tools/design/tokens.mjs audit`、`node tools/design/cli.mjs entries --check`、
  `node --test tools/design/test/*.test.mjs`；真实安装包矩阵 K13：`cd packages/dsh-harness && pnpm exec playwright test`。
- **当前状态与证据**：`docs/plan/design-system/CONSTRAINTS.md`（基线现状、规则 × 模块待清项、矩阵/行为场景/视觉证据路径与覆盖缺口）。
