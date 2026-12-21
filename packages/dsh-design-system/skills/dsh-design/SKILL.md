---
name: dsh-design
description: 开发或修改 DSH 插件页面、组件与样式时使用：先读设计系统规范，页面根加 .dsh-ds，用 .ds-* 组件与角色变量；不要写死颜色、字号、圆角、控件高度或自造组件类。
---

# 用设计系统做 DSH 插件页面

本设计系统移植自 cosyee：**规范**定「有什么」（颜色角色、阶梯、组件契约、版式、规则），**设计**定「长什么样」（stone / mist / paper 三套取值）。页面不是从零写样式，而是继承当前设计。


## 环境边界（动手前先看）

这是 DSH 里的设计系统，通过宿主主题服务接入：

- 始终宿主级：`ctx.theme.overrideTokens` 把调色板映射成 `--dsw-*` 宿主 token，DSH 的侧栏、聊天区、设置一起换装；页面的颜色由宿主继承，不需要自己再套 token。
- `.ds-*` 组件仍需要 `.dsh-ds` 祖先；主题切换在 DSH 设置 → 通用 → 外观主题，不在驾驶舱页。
- 字体跟随 DSH（没有 Inter）；不要覆盖 `--dsw-font-family`。
- `.ds-*` 只有外观，没有 Radix 行为；焦点陷阱、portal、键盘、动画由你所在插件的组件自己负责。
- **portal 到 `document.body` 的浮层要自己带 `.dsh-ds`**，否则会掉出作用域、变回 DSH 外观（参考 `dsh-context-domains` 的 `.cdx-pop` / `.cdx-scrim`）。
- `--dsw-*` 只映射了核心约 95 个；layer / mask / chart / diff / markdown 等其余 token 保持 DSH 值。
- 页面在 cockpit/main 容器里，`Split` / `Surface` / `Drawer` 不要按整页 app shell 的宽度写死。
- TSX 页面可用 `design/kit.d.ts` 的 `DsClass` / `DsRoleVar` 约束 className 与 token 变量；同一自造类在 ≥2 个包出现时，先提升到 kit（见 `report` 的重复组件）。

## 先看哪里

- `design/ui-spec.md`：给模型读的角色、阶梯、组件目录、规则清单（改 JSON 后由 `spec gen` 生成）。
- 驾驶舱「设计系统」页：颜色、阶梯、组件、三套设计的实物陈列。
- `design/designs/*.json`：三套设计只换取值，几何由 `recipes`、材质/字体/动效由 `passthrough` 控制。

## 页面怎么接

1. **页面根加 `dsh-ds`**：`className: 'dwc-root dsh-ds'` 这一层开始，所有子元素继承设计 token；页面在驾驶舱里时，驾驶舱外壳已有 `.dsh-ds`，可以不重复加。
2. **只用角色变量上色**：`--bg`、`--bg-elev`、`--bg-hover`、`--bg-input`、`--bg-menu`、`--bg-sidebar`、`--border`、`--border-strong`、`--text`、`--text-2`、`--text-3`、`--accent`、`--on-accent`、`--ok`、`--warn`、`--danger`。不写 hex / rgb / hsl / oklch。
3. **尺寸只用阶梯**：字号 `--fs-3xs…--fs-xl`，圆角 `--r-xs…--r-pill`，间距 `--sp-1…--sp-6`，控件高 `--ctl-xs…--ctl-xl`。不写 13px、10px 这类字面量。
4. **组件用 `.ds-*` 类**：按钮 `.ds-btn`（`--primary/--ghost/--danger/--sm`）、`.ds-icon-btn`、`.ds-input`、`.ds-textarea`、`.ds-select`、`.ds-switch`、`.ds-checkbox`、`.ds-radio`、`.ds-seg`、`.ds-badge`、`.ds-chip`、`.ds-card`、`.ds-list`、`.ds-tabs`、`.ds-collapsible`、`.ds-menu`、`.ds-dialog`、`.ds-toast`、`.ds-progress`、`.ds-skeleton`、`.ds-tooltip`。状态用 `:hover` / `:active` / `:focus-visible` / `[aria-disabled="true"]` / `.is-*`。
5. **已有插件样式**：宿主 `--dsw-alias-*`、`--dsw-radius-*`、`--dsw-font-family` 在 `.dsh-ds` 子树里已经映射到本设计系统的角色与阶梯，旧样式会自动换色；新写的样式优先直接用角色变量与 `.ds-*`。
6. **没有合适的组件时**：先补规范（`design/ui-spec.json` 的 `components` + 各设计 `recipes` + `spec/kit.css`），再 `spec gen` 与 `build`，然后回到页面使用；不在业务代码里自造 `.xxx-card`。

## 设计切换与深浅色

- 当前设计写在 `html[data-ds-design="stone|mist|paper"]`；卡片要单独预览某套设计时，在 `.dsh-ds` 上写 `data-ds-design`。
- 深浅色跟随宿主：`body[data-ds-dark-theme]` 时用各设计的深色取值，否则用浅色；组件里的浅色微调已经按 `body:not([data-ds-dark-theme])` 写好。

## 验证

在 `packages/dsh-design-system` 里：

```bash
node scripts/cli.mjs spec validate       # 规范与三套设计完整、对比度
node scripts/build.mjs --check           # client/client.js 与 design/、spec/ 一致
pnpm nx run dsh-design-system:verify     # 语法 + 构建新鲜度 + 规范 + 测试
```

改到页面样式后：用真实 DSH 打开驾驶舱 → 设计系统页，确认无控制台错误；再打开目标插件页，确认颜色、圆角、按钮手感与陈列页一致。

## 写完后自查

页面写完后**必须过一遍仓库级设计检查**，别把新违规留给下一个人：

```bash
pnpm lint:design                     # 全仓：node tools/design/cli.mjs lint --all --fail
pnpm nx run dsh-context-domains:lint:design   # 只查一个包（换成你改的包目录）
# 下面这条是 pnpm 包装背后的原文，排查时直接用它
node tools/design/cli.mjs lint --project packages/dsh-context-domains --format=agent
```

修的时候：

```bash
node tools/design/cli.mjs fix --project packages/dsh-context-domains --dry-run            # 先看 diff
node tools/design/cli.mjs fix --project packages/dsh-context-domains --write --rules=color,scale   # 安全自动修复
```

- **不要留下新违规**：你这次改动引入的每一条 `no-raw-color` / 阶梯 / 组件 / 行内样式 / 宽度违规都要改掉再交付；存量违规计数只能降不能升（基线只拦新增）。
- 自动修复只处理静态、高置信度的声明（`fixable: true`），其余标 `fixable: false`，必须人改——不要靠例外清单绕过。
- 确实结构上换不掉的（例如宿主变量兜底色）才写 `design/lint-allow.json`，每条必须有 `reason` / `owner` / `until`，到期自动失效；格式见 `tools/design/docs/RULES.md`。
- 规则含义、`confidence`/`fixable` 语义见 `tools/design/docs/RULES.md`；现有违规量与逐包收敛顺序见 `packages/dsh-design-system/docs/AUDIT.md`。

## 反例

- 硬编码颜色（`#17171a`、`rgba(...)`）。
- 字号/圆角/控件高不在阶梯内（`font-size: 13px`、`border-radius: 10px`）。
- 自造组件类（`.cz-domain-card`、`.lp-card`），而不是用 `.ds-card` / `.ds-list`。
- 写死宽度（`width: 320px`），用 flex / grid / `max-width` / 百分比。
- 同一提示在标题、说明、占位里重复三处；一个视图出现两个主要按钮。
