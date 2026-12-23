---
name: dsh-design
description: 开发或修改 DSH 插件页面、组件与样式时使用：先读设计系统规范，页面根加 .dsh-ds，用 .ds-* 组件与角色变量；不要写死颜色、字号、圆角、控件高度或自造组件类。
---

# 用设计系统做 DSH 插件页面

本设计系统移植自 cosyee：**规范**定「有什么」（颜色角色、阶梯、组件契约、版式、规则），**设计**定「长什么样」（stone / mist / paper 三套取值）。页面不是从零写样式，而是继承当前设计。

合包后它住在共享件 `libs/ui`（`@dsh-harness/ui`，`type:shared`）：三套设计的数据、`.ds-*` 组件 kit、作用域 token 与陈列页 HTML 都由它生成；模块只 import，不自己写样式常量。

## 环境边界（动手前先看）

- **作用域是 `.dsh-ds`**：页面根元素加 `.dsh-ds`，子树里的角色变量与 `.ds-*` 组件才生效。数据与 kit 的注入见 `modules/shell/src/client/DesignSystemPage.tsx`（一个 `ctx.effect` 里插 `<style>`，卸载时移除）。
- **主题切换在驾驶舱「设计系统」页**：选择写 `html[data-ds-design]` 与 `localStorage['dsh-design-system:design']`（唯一持久化键，改名会让用户已选主题重置）。合包后的浏览器入口没有把宿主 `theme` 服务透给模块，所以旧包那套 `ctx.theme.overrideTokens(...)` 的整站换装**暂时没有搬过来**（见 `libs/ui/README.md` 的「没有搬过来的部分」）。
- **字体跟随 DSH**（没有 Inter）；不要覆盖 `--dsw-font-family`。
- `.ds-*` 只有外观，没有 Radix 行为；焦点陷阱、portal、键盘、动画由页面自己负责。
- **portal 到 `document.body` 的浮层要自己带 `.dsh-ds`**，否则会掉出作用域、变回 DSH 外观。
- `--dsw-*` 只映射了核心约 95 个；layer / mask / chart / diff / markdown 等其余 token 保持 DSH 值。
- 页面在 cockpit/main 容器里，`Split` / `Surface` / `Drawer` 不要按整页 app shell 的宽度写死。

## 先看哪里

- `libs/ui/design/ui-spec.json`：颜色角色、阶梯、组件契约、版式、规则（唯一来源）。
- `libs/ui/design/designs/*.json`：三套设计只换取值，几何由 `recipes`、材质/字体/动效由 `passthrough` 控制。
- 驾驶舱「设计系统」页（`modules/shell/src/client/DesignSystemPage.tsx`）：颜色、阶梯、组件、三套设计的实物陈列。
- `libs/ui/spec/kit.css`：`.ds-*` 组件外观，只引用角色变量与阶梯。

## 页面怎么接

1. **页面根加 `dsh-ds`**：`className: 'dwc-root dsh-ds'` 这一层开始，所有子元素继承设计 token。
2. **只用角色变量上色**：`--bg`、`--bg-elev`、`--bg-hover`、`--bg-input`、`--bg-menu`、`--bg-sidebar`、`--border`、`--border-strong`、`--text`、`--text-2`、`--text-3`、`--accent`、`--on-accent`、`--ok`、`--warn`、`--danger`。不写 hex / rgb / hsl / oklch。
3. **尺寸只用阶梯**：字号 `--fs-3xs…--fs-xl`，圆角 `--r-xs…--r-pill`，间距 `--sp-1…--sp-6`，控件高 `--ctl-xs…--ctl-xl`。不写 `13px`、`10px` 这类字面量。
4. **组件用 `.ds-*` 类**：按钮 `.ds-btn`（`--primary/--ghost/--danger/--sm`）、`.ds-icon-btn`、`.ds-input`、`.ds-textarea`、`.ds-select`、`.ds-switch`、`.ds-checkbox`、`.ds-radio`、`.ds-seg`、`.ds-badge`、`.ds-chip`、`.ds-card`、`.ds-list`、`.ds-tabs`、`.ds-collapsible`、`.ds-menu`、`.ds-dialog`、`.ds-toast`、`.ds-progress`、`.ds-skeleton`、`.ds-tooltip`。状态用 `:hover` / `:active` / `:focus-visible` / `[aria-disabled="true"]` / `.is-*`。
5. **已有插件样式**：宿主 `--dsw-alias-*`、`--dsw-radius-*`、`--dsw-font-family` 在 `.dsh-ds` 子树里已经映射到本设计系统的角色与阶梯，旧样式会自动换色；新写的样式优先直接用角色变量与 `.ds-*`。
6. **没有合适的组件时**：先补规范（`libs/ui/design/ui-spec.json` 的 `components` + 各设计 `recipes` + `libs/ui/spec/kit.css`），跑 `node libs/ui/scripts/build.mjs`，再回到页面使用；不在业务代码里自造 `.xxx-card`。
7. **页面登记走清单**：模块的页面写在 `modules/<id>/module.json` 的 `pages`（`cockpit.page` key、标签、顺序、组件文件），不要手写补丁行或 `exports`。

## 设计切换与深浅色

- 当前设计写在 `html[data-ds-design="stone|mist|paper"]`；要单独预览某套设计时，在 `.dsh-ds` 元素上写 `data-ds-design`。
- 深浅色跟随宿主：`body[data-ds-dark-theme]` 时用各设计的深色取值，否则用浅色；组件里的浅色微调已经按 `body:not([data-ds-dark-theme])` 写好。
- 读当前设计统一走 `@dsh-harness/ui` 的 `getDesignId()` / `subscribeDesign()`，切走 `setDesignId(id)`；不要自己读写 `localStorage`。

## 验证

```bash
node libs/ui/scripts/build.mjs --check          # 生成物是否最新（design/ 或 spec/ 改了没重跑就红）
pnpm -s nx run ui:verify                        # typecheck + 数据/切换测试 + 新鲜度
pnpm -s nx run mod-shell:verify                 # 设计系统页的断言（含浏览器块渲染）
pnpm -s run lint:design                         # 仓库级设计检查（新违规会拦）
```

改到页面样式后：起隔离 DSH 打开驾驶舱 → 设计系统页，确认颜色/阶梯/组件/设计四段正常、切 stone/mist/paper 立即换装、console 无错误；再打开目标插件页确认跟随。

## 写完后自查

- **不要留下新违规**：本次改动引入的 `no-raw-color` / 阶梯 / 组件 / 行内样式 / 宽度违规都要改掉再交付；存量违规计数只能降不能升（基线只拦新增）。
- 确实结构上换不掉的才写 `design/lint-allow.json`，每条必须有 `reason` / `owner` / `until`，到期自动失效；格式见 `tools/design/docs/RULES.md`。
- 自动修复只处理静态、高置信度的声明（`fixable: true`），其余标 `fixable: false`，必须人改。

## 反例

- 硬编码颜色（`#17171a`、`rgba(...)`）。
- 字号/圆角/控件高不在阶梯内（`font-size: 13px`、`border-radius: 10px`）。
- 自造组件类（`.cz-domain-card`、`.lp-card`），而不是用 `.ds-card` / `.ds-list`。
- 写死宽度（`width: 320px`），用 flex / grid / `max-width` / 百分比。
- 在页面里自己 `localStorage.setItem('dsh-design-system:design', ...)`（绕过 store，订阅者收不到通知）。
- 同一提示在标题、说明、占位里重复三处；一个视图出现两个主要按钮。
