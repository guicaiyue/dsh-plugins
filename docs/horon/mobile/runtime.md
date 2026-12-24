---
paths:
  - apps/mobile/runtime
  - tailcat-host
  - tools/build-tailcat-helper.mjs
  - packages/dsh-mobile-plugin
---

# 移动 runtime 与 tailcat

> 迁移状态：M4 搬回后随移动端仓库走。

## 概要
- `apps/mobile/runtime/engine.json` 是内嵌引擎的唯一真源（schemaVersion 2、`status: "built"`、`defaultTarget: "android-x86_64-dev"`；node 24.22.3、pnpm 12.16.1、proot 5.1.107.105 `termux-bionic`）；`verify-runtime.mjs` 校验 schema、版本、ABI/arch 与 Termux 包 pins。
- 构建：`bash apps/mobile/runtime/build/build-runtime.sh --target <id>`；arm64 在 x86_64 上用 binfmt 交叉构建，host 架构不符会直接拒绝。
- 设备侧规则：proot / zstd 必须是 Android bionic 构建（静态 glibc/musl 会被 app seccomp 以 `SIGSYS` / exit 159 杀掉，`engine.json` 的 `proot.note`）；不能设 `PROOT_NO_SECCOMP`（会让 rename 报 `ENOSYS`）（`AGENTS.md`）。
- tailcat：Go 模块在仓库根 `tailcat-host/`，宿主 `lib/tailcat/host-process.cjs`、`lib/remote/tunnel-helper.cjs` 按仓库根找它。改完跑 `node tools/build-tailcat-helper.mjs <平台>`；发布用 `--all --native` 把各平台助手与 `manifest.json` 写进 `packages/dsh-mobile-plugin/native/`（当前分支没有这个目录：发布时生成，不入库）。协议/命令变化要抬 `tailcat-host/runtime-version.json`。
- 门禁：`packages/dsh-mobile-plugin` 的 `verify` → `quality` → `check:tailcat` 会拦住源码/版本/本机构建/native 清单不一致（`AGENTS.md`）。

## 踩坑
- 在 `adb shell` 里能跑不代表 App 沙箱里能跑：adb shell 不受 App seccomp 过滤，必须用真实 APK 验证。
- 改了 tailcat 源码却不重编助手，包里的 `native/` 仍是旧二进制，`source.sha256` 会失配。
- runtime 资产不要提交（已在 `.gitignore`），否则仓库体积与跨平台一致性都会坏。

## 关键变更
- 把 tailcat 各平台助手收进主包 `native/`，替代上游按平台拆分的 `dsh-mobile-tailcat-*` 包；发布 workflow 用 `--all --native` 生成并断言 tarball 里齐全。
