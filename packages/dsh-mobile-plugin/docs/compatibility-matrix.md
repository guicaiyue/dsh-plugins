# 兼容矩阵（Compatibility Matrix）

> 维护依据：`docs/monorepo-maintenance-plan.md` §7/§8/§10、`docs/host-compat.md`、
> 根 `package.json`、`apps/mobile/package.json`、`apps/mobile/src/version.ts`、`apps/mobile/android/app/build.gradle`、
> `apps/mobile/ios/DshApp.xcodeproj/project.pbxproj`、`apps/mobile/src/core/e2ee.ts`、`lib/shared/e2ee.js`。
> 改动任一版本坐标、协议版本、宿主接纳范围或发布 tag 规则时同步更新本文。

## 1. 当前版本快照

| 组件 | 当前值 | 单一真源 / 校验 |
| --- | --- | --- |
| 宿主插件 `dsh-mobile-plugin` | `0.5.197` | 根 `package.json` `version`；发布 tag `v0.5.197`；`publish.yml` 校验 `v${version}` |
| 移动 App `dsh-mobile-app` | `0.5.178` / buildNumber `597` | 四处坐标：`apps/mobile/package.json`、`apps/mobile/src/version.ts`、`apps/mobile/android/app/build.gradle`、`apps/mobile/ios/DshApp.xcodeproj/project.pbxproj`；`apps/mobile/scripts/check-parity.cjs` 校验四处互相对齐且 buildNumber 一致 |
| 共享包 `@dsh-mobile/protocol` | `0.1.0`（private） | `packages/protocol/package.json`；由 Changesets 管理版本与变更记录（见 §4 / `CONTRIBUTING.md`）；当前只打包不发布 npm |
| 共享包 `dsh-remote-engine` | `0.1.0` | `packages/remote-engine/package.json`；由 Changesets 管理版本与变更记录（见 §4 / `CONTRIBUTING.md`） |
| 协议线（wire） | `PROTO_VERSION = 2` | `apps/mobile/src/core/e2ee.ts`、`lib/shared/e2ee.js`；配对帧 `proto: 2`、加密信封 `v: 2` |
| `parity.json` 历史基线 | APK `com.dsh.mobile` `0.5.178` / `597` | 仅作为功能清单 `original-feature-inventory.md` 的来源标注保留，**不再**与 App 当前版本做相等比较 |
| 桌面面板（`apps/panel/`） | 不独立发版 | 构建产物 `lib/panel/index.html` 随宿主插件发布；无独立 tag |

> `apps/mobile/scripts/check-parity.cjs` 从本版起把「App 当前版本」与「冻结基线 0.5.178 / 597」分离：
> 每次 bump App 只需同步四处坐标，parity 门禁不会被历史基线版本卡红。

## 2. DSH 宿主兼容范围

来源：根 `package.json` 的 `engines` / `peerDependencies` 与 `docs/host-compat.md`。
宿主装载前逐行判定；不命中的行会被禁用（插件装不上或工具行被隐藏），因此预发布线必须显式写入 `||` 段。

### 2.1 `engines`

| 字段 | 声明 |
| --- | --- |
| `engines.dsh` | `>=0.2.0-0 \|\| ^0.3.0-0` |
| `engines.node`（App 开发/构建侧） | `>= 22.11.0`（`apps/mobile/package.json`）；无头部署宿主门槛见 `docs/headless-deploy.md` |

### 2.2 `peerDependencies`

| 包 | 接纳范围 |
| --- | --- |
| `@deepseek-ai/cordis` | `>=4.0.1 \|\| >=4.0.1-rc.1 <4.0.2-0 \|\| >=4.0.5-alpha.1 <4.0.6-0 \|\| >=4.0.6-alpha.1 <4.0.7-0 \|\| >=4.2.0-alpha.1 <4.2.1-0` |
| `@deepseek-ai/dsh-client-locale` | `^0.1.1-rc.2 \|\| ^0.2.0-rc.1 \|\| ^0.2.1-rc.2 \|\| ^0.2.2-rc.1 \|\| ^0.2.3-alpha.1 \|\| ^0.3.0-alpha.1` |
| `@deepseek-ai/dsh-settings` | `^0.1.1-rc.2 \|\| ^0.2.0-rc.1 \|\| ^0.2.1-rc.2 \|\| ^0.2.2-rc.1 \|\| ^0.2.3-alpha.1 \|\| ^0.3.0-alpha.1` |
| `@deepseek-ai/dsh-tools` | `^0.1.1-rc.2 \|\| ^0.2.0-rc.1 \|\| ^0.2.1-rc.2 \|\| ^0.2.2-rc.1 \|\| ^0.2.3-alpha.1 \|\| ^0.3.0-alpha.1` |
| `@deepseek-ai/schemastery` | `>=3.18.1 \|\| >=3.18.1-rc.1 <3.18.2-0 \|\| >=3.18.5-alpha.1 <3.18.6-0 \|\| >=3.18.6-alpha.1 <3.18.7-0 \|\| >=3.20.0-alpha.1 <3.20.1-0` |

宿主代际变化（摘自 `docs/host-compat.md`）：

- 0.2.3 起：无头宿主的会话续跑 bundle、编辑工具整文件补丁形状；旧宿主缺包时自动退回原行为。
- 0.3 起：宿主维护已读水位（`sessionStatus/mark`）；老宿主无此服务时自动跳过。
- 日常发版用 `npm run release:check` 第 10 步按 `next` / `alpha` 渠道核对声明范围；
  修改范围时同步 `test/compat-range.test.cjs` 的 `REQUIRED_TRACK`。

