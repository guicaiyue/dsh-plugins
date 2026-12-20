# 功能补齐开发计划（2026-12-20，rev.2）

> 目标：在当前 Tailscale-only 架构与 monorepo 边界下，完成 `docs/app-scope.md` **保留范围**内全部技术上未完成的功能。先做宿主能力预检，再按波次并行开发；最后做页面测试点梳理、独立 review、dsh-dev 容器插件安装与本机 APK 验收。
> 已砍范围不恢复：配对/E2EE/多宿主、Git/Forge、技能/插件市场/扩展开发包、语音、账号商业化、旧网络原生模块。手机端本机 Agent 不属于已砍项：用户明确手机也要用 DSH，但本轮先不做，作为暂缓项。

## 1. 基线、口径与预检

- parity 实测（计划基线）：76 条 = 49 已实现 / 9 部分 / 18 未实现；保留范围 60 条 = 49 / 9 / 2。**当前完成状态见第 5 节（76 条 = 57 / 3 / 16；保留范围 60 条 = 57 / 3 / 0）。**
- 保留范围未完成 11 个 parity 条目：`shell.startup`、`connect.multi-candidate`、`chat.artifacts-files`、`uploads.files`、`files.browser`、`models.channels`、`jobs`、`goals`、`settings.core`、`browser.preview.remote`、`notifications.keepalive`。
- parity 外保留缺口（均已在 Wave 2 补齐，见第 5 节）：团队面板/成员视图（复用现有 `/session/stats` + `/subagents` + `/session/team-mode`，**不新增团队端点**）、引导重看入口、本地数据页续传记录展示、原生旧配对残留；`docs/app-scope.md` 原先的 50/8/2 已在 T9 修正（当前保留范围 57/3/0）。
- 口径决定：
  - **remote computer** 是桌面端到桌面端（见 `docs/remote-computer.md`）；Host 能力已有，本次只验证 Host 并修正 parity，不要求手机端参与。
  - **扩展窗口** 不恢复已砍的扩展/插件市场域与扩展桥；内置浏览器可打开宿主 web/扩展页面，验收以宿主 web 实际页面为准。
  - **jobs/start**：宿主 `ctx.jobs.start` 需要具体 producer（bash/terminal/workflow 等），不存在“登记 kind 即可安全启动”的通用工厂；`/jobs/start` 保持 501，不做任意命令启动。本次交付 `/jobs/follow` 任务过程视图 + 现有 cancel；parity/文档明确 start 为设计上不开放（除非 T0 找到宿主提供、明确受限且可测试的固定 producer，否则不实现）。
  - **goals**：`goals.create` 是宿主已有能力；`/session/goal` 支持 create（无 ref）和 edit/pause/resume/complete/clear（有 CAS ref）。计划模式独立为 `/session/plan-mode`，走 `/plan` 命令或 `ctx.planMode`，不复用 goals。目标历史若宿主不暴露 `goal/change` 事件，则先交付“当前目标 + 轮次/更新时间”，历史端点列为阻塞并更新 parity，不伪造数据。
  - **OTA**：更新清单为可配置 HTTPS 契约 `{versionCode, versionName, apkUrl, sha256, size, channel, minVersionCode, certSha256?}`；版本单调校验 + SHA-256 + APK 签名证书校验；模拟器验收用同签名测试 APK 与本地 mock manifest；无签名/无更新源时明确降级，不把 OTA 标成完成。
  - **公告**：来源为宿主侧 `announcements.json`（可配置路径/state），Host 代理返回列表；字段 `{id,title,body,url?,publishedAt,expiresAt?,level?}`；默认空列表可验收，并补非空 fixture。
  - **反馈**：`POST /api/mobile/v1/feedback` 提交、`GET /api/mobile/v1/feedback/thread?threadKey=` 读取历史；复用 `feedback.js`/`feedback-read.cjs`；App 本地保存线程 key；4000 字上限、限流、无密钥回显。
