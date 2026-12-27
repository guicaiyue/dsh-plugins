# 设计检查的 CI 门禁（CI / ratchet）

`tools/design` 的检查怎么在 CI 里变成门禁：哪些步骤是**必过**的，哪些只是**报告**，
以及仓库外（GitHub 设置）还差什么。规则语义见 `RULES.md`，收敛现状见
`tools/design/README.md`（现状与收敛口径）。

## 工作流与触发

`.github/workflows/verify.yml` 的 job `verify affected packages (node 24)`（workflow `verify`）：

| 事件 | 触发 | 设计检查范围 |
|---|---|---|
| `pull_request` → `main` | 是 | `nx affected -t lint:design`（base = merge-base） |
| `push` → `main` | 是 | `nx affected -t lint:design`（base = 上一次 main） |
| `merge_group` | 是（merge queue） | `nx affected -t lint:design`（base = `merge_group.base_sha`） |
| `workflow_dispatch` | 是 | `nx affected -t lint:design`（base 回退 `origin/main`） |

`fetch-depth: 0` 是必需的：affected 要用完整历史算 merge-base。`Compute design base`
步骤按事件取 base，取不到（空 / 全 0 / 对象不存在）时统一回退 `origin/main` 的 merge-base。
其余（`verify` / `pack-check`）沿用后面已有的 `Compute affected base (PR)` 步骤。

### 必过步骤（失败即红）

1. `Check module boundaries`（`workspace-tools:boundaries`）
2. `Design system lint (affected)` —— `pnpm nx affected -t lint:design --base=… --head=HEAD`。
   每个前端项目的 `lint:design` target 跑 `node ../../tools/design/cli.mjs lint --project . --fail`，
   比较 `design/lint-baseline.json`：**只拦“比基线多”**，持平或下降通过。
   有 `lint:design` target 的项目（7 个，ME4 删掉最后一个旧包后全是模块/共享库）：`libs/ui` +
   `modules/{archify,context-domains,credentials,distribution,memory,shell}`（`tools/design/install-targets.mjs` 的 `PROJECTS`）
   （M2 的浏览器代码在 `modules/<id>/src/client/**` 与 `libs/ui/src/**`，扫描面见 `README.md`
   的「发现范围」）。
3. `Design baseline freshness` —— `node tools/design/cli.mjs baseline --check`。
   lint 只查“有没有新增”；这条查**基线本身是否过期**：修掉/豁免了违规却没把基线收下来，
   或 `design/lint-allow.json` 的条目过期/缺字段导致计数漂移，都会在这里失败。
   修法：按 `tools/design/README.md` 跑 `pnpm baseline:design`（或 `node tools/design/cli.mjs baseline --update`）
   把基线收紧到当前计数，再提交。
4. `Design token audit` —— `node tools/design/tokens.mjs audit`：主题/模式值齐全、跨设计阶梯一致、WCAG 2.2 对比度（当前 66 项）全部达标才放行。
5. `Check DSH compatibility` 以及移动侧、Go、面板产物检查（与设计检查无关，保持原样）。

### 仅报告步骤（`continue-on-error: true`，不作门禁）

- `Design system report`：`report --format=markdown` → `design-report.md`，`--format=sarif` → `design-report.sarif`。
- `Upload design report`：上传 `design-report` artifact（`if-no-files-found: ignore`）。
- `Comment design report on PR`：只在 `pull_request` 时用 marker `<!-- design-system-report -->`
  创建/更新 PR 评论，不重复刷屏。

这三步即使失败也不影响 job 结论；不要把它们的产物当作合并条件。

## 基线 ratchet 与 `--force` 政策

- 基线文件：`design/lint-baseline.json`（`包 -> 规则 -> 条数`）。
  2026-12-21 清零后是 `{}`（0 条），**任何新增违规都会直接让 `lint:design` 失败**。
- `baseline --update` 是唯一的写入口：默认拒绝**放宽**（计数比基线高就退 1），
  只有加 `--force` 才写入更高计数。下降会顺带收紧。
- `--force` 只允许在**确实要放宽 ratchet** 的 PR 里用（例如规则升级带来新类别），
  并且必须：
  1. 在 PR 描述里写清“哪条规则、哪个包、为什么必须放宽、后续怎么收”；
  2. 由 `@guicaiyue` 通过 CODEOWNERS 复核 `design/lint-baseline.json` 的 diff。
- 禁止为了“让 CI 变绿”而 `--update` / `--force`：能修就修；结构上换不掉的写
  `design/lint-allow.json`（每条必须有 `reason` / `owner` / `until`，到期自动失效，失效后重新计入违规）。
