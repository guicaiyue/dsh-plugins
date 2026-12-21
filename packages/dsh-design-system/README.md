# dsh-design-system

把 cosyee 的设计系统搬进 DSH：**规范**（颜色角色、字号/圆角/间距/控件高阶梯、组件契约、版式、规则）＋ **三套设计**（stone 暖石墨 / mist 冷雾 / paper 暖纸，各含深浅取值）＋ **`.ds-*` 组件样式**，并在驾驶舱提供「设计系统」陈列页。

插件页面只要在根元素加 `.dsh-ds`，就继承当前设计；在 DSH 设置 → 通用 → 外观主题 里换一套，整个 DSH（含所有 `.dsh-ds` 页面）一起换装。

## 安装

```bash
dsh plugin --profile web add dsh-design-system
# 或从本仓库源码 link：
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/dsh-design-system
```

宿主半边只注册 `dsh-design` skill；页面与样式都在 Client 半边，无需重启就能热更（改 `client/client.js` 后刷新页面）。

## 目录

```
dsh-design-system/
├── design/                 # 唯一来源：规范 + 三套设计 + active.json + 生成物
│   ├── ui-spec.json        # 规范：角色 / 阶梯 / 组件契约 / 版式 / 规则
│   ├── designs/*.json      # stone / mist / paper（palette + scales + recipes + passthrough）
│   ├── active.json         # 默认设计
│   ├── dsh-map.json        # DSH 宿主 token 映射（--dsw-alias-* → 角色 / 混合 / 字面量）
│   ├── tokens.css          # spec gen 生成（参考；运行时用 client 内联的作用域版本）
│   └── ui-spec.md          # spec gen 生成：给模型读的目录与规则（陈列页在驾驶舱「设计系统」里）
├── spec/                   # schema、起步规范、组件样本、kit.css（.ds-*）
├── scripts/
│   ├── spec.mjs            # validate / gen / lint / baseline / codegen（移植自 cosyee）
│   ├── cli.mjs             # node scripts/cli.mjs spec <子命令>
│   └── build.mjs           # 把 design/ + spec/kit.css 打包成 client/client.js
├── client/client.js        # 生成物：作用域 token + kit + 陈列页 React 组件
├── src/client.js           # 客户端模板（含 /*__DESIGN_CSS__*/ 等占位）
├── skills/dsh-design/      # 配套 skill：做插件页面时怎么用
├── test/                   # 客户端注册、构建新鲜度、规范完整性
└── locale / icon / cordis.patch.yml
```


## 定位：宿主级主题 + 作用域组件

这套插件是 **DSH 宿主级**的：通过宿主主题服务 `ctx.theme.overrideTokens('dsh-design-system', tokens)` 把 cosyee 的调色板按 DSH 的 alias token 映射成宿主 token，应用在 `body` 上。DSH 自己的侧栏、聊天区、设置、菜单、滚动条一起换装；深浅色仍由 DSH 的 `light / dark / system` 决定。

切换入口在 **DSH 设置 → 通用 → 外观主题**（`settings.general.item` 槽），三张卡片直接选：暖石墨 / 冷雾 / 纸本。选择存 `localStorage['dsh-design-system:design']`，不写 DSH 的设置文档。驾驶舱的「设计系统」页只做规范与组件陈列，不再放切换器。

`.ds-*` 组件是作用域组件（需要 `.dsh-ds` 祖先），与宿主级换装共用同一套取值。

宿主级映射在 `design/dsh-map.json`：DSH 的 `--dsw-alias-*` 名称 → 角色 / 混合 / 字面量，按设计解析成 `{ light, dark }` 对；半径映射到 `--dsw-radius-*`。未映射的 token（diff / chart / json-tree / illustration / mask 等）保持 DSH 值。字体不覆盖：DSH 的字体设置仍然优先。

## 与 cosyee 环境的差异（重要）

cosyee 的设计系统是「应用级」的：拥有 `:root`、body 字体、全局 reset、滚动条与整页布局，组件是 Radix 包装。本插件运行在 DSH 里，通过宿主自己的主题扩展点接入：