- **T0 宿主能力预检（先于 T1）**：用 dsh-dev 容器实际运行版本核对 `jobController.follow/list/kill`、`ctx.jobs`、`ctx.credentials`、`goals.create`、`goal/change`、`ctx.planMode`/`commands.execute`、`agentTeams`/`subagents`、`webserver/entry-url` 与现有依赖版本差异；输出能力表到 `docs/host-capability-preflight.md`。缺失项必须升级依赖/改接口/明确降级，不能只回 503 冒充完成。
- 真源约束：`lib/routes/mobile-api.js` 注册路由；`packages/protocol/src/contracts/api/*.ts` DTO 真源；`packages/protocol/src/routes.js` 由 `node scripts/sync-route-table.mjs` 生成；`docs/mobile-api-contract.md` 契约；mock 夹具 `packages/test-fixtures/`；App 类型 re-export protocol；不手改生成物。

## 2. 工作波次与任务

### Wave 0（预检，可并行）

#### T0 `host-preflight`：宿主能力预检（只读/文档）
- 写作用域：`docs/host-capability-preflight.md`（只读检查，不改代码）。
- 交付：dsh-dev 实际版本、DSH 包版本 vs 仓库依赖、上述能力逐项可用性/形状/缺口、对 T1 的接口冻结建议；发现阻塞项立即报告 lead。

### Wave 1（基础并行）

#### T1 `host-api`：Host/Protocol/Client 契约与接口（依赖 T0）
- 写作用域：`lib/mobile/**`、`lib/routes/mobile-api.js`、`lib/mobile/permissions.js`、`packages/protocol/src/contracts/api/**`、`packages/protocol/src/routes.js`（生成）、`docs/mobile-api-contract.md`、`packages/test-fixtures/**`、`apps/mobile/src/api/client.ts`、`apps/mobile/src/types/api/**`、`test/` 对应 Host 测试。
- 交付（API 冻结表先写入 `docs/mobile-api-contract.md`）：
  1. `/status` 增 `serverTime`；新增 Tailscale 候选来源（`tailscaleUrls`，只来自 Tailscale 状态/用户配置，不复用旧 LAN/relay 候选）；App client 增 `serverTime`/候选字段解析。
     - 冻结字段：`/status` 返回 `serverTime`（毫秒）与 `tailscaleUrls: string[]`；`/connection-info` 保持既有 LAN/IPv6 字段不变，App 只消费 Tailscale 候选。
  2. `/host-settings/secret`：按命名空间密钥槽或 `credentialRefs` 读写/清除；校验 ref 必须属于该命名空间声明的引用；调用宿主 `ctx.get('credentials')` 的 describe/set/unset（不是插件设备凭据库），检查 writable/source，环境变量来源不覆盖；不回显值、不写日志；覆盖 `web-deepseek-api` 多 ref。
  3. `/session/goal`：支持 `create`（无 ref，`goals.create({agentId, request:{objective,maxGoalRounds?}})`，补 host-bridge `goals.create` 映射）、`edit/pause/resume/complete/clear`（CAS ref）；新增 `POST /session/plan-mode`（`{sessionId,active}`，走 `/plan`/`/plan off` 或 planMode 服务，返回 pending）；`GET /session/goal/history` 在 T0 确认可从 `goal/change` 事件推导时实现分页，否则文档标记阻塞并只保留当前目标投影。
  4. `/jobs/follow`（SSE）：`GET /api/mobile/v1/jobs/follow?sessionId=&jobId=&from=` 映射 `jobController.follow` 的 opened/output/status/lossy，支持 from 续传、终态关闭、错误码；`/jobs/cancel` 保留；`/jobs/start` 保持 501 并在契约/parity 说明；client `jobsStart` 类型改为明确 unsupported 返回，新增 `jobsFollow`。
  5. `/feedback`（POST 提交）与 `/feedback/thread`（GET 读取）：复用 `feedback.js`/`feedback-read.cjs`，校验/限流/超时/错误码/无密钥回显；App 本地保存线程 key。
  6. `/announcements`：读取宿主侧 `announcements.json`/state，返回公告列表（含空列表、过期过滤）；不引入外部网络依赖。
  7. `host-web`/`preview` 相关 client 方法（`hostWeb()`、preview 连接参数构造）若现有路由已够，仅补 client 方法/DTO 类型，不新增路由。
  8. 路由表、权限分类、契约文档、mock 路由、Host 单测、`packages/protocol` 测试同步；`sync-route-table --check --strict`、`check-api-contract --strict-docs --require-app`、`test:packages` 通过。
  9. App client 核心能力（T1 独占 `client.ts`）：`setApiLocale('zh-CN'|'en')`（`plainHeaders` 动态 `Accept-Language`，覆盖普通请求/上传分片/SSE）；统一退避重试策略（仅 GET、`fileRead`/range 下载、上传分片与带幂等键请求自动重试；`session/send` 复用 `clientMessageId`；写操作不盲目重试；可注入时钟/网络错误用于单测）；`jobsFollow`/`hostWeb`/`feedback`/`announcements`/goal/plan/secret 等全部 Wave 2 方法冻结；补 client 单测。
