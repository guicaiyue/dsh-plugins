# scripts 归属

根 `scripts/` 只放跨包/仓库级入口；实现能下沉到 `packages/devtools` 的优先下沉，根文件保留薄入口。

| 入口 | 实现 | 归属 | 说明 |
| --- | --- | --- | --- |
| `pnpm test` | `scripts/run-tests.mjs` | 宿主 | `test/*.test.cjs` 全量 `node --test` |
| `pnpm run test:packages` | pnpm filter | 共享包 | `@dsh-mobile/protocol`、`@dsh-mobile/devtools`、`dsh-remote-engine` |
| `pnpm run test:app` | pnpm filter | App | typecheck + Jest + ESLint + parity |
| `pnpm run test:scripts` | `scripts/host-range-check.test.mjs`、`scripts/version-bump.test.mjs` | 工具 | 根脚本单测 |
| `pnpm run quality` | `check-docs` / `check-api-contract` / `check-vectors` / `sync-*` | 契约 | PR 质量门禁的本地入口 |
| `pnpm run verify` | 串联 test / packages / app / quality | 全仓 | 提交前完整验证 |
| `pnpm run panel:build` | `apps/panel` build | 面板 | 重建 `lib/panel/index.html` |
| `pnpm run release:check` | `scripts/preflight-release.mjs` | 发布 | 插件发布前检查 |
| `pnpm run release:check:standalone` | `scripts/preflight-standalone.mjs` | 发布 | 独立发布预检 |

约定：

- 改 `packages/devtools/src/**` 后跑 `pnpm run test:scripts`；根脚本通过 `@dsh-mobile/devtools/*` 导入。
- `scripts/gen-e2ee-vectors.cjs` 会覆写向量文件，只显式调用；CI 只跑 `check-vectors`。
- `apps/mobile/scripts/check-parity.cjs` 属于 App 门禁，不搬到根目录。
