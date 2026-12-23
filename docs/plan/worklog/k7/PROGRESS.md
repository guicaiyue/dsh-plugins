# K7 进度（三条 agent 入口命令）

工作树 `~/work/worktrees/dsh-plugins/k7`，分支 `wp/k7`（基于 `refactor/harness` 4482d4e）。

## 当前状态：完成（提交 6f6b583 + 工作记录提交）

| 步骤 | 状态 | 证据 |
| --- | --- | --- |
| 读任务书与地界 | 完成 | `docs/plan/briefs/M1-RULES.md`、`K7.md` |
| `pnpm install --frozen-lockfile`（工作树无 node_modules） | 完成 | 1409 个包，退出码 0 |
| 跑通基线 verify，拿到当前实际数 | 完成 | 八包 902（cockpit 15、leftpanel 69、design-system 14、context-domains 83、updater 34、vaultwarden 110、horon 360、archify 217），0 失败 0 跳过；日志 `/tmp/k7-verify-baseline.log` |
| `tools/agent/` 项目骨架（package.json + project.json） | 完成 | Nx 项目 `agent`，targets `context` / `impact` / `agent-verify` / `test`（**不能叫 `verify`**，否则 `nx run-many -t verify` 递归） |
| import 图解析器 `lib/imports.mjs` | 完成 | 自测 16 条全绿（`node --test`，cwd=tools/agent） |
| `agent:context` | 完成 | `pnpm agent:context packages/dsh-cockpit/client.js` → OK |
| `agent:impact` | 完成 | `pnpm agent:impact packages/dsh-context-domains/lib/paths.js` → OK，3 个直接 importer 与 rg 一致 |
| `agent:verify` | 完成 | 7/7 门禁、八包 902 tests、exit 0（`/tmp/k7-agent-verify-1.log`） |
| 根 `package.json` 三个脚本 | 完成 | 只加 3 行，未动已有 scripts |
| CI 接 `pnpm agent:verify` | 完成 | `.github/workflows/verify.yml` 两个步骤（PR affected / main 全量）+ 保留其余项目 verify 与 pack-check |
| `tools/agent/README.md` | 完成 | 含基线「多了放行并提示可更新、少了才红」规则、GitNexus 降级、口径表 |
| 反向验证（删测试文件 / 全量 skip） | 完成 | 副本 `/tmp/k7-reverse`：删 archify `tests/unit/git.test.ts` → 红（196 < 217），改回 → 绿；cockpit 一个测试文件 4 条全 `test.skip` → nx 退出码 0 而 agent:verify 红（tests-skipped），改回 → 绿。详见 `RESULT.md` |
| 提交 | 完成 | `6f6b583` feat(K7) + 工作记录提交（`git log --oneline -3`） |

## 关键决定

1. **`agent:verify` 的 nx 范围默认是基线八包**（`verify-baseline.json` 的 `expectedPerPackage` 键），
   不是全仓库 `nx run-many -t verify`。原因：`packages/devtools/test/devtools.test.mjs:28` 断言仓库根
   目录名以 `dsh-plugins` 结尾，在任何 git worktree 里都红（见 `BLOCKED.md`）；把既有问题算进 K7 门禁
   会让 `pnpm agent:verify` 在所有工作树里恒红。全仓库范围保留在 `--all-projects` 里，CI 里由原有
   `nx ... -t verify pack-check` 步骤覆盖，没有丢门禁。
2. **基线比对按 lead 的口径**：实际 < 期望 → 红（`baseline-regression`）；实际 > 期望 → 绿并提示
   「基线可更新」；基线里没有的包只报计数不做棘轮；范围内该跑没解析到汇总 → 红（`package-missing`）。
   当前 439 的 JSON 对 902 的实际值，因此现在绿 + 提示。
3. **`impact` 的越界只 `warn` 不 `fail`**：仓库里有按设计豁免的越界 import（兼容层守卫测试
   `devtools.test.mjs` 用 `eslint-disable` 放行的两条），真正的拦截归 `workspace-tools:boundaries`。
4. **文本引用的同名噪声**：`basename` 匹配只在同一 Nx 项目内采信，跨项目丢弃并计入 `note`
   （否则 `client.js` 会命中 40 个别的包里的同名文件）。

## 下一步

- 反向验证红→绿两段（删 `packages/dsh-archify-projects/tests/unit/git.test.ts`；把 cockpit 一个测试文件
  全量 `test.skip`）
- 写 `RESULT.md`，提交