- 约束：Wave 1 中只有 T1 修改 `client.ts`；TeamPanel 不新增团队路由。

#### T2a `app-foundation`：App 基础层、设置壳、导航占位（不迁移全部存量屏幕）
- 写作用域：`apps/mobile/App.tsx`、`apps/mobile/src/theme.ts`、新增 `src/theme/**`、`src/i18n/**`、`src/core/permissions.ts`、`src/storage/preferences.ts`、`src/navigation/types.ts`、`RootNavigator.tsx`、`src/screens/SettingsScreen.tsx`、`src/screens/OnboardingScreen.tsx`（重看回调）、`src/storage/localData.ts`（仅在缺 UI 数据时）、`src/screens/settings/**`（基础壳）。
- 交付：
  1. ThemeProvider/useTheme/浅色深色跟随系统/持久化；`useThemedStyles` 约定；App.tsx Navigation/StatusBar 联动；设置「外观」。
  2. I18nProvider/useI18n/t；zh-CN/en 字典框架；设置「语言」；client locale 接口（Accept-Language）；本任务只做基础层和设置/导航文案，存量屏幕迁移归 T2b。
  3. 统一权限服务接口（通知/存储/安装未知应用/电池优化），T3 实现原生桥；拒绝引导。
  4. 设置壳分组：外观/语言/通知/保活与小组件/隐私与清理/反馈/公告/检查更新/重新查看引导/关于；为 Wave 2 预留所有新路由及 `params`（FileViewer/Browser/GoalHistory/Feedback/Announcements/NotificationSettings/Privacy/Update/OnboardingReplay），并创建可编译占位屏。
  5. 设置本地数据展示 `uploadResumes` 计数、清理按钮禁用条件含续传、清理确认文案；引导重看路由 `OnboardingReplay`（完成/跳过回设置，不重复首次启动引导）。
  6. 不修改 `client.ts`（T1 已提供 locale 方法）；不改 README（归 T9）。
- 验收：`pnpm --filter dsh-mobile-app typecheck`、ESLint、Jest/parity；新增主题/i18n/权限/设置测试。

#### T2b `app-migration`：存量屏幕主题与 i18n 全量迁移（依赖 T2a）
- 写作用域：`apps/mobile/src/components/**`、`apps/mobile/src/screens/**`（除 T2a 已改设置壳外）、`src/screens/chat/styles.ts`、`src/screens/components/**`、`App.tsx`（仅必要的 Provider 接线）、`src/i18n/**`（存量字典）。
- 交付：所有 `colors`/静态主题 import 改为 `useTheme`/`useThemedStyles`（含 37 个文件与 35 个顶层 StyleSheet）；所有保留屏幕用户文案接 `t()` 并补 zh/en 字典（不要求恢复已砍屏幕）；避免全局可变 colors 冒充主题；补主题切换/英文界面快照或组件测试。
- 验收：typecheck/ESLint/Jest/parity；`grep` 确认保留屏幕无直接 `import { colors }` 的静态样式（允许外观模块内部合理使用）；切换主题/语言后主要屏幕可渲染。

