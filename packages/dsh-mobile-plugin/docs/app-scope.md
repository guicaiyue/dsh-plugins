# App 产品范围（2026-12-19 收敛，2026-12-20 功能补齐与验收更新）

> 状态：**方案 B 已落地（宿主 Tailscale-only 信任入口 + App Tailscale 直连页）；App 侧旧配对/E2EE 与已砍域代码已清理，宿主旧 `/pair`/E2EE 兼容路由也已删除；Wave 1/2 保留范围功能补齐已完成（T0–T12，含测试点与复审）**。  
> 本文是 `apps/mobile` 当前产品范围的唯一入口；[feature-parity/parity.md](../../../apps/mobile/docs/feature-parity/parity.md) 是原版 v0.5.178 的 76 条历史基线与当前对照，不是本 App 的后续排期表。

## 连接方式

- 连接方式：DSH 插件侧内置 Tailscale 节点（宿主在面板「Tailscale 线路」填一次 auth key，节点名 `dsh-<hostname>`，实现在 `lib/tailscale/` 与 `tailcat-host/`），手机加入同一个 tailnet 后，在 App 的「连接 Tailscale 宿主」页填写宿主 `100.x` 入口地址（`http://100.x.x.x:48945`）。
- **认证实现（方案 B，信任 tailnet 身份）**：Tailscale 落点代理在 `lib/tailscale/wiring.cjs` 以 `x-dsh-via: tailscale` 转发，并覆盖写入进程内随机 `x-dsh-tailscale-token`；`lib/mobile/auth.js` 只有同时看到两者才把请求视为全权 Tailscale 客户端（不要求设备凭据/E2EE）。`lib/mobile/guarded.js` 只做 Tailscale 鉴权、逐路由权限与异常收口（不再有 E2EE 信封），App 走明文 JSON / 明文文件 / 明文 v3 二进制分片。远程直连即使伪造 `x-dsh-via: tailscale`，拿不到进程内 token 仍为 401。
- **当前事实**：App 走 `ConnectScreen` 与 `MobileClient` 的 `authMode: 'tailscale'` 明文直连；`PairScreen` 与旧配对/E2EE 实现、QR 扫码依赖、已砍域屏幕/API/类型/测试/mock 路由均已删除。手机侧内置 Tailscale 客户端仍未实现（需使用系统 Tailscale 客户端）；宿主旧 `/pair`/E2EE 兼容路由已删除，`remote-engine`/mirror 仍保留共享加密原语（`lib/shared/e2ee.js`）。
- **安全边界**：tailnet 成员身份 = 宿主全权移动客户端；同一 tailnet 内任何人（或共享节点）都能访问。仅适合个人 tailnet；不要把这套信任入口暴露给他人可加入的 tailnet。

## 已从 App 范围砍掉

| 范围 | 砍掉内容 |
| --- | --- |
| 账号/商业化 | 账号、订阅/试用、赞助/支付 |
| 配对/安全 | 配对链接/深链与配对握手、相机/相册扫码配对、E2EE 协议 v2（HKDF/AES-GCM/HMAC、信封、设备凭据）、已配对宿主切换与添加另一台宿主 |
| Git | 工作区 Git 分支显示、Git 面板/差异/历史/写操作、分支切换/新建、AI 提交信息、PR 检查/评审/评论/合并、Worktree |
| 插件/技能 | 技能目录/全文/新建/编辑/删除/回收站恢复、插件市场、扩展目录、WebView 桥；按同一原则也移除扩展开发包（`/extension/dev/*`） |
| 语音 | 语音输入、转写、朗读、语音消息、端侧模型 |
| 网络（随 Tailscale 接入简化） | 原 2.3 的 P2P/MQTT/Tailcat/LAN 发现与网络调度原生模块不再需要；保留最小连接/候选回退/重试 |

以上砍掉项不恢复；parity 中对应 15 条保持 `未实现`，不计入保留范围。手机端本机 Agent 不在此表，属于下方「暂缓项」。

## 暂缓项（不是永久砍掉）

| 范围 | 当前状态 |
| --- | --- |
| 本机 Agent | 手机端本机 Agent（本地模型、渠道、学习/备份）仍要做：用户 2026-12-20 明确「手机也用 DeepSeek Harness」，但当前先不做。对应 parity `local-agent` 保持 `未实现`，不列为永久砍掉项；恢复开发需另立技术方案与验收范围。 |

本机引擎模式（手机本地运行 DSH 引擎、用 WebView 渲染其自带 web UI）是后续目标，不属于已交付项：当前 APK 仍是远程模式，不内置引擎。方案见 `docs/mobile/local-dsh-plan.md`。

## 非 App 范围（宿主 / 桌面侧）

