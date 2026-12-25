# G1 阻塞

无阻塞项。

两处任务书路径外的**授权内最小改动**（不是阻塞，已在 RESULT §6 披露）：
- `tools/harness-manifest/assets.mjs`：为「模块资产里的网关包装脚本」新增 `dsh_gateway.py` 资产（并加入
  `HORON_REQUIRED_ASSETS`），不进清单则 tarball / 探针会漏资产。
- `tools/harness-manifest/test/assets.test.mjs`：资产数 9→10 / 114→115，是新增资产后的必然同步。

既有环境红（非本包，未修）：全仓 `pnpm run verify` 的 `devtools:verify`（工作树目录名不是 `dsh-plugins`）
与 `dsh-mobile-plugin:verify`（`mirror-tick-budget` 计时 flake，G2 在治）。