## 3. 协议与跨端兼容

| 项 | 规则 |
| --- | --- |
| Wire 协议版本 | 当前仅 `PROTO_VERSION = 2`（配对 `proto: 2`、信封 `v: 2`、SSE/分块加密均按 v2）；不承诺 v1 ↔ v2 互通 |
| E2EE 实现 | 宿主 `lib/shared/e2ee.js`、App `apps/mobile/src/core/e2ee.ts`、远程引擎 `packages/remote-engine/shared/e2ee.cjs` 必须跑同一份 `packages/protocol/vectors/e2ee-vectors.json`；协议 v2 变更须同 PR 更新实现、向量与文档 |
| 插件 ↔ App | 同属协议 v2 时独立升级；新增能力走握手/能力协商（例如上传在 `/upload/begin` 用 `caps.wire` 协商 `bin`，旧端缺省回退 v2 JSON 分片） |
| 破坏性变更 | 必须提升 `PROTO_VERSION`，更新三份实现与共享向量、协议包（`packages/protocol`）、`docs/mobile-api-contract.md` 与本文，并在同一发布窗口要求两端升级 |
| 远程引擎 | 独立包 `dsh-remote-engine`，独立 semver；已纳入根 workspace/锁文件与 CI，版本由 Changesets 管理（见 §4） |

## 4. 发布 tag 规则

| 发布线 | tag 模式 | 示例 | 现状 |
| --- | --- | --- | --- |
| 宿主插件（npm `dsh-mobile-plugin`） | `v*`（必须等于 `v<package.json version>`） | `v0.5.197` | 已由 `.github/workflows/publish.yml` 执行（OIDC trusted publishing） |
| 移动 App（APK/AAB） | `app-v*` | `app-v0.5.178` | 已由 `.github/workflows/release-app.yml` 校验、构建、验签并上传 APK/manifest artifact |
| 远程引擎 | `remote-engine-v*` | `remote-engine-v1.0.0` | 已由 `.github/workflows/release-packages.yml` 校验、测试、打包上传 artifact（npm publish 待配置 OIDC 后接入） |
| 协议包 | `protocol-v*` | `protocol-v0.1.0` | 已由 `.github/workflows/release-packages.yml` 校验、测试、打包上传 artifact（当前 private，暂不 npm publish） |
| 桌面面板 | 无独立 tag | — | 产物 `lib/panel/index.html` 随插件提交并发布 |

tag 命名空间互相隔离：`v*` 只匹配以 `v` 开头的插件 tag，不会命中 `app-v*`、`protocol-v*`、
`remote-engine-v*`；禁止用 `v*` 触发 App/共享包发布，也不得用包内版本号之外的 tag 发版。
版本真源：插件与 App 由 `scripts/bump-version.mjs` 唯一写回；`@dsh-mobile/protocol` 与
`dsh-remote-engine` 由 Changesets 管理（`.changeset/config.json` 的 `ignore` 排除根插件、`apps/*`、
`devtools`、`test-fixtures`、`dsh-mobile-credentials`，`privatePackages.version=true` 让 private 的
protocol 也受管）。发版流程与 secrets 见 `CONTRIBUTING.md`「发版与 tag」。

## 5. 升级与降级规则

### 5.1 升级

1. **插件升级**：`npm install dsh-mobile-plugin@<version>`（或在 DSH 插件面板升级）；若发行说明注明涉及稳定外壳，安装后重启一次 DSH；确认 `engines`/`peerDependencies` 命中当前宿主代际。
2. **App 升级**：`versionName` 四处同步 + `buildNumber`/`versionCode` 严格递增；用同一 release 签名证书签名（证书变化会导致无法覆盖安装）；发布前跑 `tsc`/Jest/parity/`assembleRelease` + `apksigner verify --print-certs`。
3. **宿主升级**：按 `docs/host-compat.md` 检查声明范围；跨代升级后按需更新 `peerDependencies` 并跑 `test/compat-range.test.cjs`；宿主缺少新能力时插件走已声明的降级路径。
4. **协议/远程引擎升级**：只有声明兼容的版本组合可互通；跨 `PROTO_VERSION` 升级需两端同一窗口完成并保留回滚包。

### 5.2 降级 / 回滚

1. **App 降级**：Android 不允许用更低 `versionCode` 直接覆盖安装；需卸载当前版后安装保留的上一版 APK（应用私有数据/Keychain 记录随卸载清除，需要重新配对）。更推荐的做法是**回退回源码后 bump 到更高 `versionCode` 重新发版**，保留用户数据并走正常升级。
2. **插件降级**：在包管理器/DSH 侧固定到上一版本并重启 DSH；npm 不 unpublish、不把 `deprecate` 当回滚手段（见 `docs/RELEASE_ROLLBACK.md`）。
3. **协议降级**：不支持把端侧从 `PROTO_VERSION=2` 降到不识别 v2 的旧实现；回滚插件的同协议版本即可，跨大版本需同步降级两端。
4. **签名一致性**：任何可覆盖安装的升级/降级都必须使用同一 release 签名证书；丢失/更换签名密钥只能让用户卸载重装新签名版本。
5. **回滚前置条件**：保留上一发布版本的 APK、sha256、证书指纹、`versionName`/`versionCode` 与源码 tag；缺失时只能 fix-forward 发布更高版本，不能复用已废弃的 `versionCode`。