- **远程电脑**：按 [docs/remote-computer.md](remote-computer.md) 是桌面端到桌面端（Host-only）能力，手机 App 与移动 API 不参与；parity `browser.preview.remote` 不把远程电脑计为 App 完成，也不存在 iOS 支持。
- **扩展窗口**：不恢复已砍的扩展/插件市场域与扩展桥；宿主 web/预览页通过内置浏览器打开，不恢复独立扩展窗口。用 WebView 渲染本机 DSH 引擎自带的 web UI 不属于「恢复扩展桥」，那是本机引擎模式（目标，见「暂缓项」）。

## 保留的 App 功能（按三块）

保留范围 parity 共 **60 条：已实现 57、部分实现 3、未实现 0**。部分实现 3 条为 `jobs`（`/jobs/start` 设计不开放，恒 501）、`browser.preview.remote`（Android 内置浏览器/回环桥实现，iOS 明确降级，远程电脑 Host-only，扩展窗口不恢复扩展桥）、`notifications.keepalive`（Android 原生实现，iOS 仅源码/降级且未构建）。全量 parity 76 条为 57 / 3 / 16；16 条未实现中 15 条属于上表已砍范围，1 条 `local-agent` 属于暂缓项。

### A. Android App / Agent Harness（设备侧）

- 应用外壳、启动屏、安全区、导航；主题浅色/深色/跟随系统与持久化；zh-CN/en 多语言与 `Accept-Language`；权限服务（通知/存储/安装未知应用/电池优化）与拒绝引导；设置壳分组与全部子路由
- 本地数据：会话草稿、提示词模板、书签/标签、Outbox、上传续传记录、本地数据清理；反馈线程 key 本地存储
- 文件与产物：流式 range 下载（进度/取消）、保存到系统下载目录与下载完成通知、文件级系统分享、PDF 内置全屏、音视频播放、CSV/TSV 只读表格预览；**Office/表格采用系统查看器兜底（不是内置 Office 渲染）**；文本分享、用其他应用打开、按轮次打包 zip
- 分享接收（SEND/SEND_MULTIPLE）与上传跳转、流式读盘/增量 SHA-256、分片上传/断点续传/v3 二进制分片、Android 后台上传与进度/完成/失败通知（iOS 降级为前台提示）
- 通知渠道、后台保活（前台服务，默认关）、桌面小组件、APK OTA 更新下载/哈希/证书校验/安装（Android；iOS 为源码级降级）；设置页通知偏好、保活开关、小组件配置与检查更新
- Android 内置浏览器/WebView + 原生回环桥（host-web 登录、`/preview` 回环、Markdown localhost/私网链接拦截、错误页、token 过期重取）；iOS 明确降级（`available=false` / `E_UNSUPPORTED`）

### B. 远程 DSH Web（宿主能力代理）

- 会话与工作区：列表/搜索/归档/分支/移动/统计/团队协作/排队消息
- 聊天：流式回复、Markdown、审批/提问、模型选择与附加选项、命令、图片、历史、工具步骤、产物、轮次导航、运行时间线、来源/变更/停止总结、过程播报、@ 引用、草稿、模板、长文本编辑
- 文件与上传：文件浏览器、读取/预览/新建/重命名/删除、项目写入暂停、分片上传、收件箱、产物归档
- 模型与设置：模型目录、渠道、宿主设置、**宿主设置密钥槽写入/清除**（单/多 `credentialRef`，不回显、不覆盖环境变量来源）、模型能力、Agent 预设、本机画像、学习开关
- 任务与目标：定时任务、子代理、后台任务（列表/详情/取消 + `/jobs/follow` 任务过程 SSE；`/jobs/start` 恒 501 不开放）、会话目标创建/编辑/暂停/继续/完成/清除、计划模式、目标历史、团队面板
- 设置页：宿主连接、外观/语言、通知/保活/小组件、隐私与本地数据清理、反馈提交与线程读取、公告列表、检查更新/OTA、重新查看引导、关于、工作区、定时任务、统计、预设
- 内置浏览器/预览隧道/远程电脑的宿主侧能力已存在；App 通过 Android 内置浏览器消费 host-web/preview（iOS 降级，见上）

### C. 通用

- 最小连接层：Tailscale 地址、`tailscaleUrls` 候选回退、备用地址管理、时钟校准、统一退避重试与幂等请求
- API 契约、错误码、路由约定（不含 E2EE/配对）
- 共享 UI 壳、导航、加载/错误/重试、Markdown 渲染基础
- 本地存储抽象、文件传输/缓存基础
- mock-host、测试、parity、构建、签名、发布

## 设计边界与剩余项

### 设计边界（不宣称完成）

