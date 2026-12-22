# 本机 DSH 运行时桥（`src/native/runtime/`）

`runtimeNative` 是 Android「本机运行」模式的唯一 JS 入口：在手机上用 PRoot 起
rootfs 里的 `dsh web --no-open --host 127.0.0.1 --port 0`，把回环地址交给
`LocalWebScreen` 的 WebView。原生实现见
`apps/mobile/android/app/src/main/java/com/dsh/mobile/runtime/`。

## API

| 方法 | 返回 | 说明 |
| --- | --- | --- |
| `prepare()` | `Promise<RuntimePrepareResult>` | `{ version, status, progress, targetId? }`；读 APK 内 `assets/runtime/<target-id>/runtime.json`、校验 sha256、解包 rootfs 到 `files/runtime/<target-id>/rootfs` 并写 `.complete`。没有资产时 reject `E_RUNTIME_NOT_PACKAGED`（不崩溃）。 |
| `start()` | `Promise<RuntimeStartResult>` | `{ url, port, token, pid }`；会先 `prepare()`，等 stdout 打印 `dsh web: <url>` 并通过回环 HTTP 健康检查后才 resolve。**`url` 带 token，只在内存里用。** |
| `stop()` | `Promise<void>` | 幂等；杀掉 PRoot 整棵进程树 + 环境标记匹配到的孤儿进程，关闭前台服务。 |
| `status()` | `Promise<RuntimeStatusInfo>` | `{ running, version, url, pid, startedAt }`；`url` 已脱敏（`token=***`），未运行时其余字段为 `null`。 |
| `logs()` | `Promise<string[]>` | 最近 500 行 stdout/stderr（已脱敏），可直接渲染。 |
| `wipe()` | `Promise<void>` | 停止引擎并删除 `files/runtime`（含 rootfs 与临时归档）；**保留 `files/dsh-home`**（用户数据/插件）。 |
| `onEvent(cb)` | `Unsubscribe` | 订阅原生 `DshRuntimeEvent`。 |

事件（`RuntimeEvent` 判别联合）：

- `{ type: 'progress', phase, progress, message? }`，phase 为
  `manifest|verify|copy|extract|start|complete`；
- `{ type: 'log', stream: 'stdout'|'stderr', line, at }`；
- `{ type: 'exit', code, signal, at }`（进程退出，非 0 时 `status().running` 会变 false）；
- `{ type: 'error', code, message }`。

辅助导出：`resolveRuntimeSupport()/runtimeSupport/isRuntimeSupported`（平台与降级原因）、
`createRuntimeNative({ nativeModule, platform })`（测试注入假原生模块）、
`isRuntimeError(err)`（判断是否本机运行时错误）。

## 错误码

`E_UNSUPPORTED`（iOS/Web/Jest/缺原生模块）、`E_RUNTIME_NOT_PACKAGED`（APK 里没有
runtime 资产）、`E_RUNTIME_INSTALL`、`E_RUNTIME_EXTRACT`、`E_RUNTIME_START`、
`E_RUNTIME_TIMEOUT`、`E_RUNTIME_HEALTH`、`E_RUNTIME_STOP`、`E_RUNTIME_WIPE`、
`E_RUNTIME_BUSY`。

## 运行时资产（构建侧契约）

APK 里需要（均由 `apps/mobile/runtime/build/build-runtime.sh` 生成，不入库）：

```
assets/runtime/<target-id>/runtime.json      # engine/node/pnpm/proot/rootfs sha256+size
assets/runtime/<target-id>/rootfs.tar.zst    # 或未压缩的 rootfs.tar
jniLibs/<abi>/libproot.so                    # 静态 PRoot（设备上直接从 nativeLibraryDir 执行）
jniLibs/<abi>/libzstd.so                     # 可选：静态 zstd CLI，用于解 rootfs.tar.zst
```

- target 选择：可选 `assets/runtime/index.json` 的 abi→target 映射；否则按设备主 ABI
  匹配目录名/清单里的 abi（`x86_64` → `android-x86_64-dev`，`arm64-v8a` → `android-arm64`）；
  只有一个候选就直接用；否则 `E_RUNTIME_NOT_PACKAGED` 并列出已打包目录。
- `rootfs.tar.zst` 需要 `libzstd.so` 才能在设备上解压（Android 没有 zstd/tar 命令）；
  不想打包 zstd 就输出未压缩的 `rootfs.tar`，那时走纯 Kotlin 解包。
- `app/build.gradle` 已设置 `packaging.jniLibs.useLegacyPackaging = true`
  （否则 `libproot.so` 不会解压成可执行文件），并对 `.tar/.zst` 关闭 AAPT 二次压缩。

## 安全约定

- token 只存在于原生内存与 `start()` 一次返回值里；`logs()`、`log` 事件、`status().url`、
  logcat 全部经过脱敏（`token=***`）。
- 解包器拒绝绝对路径与 `..`，符号链接在 rootfs 内部解析（绝对链接锚定回 rootfs 根），
  最终路径做 canonical 校验，防止 tar 路径穿越写出安装目录。
- 降级平台不假装支持：`available=false` + 明确 `support.reason`。

## 与独立 worker 的协作边界

`src/native/runtime/**` 由 native runtime worker 维护；`LocalRuntimeContext`、
`LocalWebScreen`、`ConnectScreen` 等 UI 代码只消费 `runtimeNative`，不要依赖
原生细节。改 API 形状需要同时更新本文件和 UI 侧类型。
