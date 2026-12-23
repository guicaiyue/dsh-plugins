# OLD3 · BLOCKED / 留主会话与其它包的事项

## 1. `tools/baseline/verify-baseline.json` 留主会话重录（验收 6 / `pnpm agent:verify`）

`record.mjs` 已改成 10 项 1482、`tools/baseline/README.md` 也已同步；**`verify-baseline.json` 没动**
（仍是 `ef6bdab` 时主会话录的 13 项 1816，含已删三包）。所以现在 `pnpm agent:verify` 是 **exit 1**，
只因为三条：

```
ERR verify-target-missing | dsh-context-domains: 在验证范围内，但 Nx 找不到它的 verify target…
ERR verify-target-missing | dsh-plugin-updater: 在验证范围内，但 Nx 找不到它的 verify target…
ERR verify-target-missing | dsh-archify-projects: 在验证范围内，但 Nx 找不到它的 verify target…
```

其余是绿的：`agent:selftest:ok`、`workspace-tools:{boundaries,dsh-compat,selftest,mobile-runtime}:ok`、
`contract-guard:verify:ok`、`nx-verify ok · 10 个包 · 1482 tests / 0 fail`，9 个在范围里的包逐个对上基线、
`baseline ok`。主会话跑 `node tools/baseline/record.mjs` 重录到 10 项 1482 后应回 exit 0。

## 2. `modules/context-domains/project.json` 改了一处（本轮新增，不是 OLD3 任务的删除面）

`modules/context-domains/test` 原先没有 `dependsOn`（modules/distribution 有 `["dsh-harness:build"]`，archify 不需要），
所以干净 checkout 里直接跑 `mod-context-domains:verify` 会 27 failed / 107 passed（`ENOENT packages/dsh-harness/dist/client.js`）。
为了让验收 6 的 134 条真的成立，给它的 `test` target 补了 `"dependsOn": ["dsh-harness:build"]`（与 distribution 一致）。
**这是模块项目配置的改动，不是旧的删除口径**；若主会话认为该由 CT/模块侧自己处理，可改回去（改回去则干净 checkout
上 `mod-context-domains:verify` 会红，需要先手动 `nx run dsh-harness:build`）。

## 3. 有意保留的旧名（不是现役路径引用）

- **冻结的对外标识值**：`/dsh-archify-projects`（路由前缀 / locale 命名空间 / `$DSH_HOME/dsh-archify-projects/`）、
  页面 key `archify-projects`、preset id `archify-projects` / `archify-projects-ask`、工具名 `plugin_updater` 等
  —— 按契约守卫不许改；`identifiers.json` 里匹配的就是这些值。
- **溯源文字**：`modules/archify|context-domains|distribution/{module.json,package.json,AGENTS.md,README.md,src/**}`
  里的「搬自旧包 dsh-archify-projects / dsh-plugin-updater / dsh-context-domains」；生成的
  `packages/dsh-harness/src/generated/modules.ts` 的 description 也照 `module.json` 带这句。若要求零字符串命中，
  要改的是各 `module.json` 的 `description`（会改生成物与页面文案），主会话定。
- **历史文档**：`docs/plan/**`、`docs/contracts/external-identifiers.md`（生成的报告）、`tools/baseline/{README,record}.mjs`
  的历史注记、`docs/mobile/architecture-review.md`（2026-12-20 带日期快照）、`tools/agent/test/summary.test.mjs`
  （汇总解析器的合成样例）、`packages/dsh-harness/tests/pages/README.md` 的「历史」段。
- **构建物**：`packages/dsh-harness/{lib,dist}`（`.gitignore` 产物，每次 build 重写）。

## 4. 说明（不是阻塞）

- 旧三包的 **98 条 + 218 条…**：实际是 context-domains 83→134、archify 217→238、updater 34→49 的迁移已在 CT2/AR1/
  DS1 完成，本轮**只删旧包**（134/238/49 随旧包删掉 83/217/34 条旧测试；新模块里是 134/238/49，其中 archify 是
  node 8 + vitest 230）。这符合任务书「三个包的测试随包删掉」。
- `tools/depcruise.config.mjs` 的 exclude 里 `'|^lib/'` 仍在（包内跑法排除 archify 的 tsdown `lib/` 的旧口径）：
  现在包里带 `lib/` 的 `dsh-credentials-vaultwarden` 与 `dsh-mobile-plugin` 是手写宿主代码；全仓 `deps` 只跑
  `packages apps modules libs` 且 `^lib/` 只在包根 cwd 命中，本轮全仓 `deps` exit 0。没有删它以免影响别的包内 depcruise 跑法。
- `modules/context-domains`、`modules/distribution` 没有独立 `package.json`（只有 `module.json` / `project.json`），
  `modules/archify` 有 `package.json`（`@dsh-harness/mod-archify`）。`libs/dsh-api` 的 `inventory --write` 已对齐
  （102 uses / 43 names；page 5），`inventory:check ok`。
