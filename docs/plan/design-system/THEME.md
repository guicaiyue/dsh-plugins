# 阶段 1 · 全局主题（DSG1）实现与验证

> 状态（2026-12-26 16:15 CST）：**实现已落盘并通过 3080 端到端核对**（lead 接管 theme 收尾；
> `verify-stage1.mjs` 65/65 检查全绿，9 张截图在 `evidence/theme/verify/`；stage0 测试台
> `run-cases.mjs` 3/3 绿，证据在 `evidence/stage0/after-stage1/`）。
> 方案依据：`docs/plan/dsh-design-system.md` 阶段 1；任务书：`briefs/DSG1.md`。

## 一、这一阶段改变了什么

以前「设计」只在设计系统页里生效：页面自己注入整套 kit CSS，离开页面样式就没了；设置里的
「外观主题」是另一套存储与组件。阶段 1 之后：

1. **基础样式常驻**：浏览器根入口一启动就装 `<style data-dsh-design-base>`（作用域 token CSS +
   限定到 `.dsh-ds` 的 kit CSS + 外观主题选择行 CSS），所以直接进任何业务页（不经过设计系统页）
   也拿到设计。设计系统页只装自己的外壳样式（`data-dsh-design-system-page`），离开即卸载。
2. **唯一状态与存储**：`dsh-design-system:design` 仍是唯一持久化键；`html[data-ds-design]` 决定
   `.dsh-ds` 子树取哪套 token。设置 → 通用的外观主题行、设计系统页页头、跨窗口共用同一份状态。
3. **宿主换肤**：宿主 `theme` 服务可用时，经 `overrideTokens('dsh-harness', HOST_TOKENS[id])`
   把 DSH 自身（侧栏、设置、首页）也换到同一套设计；明暗始终由 DSH 决定（监听 `theme/change`），
   插件不新增明暗键。
4. **缺宿主不崩**：`theme` 不进 `CLIENT_INJECT` 硬依赖，`ctx.inject(['theme'], …)` 延迟注入；
   服务缺失/卸载时退回「仅插件内生效」，业务页照常启动。

## 二、代码落点

| 位置 | 职责 |
| --- | --- |
| `libs/ui/scripts/build.mjs`、`scoped-kit.mjs` | 构建期把 kit 选择器限定到 `.dsh-ds`、动画名加 `dsh-ds-` 前缀；产出两份生成物 |
| `libs/ui/src/generated/design-theme.ts`（156 KB） | `DESIGN_ACTIVE`/`DESIGN_META`/`HOST_TOKENS`/`DESIGN_CSS`/`THEME_ROW_CSS`（轻量主题入口） |
| `libs/ui/src/generated/design-data.ts`（77 KB） | `GALLERY_HTML`/`PAGE_CSS`（只属于设计页按需块） |
| `libs/ui/src/theme.ts`（`@dsh-harness/ui/theme`） | 主题入口：设计元数据、宿主 token 映射、常驻样式、存储读写与 `html[data-ds-design]` |
| `libs/ui/src/gallery.ts`（`@dsh-harness/ui/gallery`） | 陈列 HTML / 页面 CSS，只给设计页按需块 |
| `libs/ui/src/store.ts` | `probeStoredDesign`（区分「存储不可用」与「没存」）、`adoptDesign`（只采用不写存储）、`setDesignId` |
| `libs/ui/spec/theme-row.css` → `THEME_ROW_CSS` | 设置项与设计页共用的外观主题选择行（`.dsh-ds .dsg-set-*`，17 条选择器全部限域） |
| `modules/shell/src/client/theme/state.ts` | 主题运行时单实例：偏好读取、宿主覆盖层、明暗同步、跨窗口 `storage`、宿主缺失兜底、错误态 |
| `modules/shell/src/client/theme/DesignThemeSelector.tsx` | 选择器组件（三张设计卡 + 状态行）；`ThemeSettingsRow` 是设置槽位的包装 |
| `modules/shell/src/client/theme/install.ts` | `installTheme(ctx)`：装基础样式 → 装状态 → 注册 locale 字典与设置项 → 装桥 |
| `modules/shell/src/client/theme/constants.ts` | 冻结标识：`THEME_SOURCE='dsh-harness'`、槽位 `settings.general.item`、id `dsh-design-theme`、order 9、`THEME_BRIDGE_KEY` |
| `modules/shell/src/client/install.ts` | 顺序改为：`installTheme` → `installCockpit` → `mountLeftpanel` |
| `modules/shell/src/client/DesignSystemPage.tsx` | 过渡实现：页根 `.dsh-ds.dsg-root[data-dsh-design-system]`、页头选择器经桥复用；四视图由 DSG5 接管 |
| `packages/dsh-harness/package.json` | `dsh.client.inject` 追加 `@deepseek-ai/dsh-client-ui-theme`、`@deepseek-ai/dsh-client-ui-settings`（仅声明顺序，不是硬依赖） |

