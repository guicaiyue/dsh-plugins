# AI-HUB Mobile App（React Native + TypeScript 开发源码）

这是 AI-HUB Android/iOS 客户端的**开发源码工程**：React Native 0.89 项目、TypeScript 源码、
workspace 依赖声明、Android Gradle 与 iOS Xcode 工程，可直接改代码、升级依赖与重构目录。

> 原版 v0.5.178 的 App 源码没有公开发布；本工程按「功能对齐、内部实现可以不同」的方式从零重建。
> 当前 App 只走 **Tailscale 信任入口明文直连**（宿主 `x-dsh-via: tailscale` + 进程内 token），
> API 以 `lib/routes/mobile-api.js` 与 [docs/mobile-api-contract.md](../../packages/dsh-mobile-plugin/docs/mobile-api-contract.md) 为准；
> 行为参考见 `reverse/ai-hub-android-cn-v0.5.178/analysis/feature-inventory.md`。

> **2026-12-20 功能补齐状态（Wave 1/2 已完成）**：App 范围保持 2026-12-19 收敛口径（Tailscale 远程 DSH 客户端）；
> T1–T10 已补齐 Host API、主题/i18n/权限/设置壳、Android/iOS 原生基础、文件/产物下载分享与查看、分享接收/流式上传、
> Android 内置浏览器与回环桥、目标/计划/任务过程/团队、设置/密钥/反馈/公告/通知/OTA、连接候选/时钟/重试。
> parity 全量 76 条 = **57 已实现 / 3 部分 / 16 未实现**；保留范围 60 条 = **57 / 3 / 0**。
> 权威范围与剩余项见 [docs/app-scope.md](../../packages/dsh-mobile-plugin/docs/app-scope.md)，完成情况见
> [docs/feature-completion-plan.md](../../packages/dsh-mobile-plugin/docs/feature-completion-plan.md) 第 5 节。

> **2026-12-21 本机引擎（x86_64 dev 已跑通）**：Connect 页新增「本机运行」，Android 侧
> `DshRuntime` 在 app 私有目录解包 rootfs 并用 bionic PRoot 起 `dsh web`，`LocalWebScreen`
> 用 WebView 加载 `127.0.0.1` 回环地址；remote 流程保持不变。x86_64 模拟器与 K30 Pro
> arm64 真机已通过 local DSH 验收；当前 release APK 仍未内嵌 runtime（remote-only），
> 细节见 [移动方案 §14](../../docs/mobile/local-dsh-plan.md)
> 与 [runtime README](runtime/README.md)。

## 当前状态

### 连接、引导与外壳

- **Tailscale 直连**：`ConnectScreen` 填写宿主 `100.x` 入口地址，`MobileClient` 使用 `authMode: 'tailscale'` 明文直连；
  设置页展示宿主连接/Tailscale 身份，支持断开与重新连接。旧配对、扫码、E2EE 与多宿主代码已删除，宿主旧 `/pair` / E2EE 路由也已删除。
- **候选、时钟与重试**：从 `/status` 读取 `tailscaleUrls` 与 `serverTime`，维护备用地址并支持手动添加/删除；
  主地址失败自动切备用并回写；时钟偏移校准不受设备墙钟跳变影响；GET、range 下载、上传分片与带幂等键请求使用统一退避重试，
  写操作不盲目重试，`session/send` 复用 `clientMessageId`。
- **启动与引导**：冷启动 SplashOverlay 品牌动画；首次启动 3 页引导（欢迎 / 连接 Tailscale 宿主 / 会话与交付），
  `dsh.onboarding.v1` 标记；设置页「重新查看引导」走 `OnboardingReplay`，不重复首次启动标记。
- **主题与语言**：`ThemeProvider`/`useTheme`/`useThemedStyles` 支持浅色、深色、跟随系统与持久化；
  `I18nProvider`/`useI18n` 支持 zh-CN/en 与 `Accept-Language`（普通请求、上传分片与 SSE）。
- **权限服务**：通知、存储（Android API<=28 请求，29+ 走 MediaStore 不请求）、安装未知应用、电池优化；
  拒绝有引导、无原生桥时明确降级，不伪造授权状态。

