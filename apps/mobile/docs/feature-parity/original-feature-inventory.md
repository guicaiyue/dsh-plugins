# AI-HUB Android v0.5.178 功能清单（clean-room RN+TS 重建基线）

- 输入产物：`reverse/ai-hub-android-cn-v0.5.178/`（下文简称 `APK/`）。`J = APK/jadx/sources/com/dsh/mobile/`，`JS = APK/hermes/index.android.bundle.decompiled.js`，`RES = APK/apktool/res/values/strings.xml`，`MANIFEST = APK/apktool/AndroidManifest.xml`。
- 宿主侧权威协议与行为：`lib/routes/mobile-api.js`、`lib/mobile/*`、`docs/mobile-api-contract.md`、`docs/line-integration.md`、`docs/extension-authoring.md`、`docs/voice-live-check.md`、`docs/update-continuity.md`、`docs/mqtt-line.md`、`docs/extension-distribution.md`、`docs/remote-computer.md`；功能范围以 `README.md` 为准。
- 版本坐标：package `com.dsh.mobile`，versionName `0.5.178` / versionCode `597`，runtimeVersion `212`，embeddedOtaId `421`（`APK/apktool/assets/dsh-build.json`）；应用名 `AI-HUB`，minSdk 24，targetSdk 37，仅 `arm64-v8a`。
- 技术栈：React Native 新架构（TurboModules/Fabric）+ Hermes（JS bundle 44 MB，反编译约 206 万行伪 JS）。JS 为 bundle 内业务全部逻辑；Java/Kotlin 只做原生模块与外壳。第三方 UI/文档库混在 bundle 里（见 §3）。
- 注意：`decompiled.js` 是 hermes-dec 伪代码，不是可运行 JS；URL/键名/常量以 grep 与类文件为准，并在 §5 标出未完全验证项。

---

## 1. App 外壳与原生模块地图（`J/`，198 个 Java 文件）

### 1.1 Android 外壳与 Manifest

- 入口 Activity：`MainActivity`（singleTask；处理 `MAIN/LAUNCHER`、`dshmobile://entry`、`dshmobile://telegram-login`、`ACTION_SEND`/`SEND_MULTIPLE`、`VIEW */*`；分发键盘事件、方向、分享、KeepAlive 通知意图）。`MainApplication` 在 `getPackages()` 中注册全部 55 个自定义模块/包。
- 其余 Activity：`ProcessTextActivity`（`ACTION_PROCESS_TEXT`，label `entry_process_text_label = Ask DSH`）、`QrScanActivity`、`MediaPlayerActivity`、`BrowserActivity`（taskAffinity `com.dsh.mobile.browser`）、`ExtensionActivity`（taskAffinity `com.dsh.mobile.extension`）。
- Service：`TaskKeepAliveService`（dataSync，后台任务监控/通知）、`DSHUploadService`（dataSync，后台上传）、`MediaPlaybackService`（mediaPlayback，朗读/语音/媒体通知）。
- Receiver：`KeepAliveBootReceiver`（BOOT_COMPLETED / MY_PACKAGE_REPLACED 恢复监控）、`StatusWidgetProvider`（桌面小组件，`dsh_widget_status`）。
- Provider：`androidx.core.content.FileProvider`（authority `com.dsh.mobile.fileprovider`，`share_out_paths`）、ReactNativeBlobUtil FileProvider、RNCWebView FileProvider、ImagePicker provider。
- `network_security_config.xml`：`cleartextTrafficPermitted="true"`（局域网/自建直连用）；MANIFEST 声明 INTERNET/局域网/组播/CAMERA/读图/安装 APK/通知/前台服务/唤醒锁/VIBRATE/RECORD_AUDIO/BOOT_COMPLETED/生物识别等权限。
- 通知渠道（`RES`）：attention / done / summary / live / keepalive / transfer / upload / media playback；通知动作 `notify_action_allow/reject/reply/later`，广播 `com.dsh.mobile.action.*`、`com.dsh.mobile.upload.*`、`com.dsh.mobile.media.TOGGLE_PLAYBACK`。

### 1.2 原生模块表（module 名来自 `getName()` 或 `specs/Native*Spec.NAME`）

**网络 / 协议 / 隧道 / 传输**

| Native module | Java 类 | 用途与 JS 能力 |
| --- | --- | --- |
| `DSHCipher` | `CipherModule` + `specs/NativeDSHCipherSpec` | 原生 AES-256-GCM/HKDF/HMAC、文件流式加解密：`encodeText` / `sealUp` / `openDown` / `openFile`；协议 v2 信封与大文件解密加速（32 KiB 以下走 JS）。 |
| `DSHStream` | `StreamModule` | 原生 SSE/二进制流读取与逐帧解封、背压/确认/缓冲；事件 `dsh.stream.open/message/batch/error/close`；`/session/stream`、`/events/stream` 的快速路径。 |
| `DSHOutbox` | `DSHOutboxModule` + `OutboxEvents` | 发送消息的持久化 outbox：append/read/retry/lease/sync；事件 `dsh.outbox.signal`；对应 `dsh.outbox.*` 存储键。 |
| `DSHNetScheduler` | `NetSchedulerModule` | 请求调度/并发上限（每 host/stream/transfer）、截止时间、唤醒锁；JS 侧网络队列。 |
| `DSHCadence` | `CadenceModule` | 前台/后台周期 tick 与恢复；事件 `dsh.cadence.tick/recovery`；心跳/重连节奏。 |
| `DSHNetProbe` | `NetProbeModule` | 连接质量探测（DNS/TLS/首字节/延迟）；选路与网络诊断。 |
| `DSHLanDiscovery` | `LanDiscoveryModule` | mDNS/NSD 发现 `_dsh-mobile._tcp` 并解析局域网主机；自动发现电脑。 |
| `DSHTailcat` | `TailcatModule` + `dev.dshmobile.tailcat.Dshmobile` | 内置 tailcat 直连隧道（Go 实现 `libgojni.so`：`newClientKey` / `path` / `start` / `stop` / `diagnose`）。 |
| `DSHP2P` | `P2PModule` | P2P/点对点隧道：候选地址更新、diagnose、start/stop。 |
| `DSHMQTT` | `MqttBridgeModule` | MQTT 兜底线路桥接（`startAsync`）。 |
| `DSHPreview` | `PreviewModule` + `LoopbackTunnel` + `WebAssetCache` | 本机回环预览隧道（`/api/mobile/v1/preview` WebSocket 升级），缓存远端预览资源（`dsh-web-assets`）。 |
| `DSHUpload` | `DSHUploadModule` + `DSHUploadService` + `UploadJob/UploadResume` + `NativeDSHUploadSpec` | 手机→电脑分片加密上传、断点续传、前台服务；事件 `DSHUploadProgress` / `DSHUploadFinished`；`/upload/begin|chunk|finish|abort`。 |
| `DSHDownloader` | `DownloaderModule` + `NativeDSHDownloaderSpec` | 电脑→手机分片下载/解密/续传/取消；事件 `dsh.download.progress/done/error`；`PREFS=dsh_downloader`。 |

**文件 / 图片 / 扫码 / 分享 / 入口 / 浏览器 / 扩展**

| Native module | Java 类 | 用途与 JS 能力 |
| --- | --- | --- |
| `DSHFilePicker` | `FilePickerModule` | 系统文件选择/保存（pickFiles / saveFile / saveFileFromPath / beginSave / finishSave）。 |
| `DSHShareOut` | `ShareOutModule` + `ShareOutCache` | 把文件交给系统分享面板（`share-out` FileProvider 目录）；`listTargets/deliver`。 |
| `DSHShareReceiver` | `ShareReceiverModule` | 接收系统分享（ACTION_SEND/SEND_MULTIPLE）进 inbox，配额/草稿/通知；事件 `dsh.share.received`。 |
| `DSHOpenFile` | `OpenFileModule` | 用系统 App 打开文件（Intent/FileProvider）。 |
| `DSHImageSave` | `ImageSaveModule` + `NativeDSHImageSaveSpec` | 保存图片字节到 `相册/AI-HUB/`。 |
| `DSHRecentPhoto` | `RecentPhotoModule` | 最近相册照片（快速发送/相册扫码）；事件 `DSHAlbumInboxChanged`。 |
| `DSHPhotoPrep` | `PhotoPrepModule` | 发图前缩放/转码/预处理（降内存与上传体积）。 |
| `DSHQRCode` | `QRCodeModule` | 从图片/分块解码二维码（ML Kit barcode，`decodeQrImage` / `scanTiles`）。 |
| `DSHQrScan` | `QrScanModule` + `QrScanActivity` | 相机扫码（配对码、同步二维码、扩展安装码）。 |
| `DSHQrEncode` | `QrEncodeModule` | 生成二维码（同步/分享/展示）。 |
| `DSHEntryLinks` | `EntryModule` + `EntryBridge/EntryLink/EntryState/EntryShortcuts` | 桌面快捷方式、文本处理、深链入口状态；事件 `dsh.entry.open`。 |
| `DSHBrowser` | `BrowserLauncherModule` + `BrowserActivity` | 应用内多标签浏览器（历史/书签/下载/阅读模式/DevTools）。 |
| `DSHExtension` | `ExtensionLauncherModule` + `ExtensionActivity` | 扩展页窗口（WebView 容器，独立任务栈，支持多窗口）。 |

