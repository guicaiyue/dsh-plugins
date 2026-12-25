# 首轮 verify 红：删 nodeLinker: hoisted 后的隔离布局（证据摘要）

时间：2026-12-25 12:45 左右；改动：`pnpm-workspace.yaml` 同时删 `apps/*` 与 `nodeLinker: hoisted` 并
`autoInstallPeers: false` → `pnpm install --offline` 后 `pnpm run verify` **exit=1**。原始 `verify.log`
随后被修复后的绿灯覆盖；此处保留当时输出的关键摘录（逐字抄自该次运行）：

```
error TS2688: Cannot find type definition file for 'node'.   （多处：dsh-harness / modules 各 tsconfig）
✖ test/harness-self-check.test.mjs (52.029597ms)
  ✖ failing tests:
  ✖ test/harness-self-check.test.mjs (52.029597ms)
    'test failed'
modules/archify/src/host/config.ts(9,32): error TS2307: Cannot find module '@dsh-harness/kernel/host' or its corresponding type declarations.
modules/archify/src/host/harness-self-check.ts(28,8): error TS2307: Cannot find module '@dsh-harness/kernel' or its corresponding type declarations.
modules/archify/src/host/index.ts(15,42): error TS2307: Cannot find module '@dsh-harness/kernel' or its corresponding type declarations.
modules/archify/src/host/settings.ts(16,45): error TS2307: Cannot find module '@dsh-harness/kernel/host' or its corresponding type declarations.
modules/archify/src/host/store.ts(13,60): error TS2307: Cannot find module '@dsh-harness/kernel/host' or its corresponding type declarations.
 NX   Running targets verify, lint:design for 12 projects and 30 tasks they depend on failed
```

根因：`modules/*` 没有自己的 `package.json`；默认（isolated）布局下根 `node_modules` 没有
`@dsh-harness/*` 链接，也没有 hoist 出的 `@types/node`。修复：`nodeLinker: hoisted` 保留并改写注释说明
结构性原因，`autoInstallPeers: false` 保留；`pnpm install --offline` 后 `pnpm run verify` exit 0
（见 `verify.log` 与 `du` 790M→414M）。
