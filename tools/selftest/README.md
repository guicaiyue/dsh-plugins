# tools/selftest —— M1/K1 新配置的自检

每条新配置都配了一组「好样例必须过、坏样例必须报错」的真调用自检，`tools/selftest/run.mjs`
按顺序跑完五组并打印 `[PASS]` / `[FAIL]`，任意一组失败即退出码 1。

```bash
pnpm -s nx run workspace-tools:selftest
# 或直接
node tools/selftest/run.mjs
```

`nx.json` 里所有 `verify` 目标都 `dependsOn` `workspace-tools:selftest`，所以八个旧包的
verify 也会顺带跑这五组。

## 五组自检

| # | 组 | 调用 | 好样例 | 坏样例 |
| --- | --- | --- | --- | --- |
| 1 | `tsconfig.harness.json` 预设 | `tsc -p` | `fixtures/tsconfig-good/` 退出 0 | `fixtures/tsconfig-bad/` 退出非 0，且报出 `TS1484`（verbatimModuleSyntax）、`TS2322`/`TS2375`（noUncheckedIndexedAccess / exactOptionalPropertyTypes） |
| 2 | 类型感知 ESLint | `eslint --config tools/eslint.types.config.mjs` | `fixtures/eslint/clean.ts` 退出 0 | `fixtures/eslint/floating.ts` 退出非 0，报出 `no-floating-promises`、`await-thenable`、`no-misused-promises` |
| 3 | ast-grep | `ast-grep scan --rule` | `fixtures/ast-grep/good.ts` 0 命中 | `fixtures/ast-grep/bad.ts` 命中 1 处（`ruleId: no-console-log`） |
| 4 | Playwright | 无头 Chrome（`channel: 'chrome'`）打开 `fixtures/playwright/page.html` | 标题 `selftest-ok`、`#heading` 文本正确 | 标题/文本不符即失败 |
| 5 | ts-morph | 打开仓库真实文件 `packages/dsh-archify-projects/src/shared/model-key.ts` 取函数符号 | 能读出 `modelKey` 且非空 | 读不出函数名即失败 |

## 反向验证

把任意一组的坏样例改成好样例（例如把 `fixtures/tsconfig-bad/bad.ts` 改成类型正确），
`workspace-tools:selftest` 必须失败；改回来（或 `git checkout` / 恢复备份）再绿。
`tools/selftest/fixtures/**` 在 `tools/eslint.types.config.mjs` 的 ignores 里，
只有本自检用 `--no-ignore` 显式触发它们，所以坏样例不会被日常 lint 误报。

## 说明

- 第 4 组用本机 `google-chrome-stable`（Playwright `channel: 'chrome'`），不依赖
  `pnpm exec playwright install` 下载浏览器，因此没有网络/大文件依赖。
- 第 5 组顺带打印 ts-morph 自带的 TypeScript 版本；升级 ts-morph 后若与仓库的
  TypeScript 6.0.x 不兼容，这里会立刻红。
- `fixtures/tsconfig-*` 的 `extends` 指向根 `tsconfig.harness.json`；`tools/selftest/tsconfig.json`
  供类型感知 ESLint 的 projectService 找到 ESLint 样例所属的 tsconfig。