### 会话、工作区与聊天

- **会话列表**：活跃/已归档、设备事件流实时刷新（断线退避重连 + 兜底轮询）、下拉刷新、`rev` 条件刷新、
  已归档分页、运行中/待处理/失败/已完成/置顶/定时/子代理标记、未读圆点与阅读位置。
- **会话管理**：重命名、置顶/取消置顶、归档/取消归档、分支、移动到工作区、清理已归档、正文检索、已读水位、
  本地书签与标签、筛选/排序、新建会话与工作区选择。
- **工作区**：工作区列表/创建/重命名/删除、目录浏览器（根/子目录/隐藏文件/新建文件夹）、会话移动。
- **聊天**：历史分页、发送、SSE 流式回复（断线重连与 `lastSeq` 续传）、停止、工具调用/过程步骤、step 与轮次详情、
  审批/提问卡、交互动作卡、模型与推理强度、模型附加选项、斜杠命令、排队消息插话/编辑/移除、图片发送与附件查看、
  本地图片内联渲染、运行时间线、回答来源、本轮变更、停止后本轮交代、过程播报、轮次导航、保存为文件、
  消息气泡操作（复制/引用/重发/按水位分支）、草稿按会话持久化、提示词模板、长文本全屏编辑、@ 引用补全与文本分享。
- **离线 Outbox**：本地持久化、网络错误/5xx/408/429 退避重试、失败气泡、重发前 `session/delivery` 回查去重。
- **目标与计划**：目标条读取 `/session/stats` 投影，支持创建（无 ref，可选 `maxGoalRounds`）、编辑、暂停、继续、完成、清除（带 CAS）；
  计划模式开关调用 `/session/plan-mode` 展示 `active`/`pending`；目标历史页分页读取 `/session/goal/history`（含 clear 记录）。
- **后台任务**：活动条与 `JobsScreen` 通过 `session/jobs` 展示任务列表/详情/取消；`JobFollowModal` 订阅 `/jobs/follow` SSE，
  按帧累积输出、处理 lossy 缺口、从 `next` 续传、终态关闭与取消。**`/jobs/start` 恒 501**（设计上不开放），App 显示禁用提示。
- **团队与子代理**：团队面板组合 `/session/stats` 的 `agentTeam` 投影 + `/subagents` + `/session/team-mode`（成员/任务/空态/插件未加载）；
  子代理目录、续话与打断；定时任务目录、CRUD、暂停/恢复/立即执行、运行记录。
- **会话信息与统计**：会话统计/上下文构成、团队开关、导出会话日志 zip；使用统计六档范围、Token 构成、活动图与热力图；
  Agent 预设；本机画像与学习开关；模型渠道与模型能力；连接诊断。

### 文件、产物、上传与浏览器

- **文件浏览器**：`/directory/listing` 面包屑/隐藏文件/上一级/刷新/筛选/排序，新建、重命名（409 覆盖开关）、删除、项目写入暂停、
  最近照片本地预览、预览查找/换行/引用到聊天/复制路径/分享文本。
- **文件与产物查看**：流式 range 下载（进度/取消/错误分类）、保存到系统下载目录（Android 下载完成通知）、
  文件级系统分享（Android FileProvider；iOS Share 降级）、用其他应用打开、按轮次分目录打包 zip。
  `FileViewerScreen` 内置 `react-native-pdf` 全屏 PDF、`react-native-video` 音视频播放、CSV/TSV 只读表格与文本/图片预览；
  **Office/表格（doc/docx/xls/xlsx/ppt/pptx/odt/ods/odp/rtf）不做内置 Office 渲染，采用系统查看器打开兜底**（无查看器时给出错误提示）。
- **上传**：系统分享接收（SEND/SEND_MULTIPLE；iOS open-in 队列）入队并跳转上传；流式读盘与增量 SHA-256；
  分片长度自适应、断点续传、自定义落点目录与 v3 二进制分片（`X-Dsh-Wire: bin`）；Android 上传期间前台保活与进度/完成/失败通知，
  iOS/非 Android 明确降级为前台提示；收件箱状态/自动清理/清理与产物归档。
