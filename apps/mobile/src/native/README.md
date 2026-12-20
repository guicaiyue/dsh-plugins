# 原生系统桥（`src/native/`）

T3 提供的稳定 JS API：`src/native/system.ts` → `systemNative`。所有方法都返回 Promise，
原生不可用（Jest、Web、iOS 降级）时自动回退到 `src/native/mock.ts` 的 mock 实现：

- `systemNative.available`：是否存在原生模块 `NativeModules.DshSystem`。
- mock 模式下通知/分享/下载/保活/权限/小组件在内存中模拟；`ota.downloadApk/verifyApk/installApk`
  与 `share.isAvailable` 明确降级（OTA 抛 `E_UNSUPPORTED`，`widget.isSupported=false`）。

## 模块与类型

| 命名空间 | 主要方法 | 说明 |
| --- | --- | --- |
| `notifications` | `createChannel`、`getPermissionStatus`、`requestPermission`、`show`、`cancel`、`cancelAll`、`getPendingClick`、`clearPendingClick`、`onNotificationClick` | Android 渠道、权限、通知、点击回调（`PendingIntent` → MainActivity → 事件/待处理队列） |
| `share` | `shareFile`、`shareFiles`、`shareText`、`getShareableUri` | Android FileProvider + 系统分享面板；iOS `UIActivityViewController` |
| `receivedShares` | `drain`、`peek`、`clear`、`onShared` | Android `SEND`/`SEND_MULTIPLE` 由 MainActivity 入队；iOS 读取 SceneDelegate 写入的「用其他应用打开」队列 |
| `downloader` | `saveUriToDownloads`、`downloadUrl`、`cancel`、`onProgress` | 保存到系统下载目录（API 29+ MediaStore；≤28 公共 Downloads + `WRITE_EXTERNAL_STORAGE`），完成通知、进度、取消；也可用 JS 流式下载到缓存后调用 `saveUriToDownloads` |
| `keepAlive` | `start`、`stop`、`isRunning` | Android `KeepAliveService`（`dataSync` 前台服务 + 常驻通知），默认关闭；iOS 降级（`start` 返回 false） |
| `widget` | `update`、`getData`、`refresh`、`isSupported` | Android `AppWidgetProvider`（`com.dsh.mobile.widget.DshWidgetProvider`）；iOS `isSupported=false` |
| `ota` | `getInstallerStatus`、`openUnknownSourcesSettings`、`downloadApk`、`cancelDownload`、`verifyApk`、`installApk`、`onProgress` | Android 原生下载 APK（进度/取消/流式 SHA-256）、证书指纹/包信息校验、`PackageManager`/FileProvider 安装；iOS 抛 `E_UNSUPPORTED` |
| `permissions` | `getState(type)`、`request(type)` | `type`: `notifications` / `storage` / `installPackages` / `batteryOptimization`；状态：`granted` / `denied` / `prompt` / `unavailable` |

导出的 `NOTIFICATION_CHANNEL_IDS` 与 Android 预置渠道一致：
`dsh_default`（通用）、`dsh_downloads`（下载完成，低重要性）、`dsh_keepalive`（保活常驻）。

## 事件

原生事件名（JS 侧已包成回调，不应直接订阅）：

- `DshNotificationOpened` → `{ id: number, dataJson: string | null }`
- `DshShareReceived` → `null`（JS 收到后调用 `receivedShares.drain()`）
- `DshDownloadProgress` → `{ id, phase, bytes?, total?, fileName?, uri?, path?, message? }`
- `DshOtaProgress` → `{ taskId, phase, bytes?, total?, message? }`

## 各任务集成约定

- **T2a 权限服务**：统一调用 `systemNative.permissions.getState/request`；
  `notifications` 在 Android 13+ 走运行时权限，<13 跳系统通知设置；`storage` 仅 API ≤28 需要请求；
  `installPackages` 跳「安装未知应用」设置页；`batteryOptimization` 跳忽略电池优化弹窗。
