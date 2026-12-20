# @dsh-mobile/devtools

私有 workspace 包：存放 dsh-mobile-plugin 仓库的开发工具实现（阶段 2 抽包）。

- `src/repo-root.mjs`：向上解析仓库根与 `pluginRoot/appRoot/panelRoot`（`findRepoRoot`、`repoPaths`）。
- `src/version-bump.mjs`：稳定 SemVer 解析/抬升、插件与 App 版本坐标读写、发布说明生成。

根 `scripts/lib/repo-root.mjs` 与 `scripts/lib/version-bump.mjs` 保留为兼容 re-export；根脚本可直接导入包内相对路径 `../packages/devtools/src/...`，避免依赖包名解析。

包内测试：`node --test packages/devtools/test/*.test.mjs` 或 `pnpm --filter @dsh-mobile/devtools test`。
