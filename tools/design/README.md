# tools/design —— 设计系统检查器

Monorepo 级设计检查工具：AST 提取样式 → 规则 + 语义映射 → 修复/基线/报告。
接口契约在 `lib/contracts.mjs`，各模块只依赖它，不互相 import 内部实现。

## 现状（2026-12-26 收尾快照）

- `node tools/design/cli.mjs lint --all --json` → **0 条 / 201 文件**；`lint --all --fail` exit 0；
  `design/lint-baseline.json` 仍 `{}`、`design/lint-allow.json` 仍空（**从未跑过 `baseline --update/--force`**）；
  `baseline --check` → `基线 0 条；当前 0 条；无变化`（exit 0）。
- 新规则上线时的 97 条待清项已由阶段 4 迁移清零（121 → 119 → 108 → 107 → 97 → 0），轨迹与历史快照见
  `docs/constraints-debt.md`；K13 矩阵/行为/首屏与视觉（3080）结果、证据索引、盲区见
  `docs/plan/design-system/CONSTRAINTS.md`。
- 视觉 harness 切页后的首屏等待只在**当前页面根内**找代表元素（`visual/lib/session.mjs`）：外壳自己的
  `.ds-tabs__tab` 等也命中代表选择器，全局查找会把等待提前满足、把「检查中」误记成缺口。

## 命令