- **作用域**：宿主级用 `ctx.theme.overrideTokens`（DSH 官方扩展点，落成 body 内联变量），不是手写 `:root` CSS；`.ds-*` 组件用 `.dsh-ds` 作用域。
- **字体**：cosyee 自托管 Inter Variable；DSH 没有 Inter，字体跟随 DSH 的系统栈与字体设置。要还原排版需随插件带字体，或只保留字号 / 行高 / 字重。
- **行为**：`.ds-*` 是纯 CSS；焦点陷阱、portal、键盘、动画由各插件自己的组件负责，kit 不提供 Radix 行为。
- **Portal**：`.dsh-ds` 是 CSS 作用域，portal 到 `document.body` 的浮层会掉出作用域；portal 根节点要补 `.dsh-ds`（参考 `dsh-context-domains` 的 `.cdx-pop` / `.cdx-scrim`）。
- **Token 语义**：DSH 的 `--dsw-*` 有 135 个 alias（layer / mask / chart / diff / markdown / illustration）；`dsh-map.json` 映射核心约 95 个，其余保持 DSH 外观。
- **布局**：cosyee 按整页 app shell 设计；DSH 插件页在 cockpit/main 容器里，`Split` / `Surface` / `Drawer` 不要假设自己控制整页。
- **检查**：cosyee 的 `spec lint` 扫 `.css` / `.tsx`；DSH 插件的 CSS 在 JS 模板字符串里，当前 `spec lint` 看不到，只有 `validate` / `gen` / `build` 生效。

## 前端一致性检查

设计系统的规则能当硬门槛用：

```bash
pnpm lint:design                              # 仓库级 AST 检查（tools/design）
```

`spec lint` 从仓库根扫描 `packages/*/client.js`、`packages/*/client/**/*.js`、`packages/*/src/client/**/*.tsx`，并从 JS/TS 模板字符串里抽 CSS（DSH 插件的常见写法），再按 `design/ui-spec.json` 的程序规则检查：硬编码颜色、字号/圆角/控件高度不在阶梯、自造组件类、行内样式字面量、固定宽度。

2026-12-21 已清零：13 个前端文件、7 个包全部 **0 条**；`design/lint-baseline.json` 已收紧为 `{}`，`--fail` 只拦新增。起始 176 条与逐包记录见 `docs/AUDIT.md`。

## 给页面用（最小步骤）

1. 页面根加 class：`className: 'dwc-root dsh-ds'`（驾驶舱内的页面可继承外壳的 `.dsh-ds`，但显式加更稳）。
2. 上色只用角色变量：`var(--bg)`、`var(--text)`、`var(--accent)`、`var(--border)`…；尺寸只用 `var(--fs-*)`、`var(--r-*)`、`var(--sp-*)`、`var(--ctl-*)`。
3. 组件用 `.ds-*`：`.ds-btn`、`.ds-input`、`.ds-switch`、`.ds-seg`、`.ds-badge`、`.ds-chip`、`.ds-card`、`.ds-tabs`、`.ds-menu`、`.ds-dialog`…
4. 已有插件样式里的 `--dsw-alias-*` / `--dsw-radius-*` / `--dsw-font-family` 在 `.dsh-ds` 子树内已映射到本设计系统，旧样式会自动换色；新代码优先直接用角色变量。

## 切换设计

- 运行时：`document.documentElement.dataset.dsDesign = 'stone' | 'mist' | 'paper'`（驾驶舱「设计系统」页顶部就是它，选择写入 `localStorage['dsh-design-system:design']`）。
- 单块预览：在 `.dsh-ds` 元素上写 `data-ds-design="mist"`，该子树单独用 mist 取值。
- 深浅色跟随 DSH：`body[data-ds-dark-theme]` 时用深色取值。

## 开发

```bash
node scripts/cli.mjs spec validate      # 规范与三套设计完整、对比度
node scripts/cli.mjs spec gen           # 改 design/*.json 后重新生成 tokens/ui-spec.md
node scripts/build.mjs                  # 改 design/ 或 spec/kit.css 后重新生成 client/client.js
node scripts/build.mjs --check          # 只检查 client 是否最新
npm run verify                          # 语法 + 构建新鲜度 + 规范 + 测试
```

改规范/组件：先改 `design/ui-spec.json` 与各设计 `recipes`，外观写 `spec/kit.css`（只引用角色变量与阶梯），再 `spec gen` + `build`，最后在驾驶舱「设计系统」页确认。**不要在业务页面里自造组件类或写死颜色。**

## 来源与许可

设计系统与三套设计取值移植自 cosyee（`cosyeezz/cosyee`）的 `design/`、`server/src/uiDesign/assets/spec` 与 `web/src/ui/kit/kit.css`，按 MIT 使用；本包把类名前缀从 `ui-` 改为 `ds-`、把 token 作用域收到 `.dsh-ds`，并补了驾驶舱陈列页与 `dsh-design` skill。
