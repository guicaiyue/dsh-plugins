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
