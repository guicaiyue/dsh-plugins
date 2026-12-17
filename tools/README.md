# tools/

仓库级的共享脚本与配置。包内构建/测试脚本仍留在各自包中。

- `release-meta.mjs`：解析 `<包目录>-v<version>` 发版标签，`release.yml` 在发布前调用。
- `eslint.boundaries.config.mjs`：Nx 模块边界规则 + `depConstraints`；根脚本 `pnpm run lint:boundaries` 调用（根 `eslint.config.mjs` 只是转发到它）。

新加共享工具时放这里，并在根 `package.json` 加一个显式脚本；不要把它变成运行时依赖包的容器。
