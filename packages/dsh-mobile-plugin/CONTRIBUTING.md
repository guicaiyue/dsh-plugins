# Contributing

先读 [README.md](README.md) 的「仓库地图」「开发」以及 [docs/monorepo-maintenance-plan.md](docs/monorepo-maintenance-plan.md)，再按下面清单动手。

## 开发环境

- 全仓（宿主 / App / 面板 / packages）：Node 24+，在仓库根执行 `pnpm install --frozen-lockfile`；唯一锁文件是根 `pnpm-lock.yaml`，三者共用同一个 pnpm workspace。
- 开发工具实现放在 `packages/devtools/`（仓库根解析、版本号抬升/发布说明），根 `scripts/lib/` 对应文件仅为兼容入口；`pnpm --filter @dsh-mobile/devtools test` 可单独跑包内测试。

## 提交前检查

- 宿主：`pnpm test`；改发版脚本时补 `pnpm run release:check`、`pnpm run check:author-docs`。
- App：`pnpm --filter dsh-mobile-app typecheck && pnpm --filter dsh-mobile-app exec jest --runInBand && pnpm --filter dsh-mobile-app test:parity`（Jest 并行偶发固定端口冲突，CI 固定串行）。
- 面板：改 `apps/panel/` 后 `pnpm --filter dsh-mobile-plugin-panel build`，把 `lib/panel/index.html` 与源码一起提交。
- 不提交构建产物与本机配置：`node_modules/`、`apps/mobile/android/{build,.gradle}/`、`apps/mobile/android/app/{build,.cxx}/`、`apps/mobile/android/local.properties`、`apps/mobile/ios/Pods/`、`apps/mobile/.bundle/`、`*.apk`/`*.aab`、`reverse/`、真实 keystore（仅保留模板 `apps/mobile/android/app/debug.keystore`）。
- 不提交密钥、凭据或 token；新增 `apps/mobile/docs/screenshots/` 截图前确认不含真实账号、设备与服务器信息。

## 改契约 / 协议

- `/api/mobile/v1/*`、路由常量、错误码、E2EE/codec、`client.ts` 方法名任一侧变更，必须同步宿主 `lib/routes/mobile-api.js`、App 侧与 [docs/mobile-api-contract.md](docs/mobile-api-contract.md)，并跑 parity。
- 加新线路先读 [docs/line-integration.md](docs/line-integration.md)；写手机扩展读 [docs/extension-authoring.md](docs/extension-authoring.md)。

## PR 约定

- 小而专：一次 PR 只做一类事；纯搬移/重构与行为改动分开。
- 描述写清：改了什么、为什么、怎么验证（命令与结果）、如何回滚。
- 不改门禁让检查变绿；不把 `apps/mobile/` 生成物或无关格式化混进 PR。

## 发版与 tag

- **版本真源**：插件 `dsh-mobile-plugin` 与 App `dsh-mobile-app` 只由 `node scripts/bump-version.mjs` 写回（`--product plugin|app`，`--level patch|minor|major`，App 可带 `--build-number`）；不要手改版本坐标，也不要让 Changesets 抬这两个版本。共享包 `@dsh-mobile/protocol`（`packages/protocol`）与 `dsh-remote-engine`（`packages/remote-engine`）由 Changesets 管理：改共享包时 `pnpm exec changeset add` 记录变更，发版前 `pnpm run version-packages`（`changeset version`）写回版本与 CHANGELOG，`pnpm run release:packages` 跑两个共享包的测试。
- **Changesets 边界**：`.changeset/config.json` 用 `ignore` 排除根插件、`apps/*`、`@dsh-mobile/devtools`、`@dsh-mobile/test-fixtures`、`dsh-mobile-credentials`；`privatePackages.version=true` 让仍为 private 的 `@dsh-mobile/protocol` 也受管，`privatePackages.tag=false` 不自动打 tag。`pnpm exec changeset status` 可查看待抬版本；`pnpm run changeset` 交互式添加 changeset。
- **tag 命名空间**（只增不改，禁止删除/移动已发布 tag，详见[兼容矩阵](docs/compatibility-matrix.md)）：
  - 插件 `v<version>` → `.github/workflows/publish.yml`（npm OIDC trusted publishing；tag 必须等于 `v${package.json version}`）。
  - App `app-v<version>` → `.github/workflows/release-app.yml`（校验 tag 与 `apps/mobile/package.json` 的 version/buildNumber、typecheck/Jest/parity、`assembleRelease`、验签、上传 APK + `release-manifest.json` artifact；手动触发支持 `build` / `dry_run`）。
  - 协议包 `protocol-v<version>` / 远程引擎 `remote-engine-v<version>` → `.github/workflows/release-packages.yml`（校验 tag 与包版本、跑对应包测试、`pnpm pack` + sha256 上传 artifact）。
- **隔离与限制**：`v*` 只匹配插件 tag，不会命中 `app-v*`、`protocol-v*`、`remote-engine-v*`。发布 workflow 只校验/构建/打包并上传 artifact，不 commit、不 push、不自动创建 GitHub Release。
- **App 签名 secrets**：`ANDROID_RELEASE_KEYSTORE_BASE64`（base64 解码到临时 keystore 并导出 `DSH_RELEASE_STORE_FILE`）、`ANDROID_RELEASE_STORE_PASSWORD`、`ANDROID_RELEASE_KEY_ALIAS`、`ANDROID_RELEASE_KEY_PASSWORD`；缺失时构建明确失败，不回退 `debug.keystore`。
- **共享包发布**：`@dsh-mobile/protocol` 当前 `private: true`，只打包不发布 npm；`dsh-remote-engine` 当前也只打包上传 artifact，将来接 npm publish 需先在 npm 包设置页登记本仓库 + `release-packages.yml`（OIDC trusted publishing，参照 `publish.yml`），不存、不伪造 npm token。

## 发版前

- 按维护方案的「质量门禁与 CI 分层」「必须保留的不变量」逐项核对：根测试、App typecheck/Jest/parity、面板重建一致、发布预检。
- 发布签名不得复用 `apps/mobile/android/app/debug.keystore`（改用受管签名，密钥不入库）；核对 `npm pack` 不含 `apps/`、`packages/` 源码、`test/`、`reverse/`。