- **`jobs/start`**：宿主 `ctx.jobs.start` 需要具体生产工具提供 producer，不存在可安全开放的通用工厂；放开等于允许手机端跑任意命令。`/jobs/start` 保持 `501 jobs-start-unsupported`，App 显示禁用提示，只提供 `/jobs/follow` 过程视图与取消；parity `jobs` 如实保持 partial。
- **`browser.preview.remote`**：Android 内置浏览器/回环桥已完成；iOS 明确降级（无 `WKWebView` 本地回环桥，`startBridge` 抛 `E_UNSUPPORTED`，不访问宿主）；扩展窗口不恢复扩展桥；远程电脑是桌面端到桌面端 Host-only，不计入 App 完成。parity 如实保持 partial。
- **Office/表格**：`files.browser` 与 `chat.artifacts-files` 的 Office/表格文件不做内置 Office 渲染，通过系统查看器打开兜底（无可用查看器时给出错误提示）；PDF、音视频、下载、分享为内置/原生实现。
- **`notifications.keepalive`**：Android 原生已实现（通知渠道/保活/小组件/OTA）；iOS 仅源码级最小实现/降级，未构建（Xcode/macOS）。parity 如实保持 partial。
- **手机内置 Tailscale 客户端**：仍未实现，当前需使用系统 Tailscale 客户端加入 tailnet。
- **扩展/技能/插件市场等已砍域**：不恢复；宿主端点保留不等于 App 支持。

### 已验收 / 剩余环境限制

- **真实设备主要流程已验收（2026-12-20）**：dsh-dev 容器安装插件并通过真实 guarded `/status`、`/host-settings`、`/host-web` 等页面/接口验收；本机 AVD `story-34` 安装 debug APK，完成引导、连接、会话/聊天、目标/计划、文件/上传、设置/通知/保活/小组件/公告/OTA 错误路径等主要流程。未覆盖：真实 tailnet/`100.x` 跨设备、成功模型回复（容器内 `zifei` key 返回 401）、内置浏览器真实页面点击、真实 OEM/系统分享/Office 外部查看器、真实 OTA 安装。
- **iOS 构建验收待做**：本轮只做了源码级修改与降级，未在 macOS/Xcode 构建；内置浏览器、保活、小组件、OTA 在 iOS 均不支持。
- **Release 签名与 OTA 待验收**：`assembleRelease` 读取仓库外 `keystore.properties` 或 `DSH_RELEASE_*` 环境变量，缺失时明确失败，不回退 `debug.keystore`；需在仓库外真实 keystore 提供后验收，不能用 debug 冒充；OTA 需同签名测试 APK 与本地 mock manifest。

## 当前代码范围状态

以下只是**现状记录**，不代表继续开发已砍范围：

- App：已无旧配对/E2EE、Git/Forge/Worktree、技能/插件市场/扩展、插件自更新屏幕与 API；保留的集成测试全部走 Tailscale 明文 mock-host。
- 宿主：旧配对/E2EE 路由与 `lib/mobile/pairing.js`、`lib/shared/e2ee-pair.js`、`lib/shared/e2ee-request.js`、`lib/shared/e2ee-chunks.js`、`lib/shared/e2ee-plain.js`、旧 device-credential/paired-devices/sync/relay-pairing-code 路由、宿主 voice 业务、面板配对二维码/语音页、`lib/relay/pairing-*` 均已删除；仅保留 `lib/shared/e2ee.js` 作为 remote computer / mirror 的共享加密原语。
- 文档：`apps/mobile/README.md` 已更新到当前范围与实现；`parity.json` 76 条：57 已实现 / 3 部分 / 16 未实现（保留范围 60 条：57 / 3 / 0）。

## 下一步

1. 真实设备/容器主要流程验收已完成；按 [docs/feature-completion-plan.md](feature-completion-plan.md) 第 5 节继续补齐真实 tailnet、成功模型调用、内置浏览器真实页面与真实 OEM 外部能力验收。
2. `jobs/start` 维持不开放；除非后续找到宿主提供、明确受限且可测试的固定 producer，不实现启动。
3. 手机端内置 Tailscale 客户端是否要做，作为独立后续项；当前使用系统 Tailscale 客户端加入 tailnet。
4. Release APK 验签与 OTA 真机验收需要仓库外真实 keystore 与同签名测试包。

## 验证基线（2026-12-20 实测）

- 根 `pnpm run quality`：通过（25 tests）
- 根 `node scripts/run-tests.mjs`：3891 项 / 3886 通过 / 0 失败 / 5 跳过
- `pnpm run test:packages`：protocol 15/15、devtools 3/3、remote-engine 25/25 通过
- App typecheck / ESLint / parity：通过；Jest：64 suites / 675 tests 通过
- parity：76 条 = 57 已实现 / 3 部分 / 16 未实现；保留范围 60 条 = 57 / 3 / 0
- `node scripts/check-docs.mjs`：通过
- Android debug x86_64 构建成功；AVD `story-34` 安装 debug APK 并完成主要流程验收；iOS 未构建