**语音 / 媒体**

| Native module | Java 类 | 用途与 JS 能力 |
| --- | --- | --- |
| `DSHRecorder` | `AudioRecorderModule` | 16 kHz PCM 录音，可选 WebSocket 推流；事件 `dsh.voice.level/packet/socketOpen/socketMessage/socketClose/error`（`EVENT_PACKET=3200B`）。 |
| `DSHVoiceOnDevice` | `VoiceOnDeviceModule` + `VoiceOnDeviceEngine` + `VoiceStreamSession/VadSession` | 端侧 sherpa-onnx：流式/整段转写、VAD、标点、语种检测、声纹注册/识别；事件 `dsh.voice.ondevice.partial/final/error`。 |
| `DSHSpeak` | `SpeakModule` | 朗读（`playWav`，会话式 begin/end/stop，复用 MediaPlaybackService 通知）。 |
| `DSHVoiceNote` | `DSHVoiceNoteModule` | 语音消息录制/播放/暂停/停止与状态事件 `dsh.voiceNote.state`。 |
| `DSHMediaPlayer` | `MediaPlayerModule` + `MediaPlayerActivity` + `MediaPlaybackService` | 媒体播放（`open/supplyRange`，本地 range 服务），媒体通知；事件 `dsh.media.*`。 |
| `DSHKeepScreen` | `KeepScreenOnModule` | 播放/流式/阅读时保持屏幕常亮（acquire/release）。 |

**UI 外壳 / 输入 / 系统集成 / 诊断**

| Native module | Java 类 | 用途与 JS 能力 |
| --- | --- | --- |
| `DSHStartup` | `StartupModule` | 启动屏/主题预置（`hide/setTheme/setThemePreference`）。 |
| `DSHThemeReveal` | `ThemeRevealModule` | 主题切换的 PixelCopy 揭示动画。 |
| `DSHFonts` | `DSHFontsModule` + `NativeDSHFontsSpec` | 枚举内置/自定义字体（settings.brand 字体选择）。 |
| `DSHRestart` | `RestartModule` | 应用重启（更新/语言切换等）。 |
| `DSHSystemBack` | `SystemBackModule` | Android 返回手势/按键拦截与进度（聊天页/弹层返回）。 |
| `DSHKeyboard` | `KeyboardModule` | 硬件按键捕获（Enter 发送等），事件 `DSHKeyboardKey`。 |
| `DSHKeyboardDock` | `KeyboardDockModule` | 键盘高度/避让跟踪与 dock 行显示（`dsh.keyboardHeight.change`、`dsh.keyboardDock.settled`）。 |
| `DSHComposition` | `CompositionModule` | 输入法 composing 状态（Enter 发送判定）。 |
| `DSHFold` | `FoldModule` | 折叠屏折痕区域（`getFolds/watch`，事件 `dsh.fold.regions`）。 |
| `DSHScrollAnchor` | `ScrollAnchorModule` | 聊天滚动锚定/阅读位置恢复/惯性结算。 |
| `DSHTextSelectionClear` | `TextSelectionClearModule` | 清除文本选择（切换会话/打开抽屉）。 |
| `DSHOrientation` | `OrientationModule` | 锁定方向/竖屏。 |
| `DSHHaptic` | `HapticModule` | 触感反馈（发送/审批/配对/错误等 pattern）。 |
| `DSHFrameTrace` | `FrameTraceModule` + `ActionTrace*` | 帧时间、动作轨迹、内存采样（调试面板/性能报告）。 |
| `DSHKeepAlive` | `KeepAliveModule` + `TaskKeepAliveService` + `KeepAliveConfigStore` + `KeepAliveBootReceiver` | 前台保活、任务完成/审批/提问通知、Live 状态、权限与渠道探测；AndroidKeyStore 加密配置。 |
| `DSHInstaller` | `InstallerModule` | 安装 APK/跳安装权限页（整包更新）。 |

**账号 / 元信息 / 开发诊断**

| Native module | Java 类 | 用途与 JS 能力 |
| --- | --- | --- |
| `DSHGoogleAuth` | `DSHGoogleAuthModule` | Google 登录/登出/当前用户（账号、订阅恢复）。 |
| `DSHTelegramLogin` | `DSHTelegramLoginModule` + `TelegramLoginBridge` | Telegram 登录回调（`dshmobile://telegram-login`，`org.telegram.login` SDK）。 |
| `DSHAppMeta` | `AppMetaModule` | 同步读取 app 版本/构建号/运行时/包 id（AppMeta 常量）。 |
| `DshDebugProfiler` | `DebugProfilerModule` | 调试剖析寄存器/落盘。 |
| `DSHDevSupport` | `DevSupportModule` | 跳过 dev support 开关。 |
| `DSHDevMetro` | `DevMetroModule` + `DevMetroStartup` | 开发 Metro 地址保存/状态。 |
| `DSHSettledLog` | `SettledLogModule` + `NativeDSHSettledLogSpec` | 落定日志 append/drain/clear（诊断导出）。 |

### 1.3 其余 Java 辅助类（不属于 NativeModule）

- 加密/协议：`DeviceEnvelope.java`（v2 信封冻结向量、HKDF/HMAC/AES-GCM、AAD、canonical、文件分片 AAD）。
- 上传/下载：`UploadJob`（`/upload/begin|chunk|finish`、`BinWindow` 分片窗口、WIRE_BIN）、`UploadConfig`、`UploadResume`、`UploadFailure`、`UploadOutcome`、`HttpRequest`。
- 隧道/网络：`LoopbackTunnel`（预览回环 + cookie `dsh_tunnel`）、`TailcatTunnels`、`P2PTunnels`、`MqttBridges`、`NetProbe*`（ProbeResult/Sample/Stamp）、`ConnectionText`。
- 外壳/保活：`EntryState`、`EntryLink`、`EntryShortcuts`、`Notice`、`OutboxEvents`、`ShareOutCache`、`KeepAliveConfigStore`、`StageProgress`、`MediaPlaybackNotification`、`StatusWidgetProvider`、`MemoryGuard`、`SettledLogStore`。
- 语音/媒体：`VoiceOnDeviceEngine`、`VoiceStreamSession`、`VadSession`、`VoiceAudio`、`VoicePcm`、`VoiceFeedResult`、`VoiceFinishResult`、`VadFeedResult`、`VoiceOnDeviceException`、`SpeakerState`。
- 输入/滚动：`ReadingPoint`、`ScrollAnchorModule` 辅助、`FoldModule` 辅助。
- 开发诊断：`ActionTraceMainSampler`、`ActionTraceRecorder`、`ActionTraceStallWindow`、`FrameTrace*`、`DebugProfiler*`、`StartupSurface`。
- `ChannelPackagesKt` 仅追加 `InstallerPackage`；`R.java` / `BuildConfig` 为构建产物。

### 1.4 原生事件 / 通知 / 系统交互一览（grep 自 Java 常量）

- 流式：`dsh.stream.open|message|batch|error|close`；下载：`dsh.download.progress|done|error`；上传：`DSHUploadProgress|DSHUploadFinished`；outbox：`dsh.outbox.signal`。
- 语音：`dsh.voice.level|packet|socketOpen|socketMessage|socketClose|error`；端侧：`dsh.voice.ondevice.partial|final|error`；语音消息：`dsh.voiceNote.state`；媒体：`dsh.media.closed|need|playback`。
- 系统：`dsh.entry.open`、`dsh.share.received`、`dsh.fold.regions`、`dsh.keyboardHeight.change`、`dsh.keyboardDock.settled`、`DSHKeyboardKey`、`DSHAlbumInboxChanged`、`dsh.browser.intent|url|windowFocus|taskRemoved`、`dsh.extension.intent|payload|taskRemoved`、`dsh.cadence.tick|recovery`、`dsh.notification.open`。
- 通知动作（`RES`）：`notify_action_allow`(Allow once)/`reject`/`reply`/`later`；待处理文案 `notify_pending_approval|question|plan|generic`；Live/状态小组件文案 `island_status_*`、`widget_status_*`。