```bash
node tools/design/cli.mjs lint --all --fail
node tools/design/cli.mjs lint --project modules/context-domains --format=agent
node tools/design/cli.mjs fix --project modules/context-domains --dry-run
node tools/design/cli.mjs fix --project modules/context-domains --write --rules=color,scale
node tools/design/cli.mjs baseline --check
node tools/design/cli.mjs baseline --update --project modules/context-domains
node tools/design/cli.mjs report --format=markdown --out design-report.md
node tools/design/cli.mjs entries --check            # 入口一致性：module.json ↔ 根标记 ↔ page-catalog ↔ visual targets
node tools/design/cli.mjs entries --json
node tools/design/cli.mjs model --out libs/ui/design/model.json

# 修复安全：只改当前 diff 的新增/修改行；默认策略把视觉意图规则降为 suggestion
node tools/design/cli.mjs fix --project modules/context-domains --changed-lines --write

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
| 提取 | `lib/extract/` | CSS 文件、模板字符串、数组 join、JSX/行内样式、呈现属性、`createElement`/`h`、DOM style 写入、`innerHTML` style 属性 |
| 规则 | `lib/rules/` | 颜色、阶梯、组件、布局、行内样式、共享控件覆盖（`no-shared-override`） |
| 映射 | `lib/map/` | OKLCH 最近角色、px 最近阶梯、类名 → `.ds-*` |
| 入口 | `lib/entries.mjs` | 页面四处登记的一致性检查（`entries` 子命令；`lint --all` 也跑） |
| 修复 | `lib/fix/` | 按绝对偏移生成 patch；changed-lines、per-rule policy、atomic write；默认 dry-run |
| 基线 | `lib/baseline.mjs` | 只拦新增；`--check` 抓基线过期 |
| token | `lib/tokens.mjs` / `lib/adoption.mjs` | 主题/模式 parity、WCAG 对比度、DTCG 导出、采用度（`uiReactAdoption`：ui-react 导入 → 51 项契约、按模块、页面迁移） |
| 报告 | `lib/report.mjs` | json / markdown / sarif / agent；`report` 命令附带 ui-react 采用度小节 |

## 发现范围（扫描面）

「项目」是基线与例外清单的分组键，等于 `packages|libs|modules` 下的一级目录。三类项目
各有自己的前端 glob（`lib/contracts.mjs`）：

| 项目 | 键 | 扫什么 | 不扫什么 |
|---|---|---|---|
| 插件包 | `packages/<name>` | `client.js`、`web/**/*.{css,js}`、`client/**/*.{js,tsx}`、`src/client/**/*.{ts,tsx,js}` | `lib/**`、`dist/**`、`generated/**`、`panel/index.html`、有构建模板的生成物 |
| 共享库 | `libs/<name>` | `src/**/*.{ts,tsx,js,jsx}`；只有 `LIB_PROJECTS`（当前 `libs/ui`、`libs/ui-react`）算前端项目 | `design/**`、`spec/**`（规范源，归 `tokens.mjs` 与 generator 管）、`scripts/**`、`src/generated/**`；`libs/kernel`、`libs/dsh-api` 是宿主/类型库，不扫 |
| 模块 | `modules/<id>` | `src/client/**/*.{ts,tsx,js,jsx}`（模块的浏览器层） | 模块根的宿主代码与 `shared/**`（node 代码，不含 CSS） |

三档都进 `--all`、`--affected`（`git merge-base origin/main` + 工作树）与 `--project <目录>`
（`--project .` 在 Nx target 里按项目根解析）。新增浏览器共享库时要把它加进 `LIB_PROJECTS`；
新增模块只要浏览器代码放 `src/client/` 就自动进扫描面。

## 组件类型与提升

- `libs/ui/design/kit.d.ts` 由 `libs/ui/scripts/kit-types.mjs` 从 `libs/ui/design/model.json` 生成，导出 `DsClass` / `DsRoleVar` / `DsFontSize` 等联合类型。
- `report` 的 JSON/Markdown 会列出跨包重复的自造组件类（`duplicates`），作为提升到 kit 的候选。
- `report` 的 Markdown/JSON/agent 还会附带 `@dsh-harness/ui-react` 采用度：导入文件数、按模块的契约使用、页面级迁移（页面组件是否直接 import ui-react）、未映射导出符号，以及 `no-shared-override` 告警数。
- 规则说明、扫描面、例外写法与 `entries` 细节见 `docs/RULES.md`；CI 门禁说明见 `docs/CI.md`。

## 测试

```bash
node --test tools/design/test/*.mjs
```

## 约束

- 不修改生成物：`libs/ui/src/generated/design-data.ts`、
  `packages/dsh-harness/src/generated/modules.ts`、`lib/**`、`dist/**`、`generated/**`、`panel/index.html`。
- `modules/distribution/src/client/**`、`modules/context-domains/src/client/**` 与 `modules/credentials/src/client/**` 是手写源，参与检查，也可被 `fix --write` 修改。
- 设计规范、三套设计与 kit 的唯一来源是 `libs/ui/design/` 与 `libs/ui/spec/`（SH5 起从旧 `packages/dsh-design-system` 搬来；
  `tokens.mjs` / `cli.mjs` 的 `DESIGN_SYSTEM_DIR` 与 `lib/model.mjs` 的默认目录都指 `libs/ui`）。
- 自动修复只处理静态、高置信度的声明；动态片段跳过并标 `fixable: false`。
- `--changed-lines` 只改当前 `git diff`/`git diff --cached` 的新增/修改行；`fs/radius/ctl` 默认 auto，`no-fixed-width`/`no-custom-component`/`no-inline-style-literal`/`no-shared-override` 默认 suggestion-only；合成块（JSX/属性/DOM/元素）上的发现一律 `fixable: false`。
- `lint --all --fail` 同时守入口一致性：`module.json`、根标记、K13 `page-catalog.mjs`、`visual/targets.json` 任一处不一致就退 1（JSON/SARIF 输出保持合法，摘要走 stderr）。
- `no-custom-component` 不判 `libs/ui*` 与**入口级常驻贡献**上的原生控件/`role`/`className` 事实（定义见 `docs/RULES.md`：`modules/*/src/client/install.ts` 静态 import 闭包 − `module.json` 页面组件，由 `lib/entry-contributions.mjs` 从树派生——shell `cockpit/` `theme/` `leftpanel/` `install.ts`、context-domains `SkillDock.tsx` `SkillPresetHeroOption.tsx` `kit/*`、memory `kit/*` 等；另含 DOM adapter `leftpanel`/`host`/`src/client/entry`）；同一模块的页面块仍判，入口文件里的 CSS 自造组件类选择器仍判，`no-shared-override` 也不豁免。`no-shared-override` 只扫业务前端（`modules|packages/<x>/src/client`）。
- 颜色映射用 ΔE-ok2 + JND：`exact`（≤1 JND）/`near`（≤2.5 JND）/`unsafe`；`color-mix`、`light-dark`、相对色、alpha 只建议不自动写。
- 视觉/a11y harness 需要手动安装 `playwright` + `@axe-core/playwright`，不在 `pnpm run verify` 的必过步骤里；CI 必过的是 `lint:design` + `baseline --check` + `tokens audit`。
