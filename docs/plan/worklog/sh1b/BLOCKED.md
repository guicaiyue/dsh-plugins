# SH1b · 阻塞 / 越界 / 遗留

本包验收全绿，没有阻塞项。下面是**我地界外或需要主会话/后续工作包裁决**的发现，
每条带实测证据与最小修法；均未擅自改（第 1 条主会话明确裁决「本轮不收紧」）。

## 1. `no-inline-style-literal` 对多值尺寸只看 `parseFloat` 的首值 → `margin: '0 0 12px'` 整条逃过

- 事实：`tools/design/lib/rules/jsx.mjs` 的尺寸分支：
  ```js
  const numeric = Number.parseFloat(value)
  if (numeric === 0) continue          // ← 多值/四值写法里首值是 0 就整条跳过
  ```
  `margin: '0 0 8px'` / `'0 0 12px'` / `padding: '0 24px'` 的 `parseFloat` 都是 `0`，
  于是「写死 8px/12px/24px」被当成「零尺寸」放过。扩容后 `modules/memory` 与生成器页面模板
  里的 `margin: '0 0 8px'` / `'0 0 12px'` 正是靠这条漏过去的（同文件里的
  `padding: '24px 28px'`、`fontSize: 18` 被抓到了）。
- 影响：规则宣称「行内尺寸字面量一律报」，实际对「首值为 0 的多值写法」不报。
  收紧后要重扫全仓（旧包 `packages/*` 的行内样式也可能被新抓出若干条，基线会从 0 变非 0）。
- **主会话裁决（本轮）**：不要收紧规则（可能让旧包基线 0 条变红，是另一个决策）；
  写进 BLOCKED，留到 SH5 收尾统一量一遍再定。
- 最小修法（给 SH5 参考，未实施）：把「零尺寸」判定改成「值里所有数值都是 0」，
  例如 `const nums = [...value.matchAll(/-?(?:\d*\.\d+|\d+)/g)].map((m) => Number(m[0])); if (nums.length && nums.every((n) => n === 0)) continue`，
  然后 `node tools/design/cli.mjs lint --all --format=json` 量一遍新抓出的条数，
  再决定是修代码还是重录基线（`baseline --update --force` 需显式）。

## 2. `--affected` 的两种退化：改动不在任何项目里 → 空选通过；改到 `tools/design` → 全量

- 事实（在 `/tmp` 副本里实测）：`affectedProjects()` 把改到的文件用 `packageOf()` 映射成项目键，
  映射不到的文件（根目录 scratch 文件、**未被 .gitignore 命中的 `node_modules` 符号链接**等）
  不产生任何项目 → 返回 `[]` → `lint --affected --fail` 扫 0 个文件 → **exit 0**。
  另外 `tools/design/**`、`design/**`、`nx.json`、`package.json`、`pnpm-workspace.yaml`、
  `packages/dsh-design-system/{spec,design}/**`、`libs/*/{spec,design}/**` 任一有改动 → 返回 `'all'`。
- 为什么现在不修：这是 `affectedProjects()` 既有语义（我扩项目模型时只把 `libs/*/{spec,design}/**`
  补进「配置变更」清单），不影响 CI（CI 的 `nx affected -t lint:design` 由 Nx 算项目，
  且全量 `baseline --check` 兜底）。本包主工作树里 `--affected` 当前就退化成 `all`
  （因为 `tools/design/**` 相对 `origin/main` 有改动），所以 `--affected` 的**项目选择**路径
  是在 `/tmp/sh1b-aff` 副本里验的（见 `RESULT.md` §3.3）。
- 最小修法（若主会话认为该收紧）：`affectedProjects()` 里 `if (!changed.size) return 'all'` 之后，
  改成「changed 非空但没有一个文件映射到项目 → 返回 `'all'`」而不是 `[]`（宁可多扫）。
  注意这会改变「只改了 README 之类的根文件」时的行为。

## 3. `libs/ui` 与旧包 `packages/dsh-design-system` 仍是两份设计数据（SH5 之前）

- 事实：`libs/ui/design`、`libs/ui/spec` 是旧包对应目录的逐字节副本（SH1 的 BLOCKED §7）；
  `tools/design/tokens.mjs` 仍硬编码 `DESIGN_SYSTEM_DIR = packages/dsh-design-system`，
  `cli.mjs` 的 `loadModel()` 也读旧包的 `design/ui-spec.json`。
- 本包的处理：`libs/ui/{design,spec}/**` 不进设计门禁（与旧包整体 `EXCLUDED_PROJECTS` 同口径；
  它们是被 `scripts/build.mjs` 与 `tokens.mjs` 消费的**规范源**，不是页面样式），
  生成物 `libs/ui/src/generated/design-data.ts` 靠 `/generated/` 排除。
- 要做的事（SH5）：删旧包时把 `DESIGN_SYSTEM_DIR` 与 `loadModel()` 指到 `libs/ui`，
  并把 `libs/ui/{design,spec}` 纳入 token 审计/模型生成的唯一来源；`LIB_PROJECTS` 无需改。

## 4. `apps/` 不在设计门禁的扫描面（有意）

- 事实：`PROJECT_ROOTS = ['packages', 'libs', 'modules']`；`apps/mobile` 是 React Native
  （`StyleSheet.create({ fontSize: 14 })` 这类对象），`apps/panel` 是 Vite 面板。
  它们不是 CSS/JSX 行内样式面，M2-RULES 也没把它们列进设计门禁；本轮未纳入。
- 若以后要管 `apps/`：要么给 `apps/panel` 单列一个项目 kind（Vite 面板有 CSS/JSX），
  要么在 `tools/design` 里加 RN 规则集（`StyleSheet` 对象），需要单独定规则口径。

## 5. `modules/memory/project.json` 仍没有 `test` / `verify` target（M1 遗留）

- 事实：`modules/memory/project.json` 原本只有 `typecheck`（M1 空壳，没有测试目录），
  本包按授权只加了 `lint:design`。所以 `nx affected -t verify` 不会覆盖 memory；
  根 `agent:verify` 的 12 包里也没有 `mod-memory`（基线 `tools/baseline/verify-baseline.json` 如此）。
- 归属：M2 的记忆模块工作包会重写 `modules/memory` 并补测试与 `verify`；本包不改测试基线
  （`tools/baseline/**` 归主会话）。

## 6. 顺带发现（未改，供参考）

- `tools/design/docs/RULES.md` 里 `no-inline-style-literal` 的「confidence 0.85」与实现一致；
  但 `fixable: false` 的说明与 `fix/` 的策略表未受本包影响（没动规则与修复器）。
- `packages/dsh-harness/src/client/virtual-harness-pages.d.ts` 会被当作前端源扫到（0 样式块、0 违规）。
  它是类型声明，永远不可能带样式；要不要在 `FRONTEND_GLOBS` 里排除 `*.d.ts` 是口径问题，
  本轮保持原样（早先就扫它，只是期望表没写）。