- **T4 文件/产物查看、下载、分享**：
  - 下载：优先 JS range 分块写缓存文件 → `downloader.saveUriToDownloads({ uri: 'file://<path>', fileName, mimeType })`；
    或直接 `downloader.downloadUrl`；监听 `downloader.onProgress` 更新进度，`cancel(id)` 取消。
  - 分享：`share.shareFile({ path: '<缓存文件绝对路径>', mimeType, title })`；多文件 `shareFiles`；
    文本 `shareText`。iOS 返回路径用 Documents/Downloads。
  - 完成通知可用 `notifications.show` 自定义；`downloader` 保存完成已自动发 `dsh_downloads` 渠道通知。
- **T5 接收分享 / 流式上传 / 后台上传**：
  - 启动/回到前台调用 `receivedShares.drain()`；同时挂 `receivedShares.onShared(payloads => …)`。
  - 每个 `SharedFile.localPath` 是原生复制到应用缓存（`cacheDir/shared_inbox/<payloadId>/`）的真实路径，
    可直接流式读盘；若 `localPath` 为 null 可回退 `uri`（`content://`）。
  - 后台上传：Android 可 `keepAlive.start({ title, body })` 保持前台服务（默认关、需用户在设置中开启），
    上传进度/完成/失败用 `notifications.show({ channelId: NOTIFICATION_CHANNEL_IDS.downloads, … })`；
    iOS 降级为前台提示。
- **T6a/T6b 浏览器**：Android 侧可在 `PortalService` 等本地回环服务中复用 `DshBridge` 思路；
  原生配置修改回交 lead/T3；WebView 依赖 `react-native-webview@14.0.1` 已加入。
- **T8 设置/OTA**：
  - `ota.getInstallerStatus()` 判断未知来源安装权限；必要时 `ota.openUnknownSourcesSettings()` 引导。
  - 流程建议：前端解析更新 manifest（`{versionCode, versionName, apkUrl, sha256, size, channel, minVersionCode, certSha256?}`）
    → 版本单调校验 → `ota.downloadApk({ url, fileName, expectedSha256 })`（`onProgress`/`cancelDownload`）
    → `ota.verifyApk({ path, expectedSha256, expectedCertSha256 })` 核对 `packageName === 'com.dsh.mobile'`、
    `versionCode/versionName`、`signerSha256` → `ota.installApk({ path, expectedSha256, expectedCertSha256 })`
    （原生会再次校验哈希/证书/包名，再拉起系统安装器）。
  - 失败码：`E_UNKNOWN_SOURCES`、`E_HASH_MISMATCH`、`E_CERT_MISMATCH`、`E_PACKAGE_MISMATCH`、
    `E_INVALID_HASH`、`E_INVALID_CERT`、`E_CANCELLED`、`E_HTTP`、`E_DOWNLOAD`、`E_UNSUPPORTED`。
  - 小组件：`widget.update({ host, session, status, offline })` 写入摘要，`widget.refresh()` 刷新；
    离线时显示「未连接」占位。
  - 保活开关：`keepAlive.start/stop/isRunning`；默认不随启动开启。

## 原生实现位置

- Android：`apps/mobile/android/app/src/main/java/com/dsh/mobile/`
  - `DshSystemModule.kt`、`DshSystemPackage.kt`、`DshBridge.kt`（分享/通知点击队列与事件桥）
  - `DshNotifications.kt`、`DshFiles.kt`、`DshApk.kt`
  - `keepalive/KeepAliveService.kt`、`widget/DshWidget.kt`
  - `MainActivity.kt`（SEND/SEND_MULTIPLE 与通知点击 intent 入口）、`MainApplication.kt`（注册 `DshSystemPackage`）
  - 资源：`res/xml/file_paths.xml`、`res/xml/dsh_widget_info.xml`、`res/layout/dsh_widget.xml`、`res/drawable/dsh_widget_bg.xml`、`res/drawable/ic_stat_dsh.xml`
- iOS：`apps/mobile/ios/DshApp/DshSystemModule.m`（最小实现/降级）、`SceneDelegate.swift`（open-in 文件入队）、`Info.plist`（权限说明/文档类型/后台 fetch）、`PrivacyInfo.xcprivacy` 保持不变。
