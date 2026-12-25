# M4 检查（移动端搬回旧仓 + 本仓库移除 + 清理已砍功能）· 通过（带未验项）

两仓各自分支（本仓已推 `origin/main`；旧仓迁移分支**未推**）。
> 2026-12-26 后续（用户决定不再保留本地残留）：旧仓 `m4/mobile-back`（`0982cc8e`）与 `mb1` 工作树删除、旧仓 main 的 2 处未提交改动还原并删 `P2`（旧仓回 `870edc60`，工作区干净）；本仓主工作区 21 项未提交丢弃并 fast-forward 到 `origin/main`（`ae080f7`）。删除前备份 `/home/xirizhi/work/tmp/2026-12-26/cleanup-backup/`（`m4-mobile-back.bundle`、`old-dirty.patch`、`P2`、`main-dirty.patch`、`main-untracked.tgz`，临时）。下面 MB1–MB5 是当时的验收记录。

当时两仓分支：
- 旧仓 `/home/xirizhi/Projects/dsh-mobile-plugin`：分支 `m4/mobile-back`，工作树 `~/work/worktrees/dsh-mobile-plugin/mb1`，20 笔提交（`870edc60..0982cc8e`，`401 files changed, +2429 / −58624` 为 MB4 段）。旧仓 **main 工作区原样**：`M lib/remote/tunnel-helper.cjs`、`M lib/tailcat/host-process.cjs`、`?? P2`，sha256 `69664b8b…`/`eed73f67…`/`e531d699…` 与开工一致。
- 本仓：分支 `m4/integration`（基于 `origin/main` `8801c47` 合并 `wp/mb3` `6282afb`）；工作树 `~/work/worktrees/dsh-plugins/m4-integration`。

## MB1/MB2 搬回 + 旧仓独立验证

- 映射：`packages/dsh-mobile-plugin/**` 回旧仓根；`apps/mobile`、`apps/panel`、`tailcat-host`、`packages/{protocol,remote-engine,test-fixtures,devtools}` 回同路径；保留旧独有 5 文件；包名保留 `@xirizhi/dsh-mobile-plugin`，repository 改回旧仓。
- 旧仓 `pnpm verify` **exit 0**：插件测试 `3893/3888/0/5`（MB1 时）、`test:packages` 15+3+25、`test:app` Jest 65 suites/692 + eslint 0 + parity、`quality`（23 文档/59 链接、api-contract 215=215、vectors、e2ee、route-policy、route-table 215、test:scripts 25、check:tailcat）。
- `panel:build` 后无漂移；Go `vet`/`test` 5 包 ok；helper 重建；**APK debug BUILD SUCCESSFUL**（30M）；隔离 DSH（13370）`host.js` mobile host ready、`/api/mobile/v1/health` 200、受保护路由 401。
- 签名 secrets（只核名称，不读值）：旧仓 `ANDROID_RELEASE_KEYSTORE_BASE64/STORE_PASSWORD/KEY_ALIAS/KEY_PASSWORD` **未配置**（`gh secret list` 空、`total_count:0`）。
- 旧仓预存卡点（非迁移引入）：`release:check` 缺 `docs/plugin-release-notes/0.5.198.json`（monorepo `ccb9da3` 抬版本未写说明）；`host-range` 对 cordis/packages `next` alpha 版本漂移（未改动的旧 main 同样失败）。

## MB3 本仓库移除（`wp/mb3` → `m4/integration`）

- 删 1531 文件 + 10 目录/脚本（`packages/dsh-mobile-plugin`、`apps/*`、`tailcat-host`、`packages/{protocol,remote-engine,test-fixtures,devtools}`、`tools/mobile`、`tools/build-tailcat-helper.mjs`、4 个移动 workflow、`docs/mobile`、`docs/horon/mobile`）；清 pnpm-workspace/根 package.json RN 依赖与锁；Nx/边界/selftest 豁免/verify.yml/agent 门禁（12→**11**，去 `mobile-runtime`）；契约 8 条 `m4Relocate` 清空（41 条不可变未动；合计 60→52）；dsh-api 仍 71/37。
- 验收（`wp/mb3` 实跑 + `m4/integration` 复跑）：全仓 `verify` **exit 0**（`12 projects / 30 tasks`；9 包基线 **1367** 逐包一致）；`agent:verify` **11/11、1367**（`--all-projects` 11 包 1395）；`release:pack` 255 文件/187 资产；`probe` **32**；`check-runtime` **80**（K13 17）；`check-isolated` **82**；`check-tarball-install` **90**；迁移 **46**；`du node_modules` **790M→414M**；项目 21→14、verify 项目 18→12。
- 偏差：`nodeLinker: hoisted` 保留（删后 `tsc` 找不到 `@types/node` 与 `@dsh-harness/kernel/host`）；`autoInstallPeers: false`；契约实情 41 不可变 + 0 m4Relocate。