---

## 2. 功能 / 屏幕清单（README + RES + JS i18n + 端点）

宿主端点以 `lib/routes/mobile-api.js` 与 `docs/mobile-api-contract.md` 为准；App 侧路径常量表见 `JS:380015`（`'status'...'historyKey'...'blob'`），基址 `API_BASE='/api/mobile/v1'`（`JS:380013`）。下表只列 App PATH 中存在的端点（注明升级路由除外）。屏幕名来自 decompiled JS 的 `Original name: *Screen/*Modal/*Panel`。

### 2.1 启动、引导、权限
- 屏幕：`OnboardingScreen`（`JS:1381093`）、`PermissionsScreen`、`Startup/ThemeReveal` 原生外壳。
- 接口：无（引导完成状态本地存 `dsh.mobile.onboarded.v1`）。
- UI/状态：`onboarding.step.welcome|setup|fill|done`、`onboarding.setup.*`（安装插件/打开面板/填地址）、`onboarding.progress.route.*`（relay/lan/ipv6/tcp/tunnel/cloudflare/p2p/custom/direct 逐路探测）、`onboarding.permission`、`onboarding.mail`（反馈邮箱）；`settings.permissions.*` 请求通知/电池优化/渠道开关/测试通知。权限：CAMERA、RECORD_AUDIO、POST_NOTIFICATIONS、安装 APK、相册。

### 2.2 配对与设备信任
- 屏幕：`PairingProgressScreen`（`JS:1384987`）、`QrScanActivity`（相册扫码 `pair.scanFromAlbum` 经 `DSHQRCode`）。
- 配对入口：二维码文本 `dshpair://v1?data=<encodeURIComponent(JSON)>`（`JS:534693`）；JSON `{type:'dsh-pair',version:1,proto:2,ticket,instanceId,name,relayUrl,relayUrls?,lanUrls,directUrl?,tcpUrl?,ipv6Candidates}`（`parsePairingInvite` `JS:534033`；宿主生成见 `lib/relay/pairing-payload.cjs`）。
- 接口：`POST /pair`（sealed 配对）、`/device-credential/revoke`、`/device-credential/upgrade`、`/device-credential/sync-identity`、`/paired-devices`、`/paired-devices/revoke`、`/history-key`、`/sync/tickets`、`/sync/ack`。
- UI/状态（`pair.*`、`trust.*`）：`pair.scanAdd|scanFull|scanHint|scanTapToStart`、`pair.fail.lan|provider|relay|restartHint`、`pair.reset.*`、`pair.help.*`、`pair.album*`；设备凭据列表/吊销/过期提醒（`trust.devices.*`、`trust.credential.*`、`trust.storage.row.*` 保留期）；错误码（`svc.pair.*`、`svc.e2ee.*`：badFormat/noCode/noInstanceId/notEncrypted/cipherNoKey/verifyFailed/expired 等）。

### 2.3 连接选路、设备与网络
- 屏幕/层：设备行与设备组（`DrawerDeviceRow`、`HomeDrawerShell`）、`AddDeviceScreen`、`DeviceNetworkScreen`、`NetworkReportScreen`（`NetworkReport`）、`SideDrawerMenu`；网络诊断/统计子页。
- 接口：`/status`、`/health`、`/connection-info`、`/tunnel`、`/p2p/rendezvous`、`/mux`（WS 升级，多路复用/长连接）、`/relay/config`、`/relay/config/save`、`/relay/enabled`、`/relay/pairing-code`、`/relay/revoke-all`、`/relay/reconnect`、`/relay/restart-sidecar`、`/relay/check-port`、`/relay/probe`、`/relay/diagnostics`。
- 线路：`relay`、`lan`（默认端口 51887）、`ipv6`、`tcp`（原生裸 TCP/TCP 直连）、`tunnel`（tailcat）、`p2p`、`mqtt`、`cloudflare`/`publicDirect`、`direct` 手填地址（`devices.channel.*`、`drawer.device.channel.*`、`onboarding.progress.route.*`）；MQTT 线路形状/限制见 `docs/mqtt-line.md`。
- UI/状态：`devices.network.*`（当前地址/测速/AI 诊断/防火墙/端口）、`netdiag.*`（route/latency/jitter/report/insight/verdict）、`drawer.device.net.*`；`settings.permissions.battery*`；`drawer.device.net.diag.{plugin,sidecar,mirror,tunnel,cloudflare,lanPort,restarts,faults}`；选路与心跳事件见 `lib/mobile/events.js`（`device/route-state`、`device/heartbeat`）。

### 2.4 会话、工作区与抽屉
- 屏幕：`SessionListScreen`（`JS:1601962`）、`HomeDrawerShell`、`DrawerBody/WorkspaceGroup/SessionRow/AgentPanel/ArchivedView/AttentionArea/SearchScopeSheet`、`NewSessionModal`、`SessionRenameModal`、`SessionTagSheet`、`StepDetailSheet`。
- 接口：`/sessions`、`/monitor`、`/session`、`/session/new`、`/session/rename`、`/session/fork`、`/session/search`、`/session/stats`、`/stats/overview`、`/session/head`、`/session/read`、`/workspaces`、`/workspace/create|rename|delete|move|move-session|archive-session|unarchive-session|pin-session|unpin-session|clear-archived`、`/directory/list|roots|listing|create`、`/project/writes`、`/commands`、`/session/queue/update`、`/session/goal`。
- UI/状态（`sessions.*`、`drawer.*`、`session-lineage`）：`sessions.activity.{turn,job,schedule,subagent}`、`sessions.archive.*`、`sessions.newChat.online/offline`、`sessions.untitled`、`sessions.time.*`；`drawer.attention.status.{running,pending,pinned,error,completed,scheduled}`、`drawer.archived.*`、`drawer.batch.{archive,remove}`、`drawer.bookmarks.*`、`drawer.device.*`、`drawer.tags.*`、`drawer.viewOptions.*`、`drawer.searchScope.*`、`drawer.agent.*`；本地视图/顺序键 `dsh.drawer.*`、`dsh.ui.*`。

### 2.5 聊天、流式回复与输入
- 屏幕：`ChatScreenInner`（`JS:1611926`）、`ChatScreenBody`、`ChatDockStack`、`ChatWebLayer`、`ChatImageGroupProvider`、`LongTextEditorProvider`、`VoiceInputPanel`（`JS:1883407`）、`PermissionMenuLayer`、`LinkMenuSheet`、`ImagePickSheet`、`BottomActionSheet`。
- 接口：`/session/stream`（SSE）、`/events/stream`（设备事件流）、`/session/send`、`/session/delivery`、`/session/stop`、`/session/messages`、`/session/step`、`/session/turn-steps`、`/session/turn-outline`、`/session/changes`、`/session/run-timeline`、`/session/stop-summary`、`/session/answer-sources`、`/session/side-question`、`/session/write-body`、`/session/team-mode`、`/session/model-option`、`/session/select-model`、`/session/models`、`/session/attachment|local-image|file|artifacts`、`/commands`、`/narration`。
- 流式帧（宿主 `lib/mobile/stream.js`）：`session/event`（含 `assistant/chunk` text-delta/reasoning-delta/tool-call-delta）、`session/heartbeat`（15s）、`session/resync-required`、`session/body`、`session/live-steps`、`session/turn-facts`、`session/workflow-runs`、`session/question-reply`、`session/jobs`、`approval/*`、`question/*`；重连 `Last-Event-ID: sessionId:seq`，回放窗 3000 条/512 KiB，缺口 >200 走权威分页。
- UI/状态（`chat.*`）：composer（发送/排队/steer/停止/指令/mention/附件/草稿/长文本）、`chat.bubble.*`（复制/重发/分支/引用/朗读）、`chat.tool.*`、`chat.process.*`、`chat.liveActivity.*`、`chat.workflow.*`、`chat.goal.*`、`chat.schedule.*`、`chat.jobs.*`、`chat.team.*`、`chat.sources.*`、`chat.outline.*`、`chat.turnChanges.*`、`chat.deepDiving.*`、`chat.stats.*`、`chat.search.*`、`chat.planMode.*`、`chat.planReview.*`、`chat.permission.*`、`chat.phase.*`、`chat.effort.*`、`chat.turnModel.*`、`chat.markdown.*`、`chat.templates.*`、`chat.readMarker.*`、`chat.draft.*`、`chat.sync.*`。本地包：草稿/outbox（`dsh.outbox.v1`、`dsh.upload-queue.v1`）、`dsh.mobile.session-drafts.v1`、`dsh.mobile.session.v2` 等。

