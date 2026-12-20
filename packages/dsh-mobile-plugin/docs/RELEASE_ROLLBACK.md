# 发布与回滚手册（Release & Rollback）

> 依据：`docs/monorepo-maintenance-plan.md` §6–§9、`docs/compatibility-matrix.md`、
> `SECURITY.md`、`.github/workflows/publish.yml`。本文只记录已验证的发布约束与回滚动作；
> 不虚构未确认的本机密钥路径——真实 keystore/口令保存在仓库外的受控位置或 CI secret 中。

## 1. 不可变原则

- **npm 版本不可撤回**：已发布到 npm 的 `dsh-mobile-plugin@<version>` 不执行 `npm unpublish`，
  也不把 `npm deprecate` 作为回滚手段；历史版本由注册表原样保留。缺陷版本通过发布更高补丁版本修复前向消除。
- **Git tag 不删除/不移动**：`v*`（插件）、`app-v*`（App）、`remote-engine-v*`、`protocol-v*`
  （后两类为规划规则）对应已发布产物，回滚通过新 commit + 新版本号完成，不改写历史 tag。
- **制品不入库**：APK/AAB/OTA 包、真实 keystore（含 jks/p12）、`keystore.properties`、口令、CI secret
  一律不进 Git；仓库只保留模板 `apps/mobile/android/app/debug.keystore` 与 `apps/mobile/android/keystore.properties.example`。
  当前 `apps/mobile/.gitignore` 只有 `*.keystore` / `*.jks`，**尚未包含 `keystore.properties`**；在 `apps/mobile/` 纳管入 Git 前
  必须补上该忽略规则，避免本地填好的签名配置被误提交。
- **release 不用 debug 签名**：`apps/mobile/android/app/build.gradle` 的 release 签名只从
  `apps/mobile/android/keystore.properties` 或环境变量 `DSH_RELEASE_STORE_FILE` /
  `DSH_RELEASE_STORE_PASSWORD` / `DSH_RELEASE_KEY_ALIAS` / `DSH_RELEASE_KEY_PASSWORD`
  读取；缺失时 `assembleRelease` 明确失败，不回退 `debug.keystore`。

## 2. 发布前检查

1. 版本坐标：插件版本与 `v*` tag、App 四处坐标与 buildNumber 一致；`cd app && npm run test:parity`。
2. 测试门禁：根测试、App `tsc --noEmit` / Jest `--runInBand` / lint / parity、面板重建
   `lib/panel/index.html`、远程引擎测试（独立包时）。
3. 签名校验：
   - `./gradlew assembleRelease` 使用正式 release keystore 成功；
   - `apksigner verify --print-certs <apk>`（或 `keytool -printcert -jarfile <apk>`）确认
     证书主题不是 `CN=Android Debug`，记录证书 SHA-256 指纹、`versionName`、`versionCode`、ABI 与 APK sha256；
   - 把上述元数据与发行说明一起归档（artifact manifest），不要记录任何口令或私钥内容。
4. 插件发布：`publish.yml` 只接受 `v${package.json version}` 的 tag；npm OIDC trusted publishing
   不配置 NPM_TOKEN；发版后等待自动审核窗口结束再查 `https://registry.npmjs.org/dsh-mobile-plugin/<version>`，
   **审核期间不要重发同一版本**（会 E409）。

## 3. npm 回滚策略（插件 `dsh-mobile-plugin`）

- **不 unpublish、不 deprecate**：npm 上的历史版本保持可安装；已发布内容不改写。
- **优先 fix-forward**：发现问题后回退相关 commit（或 revert 对应改动），提升补丁版本并发布；
  发版说明中注明废弃/修复了哪个版本以及需要用户执行的动作（例如重启 DSH、重新配对）。
- **临时规避**：需要立即降级的用户/环境在 DSH 侧固定安装上一版
  （`npm install dsh-mobile-plugin@<previous>` 或在插件面板选择该版本）并重启 DSH；
  这属于使用方锁定版本，不修改 npm 上的版本状态。
- **发布失败处理**：若 `publish.yml` 最后一步核对注册表超时，先按日志确认是否已进入 npm 自动审核；
  不要重新 `npm publish` 同一版本；待 registry 200 后重跑该步骤。

## 4. APK / OTA 回滚策略

### 4.1 APK

- **首选 fix-forward**：保留问题版本源码 tag，回退/修复后 **提升 `versionCode`（App buildNumber）**
  并用**同一 release 证书**重新签名发布，用户可正常覆盖升级并保留数据。
- **回退到保留的旧 APK**：仅作为最后手段。Android 不允许更低 `versionCode` 覆盖安装；
  用户需卸载当前版再安装旧版（应用私有数据与 Keychain 记录清除，需要重新配对）。