### 入口 ↔ 设计页的桥

入口与页面块**不能共享模块**（冻结的 `packages/dsh-harness/test/entry.test.mjs` 要求入口只 require
react），所以入口把 `{ Selector, getSnapshot, subscribe, select, translate }` 冻结后挂到
`globalThis[Symbol.for('dsh-harness.theme.bridge')]`。设计页按需块用同一个 key 取，得到的是**同一个
组件函数与同一份状态实例**，不 import `@dsh-harness/ui/theme`，也不会出现第二份状态。

### 常驻基础样式的内容

`<style data-dsh-design-base>` = `DESIGN_CSS`（作用域 token + `.dsh-ds` 限定的 kit）+ `THEME_ROW_CSS`
+ `@dsh-harness/ui-react/styles`（由根入口并入）。实测长度 130097 字符（与 stage0 独立测量一致）。
它不随设计页卸载；页面卸载只移除 `data-dsh-design-system-page`。

## 三、行为规格（与实现对应）

- **启动**：读存储 → 校验（未知值回落默认）→ `html[data-ds-design]` → 宿主可用则装覆盖层。
  存储不可用（沙箱/隐私）时保留本次挂载的内存选择，只影响下次启动（`storage: 'unavailable'`）。
- **切换**：先装新宿主覆盖层（同一 source 下旧 disposer 自动 no-op；新层失败时旧层仍在），
  成功才写存储 + `html` 属性；宿主失败时保留旧选择并显示错误态（`role="alert"`）。
- **宿主明暗**：监听 `theme/change` 只更新快照里的明暗显示，**不**回写覆盖层；事件缺失或宿主
  未连接时用 `MutationObserver` 观察 `body[data-ds-dark-theme]` 兜底。
- **跨窗口**：`storage` 事件只采用（`adoptDesign`）不写回，避免循环；第二窗口切换，第一窗口的
  选择器、状态行与宿主覆盖层同步更新，弹窗/草稿/滚动不动。
- **清理**：`installTheme` 的清理释放监听、观察器、`ctx.inject` 句柄与宿主覆盖层，**不**清空
  内存选择、不删用户存储；根行关闭/重开可重装（`installThemeState` 先 `disconnectHost` 再装）。
- **第三方隔离**：kit 只在 `.dsh-ds` 子树生效；业务样式不覆盖 `.ds-*`、不重定义角色/阶梯变量
  （`no-shared-override`，见 `CONSTRAINTS.md`）。

## 四、3080 端到端核对（2026-12-26）

脚本：`evidence/theme/verify-stage1.mjs`（复用 `tools/design/system/lib/browser.mjs` 的会话/登录态；
每个用例独立 context）。命令：

```bash
node docs/plan/design-system/evidence/theme/verify-stage1.mjs
```

结果：**PASS 65/65**，报告 `evidence/theme/verify/report.json`，截图 9 张（`evidence/theme/verify/*.png`）。
覆盖与关键实测值：