#### T3 `native-core`：Android/iOS 原生基础与依赖
- 写作用域：`apps/mobile/android/**`、`apps/mobile/ios/**`、`apps/mobile/src/native/**`（新桥接入口）、`apps/mobile/package.json` 新增原生相关依赖、根 `pnpm-lock.yaml`（仅必须时）。
- 交付：
  1. 清理旧配对原生残留：Android `dshmobile://pair` 移除；iOS `NSCameraUsageDescription`/`NSPhotoLibraryUsageDescription` 改为真实用途（相册保留“选择上传/分享照片”，相机若不用则删除），清理空 `NSLocationWhenInUseUsageDescription`。
  2. Android 权限/配置清单：`POST_NOTIFICATIONS`、`FOREGROUND_SERVICE`+具体 `foregroundServiceType`（dataSync 等按实际，默认关）、`REQUEST_INSTALL_PACKAGES`、`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`、`RECEIVE_BOOT_COMPLETED`（如用）、`WRITE_EXTERNAL_STORAGE`（`android:maxSdkVersion="28"`，兼容 minSdk 24 保存下载目录；T2a 权限服务按 API ≤28 请求、29+ 走 MediaStore 不请求）、FileProvider、SEND/SEND_MULTIPLE intent-filter；iOS 通知/后台能力配置与降级。
  3. 原生桥 API（JS 类型见 `src/native/system.ts`）：通知渠道/权限/发送/点击回调；文件系统分享（FileProvider）；接收分享内容；下载器/进度/下载完成通知；前台保活服务（可开关、默认关、常驻通知）；桌面小组件（Android AppWidgetProvider，显示宿主连接/会话摘要，离线占位）；APK OTA 下载/哈希/签名校验/安装；iOS 对应最小实现或明确降级。
  4. 统一加入依赖：`react-native-webview`、`react-native-video`、PDF 查看依赖（选定并验证 Android 构建；如 `react-native-pdf`），以及必要 Android 原生库；锁文件更新。
  5. `MainApplication`/`MainActivity` 模块注册；不破坏现有 RN 初始化/Tailscale。
- 验收：Android `assembleDebug`（x86_64 可模拟器安装）通过；`aapt dump permissions`/manifest 断言；App typecheck/ESLint/Jest 不因桥失败；原生桥 mock 测试。iOS 记录源码级修改与未构建限制。

### Wave 2（依赖 Wave 1 完成；T4–T8/T10 并行，按写作用域隔离）

#### T4 `files-media`：文件/产物查看、流式下载、分享
- 写作用域：`FilesScreen.tsx`、`ArtifactsScreen.tsx`、`src/core/fileDownload.ts`（新）、`src/core/fileShare.ts`（新）、`fileSave.ts`、`src/screens/components/fileHelpers.ts`、`src/screens/components/fileViewer/**`（新）、`FileViewerScreen.tsx`（填 T2a 占位路由）。
- 交付：流式下载（range 分块、进度、取消、保存/打开，下载完成通知）；文件级系统分享（图片/二进制/zip/PDF）；iOS open-with 降级；PDF 内置全屏（选定依赖），音视频播放；Office/表格明确采用系统查看器打开兜底（无外部查看器时错误提示；不引入在线 Office 转换）；预览现有能力保持；测试/mock。
- 依赖：T2a/T2b/T3；不改导航/路由/client（用现有 fileRead range）。