- **版本号只增不减**：任何情况下不得复用或回退 `versionCode`；回滚包必须来自之前已归档的正式发布版本。
- **证书变更**：更换签名证书后旧包无法覆盖安装，必须公告用户卸载重装；
  发布前用 `apksigner verify --print-certs` / `keytool -printcert -jarfile` 核对新旧证书指纹。

### 4.2 OTA（如启用）

- OTA 包/清单不入库，使用独立签名（OTA 私钥离线或 CI secret 保管），安装前校验版本号单调递增与签名。
- 回滚 OTA 不重发旧包：回退代码/配置后生成更高版本号的 OTA 包重新下发；
  下发端保留上一版清单与 sha256 用于对账。
- 本仓库当前没有可直接引用的 OTA 密钥路径或发布目录；实际部署位置以 CI/运维配置为准，不得在文档或脚本中臆造。

## 5. 密钥/凭据泄露处置

### 5.1 设备/中转凭据泄露（配对码、deviceKey、token、relay 凭据）

1. 在电脑的插件面板执行「撤销全部授权」，吊销已有设备与中转授权；不要只删除手机上的记录。
2. 重新配对生成新的设备密钥与凭据；检查宿主/中转日志中是否仍有旧凭据被使用。
3. 旧版 App 的 Keychain 失败明文回退已移除：`sessionStore` 在 Keychain 不可用时不再写 AsyncStorage 明文，
   旧明文记录会在 Keychain 可用时迁移后删除，迁移失败则清除。
4. 按 `SECURITY.md` 私下报告：`admin@wnluo.com`，附受影响版本与最小复现，不贴真实凭据。

### 5.2 发布签名密钥泄露（release keystore / 口令）

1. **立即停止发布**该签名下的新版本；确认泄露范围（CI secret、本地 `keystore.properties`、备份介质）。
2. 在仓库外重新生成新的 release keystore（独立强口令、双人/受控访问），只更新 CI secret 或本地仓库外
   `keystore.properties`，不把任何密钥/口令写入仓库或 issue。
3. 用新密钥签名**更高 `versionCode`** 的修复版本并发布；核对新证书指纹，公告用户旧签名包不再受信、
   需卸载重装（不同签名证书无法覆盖安装）。
4. 评估旧版本制品是否需要从分发渠道下架/替换；保留事件记录与证书指纹变更记录。
5. `debug.keystore` 是公开模板，不是秘密，但也绝不能用于 release 签名。

### 5.3 npm 凭据 / 发布链路泄露

- `publish.yml` 使用 GitHub OIDC trusted publishing，不存 npm token；若怀疑发布链路被滥用，
  先在 npm 包设置页撤销/重建 trusted publisher 绑定，检查已发布版本与 provenance，再发布修复版本。
- 不在仓库、workflow 或日志里写入 `NPM_TOKEN` / `NODE_AUTH_TOKEN`。

## 6. 保留策略

| 对象 | 保留要求 | 位置 |
| --- | --- | --- |
| 源码发布点 | 保留全部 release commit 与不可变 tag；回滚靠 revert + 新版本 | Git 仓库 / GitHub Release |
| 插件 npm 包 | 不 unpublish，历史版本随注册表保留 | npm registry |
| App 发布制品 | 至少保留**当前版 + 上一版**（建议最近 2 个已发布版本）的 APK/AAB、APK sha256、证书指纹、versionName/versionCode、ABI 与 manifest；长期发布元数据不随临时 CI 清理 | CI artifact / 受控制品存储（不入 Git） |
| 发布说明 | 保留对应版本的 release notes（含多语言）与变更摘要 | 仓库 `docs/` / release notes |
| OTA 包与清单 | 保留上一版与当前版清单、签名与 sha256 | 受控制品存储（不入 Git） |
| 密钥 | release keystore 离线/受控备份（双人访问）；`keystore.properties` 仅本地/CI secret；定期轮换演练 | 仓库外 |

## 7. 演练清单（每次发布/每季）

- [ ] `cd app && npm run typecheck && npm test -- --runInBand && npm run lint && npm run test:parity`
- [ ] `cd apps/mobile/android && ./gradlew assembleRelease`（正式 keystore 或 CI secret）
- [ ] `apksigner verify --print-certs <apk>` 或 `keytool -printcert -jarfile <apk>`：确认非 debug 证书并记录指纹
- [ ] 归档 APK sha256 / 版本 / buildNumber / 证书指纹 / 发行说明，确认上一版回滚包仍在
- [ ] 插件 tag/version 与 `publish.yml` 校验一致；发版后确认 registry 上该版本
- [ ] 回滚路径演练（dry-run）：固定上一版插件、卸载重装上一版 APK、重新配对流程与凭据撤销说明可用
- [ ] 确认仓库内无 `*.apk` / `*.aab` / 真实 keystore / `keystore.properties` / 种子口令