- **内置浏览器**：Android `BrowserScreen` + 原生回环桥（127.0.0.1 临时端口，WS 到 `/api/mobile/v1/preview`），
  `host-web` 一次性登录、`mode=webapp/preview`、地址栏/刷新/返回/标题/错误页、token 过期重取、并发/取消、
  Markdown localhost/私网链接拦截、HTTPS 自签不静默忽略 SSL 错误。
  **iOS 明确降级**：无本地回环桥，`browserNative.available=false`，`startBridge` 抛 `E_UNSUPPORTED`，界面显示平台限制、不请求宿主。

### 设置、系统与原生能力

- **设置子页**：外观/主题、语言、通知偏好、保活与小组件、隐私/权限/本地数据清理、反馈提交与线程历史、公告列表、检查更新/OTA、
  重新查看引导、宿主设置、模型能力、渠道、连接诊断、收件箱、工作区、定时任务、统计、Agent 预设、关于。
- **宿主设置密钥槽**：`HostSecretPanel` 支持单/多 `credentialRef` 的 describe/set/unset，密码输入不回显、不写日志，
  展示 `configured`/`source`/`writable`；`env`/`project-env`/`user-env` 来源拒绝覆盖并提示。
- **本地数据**：草稿、提示词模板、书签/标签、Outbox、上传续传记录统计与清理；反馈线程 key 本地保存。
- **通知、保活、小组件与 OTA（Android 原生）**：通知渠道/权限/发送/点击回调；`dataSync` 前台保活服务（默认关、常驻通知）；
  AppWidgetProvider 桌面小组件（连接/会话摘要、离线占位）；APK OTA 下载、流式 SHA-256、包信息/证书校验与系统安装；
  设置页提供通知偏好、保活开关、小组件配置与检查更新。iOS 仅 `DshSystemModule.m` 源码级最小实现/降级，未构建，
  保活/小组件/OTA 不支持。
- **本地联调 Mock 宿主**：`packages/test-fixtures/mock-host.cjs` 只服务 Tailscale 明文直连，已删除旧配对/E2EE 分支。

### 已知边界与剩余项

- **`jobs/start`**：保持 501（`jobs-start-unsupported`），不开放任意命令启动；只提供 `/jobs/follow` 与取消，parity `jobs` 保持 partial。
- **iOS 未构建**：本轮只做源码级修改与降级，未在 macOS/Xcode 构建；内置浏览器、保活、小组件、OTA 均不支持。
- **远程电脑**：桌面端到桌面端 Host-only（[docs/remote-computer.md](../../packages/dsh-mobile-plugin/docs/remote-computer.md)），手机与移动 API 不参与，不计入 App 完成。
- **扩展窗口**：不恢复已砍的扩展桥/扩展窗口，仅通过内置浏览器打开宿主 web/预览页。
- **Office/表格**：采用系统查看器兜底，不是内置 Office 渲染。
- **真实设备验收**：dsh-dev 容器插件安装/guarded 路由与 AVD `story-34` debug APK 主要流程已完成；真实 tailnet、成功模型回复、真实 OEM 外部能力与同签名测试 APK 的 OTA 仍待补验。
- **Release 签名**：需要仓库外 `keystore.properties` 或 `DSH_RELEASE_*` 环境变量，缺失时 `assembleRelease` 明确失败，不回退 `debug.keystore`。
- **手机内置 Tailscale 客户端**未实现，当前使用系统 Tailscale 客户端。

### 已砍掉（不再实现）

配对/E2EE/多宿主；Git/Forge/Worktree；技能/插件市场/扩展/WebView 桥；语音；账号/订阅/赞助；
旧 P2P/MQTT/Tailcat/LAN 发现与网络调度原生模块。对应屏幕、API、类型、测试与 mock 路由已删除。

### 暂缓（不是永久砍掉）

手机端本机 Agent（本地模型、渠道、学习/备份）：用户明确手机也要用 DSH，但当前先不做；对应屏幕/API 尚未实现，属于后续独立项。