#### T5 `upload-share`：接收分享、流式上传、后台上传
- 写作用域：`UploadScreen.tsx`、`InboxScreen.tsx`、`src/storage/uploadResume.ts`、`src/core/streamFile.ts`（新）、`src/screens/components/upload/**`（新）、`App.tsx`（仅分享事件接线）。
- 交付：系统分享接收并跳转上传；流式读盘/增量 SHA-256（不整文件 base64）；Android 前台服务后台上传（进度/完成/失败通知，基于 T3 桥；iOS 降级为前台/提示）；断点续传保持；测试。
- 依赖：T3 原生桥、T2 主题/i18n。

#### T6a `browser-android`：内置浏览器与预览回环桥（Android 优先）
- 写作用域：`BrowserScreen.tsx`（填占位）、`src/core/previewClient.ts`（新）、`src/native/browser/**`（新）、`src/components/Markdown.tsx`（链接拦截）、`apps/mobile/android/**` 仅新增 Kotlin 文件与最小注册（T3 后）。
- 交付：`host-web` token 登录；Android 本地回环 HTTP/WS 代理（127.0.0.1 临时端口，每连接 WS 到 `/api/mobile/v1/preview`，`port/host/scheme/mode=webapp`，连接/取消/错误页）；WebView 浏览器 UI（地址栏/刷新/返回/标题/错误）；Markdown localhost/私网链接进内置浏览器；扩展页面通过宿主 web 打开；token 过期重取、并发连接/取消测试。HTTPS 自签策略明确处理（不静默忽略 SSL 错误，给出降级/提示）。
- 依赖：T3 依赖/原生基础、T2a 导航、T1 client。

#### T6b `browser-ios-and-parity`：iOS 回环桥/降级与 remote/extension 口径（依赖 T6a）
- 写作用域：`apps/mobile/ios/**`（仅浏览器回环相关新增/配置）、`src/native/browser/**`、`docs/app-scope.md`/`parity` 仅由 T9 改（此任务只报告）。
- 交付：iOS WKWebView/Network loopy 源码或明确降级（ATS/本地网络说明）；remote computer Host 能力验证清单与 parity 口径建议；扩展页面 fixture 验收步骤；不要求本机构建 iOS。

#### T7 `chat-goals-jobs`：目标/计划/任务/团队 UI
- 写作用域：`ChatScreen.tsx`、`SessionInfoScreen.tsx`、`JobsScreen.tsx`、`src/screens/chat/chatModel.ts`、`GoalHistoryScreen.tsx`（填占位）、`src/screens/components/goal/**`（新）、`src/screens/components/team/**`（新）。
- 交付：目标创建入口（无 ref）、计划模式开关（pending 态）、目标历史页（T1 可用时；否则显示当前目标 + 阻塞说明不伪造）、完成动作；任务过程视图（SSE follow/输出/终态/断线续传/取消）、start 不开放时明确提示；团队面板组合 `/session/stats` + `/subagents` + `/session/team-mode`（成员/任务/空态/插件未加载）；App 集成测试（mock）。
- 依赖：T1、T2a/T2b。

#### T8 `settings-feedback`：设置子页、密钥、反馈、系统设置
- 写作用域：`HostSettingsScreen.tsx`、`FeedbackScreen.tsx`（填占位）、`NotificationSettingsScreen.tsx`、`PrivacyScreen.tsx`、`UpdateScreen.tsx`（填占位，不复用已删插件更新）、`AnnouncementsScreen.tsx`、`src/screens/settings/**`（新子页）、`SettingsScreen.tsx`（仅入口接线，T2a 后）。
- 交付：HostSettings 密钥槽/多 credentialRef 写入/清除（密码输入、不回显、busy/错误/刷新、环境变量来源提示）；反馈提交/校验/线程 key 本地存储/历史读取；通知偏好/渠道、保活开关、小组件配置、检查更新/OTA（T3 桥）、隐私/权限状态/清理；公告列表/空态/过期；所有设置入口可用；测试。
- 依赖：T1、T3、T2a/T2b。