## MB4 删已砍功能（旧仓 `m4/mobile-back`，15 提交）

- 路由：`/api/mobile/v1` 源码真源 **215 → 131**；手机调用 **118** 条仍全部命中（0 miss）；被删 **84** 条（80 四组 + `/plugins` `/skills` + 远程电脑 2 + P2P 1 + `/api/relay/remote-computers` 13 等）实测全部未注册。
- 删：`lib/remote/`、`packages/remote-engine` 整包、Go `desktop_client.go`；P2P（`lib/p2p/`、`tailcat-host/p2p/`、`p2p_host.go`、`mobile/p2p.go`、面板 P2P 对话框与 2 条 `/api/relay/p2p*`、保留模块摘段）；MQTT `lib/mqtt/`；公用中转 `lib/public-relay/`；mDNS 仅摘 bonjour（`bindLanEndpoint` 保留）；镜像会话（`lib/mirror/`、离线 blob、诊断/面板镜像块；非镜像的清单投影信号泵抽到 `lib/mobile/session-pump.js`）；死 mock handler −1266 行。
- 验收：`pnpm verify` **exit 0**（`3133/3129/0/4`；packages protocol 15 + devtools 3；test:app 65 suites/692；quality 131=131=131、vectors、e2ee、route-policy、route-table 131、test:scripts 25、`check:tailcat` 1.1.14 指纹 `6d96e3be…`）；`panel:build` 后零漂移；Go `vet` 0 / `test` **3 包**全 ok；APK debug BUILD SUCCESSFUL（30,638,227 B）；`route-smoke` BEFORE（215/118 命中/83 仍在）→ AFTER（131/118 命中 0 miss/84 gone 0 present）；去 62 个测试文件（逐条理由在旧仓 `docs/plan/worklog/mb4/RESULT.md` §4.1；`mobile-routes` 118 全覆盖等只改不放水）。
- 保留/偏差：`remoteRelayRequest` 保留（控制面 `localOnly` 通用判据）；`/api/relay/panel/remote` 随远程页面删；`/status.forgeCapabilities` 撤；侧边栏「至少一颗图标」约束消失；用户数据文件不迁移（仅删代码）。

## MB5 APK 清单清理

- 旧仓本就没有 APK 自动装插件代码（K2 在 monorepo `b97dfd6` 已删）；核对无残留；修 `apps/mobile/runtime/README.md` + `docs/mobile/local-dsh-plan.md` 文档；APK debug 通过、产物无 `plugins.json`/`ProfileBootstrap`；source `verify-runtime` exit 0、`jest local-runtime` 17/17。

## 未验 / 需确认

- 真机或模拟器「本机模式」启动（缺 runtime 引擎资产，`verify-runtime --strict` exit 1；需 `runtime:build` Docker+多 GB）；真实桌面 DSH 侧边栏视觉；真实 Tailscale/relay 端到端。
- 旧仓 `release:check`（缺 0.5.198 release notes）与 `host-range`（alpha 漂移）未过，均迁移前既有。
- 推送结果（2026-12-25 21:3x）：用户只确认「本仓推 main」→ `4150849` 已推 `origin/main`（`8801c47..4150849`，verify run 51792106114 success）。**未推旧仓**（`origin/main` 仍 `870edc60`）、未发旧仓版本；旧仓 4 个 `ANDROID_RELEASE_*` secrets 仍未配置（只核名称、未读值）。旧仓推送/发版待另行确认。