逐项对照、证据指针与仍存缺口见
[`docs/feature-parity/parity.md`](docs/feature-parity/parity.md)（机器可读声明在
[`docs/feature-parity/parity.json`](docs/feature-parity/parity.json)，功能基线副本在
[`docs/feature-parity/original-feature-inventory.md`](docs/feature-parity/original-feature-inventory.md)）。

## 目录结构

```
apps/mobile/
├── android/                  # Gradle 工程（applicationId com.dsh.mobile；debug.keystore 仅本地调试）
├── ios/                      # Xcode 工程 DshApp.xcodeproj（未在 Linux 上构建；DshSystemModule.m 最小实现/降级）
├── src/
│   ├── api/
│   │   ├── client.ts         # MobileClient：Tailscale 明文请求、候选回退、时钟校准、重试与各业务端点
│   │   ├── attachments.ts    # 图片附件按需下载与 LRU 缓存
│   │   ├── domains/          # 领域类型/辅助
│   │   └── sse.ts            # 基于 XMLHttpRequest 的 SSE 读取器
│   ├── components/           # UI 基础组件、Markdown（含本地/私网链拦截）、动作卡、附件/本地图片、启动动画
│   ├── core/                 # 纯逻辑：markdown/mention/modelOptions/fileView/fileDownload/fileShare/fileSave/
│   │                         #   streamFile/permissions/preview/previewClient/chunkSize/errors/bytes/photoPick/sseFrame
│   ├── i18n/                 # zh-CN/en 字典、I18nProvider、Accept-Language
│   ├── native/               # DshSystem 原生桥（通知/分享/接收分享/下载/保活/小组件/OTA/权限）、browser 回环桥、mock
│   ├── navigation/           # React Navigation 原生栈与路由类型（含 Wave 2 全部路由）
│   ├── screens/              # Connect/Sessions/Chat/Settings/Files/FileViewer/Artifacts/Browser/Goals/Jobs/Upload/
│   │                         #   Feedback/Announcements/Privacy/NotificationSettings/Update/OnboardingReplay 等
│   │   ├── chat/             # 聊天模型、样式与弹窗
│   │   ├── components/       # fileViewer/ upload/ goal/ team/ 等页面子组件
│   │   └── settings/         # 设置子页模型与控件（HostSecretPanel、otaModel、feedbackModel 等）
│   ├── state/AppContext.tsx  # 会话存储、当前宿主、MobileClient 生命周期
│   ├── storage/              # sessionStore、outboxStore、uploadResume、localData、preferences、草稿/模板/书签
│   ├── theme/                # ThemeProvider、palettes、useThemedStyles
│   ├── types/                # API DTO re-export 与连接态/UI 类型
│   ├── version.ts            # 版本坐标（与 package.json / build.gradle / pbxproj 同步）
│   └── theme.ts              # 兼容导出
├── __tests__/                # Jest 单测与 mock-host 集成测试（64 suites / 675 tests）
├── scripts/
│   └── check-parity.cjs      # 功能对比校验器（pnpm --filter dsh-mobile-app test:parity，可 --write-doc）
├── docs/
│   ├── screenshots/          # 模拟器/真机验证截图（含历史里程碑）
│   └── feature-parity/       # 原版功能基线、parity.json 与生成的 parity.md
├── package.json
└── tsconfig.json
```

本地联调 Mock 宿主位于仓库 `packages/test-fixtures/mock-host.cjs` 与 `packages/test-fixtures/mock-routes/*.cjs`。

版本坐标与仓库脚本 `scripts/lib/version-bump.mjs` 约定一致：
`apps/mobile/package.json`、`apps/mobile/src/version.ts`、`apps/mobile/android/app/build.gradle`、
`apps/mobile/ios/DshApp.xcodeproj/project.pbxproj` 四处同步（当前 `0.5.178` / `597`）。

## 构建

环境要求：

- Node.js >= 22.11（仓库根要求 >= 24，当前环境 26.x）
- JDK 17
- Android SDK：compileSdk / targetSdk 36、build-tools 36.0.0、NDK 28.2.13676358、CMake 3.22.1
- 本地 `ANDROID_HOME` 或 `apps/mobile/android/local.properties` 指向 SDK

