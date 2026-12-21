# AGENTS.md — dsh-design-system

把 cosyee 的设计系统（规范 + 三套设计 + `.ds-*` 组件）带进 DSH：宿主级换装走 `ctx.theme.overrideTokens`，切换卡片在 DSH 设置 → 通用 → 外观主题；驾驶舱只保留「设计系统」陈列页。设计来源与许可见 `README.md`。

## 结构

- `index.js`：Host 半边，只注册 `dsh-design` skill（`skills/dsh-design/SKILL.md`）。
- `src/client.js`：Client 模板；`scripts/build.mjs` 把 `design/` + `spec/kit.css` 填进去生成 `client/client.js`（单文件，`window.__ModuleLoader__.load`）。**不要手改 `client/client.js`**。
- `design/`：唯一来源（`ui-spec.json` + `designs/*.json` + `active.json`）；`tokens.css` / `ui-spec.md` / `gallery.html` 是 `spec gen` 生成物。
- `spec/kit.css`：`.ds-*` 组件外观，只引用角色变量与阶梯；`spec/samples.json` 是陈列页样本。
- `scripts/spec.mjs` + `scripts/cli.mjs`：validate / gen / lint / baseline / codegen（移植自 cosyee）。
- `skills/dsh-design/SKILL.md`：配套 skill，教后续页面怎么接设计系统。

## 硬约束

1. **改了 `design/` 或 `spec/kit.css` → 必须 `node scripts/build.mjs`**，否则 `verify` 的 `--check` 会失败。改 `design/*.json` 还要 `node scripts/cli.mjs spec gen`。
2. **整站换装走宿主主题服务**：`ctx.theme.overrideTokens('dsh-design-system', tokens)`（DSH 官方扩展点）；`.dsh-ds` 只承载 `.ds-*` 组件样式。不要手写 `:root { --dsw-* }`。
3. **只用角色变量与阶梯上色/定尺寸**：不写 hex / rgb / hsl / oklch；字号、圆角、控件高只用 `--fs-*` / `--r-*` / `--ctl-*`；不自造 `.xxx-card` 这类组件类。
4. **新组件先补规范**：`design/ui-spec.json` 的 `components` + 各设计 `recipes` + `spec/kit.css`，再 `gen` + `build`；不在页面里就地写死。
5. **类名前缀 `ds-`**：kit 类名从 cosyee 的 `ui-*` 统一改成 `ds-*`，避免与 DSH 的 `.ui-monospace` 等冲突；作用域类名固定 `.dsh-ds`。
6. **宿主级用宿主主题服务**：整个 DSH 的换装走 `ctx.theme.overrideTokens('dsh-design-system', tokens)`（DSH 官方扩展点）；映射表在 `design/dsh-map.json`，每个 token 必须给 `{ light, dark }`。不要手写 `:root { --dsw-* }`，也不要覆盖 `--dsw-font-family`（DSH 字体设置优先）。
7. **Client 只 `require('react')`**，不 import 其它插件；陈列页只登记 `cockpit.page`（key `design-system`，order 5），不注册自己的侧栏/主页面。
8. **深浅色跟随宿主**：`body[data-ds-dark-theme]`；组件里的浅色微调已改成 `body:not([data-ds-dark-theme])`，不要再写 `:root[data-theme="light"]`。
9. **改任何插件页面前后跑 `pnpm lint:design`**：它从仓库根扫 `packages/*/client.js`、`packages/*/client/**/*.js`、`packages/*/src/client/**/*.tsx`，并从 JS/TS 模板字符串抽 CSS；退出码 1 表示有违规。新页面先过它，再谈“符合设计系统”。

## 验证

```bash
node scripts/syntax-check.mjs
node scripts/build.mjs --check
node scripts/cli.mjs spec validate
node --test "test/*.mjs"
pnpm nx run dsh-design-system:verify
```

改 UI 后打开真实 DSH：驾驶舱 → 设计系统，确认颜色/阶梯/组件/设计四段正常、切换 stone/mist/paper 立即换装、无控制台错误；再打开一个带 `.dsh-ds` 的插件页确认跟随。
