# workspace

- monorepo：pnpm workspace + Nx；`verify` / `verify:affected` / 单包 `verify` → [monorepo](./monorepo.md)
- 边界：模块只依赖 `type:shared`；运行时禁用 `workspace:`；共享脚本放 `tools/` → [monorepo](./monorepo.md)
- 发版：只发 `dsh-harness`，标签 `dsh-harness-v<version>` + 两个 tarball 资产 → [release](./release.md)