### 2.6 审批、提问与交互卡
- 屏幕：`ApprovalPanel`（聊天内嵌）、`chat.approval.*`、`chat.question.*`、`chat.planReview.*`、通知动作直接应答。
- 接口：`/approval/respond`、`/question/respond`、`/action-card/act`。
- UI/状态：审批 allowOnce/deny/escalate/reason、提问单选/多选/自定义、计划确认；通知文案 `notify_pending_approval|question|plan`、`notify_action_allow|reject|reply|later`；锁屏回答 `notify_answer_locked`；宿主 `lib/mobile/stream.js` 要求帧级 `rpcId` 透传（`approval/requested` 与 `approval/asked` 两种形态）。
- 事件流/通知：`approval/requested|resolved`、`question/requested|resolved`（宿主 `lib/mobile/stream.js`；会话流的 `session/question-reply` 帧）。

### 2.7 文件、附件、上传/下载、收件箱、产物
- 屏幕/组件：`FileViewerScreen`（`JS:1998884`）、`OfficePreviewScreen`、`TableFullScreen`、`Artifacts` 面板、`ImagePickSheet`、`RecentPhoto` 快捷发图、`ChatLocalImageProvider`。
- 接口：`/file/read`、`/file/stat`、`/file/create`、`/file/delete`、`/file/rename`、`/session/file`、`/session/attachment`、`/session/local-image`、`/session/artifacts`、`/session/archive`（产物归档）、`/upload/begin|chunk|finish|abort`、`/inbox/status|clear|auto`、`/project/writes`。
- 原生：`DSHUpload`（分片加密/续传）、`DSHDownloader`（分片下载/解密）、`DSHFilePicker`、`DSHShareOut/Receiver`、`DSHOpenFile`、`DSHImageSave`、`DSHPhotoPrep`、`DSHRecentPhoto`、`react-native-blob-util`。
- UI/状态（`misc.files.*`、`fileViewer.*`、`artifacts.*`、`office.*`、`transfer.*`、`chat.image.*`、`chat.file.*`）：文件浏览/过滤/排序/隐藏文件/新建/重命名/删除/引用；查看器代码/图片/PDF/Office/表格全屏/查找/换行/截断；下载与“保存到手机/分享”；产物筛选/打包/多选/保存/分享；收件箱保留期/自动清理/占用；上传队列与失败重试；视频/字幕（`media.*`、`CaptionTrackScreen`）。

### 2.8 Git / Forge / Worktree
- 屏幕：`GitScreen`（`JS:1501230`）、`GitCompareScreen`、`VersionDiffScreen`（`versions.*`，与版本对比相关，归属待确认）、聊天内 diff 卡（`DeliveredDiffScreen`）。
- 接口：`/git/repo|status|diff|log|show|branches|overview|stage|unstage|commit|checkout|push|commit-message`；`/git/prs`、`/git/pr/checks|ready|merge|comments`；`/git/forge/capabilities|state|diff|checks|commits|review|viewed|reviewers|track|dismiss|review-write|submit-review|rerun-checks|request-reviews|update-branch|ready|merge`；`/git/worktree/state|cleanup|request|cancel|stop|retry|restore|continue`。
- UI/状态（`git.*`）：状态/文件列表/暂存/提交/AI 写提交信息（`git.ai.*`）、分支切换/新建/推送、PR 列表/审阅/评论/检查/合并、forge review、worktree 绑定与恢复；错误码 `git.code.*`（CONFLICT/DIRTY/REJECTED/TIMEOUT/DETACHED 等）。

### 2.9 插件、技能、扩展与市场
- 屏幕：`ExtensionMarketScreen`（`JS:989556`）、`ExtensionsScreen`、`ExtensionScreen`、`AppExtensionListScreen`、`DeviceExtensionListScreen`、`ChannelManagementScreen`（渠道）；插件更新/市场面板/扩展预览。
- 接口：`/plugins`、`/plugin/self`、`/plugin/self/auto`、`/plugin/market`、`/plugin/market/registries|versions|detail|inspect|install|update|progress|cancel|enabled|remove`、`/plugin/update/status|check|apply|defer`、`/plugin/catalog`、`/skills`、`/skill/list|content|create|save|delete|trash|trash/restore`、`/extension/cards|card-state|action|data`、`/extension/dev/packages|file|archive`、`/extension/catalog`、`/extension/catalog/file|archive`。
- UI/状态：`settings.plugins.*`、`pluginMarketUpdate.*`、`devices.market.*`、`pluginUpdates.*`、`extensions.*`（market/preview/capability/debug/page）、`skills.*`；扩展能力白名单（`docs/extension-authoring.md`）：`content.read`、`card.write`、`file.pick`、`file.save`、`storage`、`host.action`、`host.data`、`net.fetch`、`account.read`、`clipboard.write`、`share.file`、`haptic.tap`；页面 ↔ App 消息：`window.ReactNativeWebView.postMessage` + `window.__DSH_EXTENSION__` + `dsh-extension-reply`；手机内置动作 `chat.draft|read|write`。
- 扩展列表/市场来源：`docs/extension-distribution.md`、`docs/extension-sample/`；扩展包格式 `manifest.json + index.html + libs/`（自包含、CSP 禁止外链、独立来源 `pageOrigin`）。

### 2.10 模型、渠道、宿主设置、Agent 预设与画像
- 屏幕：`SettingsScreen`（`JS:551889`）、`ChannelManagementScreen`、`Model` 选择器/`models.*` 面板、Agent 预设面板（`presets.*`）、宿主设置页（`devices.host.*`）。
- 接口：`/session/models`、`/session/select-model`、`/session/model-option`、`/llm/providers`、`/llm/models`、`/channels`、`/channels/discover|save|delete`、`/model-meta`、`/model-meta/apply`、`/host-settings`、`/host-settings/mutate`、`/agent-presets`、`/agent-presets/read|copy|remove|default`、`/device-profile`、`/device-profile/refresh|study`、`/learning-switches`、`/deepseek-account`、`/session-log`、`/credentials`、`/credentials/set|unset`（最后三个仅在 App PATH，宿主常规路由未列出，需核验）。
- UI/状态：`models.channel.*`（增删改/发现/外部渠道/协议/端点/密钥）、`models.meta.*`（上下文/输出/推理/视觉/能力级别）、`models.effort.*`、`models.option.*`、`models.manage.*`、`models.picker.*`；`host.*`（namespace/字段/密钥/恢复默认/账户余额）；`devices.host.*`（编辑宿主设置）；`presets.*`；`device-profile`/`learning-switches` 文案关联 `localAgentLearning.*` 与本机画像；`dsh.mobile.brand.v1`、`dsh.mobile.model-*` 等缓存键（`@dsh/model-cache/v1/`、`@dsh/model-meta/v1` 等）。

### 2.11 定时任务、子代理、目标与后台任务
- 屏幕：`TimersModal`、聊天内 schedule/job/subagent/goal 卡、`agentTeamSchedule.*` 组件。
- 接口：`/schedule/catalog|list|history|view|create|update|pause|resume|run|delete`、`/subagents`、`/subagents/prompt`、`/subagents/interrupt`、`/jobs/start`、`/jobs/cancel`、`/session/goal`、`/session/team-mode`。
- UI/状态：`chat.schedule.*`、`chat.jobs.*`（status running/completed/failed/killed/stopping）、`chat.team.*`、`chat.goal.*`（active/paused/blocked/编辑/清除）、`timers.*`、`agentTeamSchedule.*`（target filter/new/new_once/session、inactive）；`jobs` 流式帧 `session/jobs`。