- 基线下降（修掉了违规）是单向收紧：同一提交里跑 `baseline --update` 把基线收下来，
  否则 `baseline --check` 会判基线过期。

## 代码所有权（CODEOWNERS）

`.github/CODEOWNERS` 把以下路径交给 `@guicaiyue`：

- `/design/lint-baseline.json`、`/design/lint-allow.json` —— 门禁松紧的两个旋钮；
- `/tools/design/` —— 检查器、规则、基线/报告实现；
- `/libs/ui/design/`、`/libs/ui/spec/` —— 设计规范、三套设计与 kit 的唯一来源（SH5 起从旧 `dsh-design-system` 包搬来）。

## 本地等价命令

```bash
pnpm run verify                    # 全仓 verify + lint:design（NODE_ENV=test）
pnpm run verify:affected           # 相对 main 的 verify + lint:design + pack-check
pnpm run lint:design               # 全仓 lint --all --fail
node tools/design/cli.mjs baseline --check   # 基线是否过期（CI 同款）
pnpm run baseline:design           # 收紧基线（= baseline --update）
pnpm run tokens:design             # token 审计（adoption 见 pnpm run adoption:design）
pnpm run visual:design             # 视觉检查
pnpm run second-opinion:design     # 二次意见 / 复核
```

`tokens:design` / `adoption:design` / `visual:design` / `second-opinion:design` 目前是
**手动 / 补充**检查，不在 `verify.yml` 的必过步骤里，也不注册为 required status check。

## 仓库外仍需手工配置的 GitHub 设置

以下无法靠仓库文件强制，必须在 GitHub 仓库设置里完成（2026-12-21 时点仍未配置）：

1. **分支保护 / Ruleset（`main`）**：
   - Require status checks to pass before merging，勾选 `verify` 的 job
     `verify affected packages (node 24)`（UI 里可能显示为 `verify / verify affected packages (node 24)`），
     设为 required。
   - Require a pull request before merging（否则 CODEOWNERS 与 status check 都无从生效）。
   - Require review from Code Owners（否则 `CODEOWNERS` 只自动请求 review，不阻塞合并）。
2. **Merge queue**：在 `main` 的 Ruleset 里启用 Require merge queue；
   workflow 已加 `merge_group` 触发，队列会用合成合并提交跑同一个 job，
   合并前要求该 check 通过。建议勾选“Require all queue entries to pass required checks”。
3. **不要**把报告类步骤配成 required（它们不是 status check，也不应阻塞合并）。
4. （与设计门禁无关但同属设置）`NPM_TOKEN` secret 仍只在发布流程用到。

## 当前 GitHub 配置（2026-12-21 已操作）

- 已创建 repository ruleset `main protection`（id `30088534`），target `main`，`active`，4 条规则：
  - `deletion`、`non_fast_forward`
  - `pull_request`：1 个 approval、`require_code_owner_review: true`、推送后 dismiss stale review、要求 review thread 解决
  - `required_status_checks`：`verify affected packages (node 24)`
- 管理员 bypass 为 `always`（单人仓库避免锁死；要完全禁止 bypass，删掉 ruleset 的 bypass actor）。
- **merge queue 当前不可用**：仓库 `guicaiyue/dsh-plugins` 的 owner 是 User（个人仓库），GitHub 的 merge queue 只对 organization 拥有的仓库开放（public repo 需 org；private 需 org + Enterprise Cloud）。`.github/workflows/verify.yml` 已带 `merge_group`，迁移到 organization 后可直接在 ruleset 里加 `merge_queue` 规则；个人仓库阶段用“required check + 分支保护”替代。
- **CODEOWNERS review 已生效**：`.github/CODEOWNERS` 已随 84004e7 推到 `main`，ruleset 的 `require_code_owner_review: true` 会按它要求 code owner 审批。

## 阶段 5（DSG7 持续约束）补充 · 2026-12-26

### 必跑门禁新增内容（已在既有步骤里生效）

- `Design system lint (affected)` / `pnpm run lint:design`（`lint --all --fail`）现在额外包含
  **`entries` 入口一致性**：`modules/*/module.json` 的 `pages[]` ↔ 源码页面根 `data-harness-page="<moduleId>:<key>"`
  ↔ K13 `packages/dsh-harness/tests/pages/page-catalog.mjs` ↔ `tools/design/visual/targets.json`；
  缺登记/多登记/顺序或标签漂移都会失败并点名要改的文件。单独跑：`node tools/design/cli.mjs entries --check`
  （`--json` 给机器读）。`pnpm -s nx run workspace-tools:pages`（`tools/harness-manifest/pages-check.mjs`）仍做
  module.json ↔ catalog/baseline 的静态比对。