```bash
# 在仓库根安装（唯一 JS 锁文件是根 pnpm-lock.yaml）
pnpm install --frozen-lockfile

pnpm --filter dsh-mobile-app typecheck
pnpm --filter dsh-mobile-app exec jest --maxWorkers=50%
pnpm --filter dsh-mobile-app exec eslint . --quiet
pnpm --filter dsh-mobile-app test:parity

# Debug APK（JS 从 Metro 加载，需另起 Metro）
cd apps/mobile/android && ./gradlew assembleDebug

# Debug APK 指定 x86_64 模拟器架构
cd apps/mobile/android && ./gradlew assembleDebug -PreactNativeArchitectures=x86_64

# Release APK（需要仓库外的正式签名配置，见下）
cd apps/mobile/android && ./gradlew assembleRelease
```

产物：

- `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`
- `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`

**Release 签名**：`assembleRelease` 从 `apps/mobile/android/keystore.properties`（模板见
`apps/mobile/android/keystore.properties.example`）或环境变量 `DSH_RELEASE_STORE_FILE` /
`DSH_RELEASE_STORE_PASSWORD` / `DSH_RELEASE_KEY_ALIAS` / `DSH_RELEASE_KEY_PASSWORD` 读取正式 keystore
（环境变量优先，`storeFile` 支持绝对路径）。缺少任一项时构建明确失败，**不会回退到 `debug.keystore`**；
`debug.keystore` 仅用于本地调试。真实 keystore、口令、`keystore.properties`、APK/AAB 均不入库。

默认 `gradle.properties` 把 `reactNativeArchitectures` 设为 `arm64-v8a`（与原版一致）；在 x86_64
模拟器上验证时用上面的 `-PreactNativeArchitectures=x86_64` 覆盖：