### 2.12 语音（输入、转写、朗读、语音消息、端侧模型）
- 屏幕/面板：`VoiceInputPanel`（`JS:1883407`）、`settings.voiceInput.*`、`settings.voiceModels.*`、聊天气泡朗读、语音消息条（`dsh.voiceNote.state`）。
- 接口：`/voice/capabilities`、`/voice/transcribe`（JSON `{audio: base64 WAV, format:{rate,bits,channels}, lang}` 或裸 WAV 调试）、`/voice/stream`（WS 升级，16 kHz/16-bit/单声道 PCM）、`/voice/note`、`/voice/speak-capabilities`、`/voice/speak`、`/voice/lexicon/learn`。
- 原生：`DSHRecorder`（`dsh.voice.*`）、`DSHVoiceOnDevice`（流式 zipformer bilingual、sense-voice、silero_vad、标点模型、3D-Speaker CAM++ 声纹）、`DSHSpeak`（朗读 WAV）、`DSHVoiceNote`、`DSHMediaPlayer`。
- UI/状态（`misc.voice.*`）：按住说话/点击切换、取消/上滑取消、转写中、权限、重试、容量/超时/服务器错误；`dsh.ui.voiceInput.enabled.v1`、`dsh.ui.voice.input.mode/device`；语音厂商服务端支持见 `docs/voice-live-check.md`（volc、xfyun、tencent、aliyun、deepgram、assemblyai、openai、azure、speechmatics）；端侧模型下载地址为 HF/HF-mirror（`sherpa-onnx-*`、`speaker-embedding-models`、`vad`）。

### 2.13 浏览器、预览、扩展窗口、远程电脑
- 屏幕/Activity：`BrowserActivity`（`BrowserStack`、`browser.*`）、`ExtensionActivity`、`previewBrowser.*`、`hostWeb.*`。
- 接口：`/preview`（WS 升级，本机回环预览）、`/host-web`（网页版一次性登录令牌）、`/remote-computers/pair`、`/remote-computers/tunnel`（WS 升级，电脑间远程访问）。
- 浏览器能力（`browser.*` 220+ 键）：多标签/私密/历史（`daily`）/书签/下载/阅读模式/查找/缩放/标注/页面内 DevTools（elements/console/network/storage/viewport）/重命名/导出；本地键 `dsh.browser.history.v1`、`dsh.browser.bookmarks.v1`、`dsh.browser.downloads.v1`、`dsh.browser.session.v1`、`dsh.mobile.reading-pos.v1`、`dsh.mobile.preview.viewport.v1`。
- 预览/远程：`previewBrowser.*`（地址/注释/DevTools/桌面 UA/下载）、`hostWeb.*`（原生/网页模式切换）、远程电脑见 `docs/remote-computer.md`（一次性绑定、1 小时会话可续期、桌面壳优先）。

### 2.14 设置、品牌外观、通知、清理、隐私、反馈、诊断、更新
- 屏幕：`SettingsScreen`、`UpdateModal`、`VersionDiffScreen`、`TaskNotificationPreferencesModal`、`FeedbackListScreen`/`FeedbackThreadScreen`、`StatsScreen`、`SyncExportModal`、`TelegramSignInModal`。
- 接口/外网：移动 API 外无固定 `/api/mobile/v1` 设置接口；更新清单来自可配置更新服务器（默认 `https://app.wnluo.com`）+ GitHub release（`app-release(-cn|-beta|-beta-cn).json`）；公告 `announcements.json`、扩展目录 `extensions-catalog.json`、线路清单 `lines.json`；反馈/诊断上报 `/api/sdk/feedback`、`/api/sdk/device-report`、`/api/sdk/ota-events`（App 侧常量，需抓包核验）。
- 更新：`README.md` 的自动更新/OTA/整包 + Ed25519 签名校验（JS 中 `ed25519` 15 处、`verifySignature`、`update.error.bundle|asset|full*`）；`DSHInstaller` 安装 APK，`DSHAppMeta` 版本，`update.kind.ota|full`、`update.history.*`、`update.progress.*`、`dsh.updates.*`、`dsh.mobile.updateServer.v1`；更新连续性见 `docs/update-continuity.md`。
- 品牌/外观：`settings.brand.*`（logo、背景图/模糊、回答字体族/字号/字重/颜色/范围、主题明暗/跟随、名称、scope global/local/remote）、`DSHFonts`、`ThemeReveal`、`settings.language.*`、`dsh.mobile.brand.v1`、`dsh.mobile.fontScale.v1`、`dsh.mobile.language.v1`、`dsh.theme`。
- 清理/存储/隐私：`settings.cleanup.*`（catalogs/conversations/deliverables/images/lists/menus/models、inbox、webview、临时）、`settings.privacy.*`（数据流/本地存储/接收方/删除/链接/统计/反馈/权限）、`trust.storage.row.*`。
- 通知/权限/保活：`settings.alert.*`、`settings.notification.*`、`settings.permissions.*`、`KeepAlive` 状态文案（`keepalive_*`、`live_*`、`island_status_*`）、`StatusWidgetProvider`、`dsh.mobile.liveActivity.v1`、`dsh.ui.task-notification-preferences.v1`。
- 反馈/日志/统计/书签/公告：`feedback.*`、`logExport.*`（会话日志导出 Markdown/Log、同步二维码 `dshsync://`）、`stats.*`（用量/缓存/模型/热力）、`bookmarks.*`、`misc.announcements.*`、`dsh.announcements.store.v2`、`dsh.mobile.feedback.v1`、`dsh.mobile.bookmarks.v1`。

### 2.15 账号、订阅/试用、赞助（APK 有、README 未列）
- 屏幕：`PaywallScreen`（`JS:1337516`）、`TelegramSignInModal`、`SettingsScreen` 订阅/赞助小节。
- 原生：`DSHGoogleAuth`、`DSHTelegramLogin`；`PaywallScreen` 含 Creem/Google/Telegram/USDT 支付路径（i18n `account.*`、`paywall.*`、`settings.subscription.*`、`settings.sponsor.*`）。
- 本地状态：`dsh.mobile.entitlement.v1`、`dsh.mobile.trial.v1`、`dsh.mobile.trialNoticeShown.v1`、`dsh.mobile.creem.entitlement`、`dsh.mobile.usdt.entitlement`、`dsh.mobile.tg.device`；Keychain 另有 `com.dsh.mobile.trial`、`com.dsh.mobile.sync.sgk`。
- 说明：无 `/api/mobile/v1` 端点；后端为外部账号/支付服务（App 内硬编码域名 `app.wnluo.com`/`ai-hub.wnluo.com`，具体支付 API 路径未在本次 grep 命中，需运行时抓包；`docs/mobile-api-contract.md` 不覆盖）。是否纳入 parity 需产品确认。

### 2.16 本机 Agent（手机端本地模型对话，APK 有、README 未列）
- 屏幕：`LocalAgentChatRoute`（`JS:1990874`）、`LocalAgentChatSettingsScreen`、本地 Agent 设置/学习/备份面板。
- 能力（i18n `localAgentChat.*`、`localAgentSetup.*`、`localAgentLearning.*`、`localAgentBackup.*`、`localAgentExperience.*`、`localAgentMessage.*`、`settings.localAgent.*`）：本机渠道/模型/API Key（仅存手机）、对话/工作模式、分支、工具、搜索、附件图片/文件、常用/收藏模型、上下文裁剪、自动选择模型、供应商预设（JS 中 19 家：DeepSeek、ModelGo、InfiStar、Qwen、GLM、Kimi、Doubao/火山方舟、Baidu Qianfan 等，含 OpenAI/Anthropic/Responses 端点）、Web 搜索、学习/画像、历史导入导出与清理。
- 存储：OP-SQLite `dsh-agent.sqlite`（`messages`、`chat_state`、`attachments` 表，`CREATE TABLE IF NOT EXISTS` grep 自 JS），另有 `dsh-local-agent-*` 键；无 `/api/mobile/v1` 端点，模型请求直连所配渠道。

---

## 3. 第三方依赖（Java 包 / 原生库 / JS 字符串证据）