#### T10 `connect-resilience`：连接候选、时钟、重试接线
- 写作用域：`src/state/AppContext.tsx`、`src/screens/ConnectScreen.tsx`、`src/types/session.ts`（仅连接字段）。
- 交付：连接/刷新时从 `/status` 的 `tailscaleUrls` 填充 `backupBaseUrls`，用户可填/管理备用地址并回写；`serverTime` 计算 clock offset（不改变业务顺序/显示错误）；使用 T1 client 已提供的退避重试/幂等策略并验证断网错误分类/UI；测试（假时钟、断网、备选成功回写、重复提交去重）。不修改 `client.ts`。
- 依赖：T1（client/serverTime/候选）、T2b（ConnectScreen 主题迁移后）。

### Wave 3（集成、文档与验收）

- `T9 integration`：T9 独占 `docs/app-scope.md`、`apps/mobile/README.md`、`parity.json`/`parity.md`、根 README 等文档更新；修正 49/9/2、remote computer Host-only 口径、start 设计边界、Office/外部打开、iOS 降级；跑全量门禁并整理 diff。
- 页面测试点：独立子代理梳理全部功能页面测试点；另一子代理 review；通过后安装/验收。
- 验收环境：dsh-dev 容器安装插件（记录实际容器名/版本/挂载/端口/命令）；本机 AVD `story-34` 安装 debug APK（`-PreactNativeArchitectures=x86_64`）；用 `adb reverse` + 宿主 Tailscale 落点代理让模拟器访问宿主，验证 guarded 路由（`/status`/`/host-settings`），health 只作公开探针；Release 签名仅在仓库外真实 keystore 提供后验证，不能用 debug 冒充；OTA 用同签名测试包。
- 最终命令：`pnpm install --frozen-lockfile`、`pnpm run quality`、`pnpm run test:packages`、`pnpm run test:app`、`node scripts/run-tests.mjs`、`pnpm run panel:build`、Android debug/release 构建（记录签名前提）、dsh-dev 健康/guarded 路由验证。

## 3. 并行冲突规则与写作用域补充

- T1 独占 `client.ts`、`lib/routes/mobile-api.js`、`permissions.js`、`routes.js`（生成）、`docs/mobile-api-contract.md`、mock 路由；T1 同时交付重试/时钟/候选/locale 的 client 核心与测试；Wave 2 不新增路由/不手改生成物/不再改 `client.ts`。
- T2a 独占导航/设置壳；T2b 独占存量屏幕迁移；Wave 2 仅填占位屏，不再改导航类型（确需改先报告 lead 串行）。
- T3 独占 `android/**`、`ios/**`、`MainApplication`/manifest/依赖；T6a/T6b 的 Android/iOS 新增仅在 T3 完成后进行且只新增浏览器相关文件；原生配置修改回交 lead 串行。
- 新增组件目录互斥：T4 `components/fileViewer/**`、T5 `components/upload/**`、T7 `components/goal/**` 与 `components/team/**`、T8 `screens/settings/**`。
- README/parity/app-scope 只由 T9 修改；各任务报告事实，不各自改全局文档。
- 不 commit/push；每个任务报告真实命令输出；失败/阻塞如实报告，不伪造成功。

## 4. 验收矩阵（按页面/功能测试点）

- Shell/设置：首次引导/跳过、设置重看引导、主题浅/深/跟随重启、zh/en 切换、Accept-Language、权限拒绝/授权。
- 连接：主地址失败回退、备用地址回写、时钟偏移、幂等重试、断网分类。
- 设置/反馈/公告：反馈提交/线程 key/历史/失败重试、公告空/非空/过期、本地数据续传计数与清理、密钥写入/清除/多 ref/环境变量/不回显。
- 目标/计划/任务/团队：目标创建/暂停/继续/编辑/完成/CAS 冲突、计划模式开关/pending、历史空/分页、job follow 输出/终态/取消/续传、start 不开放提示、团队开/关/成员/空态。
- 文件/产物/上传：流式下载进度/取消/保存、系统分享、PDF/音视频/Office 外部打开、下载完成通知；系统分享接收、流式大文件上传、后台上传、断点续传。
- 浏览器：host-web 登录、本地回环预览、WS/HMR、Markdown 链接拦截、刷新/返回/错误页、token 过期、扩展 web 页面、HTTPS 失败降级。
- 原生/系统：通知渠道/权限拒绝、点击跳转、保活开关/常驻通知、小组件刷新/离线、OTA 无更新/下载/哈希失败/签名失败/安装成功；iOS 记录未构建与降级边界。