- `Design token audit`（`node tools/design/tokens.mjs audit`）在原有主题/模式 parity、跨设计阶梯一致、WCAG 2.2
  对比度之外，新增：角色/阶梯在 `ui-spec.json` ↔ `designs/*.json` ↔ `dsh-map.json` ↔ `kit.css` ↔
  `design/model.json` ↔ `libs/ui-react/src/styles.ts` 的覆盖一致性；`kit.css` 与 `UI_REACT_CSS` 无颜色字面量
  （直接 `import` `libs/ui-react/src/styles.ts` 复用其断言，不读第二份颜色表）；kit 缺类是否被 `UI_REACT_CSS` 覆盖。
- 规则集新增 **`no-shared-override`**（业务文件里覆盖 `.ds-*` 共享控件外观，或局部重定义 `--bg`/`--text`/`--fs-*`
  等角色/阶梯变量）；`no-raw-color`、`no-inline-style-literal`、`fs/radius/ctl-on-scale`、`no-custom-component`
  的扫描面扩到 JSX 呈现属性（SVG `fill`/`stroke`）、`createElement/h` 的 props、DOM 命令式写入
  （`el.style.x`、`style.setProperty`、`setAttribute`、`innerHTML`/`cssText`）与 raw 控件（`<button>`/`<input>`/
  `<select>`/`role="dialog"`）。规则语义与例外见 `RULES.md`。

### 基线政策（再次强调）

- **禁止为了变绿刷新基线**：`baseline --update` 只用于修掉违规后收紧；`--force` 放宽必须是 PR 描述写明
  「哪条规则、哪个包、为什么必须放宽、后续怎么收」并经 CODEOWNER 复核。
- 阶段 4 页面迁移尚未完成（部分页面仍用旧控件/自造类），新规则上线会暴露**存量待清项**——它们在
  `docs/plan/design-system/CONSTRAINTS.md` 的「规则 × 模块」表里，由阶段 4 迁移清零，不是放宽基线的理由。
  当前 `design/lint-baseline.json` 保持 `{}`（若阶段 4 进行中出现必要的临时收紧/放宽，以 `CONSTRAINTS.md` 为准）。
- 例外：业务专用绘制用 `/* dsh-design-allow no-shared-override: <理由> */`（块级）或 `design/lint-allow.json`
  （`reason`/`owner`/`until`，到期失效）。

### 真实安装包矩阵（K13）与视觉检查

- **K13（权威）**：`cd packages/dsh-harness && pnpm exec playwright test`。阶段 5 起矩阵与行为场景为
  3 设计 × 2 明暗 × 12 页 = **72 组合**（页面从 module.json/目录自动扩展，不硬编码页数）+ 行为场景 + 首屏网络断言。
  `K13_UPDATE_BASELINE=1` 只用于页面键/标签/顺序或选择器稳定锚变化后重录 `tests/pages/baseline.json`；白名单保持空。
  该命令**不在 `verify.yml` 的必过步骤内**（起隔离 DSH + 构建副本 + Horon 运行时准备，耗时较长）；
  门禁约定：主题/共享组件/页面结构变更的 PR 跑**全矩阵**，普通 PR 至少跑受影响页（`--grep` 或页面过滤），
  结果与耗时按 `CONSTRAINTS.md` 记录。执行矩阵前需先有 Horon 运行时
  （`node tools/harness-manifest/assemble-horon.mjs --repo <锁定 commit 的 Horon worktree>`，生成物 gitignored）。
- **视觉检查（3080 迭代，不是合入证据）**：`node tools/design/visual/check.mjs --designs stone,mist,paper --themes light,dark`
  → 72 张截图 + `out/expected-styles.json` + `out/diff-report.json`；主题切换走真实 store（`localStorage` +
  宿主 `theme` 服务）+ `emulateMedia`，不靠改 `dataset` 模拟。真实安装包以 K13 为准。

### 新增命令一览

```bash
node tools/design/cli.mjs entries --check          # 入口三处登记一致性（也含在 lint --all 里）
node tools/design/cli.mjs lint --all --fail        # 含新规则 + entries
node tools/design/cli.mjs baseline --check         # 基线新鲜度（必过，禁止乱刷）
node tools/design/tokens.mjs audit                 # 扩展后的 token/kit 一致性 + 对比度
node --test tools/design/test/*.test.mjs           # 检查器反例/正例
node tools/design/visual/check.mjs --designs stone,mist,paper --themes light,dark   # 3080 迭代
cd packages/dsh-harness && pnpm exec playwright test                                # K13 矩阵（权威）
```