| 依赖 | 证据 | 必要性 / 替换建议 |
| --- | --- | --- |
| React Native 新架构 + Hermes | `MainApplication`、`libhermesvm.so`、`assets/index.android.bundle` | 必要；现有 `apps/mobile/` 骨架即 RN 0.89.1+TS |
| `react-native-reanimated` + `react-native-worklets` | `com/swmansion/reanimated`、`libreanimated.so`、`libworklets.so` | 必要（交互/键盘/抽屉动画）；不可简单替换 |
| `react-native-gesture-handler` | `com/swmansion/gesturehandler`、`libgesturehandler.so`、codegen | 必要（抽屉/手势/滚动） |
| `react-native-screens` | JS `RNScreensTurboModule`（原生类可能被 R8 混淆） | 可替换（自建层栈/导航）；现有骨架可加 @react-navigation |
| `react-native-safe-area-context` | `com/th3rdwave/safeareacontext`、codegen、`RNSafeArea*` | 必要 |
| `react-native-svg` | `com/horcrux/svg`、codegen rnsvg、`RNSVG*` | 必要（图标/图形/图表/二维码） |
| `react-native-webview` | `com/reactnativecommunity/webview`、`RNCWebView*` | 必要（扩展/浏览器/预览/Office） |
| `@react-native-async-storage/async-storage` | `org/asyncstorage` 模块、JS `RNAsyncStorage` | 必要（非敏感缓存/偏好） |
| `react-native-keychain` | `com/oblador/keychain`、`RNKeychainManager` | 必要（设备密钥/凭据/trial） |
| `@op-engineering/op-sqlite` | `com/op/sqlite`、`libop-sqlite.so`、`OPSQLite` | 必要（本机 Agent SQLite；可换其他 SQLite） |
| `react-native-blob-util` | `com/ReactNativeBlobUtil`、JS `ReactNativeBlobUtil` | 可替换（自研下载/上传模块已覆盖大部分）；预览/文件读写辅助 |
| `@react-native-community/netinfo` | `com/reactnativecommunity/netinfo`、`RNCNetInfo` | 可替换（自建 NetworkCallback）；建议保留 |
| `react-native-permissions` | `com/zoontek/rnpermissions` | 可替换（自写权限请求）；建议保留 |
| `react-native-image-picker` | `com/imagepicker`、`ImagePickerProvider` | 可替换（原生 FilePicker/相机）；建议保留 |
| `react-native-vision-camera` + Barcode Scanner | `com/margelo/nitro/camera`、`libVisionCamera*.so`、ML Kit barcode | 必要（扫码/拍照）；替换需相机+ML Kit 接入 |
| `react-native-nitro-modules` + `react-native-nitro-image` | `com/margelo/nitro`、`libNitro*.so` | 视相机实现而定；可替换 |
| `react-native-view-shot` | `fr/greweb/reactnativeviewshot`、`RNViewShot` | 可替换（截图/分享图） |
| `@react-native-google-signin/google-signin` | `com/reactnativegooglesignin` | 仅账号/订阅需要；可换原生 Google Sign-In |
| `react-native-enriched-markdown` + `RaTeX` | `com/swmansion/enriched/markdown`、`io/ratex`、`libreact_codegen_EnrichedMarkdownTextSpec.so`、`libratex_ffi.so`、assets KaTeX 字体 | 必要（聊天 Markdown/代码/公式/表格）；可替换为 WebView/自研渲染但成本高 |
| `sherpa-onnx` + `onnxruntime` | `com/k2fsa/sherpa`、`libsherpa-onnx-*.so`、`libonnxruntime.so` | 仅端侧语音需要；可先做云端 STT 后补 |
| `org.telegram.login`（Telegram Login SDK） | `org/telegram/login` | 账号功能需要；可替换为浏览器 OAuth |
| `@react-native-clipboard/clipboard` | JS `react-native-clipboard` | 可替换/按需 |
| `react-native-drawer-layout` | JS 字符串 | 可替换（自绘抽屉） |
| 内嵌 Web 技术栈：`marked`、`KaTeX`、`echarts`、`mermaid`、`three`、`JSZip`、`xlsx`/`SheetJS`、`pdfjs`、`docx-preview`、`pptx`、`@opentiny/vue` | JS 字符串及 `assets/fonts/KaTeX_*` | 用于扩展页、Office/PDF 预览、GenUI/图表、Markdown 渲染；可替换方案但要覆盖 Office/PDF/Mermaid/图表能力 |

- 说明：`react-native-screens`/`react-native-edge-to-edge` 等原生类名在 dex 中可能被 R8 混淆（JS 仍有 `RNScreensTurboModule`、`RNEdgeToEdge`），只按 JS/库证据列；`@opentiny/vue` 出现在 bundle 中，是扩展/嵌入式页面/预览的依赖，不是 App 导航框架。
- 现有 `apps/mobile/` 骨架使用 `@noble/ciphers`、`@noble/hashes`（JS 加密）、`@react-navigation/*`、`react-native-keychain`、`async-storage`、`safe-area-context`、`screens`、`get-random-values`；与 APK 原实现可并存/替换。

---

## 4. 外部原生库（`APK/apktool/lib/arm64-v8a/`，34 个）

| 文件 | 用途猜测 |
| --- | --- |
| `libreactnative.so`、`libhermesvm.so`、`libhermestooling.so`、`libjsi.so`、`libfbjni.so`、`libappmodules.so`、`libc++_shared.so` | RN 核心、Hermes 运行时/工具、JSI/FBJNI、应用模块 JNI、C++ 运行库 |
| `libreact_codegen_{rngesturehandler_codegen,rnsvg,safeareacontext,EnrichedMarkdownTextSpec}.so` | 对应 TurboModule/Fabric codegen（手势/SVG/安全区/Markdown） |
| `libreanimated.so`、`libworklets.so` | Reanimated/Worklets 动画引擎 |
| `libgesturehandler.so` | Gesture Handler 原生 |
| `libop-sqlite.so`、`libsqliteJni.so`、`libdatastore_shared_counter.so` | SQLite（OP-SQLite/其他 JNI，用于本机 Agent/缓存）；AndroidX DataStore 计数 |
| `libimagepipeline.so`、`libnative-filters.so`、`libnative-imagetranscoder.so`、`libimage_processing_util_jni.so`、`libgifimage.so` | Fresco 图片管线/滤镜/转码/GIF（RN 图片与动画库） |
| `libNitroModules.so`、`libNitroImage.so` | Nitro 模块系统与图片模块 |
| `libVisionCamera.so`、`libVisionCameraBarcodeScanner.so`、`libbarhopper_v3.so`、`libsurface_util_jni.so` | Vision Camera、码扫描 JNI、ML Kit Barhopper 条码引擎（assets 中另有 `mlkit_barcode_models/*.tflite`）；`SurfaceUtil_nativeGetSurfaceInfo` 属 `androidx.camera.core` |
| `libsherpa-onnx-c-api.so`、`libsherpa-onnx-cxx-api.so`、`libsherpa-onnx-jni.so`、`libonnxruntime.so` | 端侧语音识别/合成/VAD/声纹（sherpa-onnx + ONNX Runtime） |
| `libratex_ffi.so` | RaTeX 数学公式排版原生；配合 EnrichedMarkdown 公式渲染 |
| `libgojni.so` | Go 编译的 tailcat/P2P 隧道原生库（`dev.dshmobile.tailcat.Dshmobile`、`proxydshmobile__*`） |

---

## 5. 协议 / 加密常量与存储键（grep 证据 + 宿主契约交叉验证）