| 场景 | 断言要点 | 实测 |
| --- | --- | --- |
| 初始（无存储） | `html[data-ds-design]=stone`、基础样式在、宿主换肤 | `--bg #fcfcfb`、`--text #1d1c1a`、`.ds-btn` 999px/11px/28px、宿主 `--dsw-alias-bg-base #fcfcfb` |
| 设置 → 通用三卡 | 3 张卡、当前选中 stone、状态行「暖石墨 · 浅色」 | 通过 |
| 点「纸本」 | 存储/属性/令牌/宿主/按钮全部切到 paper light；设置弹窗仍开 | `--bg #f6f1e8`、`--fs-sm 13.5px`、`--r-md 14px`；宿主 `bg-base #f6f1e8`、`border-l1 #e2d9ca`、`brand-primary #a85c24`、`radius-panel 26px`、`focus-ring #a85c24`；`.ds-btn` 999px/12.5px/34px |
| 宿主切深色 | `body[data-ds-dark-theme]` 出现、设计仍 paper、明暗跟随 | `--bg #1e1c19`、`--text #f1ece4`、`--accent #e0a96d`；状态行「纸本 · 深色」；弹窗仍开 |
| 跨窗口（第二窗口） | 新窗口读同一存储即 paper dark；第二窗口切 stone，第一窗口（弹窗仍开）跟随 | 第一窗口 `--bg #1b1916`（stone dark）、选中卡 stone、状态行「暖石墨 · 深色」 |
| 草稿/滚动保留 | 首页输入框草稿在另一窗口切主题后仍在；设置弹窗滚动位置不变 | 草稿保留；`.VOzbGW_options` scrollTop 240 → 240 |
| 业务页直达（不经过设计页） | 写存储后冷启动直达插件更新页 | 根 `.dsh-ds` 令牌 = paper light；`.ds-btn` 999px/12.5px/34px；`shell:design-system` 未挂载；基础样式在 |
| 进入设计页 → 离开 | 设计页根 `.dsh-ds.dsg-root`、页头选择器在、页样式在；离开后页样式移除、基础样式仍在、业务页样式不变 | `afterLeave.designPageStyleRemoved = 0`，令牌/按钮与直达一致 |
| 第三方 `.ds-btn` 隔离 | body 下（`.dsh-ds` 外）的 `.ds-btn` 不吃 kit；`.dsh-ds` 内的吃 kit | 外侧非 999px/12.5px/34px；内侧 999px/12.5px/34px |

stage0 的三条测试台用例（`evidence/stage0/after-stage1/summary.json`）：`business-page-direct`、
`leave-design-system-page`、`host-theme-not-applied` 全部通过（3/3）。

## 五、验证命令与结果

| 命令 | 结果（2026-12-26 16:1x） |
| --- | --- |
| `node --test modules/shell/test` | 142/142 |
| `node --test packages/dsh-harness/test` | 30/30 |
| `pnpm -s nx run mod-shell:verify` | 142 tests 绿 |
| `pnpm -s nx run ui:verify` | 绿（scoped-kit / data / store 测试） |
| `pnpm -s nx run contract-guard:verify` | 绿（`identifiers.json` 增 `@deepseek-ai/dsh-client-ui-theme` 等） |
| `node tools/design/system/run-cases.mjs --out <dir>` | 3/3 绿（不带 `--out` 会覆盖 `evidence/stage0/` 红基线，复跑请带 `--out`） |
| 入口产物 | `dist/client.js` 494299 B、sha256 前缀 `962a1bfdf5ccfc33`；无 `data-dsh-design-system` / `"data-harness-page": "` 字面量；无共享同步 require；`require.async` 12 个（页面块按需） |

## 六、遗留与风险

1. **缺 `theme` 服务**与**卸载/重新启用**两条路径由 `modules/shell/test/shell.theme.test.mjs` 覆盖
   （`host: 'disconnected'`、`仅插件内生效`、清理后重装），3080 上没有做真实禁用根行的实测
   （禁用根行要改 profile 并重启容器，成本高）；风险低。
2. 设置弹窗的关闭按钮是宿主自己的 `关闭`（`Esc` 不关，属宿主行为）；测试脚本按可见对话框的
   `关闭` 按钮关。
3. 外观主题选择器当前定义在入口模块（`modules/shell/src/client/theme/DesignThemeSelector.tsx`），
   没有放进 `libs/ui-react`：它依赖 `@dsh-harness/ui/theme` 的 `DESIGN_META` 与状态单例，
   且入口不能引 ui-react 的 React 组件（会多一份模块实例）。设计页经桥复用同一个组件函数。
   若后续要在别处复用，按「同一状态实例」的前提再评估。
4. 选择器里的三张设计卡是自绘卡片（`role="radio"` + `aria-checked`，`.dsg-set-card`），不是
   `ui-react` 的 `Radio`：色板 swatch 需要三色渐变与卡片布局；它属于设计系统自身 UI，不在业务页
   迁移范围。`no-shared-override` 不涉及（用的是 `.dsg-*` 自有前缀，未覆盖 `.ds-*`）。
5. 设计页的四视图、局部试色、资料库与 usage 生成物归 DSG5（`DESIGN-PAGE.md`）；本阶段的过渡页
   只保留图库陈列与页头选择器。