## 5. 完成情况与验收结果（2026-12-20，T9/T12 整理）

### 5.1 波次完成情况

| 波次 / 任务 | 状态 | 交付摘要 |
| --- | --- | --- |
| T0 `host-preflight` | 完成 | `docs/host-capability-preflight.md`：dsh-dev 容器能力矩阵、依赖差异与 T1 接口冻结建议；`jobs/start` 确认设计上不开放。 |
| T1 `host-api` | 完成 | `/status` 增 `serverTime`/`tailscaleUrls`；`/host-settings/secret`；goal create/complete/plan-mode/history；`/jobs/follow`；feedback 提交/线程；announcements；client locale/重试/幂等/候选与 `hostWeb`/`previewConnection`。`/jobs/start` 保持 501。 |
| T2a `app-foundation` | 完成 | ThemeProvider/浅色深色跟随系统、I18nProvider（zh-CN/en）、统一权限服务、设置壳分组与预留路由、引导重看、本地数据续传计数与清理。 |
| T2b `app-migration` | 完成 | 保留屏幕全量迁移到 `useTheme`/`useThemedStyles` 与 `t()`，无静态全局主题 import 残留。 |
| T3 `native-core` | 完成（Android 构建通过；iOS 仅源码） | Android 权限/Manifest/FileProvider/SEND 接收、通知/分享/下载/保活/小组件/OTA 原生桥、依赖接入与模块注册；iOS `DshSystemModule.m` 最小实现/降级，未构建。 |
| T4 `files-media` | 完成 | 流式 range 下载（进度/取消/分类）、保存下载/完成通知、文件级系统分享、PDF 内置全屏、音视频播放、CSV/TSV 只读表格、用其他应用打开；Office/表格采用系统查看器兜底。 |
| T5 `upload-share` | 完成 | 系统分享接收入队并跳转上传、流式读盘/增量 SHA-256、Android 前台服务后台上传与进度/完成/失败通知（iOS 降级）、断点续传与 v3 二进制分片保持。 |
| T6a `browser-android` | 完成 | Android 内置浏览器 WebView + 127.0.0.1 回环 HTTP/WS 桥、host-web 登录、`/preview` 模式、Markdown localhost/私网链接拦截、token 重取、错误/取消与 HTTPS 策略。 |
| T6b `browser-ios-and-parity` | 完成（口径） | iOS 明确降级（`available=false` / `E_UNSUPPORTED`）；remote computer Host-only 与扩展窗口口径确认；扩展页面仅通过内置浏览器打开宿主 web/预览页。 |
| T7 `chat-goals-jobs` | 完成 | 目标创建/编辑/暂停/继续/完成/清除、计划模式 pending、目标历史分页；`/jobs/follow` SSE 任务过程（续传/lossy/终态/取消）；团队面板（stats + subagents + team-mode）；start 不开放提示。 |
| T8 `settings-feedback` | 完成 | 宿主设置密钥槽写入/清除（单/多 ref、不回显、环境变量保护）、反馈提交/线程历史、公告、通知偏好/保活/小组件/OTA 设置、隐私/权限/本地数据清理、设置入口接线。 |
| T10 `connect-resilience` | 完成 | `tailscaleUrls` 候选与备用地址管理、`serverTime` 时钟偏移、退避重试/幂等与错误分类接线。 |
| T9 `integration-docs` | 完成 | 更新 `docs/app-scope.md`、`apps/mobile/README.md`、根 `README.md`、`parity.json`/`parity.md` 与本计划；修正保留范围计数；重跑文档与门禁。 |
| T11 `test-points` | 完成 | `docs/feature-page-test-points.md`：174 个功能页面测试点（P0 58 / P1 95 / P2 21），含真实宿主与模拟器验收前提。 |
| T12 `test-review` | 完成 | 独立复审测试点与实现一致性；修订后结论 APPROVE，无阻塞项。 |

