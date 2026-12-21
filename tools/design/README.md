# tools/design —— 设计系统检查器

Monorepo 级设计检查工具：AST 提取样式 → 规则 + 语义映射 → 修复/基线/报告。
接口契约在 `lib/contracts.mjs`，各模块只依赖它，不互相 import 内部实现。

## 命令

```bash
node tools/design/cli.mjs lint --all --fail
node tools/design/cli.mjs lint --project packages/dsh-context-domains --format=agent
node tools/design/cli.mjs fix --project packages/dsh-context-domains --dry-run
node tools/design/cli.mjs fix --project packages/dsh-context-domains --write --rules=color,scale
node tools/design/cli.mjs baseline --check
node tools/design/cli.mjs baseline --update --project packages/dsh-context-domains
node tools/design/cli.mjs report --format=markdown --out design-report.md
node tools/design/cli.mjs model --out packages/dsh-design-system/design/model.json

# 修复安全：只改当前 diff 的新增/修改行；默认策略把视觉意图规则降为 suggestion
node tools/design/cli.mjs fix --project packages/dsh-context-domains --changed-lines --write

# token 审计 / DTCG / 采用度
node tools/design/tokens.mjs audit
node tools/design/tokens.mjs dtcg
node tools/design/tokens.mjs adoption

# 可选：视觉/a11y harness（需 playwright + axe）与 ast-grep 第二意见
node tools/design/visual/check.mjs --help
node tools/design/second-opinion/run.mjs --json
```

## 分层

| 层 | 目录 | 职责 |
|---|---|---|
| 模型 | `lib/model.mjs` | 从 ui-spec + designs + kit.css 生成 `design/model.json` |
| 发现 | `lib/discover.mjs` | 找包、分源码/生成物、列文件 |
| 解析 | `lib/parse.mjs` | TypeScript AST + PostCSS |
| 提取 | `lib/extract/` | CSS 文件、模板字符串、数组 join、JSX/行内样式 |
| 规则 | `lib/rules/` | 颜色、阶梯、组件、布局、行内样式 |
| 映射 | `lib/map/` | OKLCH 最近角色、px 最近阶梯、类名 → `.ds-*` |
| 修复 | `lib/fix/` | 按绝对偏移生成 patch；changed-lines、per-rule policy、atomic write；默认 dry-run |
| 基线 | `lib/baseline.mjs` | 只拦新增；`--check` 抓基线过期 |
| token | `lib/tokens.mjs` / `lib/adoption.mjs` | 主题/模式 parity、WCAG 对比度、DTCG 导出、采用度 |
| 报告 | `lib/report.mjs` | json / markdown / sarif / agent |

## 组件类型与提升

- `packages/dsh-design-system/design/kit.d.ts` 由 `scripts/kit-types.mjs` 从 `design/model.json` 生成，导出 `DsClass` / `DsRoleVar` / `DsFontSize` 等联合类型。
- `report` 的 JSON/Markdown 会列出跨包重复的自造组件类（`duplicates`），作为提升到 kit 的候选。

## 测试

```bash
node --test tools/design/test/*.mjs
```

## 约束

- 不修改生成物：`packages/dsh-design-system/client/client.js`、`lib/**`、`dist/**`、`panel/index.html`。
- `dsh-leftpanel`、`dsh-plugin-updater`、`dsh-credentials-vaultwarden` 的 `client/client.js` 是手写源，参与检查，也可被 `fix --write` 修改。
- 自动修复只处理静态、高置信度的声明；动态片段跳过并标 `fixable: false`。
- `--changed-lines` 只改当前 `git diff`/`git diff --cached` 的新增/修改行；`fs/radius/ctl` 默认 auto，`no-fixed-width`/`no-custom-component`/`no-inline-style-literal` 默认 suggestion-only。
- 颜色映射用 ΔE-ok2 + JND：`exact`（≤1 JND）/`near`（≤2.5 JND）/`unsafe`；`color-mix`、`light-dark`、相对色、alpha 只建议不自动写。
- 视觉/a11y harness 需要手动安装 `playwright` + `@axe-core/playwright`，不在 `pnpm run verify` 的必过步骤里；CI 必过的是 `lint:design` + `baseline --check` + `tokens audit`。