```bash
cd apps/mobile/android
./gradlew assembleDebug -PreactNativeArchitectures=x86_64
cd ../..
pnpm --filter dsh-mobile-app start
adb reverse tcp:8081 tcp:8081
adb install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

## 测试

```bash
pnpm --filter dsh-mobile-app typecheck
pnpm --filter dsh-mobile-app exec jest --maxWorkers=50%
pnpm --filter dsh-mobile-app exec eslint . --quiet
pnpm --filter dsh-mobile-app test:parity
```

当前基线（2026-12-20 实测）：

- Jest：**64 suites / 675 tests 通过**（typecheck / ESLint / parity 通过）
- 根 `node scripts/run-tests.mjs`：**3891 项 / 3886 通过 / 0 失败 / 5 跳过**
- 根 `pnpm run quality`：通过（25 tests）
- parity：全量 76 条 = 57 已实现 / 3 部分 / 16 未实现；保留范围 60 条 = 57 / 3 / 0

主要测试覆盖：

- `__tests__/feature-parity.test.js`：`parity.json` 覆盖基线全部 2.x 章节、版本坐标一致、已实现/部分实现证据真实存在、`parity.md` 与清单同步。
- `__tests__/client-core.test.ts`、`tailscale-connection.integration.test.js`、`connect-resilience.test.tsx`：locale、重试/幂等、候选回退、时钟校准、错误分类。
- `__tests__/theme.test.ts`、`i18n.test.ts`、`permissions.test.ts`、`themeMigration.test.tsx`、`i18nMigration.test.tsx`、`settingsShell.test.ts`、`settingsRoutes.test.js`：主题/i18n/权限/设置壳/路由。
- `__tests__/file-download.test.ts`、`file-share.test.ts`、`file-save.test.ts`、`file-viewer.test.tsx`、`files.integration.test.js`、`streamFile.test.ts`、`upload-share.test.tsx`、`uploadResume.test.ts`、`upload*.integration.test.js`：文件查看/下载/分享/流式上传/后台上传/续传。
- `__tests__/browser-preview.test.ts`、`browser-ios-fallback.test.ts`、`preview.test.ts`：预览 URL/主机策略、回环桥控制器、Markdown 链拦截、iOS 降级。
- `__tests__/goals-jobs-team.test.tsx`、`action-card.integration.test.js`、`mock-host.integration.test.js`：目标/计划/任务 follow/团队/动作卡与 mock-host。
- `__tests__/settings-feedback.test.tsx`、`settings-system.test.tsx`、`localData.test.ts`：密钥槽、反馈/公告、通知/保活/小组件/OTA、本地数据。
- 以及会话/聊天/工作区/定时任务/子代理/统计/预设/设备事件流等既有集成测试。

Mock 宿主测试统一走 Tailscale 明文 mock-host；旧 E2EE/配对测试已随范围删除。

## 本地联调 Mock 宿主与端到端验证

`packages/test-fixtures/mock-host.cjs` 只服务 Tailscale 明文直连（旧配对/E2EE 分支已删除），提供
`/status`、会话/工作区/发送/流式回复、审批/提问卡、模型目录、附件/本地图片、文件/产物、上传、目标/计划/
任务 follow/团队/设置/反馈/公告等 mock 路由：

```bash
# 在仓库根
node packages/test-fixtures/mock-host.cjs 51887
# 或
pnpm --filter dsh-mobile-app mock-host -- 51887
```

默认只监听 `127.0.0.1:51887`；Android 模拟器可通过 `10.0.2.2:51887` 访问宿主机 loopback；真机局域网联调
需显式 `--lan`（等价 `--host 0.0.0.0`）或 `--host <地址>`。App 在「连接 Tailscale 宿主」页填入该地址即可进入会话列表；
发送普通文本会收到流式回复，发送 `/approval`、`/question` 分别触发审批卡与提问卡。

端到端验证建议先在仓库根跑 `pnpm run quality` 与 App 测试，再按
[docs/feature-completion-plan.md](../../packages/dsh-mobile-plugin/docs/feature-completion-plan.md) 第 5 节在 `dsh-dev` 容器与
AVD `story-34` 上完成真实设备验收；仓库 `docs/screenshots/` 保留历史与里程碑截图。

## 与宿主协议的对应关系

- **认证**：Tailscale 落点代理覆盖写入 `x-dsh-via: tailscale` 与进程内 `x-dsh-tailscale-token`；请求同时带有效两者才通过
  `lib/mobile/auth.js`，否则 401。旧设备凭据头与信封不再参与鉴权。
- **明文传输**：请求/响应为普通 JSON；文件/附件直接回原始字节（`content-length`、`x-dsh-file-size`）；
  `bin` 上传使用 `X-Dsh-Wire: bin` + `X-Dsh-Upload-Id` + `X-Dsh-Upload-Offset` 裸字节分片；
  SSE 直接发明文 `data:` 帧（`/session/stream`、`/events/stream`、`/jobs/follow`）。
- **路由表**：宿主 `lib/routes/mobile-api.js` 注册真源（当前 215 条），`packages/protocol/src/routes.js` 由
  `node scripts/sync-route-table.mjs` 生成；DTO 真源在 `packages/protocol/src/contracts/api/`。
- 权威文档：[docs/mobile-api-contract.md](../../packages/dsh-mobile-plugin/docs/mobile-api-contract.md)、
  [docs/feature-completion-plan.md](../../packages/dsh-mobile-plugin/docs/feature-completion-plan.md)、
  [docs/host-capability-preflight.md](../../packages/dsh-mobile-plugin/docs/host-capability-preflight.md)、
  [docs/line-integration.md](../../packages/dsh-mobile-plugin/docs/line-integration.md)、[docs/update-continuity.md](../../packages/dsh-mobile-plugin/docs/update-continuity.md)。

## 依赖（均可通过 pnpm 升级）

运行时：`react-native@0.89.1`、`react@19.3.0`、`@react-navigation/native`、
`@react-navigation/native-stack`、`react-native-screens`、`react-native-safe-area-context`、
`@react-native-async-storage/async-storage`、`react-native-keychain`、
`react-native-image-picker`、`react-native-blob-util`、`@react-native-documents/picker`、
`react-native-webview`、`react-native-pdf`、`react-native-video`、`@noble/hashes`。

开发：TypeScript 6、Babel/Metro、Jest、ESLint、Prettier（见 `package.json`）。