### 5.1 配对与 E2EE 协议 v2
- 配对二维码：`dshpair://v1?data=<encodeURIComponent(JSON)>`（`JS:534693`）；JSON 顶层 `type:'dsh-pair'`（`JS:534390`）、`version:1`、`proto:2`，含 `ticket`、`instanceId`、`relayUrl`/`relayUrls`、`lanUrls`、`directUrl`、`tcpUrl`、`ipv6Candidates`（宿主 `lib/relay/pairing-payload.cjs`；App `parsePairingInvite` `JS:534033`）。
- 配对密钥：`pairKey = HKDF-SHA256(ikm=ticket(32B), salt=instanceId UTF-8, info='dsh-pair-v2', len=32)`（`JS:387207` 附近；`docs/mobile-api-contract.md` §1.3）。
- 配对 AEAD：AES-256-GCM，nonce 12B 随机，tag 16B；AAD `pair|v2|<instanceId>`（`JS:387267` `pairAad`）；线上 `sealed = base64(nonce||ciphertext||tag)`，请求/回包同形。
- 会话密钥：`deviceKey`（32B）经 HKDF-SHA256（salt 空）派生 `dsh-v2|up`、`dsh-v2|down`、`dsh-v2|sig`（`JS:386870` `deriveSessionKeys`；Java `DeviceEnvelope.derive`）。
- 请求 AAD：上行 `v2|up|<METHOD>|<path>`（`JS:387277` `upAad`）；下行 `v2|down|<METHOD>|<path>|<ts>|<nonce>`（`JS:387289` `downAad`）；SSE `v2|down|sse|<...>`（`JS:387306` `sseAad`）；私密参数 `v2|params|<ts>|<nonce>`（`JS:387362` `paramsAad`）；文件分片 `v2|up|<METHOD>|<signedPath>|<arg3>|<arg4>`（`DeviceEnvelope.binChunkAad`）。
- 签名规范串：`v2\nMETHOD\nPATH\nQUERY\nTS\nNONCE\nHEX(sha256(ciphertextBody))`（小写 hex）；HMAC-SHA256(base64url) 放 `X-Dsh-Sig`；固定自检向量见 `DeviceEnvelope.java`（`VECTOR_*` 字段）与 `test/e2ee-vectors.json`。
- 请求头：`X-Dsh-Proto: 2`、`X-Dsh-Key-Id`、`X-Dsh-Ts`、`X-Dsh-Nonce`、`X-Dsh-Sig`、`X-Dsh-Params`（加密 query `path/query/refs`）、`X-Dsh-Accept-Enc: g`（`JS:508302`）、`X-Dsh-Device-Credential`、`X-Dsh-Instance`、`X-Dsh-Device`、`X-Dsh-Mirror-Env: 1`；App JS 还实际出现 `X-Dsh-Device-Model/Platform/Os-Version/App-Version/Build-Number/Channel/Package-Id/Request-Id`（grep 结果）；`X-Dsh-Device-Name` 仅在契约 §2.2 列出，App 侧未 grep 到，按可选处理。
- 信封形状：请求 `{v:2,c}`；响应 `{v:2,n,c,z?}`；压缩阈值/常量 `PLAIN_GZIP_MIN_BYTES=1024`、`PLAIN_Z_GZIP='g'`；错误明文（`401/403/503`、`e2ee-required`、`e2ee-replay`、`device-revoked`、`device-expired`）；时钟 ±5 分钟；非 GET 重放表。
- 原生 cipher 常量：AES/GCM/NoPadding、key 32B、nonce 12B、tag 128 bit、`MAX_CHUNK_BYTES=64MiB`、`CIPHER_NATIVE_MIN_BYTES=32768`（`JS` + `CipherModule`）；流缓冲上限 `MAX_BUFFERED_BYTES=2MiB` / `PLAINTEXT_MAX_BUFFERED_BYTES=8MiB`（`StreamModule`）。
- 同步/导出二维码：`dshsync://v1?i=<n>&n=<n>&d=<base64url>`（`JS:820218` 附近，正则 `^dshsync://v1\?i=(\d+)&n=(\d+)&d=([A-Za-z0-9_-]*)$`），`SYNC_FRAME_CHUNK_CHARS=400`、`SYNC_PAYLOAD_VERSION=1`、`dsh-sync-v1`；会话日志导出 `dsh-session-log`、MIME `application/x-dsh-e2ee-chunks`（`JS` grep）。
- 镜像/离线历史：`X-Dsh-Mirror-Env: 1`；历史 blob AAD `dsh-history-v1|<scope>|<key>`，信封 `{v:1,z:0,n,c}`，`/history-key` 下发实例历史密钥 HK，`/blob` 为镜像 blob 路径；列表快照 TTL 15s（宿主 `lib/mirror/history-blob.cjs`、`lib/mirror-snapshot.cjs`）。App 侧 `dsh.mobile.session.v2` 等键与服务端 `/history-key` 对应需在 M1 验证。
- 流式/事件：心跳周期 15s（`session/heartbeat`、`device/heartbeat`），重连 `Last-Event-ID: <sessionId>:<seq>`（或 `lastSeq`）；设备事件帧 `device/list-changed`、`device/workspaces-changed`、`device/session-activity`、`device/session-state`、`device/catalog-changed`、`device/profile-changed`、`device/route-state`、`device/heartbeat`、`device/event`、`session/body`（`lib/mobile/events.js`）；会话帧见 §2.5。宿主注释约定 App 侧路径命名：`apps/mobile/src/services/viewmodels/stream-liveness.ts`、`signal-liveness.ts`、`history-blob.ts`、`e2ee.ts`、`authHeaders.ts`、`services/pairApi.ts`。

### 5.2 存储键
- Keychain（`react-native-keychain`）主服务 `com.dsh.mobile.session`（`JS:633696` 附近常量）；按设备：`com.dsh.mobile.session.<encodeURIComponent(deviceId) 中 % 替换为 _>`（`deviceKeychainService`）；用户名 `device`，JSON 存设备记录，`ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY`；另有 `com.dsh.mobile.trial`、`com.dsh.mobile.sync.sgk`。
- AsyncStorage 主键（`JS:633696` 附近及 grep）：`dsh.mobile.session.v2`、`dsh.mobile.device-id.v1`、`dsh.mobile.active-device.v1`、`dsh.mobile.device-index.v2`、`dsh.mobile.aggregate-invalid-ids.v1`、`dsh.mobile.onboarded.v1`、`dsh.mobile.swipe-hint.v1`、`mobile:devices:fallback:v1`、`mobile:keychain:unavailable:v1`、`mobile:devices:tombstone:v1`、`mobile:devices:enabled:v1`。
- 其余业务键（grep）：`dsh.mobile.brand.v1`、`dsh.mobile.entitlement.v1`、`dsh.mobile.trial.v1`、`dsh.mobile.trialNoticeShown.v1`、`dsh.mobile.liveActivity.v1`、`dsh.mobile.language.v1`、`dsh.mobile.fontScale.v1`、`dsh.mobile.session-drafts.v1`、`dsh.mobile.session-tags.v1`、`dsh.mobile.session-lineage.v1`、`dsh.mobile.reading-pos.v1`、`dsh.mobile.workspace.view.v1`、`dsh.mobile.drawer.localOrder.v1`、`dsh.mobile.bookmarks.v1`、`dsh.mobile.feedback.v1`、`dsh.mobile.updateServer.v1`、`dsh.mobile.updateFullRoute.v1`、`dsh.mobile.appStoreVersion.v1`、`dsh.mobile.install-report.v1`、`dsh.mobile.preview.viewport.v1`、`dsh.mobile.downloadLines.v1`、`dsh.mobile.genui.fields.v1.*`、`dsh.outbox.v1`、`dsh.outbox.seq.v1`、`dsh.upload-queue.v1`、`dsh.upload-resume.v1`、`dsh.voice-notes.index.v1`、`dsh.browser.history|bookmarks|downloads|session.v1`、`dsh.drawer.pinnedSessions.v1`、`dsh.drawer.pinnedWorkspaces`、`dsh.drawer.attentionCollapsed.v1`、`dsh.ui.*`（`agentDrawer`、`closeDrawerOnSession`、`drawerSwipeEnabled`、`enterToSend`、`haptic`、`lastChat`、`voiceInput.enabled`、`rawPhotoSend.*`、`screenAlwaysOn`、`dockRowsVisible`、`task-notification-preferences`、`dev-mode` 等）、`dsh.crashRecord.v1`、`dsh.network-history.v1`、`dsh.updates.history.v1`、`dsh.announcements.store.v2`。
- 缓存命名空间（grep）：`@dsh/session-cache/v1/`、`@dsh/conversation-cache/v1/`、`@dsh/command-catalog/v1/`、`@dsh/catalog-cache/v1`、`@dsh/model-cache/v1/`、`@dsh/model-meta/v1`、`@dsh/model-effort/v1`、`@dsh/model-visibility/v1`、`@dsh/app-model-default/v1/`、`@dsh/permission-preset/v1/`、`@dsh/session-read/v1`、`@dsh/share-inbox/v1`、`@dsh/share-target-pins/v1`、`@dsh/update-dismissed/v1`、`@dsh/allocmeter/v1`、`@dsh/debug-freeze/v1`、`@dsh/heapstats/v1`、`@dsh/git-ai-commit/v1`、`@dsh/git-ai-commit-catalog/v1`。
- 原生 SharedPreferences：`dsh_keepalive`（`dsh.keepalive.config.v1` 用 AndroidKeyStore AES-256-GCM 加密；`quota_stopped_at.v1` 等），`dsh_downloader`（`pending.v1`），`dsh_widget_status`，`dsh_entry_state`，`dsh_dev_metro`，`dsh-file-picker-*`、`dsh-image-save` 等（原生固定名，部分为目录/偏好名；`J/*` grep）。
- 本机 Agent SQLite：`dsh-agent.sqlite`；表 `messages`、`chat_state`、`attachments`（JS 内 `CREATE TABLE IF NOT EXISTS`）。
- 未完全确认：`mobile:devices:*` 是 Keychain 不可用时的降级存储还是并行标记；各 AsyncStorage 键的值结构未逐一反编译；`dsh.mobile.session.v2` 与 Keychain 主记录的分工需运行时验证。所有键以 grep 为准，勿凭空扩展。

---

## 6. 里程碑计划（clean-room parity）

> 原则：先协议后 UI；先只读后写入；每个里程碑以 `README.md` + `docs/mobile-api-contract.md` + `test/e2ee-vectors.json` + 宿主 `test/` 为验收基准；现有 `apps/mobile/` 骨架（RN 0.89.1 + TS）作为 M0 起点。

