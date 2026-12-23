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
| 1 | `tsconfig.harness.json` 预设 | `tsc -p` | `fixtures/tsconfig-good/` 退出 0 | `fixtures/tsconfig-bad/` 退出非 0，且报出 `TS1484`（verbatimModuleSyntax）、`TS2322`/`TS2375`（noUncheckedIndexedAccess / exactOptionalPropertyTypes）、`TS1205`（isolatedModules/verbatimModuleSyntax）；两个 fixture 目录都不产出 `.js` 等编译物（noEmit） |
| 2 | 类型感知 ESLint（经根配置） | `eslint <file>`（**不传 `--config` / `--no-ignore`**，走根 `eslint.config.mjs`） | `fixtures/eslint/clean.ts` 退出 0 | `fixtures/eslint/floating.ts` 退出非 0，报出 `no-floating-promises`、`await-thenable`、`no-misused-promises` |
| 3 | 真实规则（ast-grep dsh-compat + depcruise 边界） | `ast-grep scan -c tools/rules/sgconfig.yml`；`depcruise -C --config tools/depcruise.config.mjs` | 规则清单 18 个 yml 齐全；`comment-string.ts` 0 命中；`guarded.ts` / `guarded-tools.ts` 命中两种 `info` 守卫；depcruise 的 `fs/promises` + `path/posix` 报 `client-no-node-builtin`、`libs` 同名循环报 `no-circular`、mobile-plugin `lib/shell` 存量环豁免 | `bad.ts` / `bad.js` / `bad.tsx` 各命中对应语言的 4 条 `error` 规则；`optional-chain.ts` 命中 6 条（`x?.method()`、`x.method?.()` 都算）；删掉任一规则 yml 即失败 |
| 4 | Playwright | 无头 Chrome（`channel: 'chrome'`）打开 `fixtures/playwright/page.html` | 标题 `selftest-ok`、`#heading` 文本正确 | 标题/文本不符即失败 |
| 5 | ts-morph | 打开仓库真实文件 `packages/dsh-archify-projects/src/shared/model-key.ts` 取函数符号 | 能读出 `modelKey` 且非空 | 读不出函数名即失败 |

## 反向验证

把任意一组的坏样例改成好样例（例如把 `fixtures/tsconfig-bad/bad.ts` 改成类型正确），
`workspace-tools:selftest` 必须失败；改回来（或 `git checkout` / 恢复备份）再绿。

第 3 组还守「规则真的按语法树匹配、清单真的齐」：把 `fixtures/dsh-compat/comment-string.ts`
里任意一行改成真实调用，本组必须失败（0 命中不成立）；把 `bad.ts` / `bad.js` / `bad.tsx`
的调用删掉，本组必须失败；删掉 `tools/rules/dsh-compat/` 里任意一个 `.yml`，规则清单自检失败。
可选链漏报由 `optional-chain.ts` 守；node 内置子路径与循环豁免边界由 `fixtures/depcruise/`
两个样例守。

第 2 组还会守「根配置接线」：临时删掉根 `eslint.config.mjs` 里的 types 组合（只留 boundaries），
`workspace-tools:selftest` 必须失败（第 2 组 `坏样例应当报错，实际通过`）；还原后变绿。
`tools/project.json` 的 selftest inputs 已包含 `eslint.config.mjs` 与
`tools/eslint.types.config.mjs`，所以改根配置会让 Nx 缓存失效。

## 说明

- 第 4 组用本机 `google-chrome-stable`（Playwright `channel: 'chrome'`），不依赖
  `pnpm exec playwright install` 下载浏览器，因此没有网络/大文件依赖。
- 第 5 组顺带打印 ts-morph 自带的 TypeScript 版本；升级 ts-morph 后若与仓库的
  TypeScript 6.0.x 不兼容，这里会立刻红。
- `fixtures/tsconfig-*` 的 `extends` 指向根 `tsconfig.harness.json`；
  `fixtures/eslint/tsconfig.json` 供类型感知 ESLint 的 projectService 找到 ESLint 样例所属的
  tsconfig（`tools/selftest/tsconfig.json` 覆盖其余 fixture）。
- `tools/eslint.types.config.mjs` 的 `files` 覆盖 `tools/selftest/**`，所以第 2 组的坏样例
  （`fixtures/eslint/floating.ts`）是**故意**违反规则的；日常 lint 入口
  `workspace-tools:boundaries` 只跑 `eslint packages apps`，不会扫到这些 fixture。
