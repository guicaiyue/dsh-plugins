# tools/

仓库级的共享脚本与配置。包内构建/测试脚本仍留在各自包中。

- `release-meta.mjs`：解析 `<包目录>-v<version>` 发版标签，`release.yml` 在发布前调用。
- `eslint.boundaries.config.mjs`：Nx 模块边界规则 + `depConstraints`；根脚本 `pnpm run lint:boundaries` 调用（根 `eslint.config.mjs` 只是转发到它）。
- `check-workspace-protocol.mjs`：拒绝 `packages/*/package.json` 运行时依赖里的 `workspace:` 协议（市场按 git 子目录安装，无法解析）。
- `check-dsh-compat.mjs`：检查所有插件包的 `engines.dsh` / `engines.node` 能接受当前目标 DSH（默认 `0.3.0-rc.3`、`0.3.0-rc.4`），并扫描未做特性检测的 DSH 0.3 已移除 API（`connection.requestRejection`、`tools.definitions`、`ReactDOM.render`、`findDOMNode`）。可用 `--target` 或 `DSH_COMPAT_TARGETS` 指定版本。
- `project.json`：Nx 项目 `workspace-tools`；`boundaries` target 调 `check-workspace-protocol` 和 `eslint packages`，`dsh-compat` target 调 `check-dsh-compat`；`verify` 默认依赖二者，CI/release 也会显式跑。

新加共享工具时放这里，并在根 `package.json` 加一个显式脚本；不要把它变成运行时依赖包的容器（运行时不能用 `workspace:*`）。
