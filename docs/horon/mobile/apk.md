---
paths:
  - apps/mobile
  - packages/dsh-mobile-plugin
---

# AI-HUB APK 与构建

> 迁移状态：M4 搬回后随移动端仓库走。

## 概要
- 「AI-HUB APK」（同义：dsh-mobile APK、手机 App APK）= `apps/mobile` 的 Android 客户端，包名 `com.dsh.mobile`；debug 产物 `android/app/build/outputs/apk/debug/app-debug.apk`。它不是 `@xirizhi/dsh-mobile-plugin`（宿主插件没有 APK）。
- 两种包：**本机 APK** 带 arm64 runtime（local 模式）；**远程 APK** 是 remote-only release。`apps/mobile/runtime/engine.json` 现在 `status: "built"`、`defaultTarget: "android-x86_64-dev"`。
- 构建：`cd apps/mobile/android && ./gradlew assembleDebug`（可加 `-PreactNativeArchitectures=x86_64`）；release 签名只从仓库外 `keystore.properties` 或 `DSH_RELEASE_*` 注入，缺失即失败（`.github/workflows/release-app.yml`）。JS 侧验证：`pnpm --filter dsh-mobile-app verify`。
- 引擎真源 `apps/mobile/runtime/engine.json`（DSH 0.3.0-rc.1 / Node 24.22.3 / pnpm 12.16.1 / rootfs / proot 版本与哈希）；插件安装策略 `apps/mobile/runtime/plugins.json`（只列包名）。插件发版不重打 APK，只有引擎变化才重打。
- 生成物不入库：`android/app/src/main/assets/runtime/`、`jniLibs/`、`*.apk` / `*.aab`、真实 keystore（`AGENTS.md`）。
- 改 runtime 清单或包的 `dsh.mobile` 元数据时跑 `pnpm nx run workspace-tools:mobile-runtime`。

## 踩坑
- `apps/mobile` 各 README 的状态描述可能滞后；以 `engine.json` 和实际构建产物为准。
- 不要在 release APK 里塞 x86_64 runtime：release 只带目标 ABI（arm64），模拟器用 debug 包。
- 改协议 / 路由 / 错误码要宿主与 App 两侧同时改（必要时含 `remote-engine`）。

## 关键变更
- 引擎与插件分层：APK 只锁引擎，插件从 GitHub Release 装到设备 profile，插件升级不需要重打 APK。