### 5.2 验收读数（实际运行）

- 根 `pnpm run quality`：通过（25 tests）；契约/向量/文档/生成物同步。
- 根 `node scripts/run-tests.mjs`：3891 项 / 3886 通过 / 0 失败 / 5 跳过。
- App typecheck / ESLint / Jest / parity：通过；Jest 64 suites / 675 tests 通过。
- parity：76 条 = 57 已实现 / 3 部分 / 16 未实现；保留范围 60 条 = 57 / 3 / 0。
- `node scripts/check-docs.mjs`：通过（相对链接与 parity 证据校验）。
- Android debug x86_64 构建成功；2026-12-20 已在 dsh-dev + AVD `story-34` 完成主要流程端到端验收（连接、会话/聊天、目标/计划、文件/上传、设置/通知/公告等），剩余环境限制见 `docs/app-scope.md`。

### 5.3 设计边界与剩余项

- **`jobs/start` 设计不开放**：宿主 `ctx.jobs.start` 需要具体生产工具提供 producer，没有可安全开放的通用工厂；`/jobs/start` 恒 `501 jobs-start-unsupported`。App 保留 `jobsStart` 的 unsupported 收敛与禁用提示，只提供 `/jobs/follow` 过程视图 + 取消；parity `jobs` 保持 partial，不宣称启动完成。
- **iOS 未构建**：本轮只做源码级修改与显式降级，未在 macOS/Xcode 构建验证；内置浏览器无本地回环桥、保活/小组件/OTA 不支持。app-scope 与 parity 均不写 iOS 支持。
- **Office/表格外置查看**：`files.browser` / `chat.artifacts-files` 的 Office/表格文件采用系统查看器兜底，不是内置 Office 渲染；PDF/音视频/下载/分享为内置/原生实现。
- **`browser.preview.remote`**：远程电脑是桌面端到桌面端 Host-only（`docs/remote-computer.md`），不计入 App 完成；扩展窗口不恢复扩展桥，仅通过内置浏览器打开宿主 web/预览页；parity 保持 partial。
- **真实设备验收已完成主要流程**：dsh-dev 容器插件安装与 guarded 路由（`/status`、`/host-settings`、`/host-web`）已验收；AVD `story-34` 安装 debug APK 并完成主要页面端到端验收。未覆盖真实 tailnet/`100.x` 跨设备、成功模型回复（容器内 `zifei` key 返回 401）、内置浏览器真实页面点击与真实 OEM 外部能力。
- **Release 签名与 OTA 待验收**：`assembleRelease` 需仓库外 `keystore.properties` 或 `DSH_RELEASE_*` 环境变量，缺失明确失败，不回退 `debug.keystore`；OTA 需同签名测试 APK 与 mock manifest 验收。
- **手机内置 Tailscale 客户端**未实现，当前使用系统 Tailscale 客户端。

### 5.4 后续验收清单（剩余）

1. 真实 tailnet/`100.x` 跨设备连接与断网/换网验收。
2. 容器内配置有效模型凭据，验收成功模型回复与流式输出。
3. 内置浏览器真实页面点击、真实 OEM 通知/保活/系统分享/Office 外部查看器验收。
4. 提供仓库外真实 release keystore 后构建 release APK，`apksigner verify --print-certs` 记录证书指纹；用同签名测试 APK 与本地 mock manifest 验收 OTA 下载/哈希/证书校验/安装。
5. 在 macOS/Xcode 构建 iOS 工程并记录降级边界（浏览器、保活、小组件、OTA）。