- **M0 可构建外壳**
  - 目标：可安装/启动的 RN+TS 工程；主题/品牌/i18n（至少 zh-Hans + en）、安全区、启动屏、抽屉/层栈基础、设置页骨架、本地偏好与 Keychain 抽象层、Logger。
  - 验收：Android debug 构建成功；底部/侧边导航可切换空页面；`npm test` 通过；不引入无关功能。
  - 证据/依赖：`apps/mobile/`、`OnboardingScreen/SettingsScreen/SessionListScreen` 组件模型、`StartupModule/ThemeRevealModule`、`settings.*` 键；先搭 `apps/mobile/src` 分层（可沿用宿主注释中的 `api/`、`services/`、`services/viewmodels/`、`components/` 命名）。

- **M1 配对 + E2EE + 连接**
  - 目标：二维码/相册扫码解析 `dshpair://`；生成设备密钥 `deviceKey`/`keyId`（43 字符 base64url / 16 hex）；HKDF+AES-GCM+HMAC 全套；请求/响应信封与 `X-Dsh-*` 头；私密 query 参数加密；设备凭据存 Keychain；`/pair` 配对、`/status` `/health`；多线路候选探测（relay/lan/ipv6/tcp/tunnel/p2p/mqtt）与自动选路；设备凭据吊销/换机同步；`dshsync://` 导出可后置到 M4。
  - 验收：`test/e2ee-vectors.json` 全绿（AES-GCM、HKDF、canonical、sig）；真机扫码配对成功；断线重连；错误码 401/`e2ee-required`/`device-revoked` 正确处理。参考 `DeviceEnvelope.java`、`JS:386870-387362`、`docs/mobile-api-contract.md`。
  - 风险：Base64/Base64url/hex 混用、AAD 拼接顺序、时钟偏差与重放、Keychain 持久化。

- **M2 会话 / 工作区 / 聊天流式**
  - 目标：会话列表、工作区 CRUD/置顶/归档/排序、搜索/分支、未读/阅读位置、抽屉多设备分组；`/session/stream` SSE（心跳 15s、重连回放、`session/resync-required`、去重）、`/events/stream` 设备事件、`/session/send` 发送与 outbox、`/session/stop`、queue/steer、`/session/messages|step` 分页、模型选择、命令目录、`/session/read|rename|fork`。
  - 验收：手机可见逐 token 流式回复与工具块；杀掉再开恢复；服务端 `stream.js` 的帧类型全部有处理；发送队列离线重试；列表/工作区跨设备刷新；approval/question 帧先只显示（M3 应答）。
  - 风险：native 流式解封 vs JS 处理的一致性、SSE 背压/合帧、增量合并（200ms/1KB）与 UI 刷新节奏、`Last-Event-ID` 语义。

- **M3 审批 / 提问 / 文件**
  - 目标：`/approval/respond`、`/question/respond`、`/action-card/act` 与通知动作；附件选择/相机/相册/语音消息、图片压缩、分片加密上传/续传、下载/解密/保存；`/file/read|stat|create|delete|rename`、文件查看器/Office/PDF/图片/表格；`/inbox/*` 分享接收与自动清理；`/session/artifacts` 产物；日志导出/会话打包（可部分后置）。
  - 验收：审批/选择题在锁屏通知与聊天内都可回答且不重复；文件上传 100MB 以上断点续传；下载校验；分享进 App 后可发到会话；产物筛选/打包；错误码处理。
  - 风险：文件分片 AAD（`binChunkAad`）与 `UploadJob` 窗口、加密文件流式读写、系统 FileProvider/权限、断点元数据一致性（`UploadResume`）。

- **M4 扩展 / Git / 模型 / 自动化 / 其他**
  - 目标（按依赖顺序）：(a) Git/forge/worktree/PR 全部只读与写入；(b) 模型/渠道/宿主设置/Agent 预设/device-profile/learning-switches；(c) 插件市场/自更新/skills/扩展目录/扩展 WebView 桥（`window.ReactNativeWebView`、`__DSH_EXTENSION__`、能力白名单、`extension/*` 路由、开发模式）；(d) 日程/子代理/目标/jobs；(e) 浏览器/预览/`host-web`/远程电脑；(f) 本机 Agent（OP-SQLite、19 供应商预设、聊天/备份/学习）与账号/订阅/赞助（若产品确认纳入）。
  - 验收：逐域对照 `lib/routes/mobile-api.js` 路由与 i18n 键；扩展样例（`docs/extension-sample/`）可安装、运行、调 `chat.draft`/`file.pick`/`storage`；Git 状态/diff/提交/推送；插件安装/更新/卸载；本机 Agent 直连模型。
  - 风险：扩展沙箱/来源隔离与能力表；插件更新/自更新与 15s 镜像快照；本机 Agent 与主会话状态隔离；账号支付属于外部服务，需单独抓包/协议确认。

- **M5 语音 / 原生体验**
  - 目标：语音输入（流式 WS/整段、16k PCM）、端侧 STT/VAD/标点/声纹模型下载与管理、TTS 朗读、语音消息、媒体播放/通知；保活前台服务、通知渠道/动作、Live/小组件/锁屏状态；后台上传/下载；触感/方向/键盘/滚动/折叠屏适配；更新（OTA/整包/Ed25519 校验/安装）与诊断（FrameTrace、日志导出）。
  - 验收：Android 通知审批/回复可用；后台杀进程后任务监控仍工作（厂商限制下按 `RES` 提示）；语音端到端与 `docs/voice-live-check.md` 对齐；更新包签名校验失败即丢弃；滚动/键盘/折叠屏无明显跳动。
  - 风险：Android 后台限制、免录音权限、模型体积/内存、TTS 服务前台生命周期、厂商 ROM 兼容（`keepalive_stopped_*` 文案）。

---

## 7. 未决点 / 证据缺口

1. **README 与 APK 范围差**：`localAgent*`、`account/paywall/trial`、`browser.*`、扩展市场、语音、书签/统计/反馈/公告在 APK 的 i18n 与原生模块里有，但根 `README.md` 只写了“核心生产力/连接/远程电脑/更新”。若“功能对等”以 APK 为准，建议将 §2.15–2.16 与 §2.12–2.13 纳入；若以 README 最低集为准，可把账号/本机 Agent/浏览器后置。
2. **路由核验**：App 的 PATH 常量还含 `/credentials`、`/credentials/set`、`/credentials/unset`（当前 `lib/routes/mobile-api.js` 未见常规路由）；`/blob` 是镜像 blob 路径；`/preview`、`/voice/stream`、`/mux`、`/remote-computers/tunnel` 是 WebSocket 升级路由。契约 §4 还列出 `/supervisor/*`、`/phone/*`、`/pet/*`、`/push-token` 等，App PATH 未全部包含，需以宿主版本为准。
3. **协议细节**：`docs/mobile-api-contract.md` §5 明确“待补”：各业务端点字段、SSE/二进制帧 AAD、压缩协商、列表外层元数据形状；实现 M1–M3 时必须以 `lib/mobile/stream.js`、`lib/shared/*` 与 `test/e2ee-vectors.json` 为准。
4. **存储键**：`dsh.*` 键来自 decompiled JS 字符串 grep；部分键（`mobile:devices:*`、`@dsh/*` 缓存）的具体 value schema 与写入时机未逐一验证；Keychain 服务精确拼装（`com.dsh.mobile.session.<encoded>`）以 `deviceKeychainService` 伪码为准，需真机确认。
5. **密码学实现**：JS 侧有 `@noble` 类实现痕迹（`hkdf`、`hmac`、`sha256`）与原生 `DSHCipher`；原生路径用于大文件/流式，JS 路径用于信封；clean-room 可先统一 JS（或先原生），但必须共享测试向量；`CIPHER_NATIVE_MIN_BYTES=32768` 仅性能阈值，不改变协议。
6. **原生/第三方版本**：APK 的 RN 版本未由 `dsh-build.json` 直接给出；现有 `apps/mobile/package.json` 为 RN 0.89.1。`react-native-screens`、`edge-to-edge` 等原生类在 dex 中可能被 R8 混淆（`defpackage`），依赖列表按 JS 引用 + 原生库/包目录综合判断。
7. **账号/支付/本机 Agent 后端**：外部 URL 只 grep 到 `app.wnluo.com`、`api.deepseek.com`、各供应商 baseUrl 与 `/api/sdk/*` 片段；支付/登录/订阅 API 具体协议未在宿主文档中出现，需另行运行时分析或产品决策。
8. **只读输入，未改动**：本次仅写入本文件；所有类/键/端点的最终确认以对应源文件与运行时测试为准。
