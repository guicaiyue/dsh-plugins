# 功能页面测试点（保留范围验收基线）

> 生成日期：2026-12-20；对应 `docs/feature-completion-plan.md`（rev.2）与 `docs/app-scope.md` 的保留范围（Tailscale-only 远程客户端）。
> 用途：下一步 **dsh-dev 容器安装插件 + 本机 Android 模拟器/真机 APK 按功能点验收**。本文只定义测试点、前置条件、可核验步骤、预期、边界/降级与验收证据，不修改任何代码。
> 版本基线：插件 `dsh-mobile-plugin 0.5.197`；App `0.5.178 (build 597)`；容器 `dsh-dev` 运行 DSH `0.3.0-rc.4`（Node v24.24.0）；AVD `story-34`（Android 14 / x86_64）。

---

## 0. 验收环境、口径与证据约定

### 0.1 环境标签

| 标签 | 环境 | 能验证什么 | 不能验证什么 |
| --- | --- | --- | --- |
| **E1** | Android emulator `story-34`（debug APK，`-PreactNativeArchitectures=x86_64`） | 全部 React Native 页面、mock-host 功能链路、原生桥（通知/保活/小组件/OTA/分享接收/文件选择等）、`adb reverse` 到宿主 Tailscale 落点代理后的真实宿主 guarded 路由 | 真机厂商省电策略、真实 tailnet 跨设备路由、系统外部查看器可用性差异（模拟器可能缺少 PDF/Office/视频解码组件）、真实 Release 签名升级路径 |
| **E2** | `dsh-dev` 容器宿主验证（`127.0.0.1:3080` 映射；插件挂载 `/home/xirizhi/Projects/dsh-mobile-plugin → /workspace/dsh-mobile-plugin`） | 插件加载版本、公开 `/health`、未带 Tailscale 信任头的 `/status` 必须 401、经 Tailscale 落点代理后的 `/status`/`/host-settings`/新增 T1 端点、宿主机 manifest/公告/凭据状态 | 手机 UI 渲染与原生权限弹窗 |
| **E3** | 仅 Host/桌面端验证（remote computer、preview 管道、host-web token、Tailscale guarded 路由与单测/集成测试） | 桌面端到桌面端远程电脑、预览字节管道、host-web 一次性令牌、鉴权与权限边界 | 手机 App 对 remote computer 的参与（本就不要求） |
| **E4** | iOS 源码级降级（不要求本机构建 iOS） | 源码/配置降级口径：浏览器回环桥 `E_UNSUPPORTED`、后台上传降级、OTA `E_UNSUPPORTED`、小组件 `isSupported=false`、保活 `start()=false`、Info.plist ATS 约束 | iOS 真机安装包运行结果（无构建环境，不判失败） |

### 0.2 环境搭建与常用命令（验收前逐条执行并记录输出）

**A. Android debug APK（E1）**

```bash
cd /home/xirizhi/Projects/dsh-mobile-plugin
pnpm install --frozen-lockfile
# 启动 Metro（debug APK 需要 JS bundle）
pnpm --filter dsh-mobile-app start
# 另开终端构建并安装 x86_64 debug APK
cd apps/mobile/android && ./gradlew assembleDebug -PreactNativeArchitectures=x86_64
adb -s emulator-5554 install -r app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 reverse tcp:8081 tcp:8081
adb -s emulator-5554 shell am start -n com.dsh.mobile/.MainActivity
```

- 若模拟器未启动：`emulator -avd story-34`，等待 `adb devices` 出现 `emulator-5554 device`。
- 截图证据：`adb -s emulator-5554 exec-out screencap -p > evidence/<编号>.png`。
- 日志证据：`adb -s emulator-5554 logcat -d -v time | grep -E "ReactNativeJS|com.dsh.mobile|AndroidRuntime|DshSystem|KeepAlive" > evidence/<编号>.log`。
- 存储证据（debug 包可 `run-as`）：`adb -s emulator-5554 shell run-as com.dsh.mobile ls files databases shared_prefs`（AsyncStorage 实际落在应用私有目录，具体文件名以 `ls` 结果为准）。

**B. 本地 mock 宿主（E1 功能链路，不验证鉴权）**

```bash
cd /home/xirizhi/Projects/dsh-mobile-plugin
node packages/test-fixtures/mock-host.cjs 51887
# 模拟器内连接地址：http://10.0.2.2:51887 ；或 adb reverse tcp:51887 tcp:51887 后用 http://127.0.0.1:51887
adb -s emulator-5554 reverse tcp:51887 tcp:51887
```

- `packages/test-fixtures/mock-routes/*.cjs` 会被自动加载，已含 `feedback`、`announcements`、`goal-extras`、`jobs-follow`、`host-settings-secret` 等夹具；mock 宿主是明文 Tailscale 模式、**不校验** `x-dsh-via`/`x-dsh-tailscale-token`，因此只用于页面与交互，不用于 guarded 鉴权验收。
- mock 宿主的会话、产物、文件、上传、定时任务、子代理、统计、诊断、Agent 预设、收件箱等数据均已种子化，可直接用于页面验收。

**C. 真实宿主 guarded 链路（E1 + E2）**

真实宿主只接受 **Tailscale 落点代理** 写入的 `x-dsh-via: tailscale` + 进程内随机 `x-dsh-tailscale-token`（见 `lib/mobile/auth.js`、`lib/tailscale/trust.cjs`），不存在设备凭据/Bearer/E2EE 兼容。

```bash
# 1) 容器基础事实（E2）
docker ps --filter name=dsh-dev --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'
docker exec dsh-dev dsh --version                       # 期望 0.3.0-rc.4
docker exec dsh-dev node -p "require('/data/dsh/profiles/web/node_modules/dsh-mobile-plugin/package.json').version"  # 期望 0.5.197
docker exec dsh-dev sh -c 'readlink -f /data/dsh/profiles/web/node_modules/dsh-mobile-plugin'  # 期望 /workspace/dsh-mobile-plugin

# 2) 公开探针 vs guarded 探针（关键：health 不能证明鉴权）
curl -sS -i http://127.0.0.1:3080/api/mobile/v1/health   # 期望 200 {"ok":true,"service":"dsh-mobile-plugin",...}
curl -sS -i http://127.0.0.1:3080/api/mobile/v1/status   # 期望 401 {"ok":false,"error":{"code":"unauthorized",...}}
curl -sS -i http://127.0.0.1:3080/api/mobile/v1/host-settings  # 期望 401（直连 3080 不经落点代理）
curl -sS -i -H 'x-dsh-via: tailscale' http://127.0.0.1:3080/api/mobile/v1/status  # 期望仍 401（伪造 via 无进程内 token）

# 3) Tailscale 落点代理状态（前置条件）
curl -sS http://127.0.0.1:3080/api/relay/tailscale
# 必须 ready/running 且 forwarder 已监听；落点代理只绑宿主回环 127.0.0.1:<PROXY_PORT>
```

- **2026-12-20 实测记录**：`curl http://127.0.0.1:3080/api/relay/tailscale` 返回 `{"ok":true,"status":{"available":true,"enabled":true,"bound":true,"running":false,"online":false,"state":"stopped","error":"invalid-command"}}`，tsnet 节点本身未入网；但容器内**落点代理回环端口（当次为 `40459`，重启后端口会变，需重新探测）仍返回 guarded `/status` 200**。验收时在容器内用 Node TCP 桥把该回环端口转到 `172.19.0.2:14059`，宿主 `socat` 转到 `127.0.0.1:14059` 后 `adb reverse tcp:14059 tcp:14059`，App 填 `http://127.0.0.1:14059` 即可走真实 guarded 链路；`3080` 直连仍 401。真实入网/跨设备 `100.x` 仍属 §15 环境限制。
- **模拟器接入真实宿主**：让宿主进程的 Tailscale 落点代理监听 `127.0.0.1:<PROXY_PORT>`，然后：
  ```bash
  adb -s emulator-5554 reverse tcp:<PROXY_PORT> tcp:<PROXY_PORT>
  # App 连接页填 http://127.0.0.1:<PROXY_PORT>（不是 :3080，直连 3080 必 401）
  ```
  若插件跑在 `dsh-dev` 容器内，需先把容器内落点代理端口转发/发布到宿主回环（或在宿主直跑 DSH 实例），再 `adb reverse`。验收记录必须写明 `<PROXY_PORT>`、转发命令与进程来源。
- 真实宿主 guarded 路由证据：经落点代理请求 `/api/mobile/v1/status` 必须 200 且含 `serverTime`（number）与 `tailscaleUrls`（string[]）；`/api/mobile/v1/host-settings` 必须 200 且返回命名空间列表。**禁止仅凭 `/health` 200 判定 guarded 鉴权通过。**

**D. Host 侧测试与命令（E3）**

```bash
cd /home/xirizhi/Projects/dsh-mobile-plugin
node --test test/host-web.test.cjs test/preview-pipe.test.cjs test/preview-webapp-via.test.cjs \
  test/tailscale-auth.test.cjs test/status-tailscale.test.cjs test/session-plan-mode.test.cjs \
  test/jobs-follow.test.cjs test/host-settings-secret.test.cjs test/announcements.test.cjs \
  test/feedback.test.cjs test/mobile-feedback-route.test.cjs test/feedback-read.test.cjs
pnpm run test:packages   # 契约/协议/DTO
pnpm run test:app        # typecheck + Jest + ESLint + parity
```

**E. 通用 UI 证据**

- 每个页面至少保留：一张关键状态截图 + 对应接口的 `curl`/日志（如适用）。
- 接口类证据优先用 `curl -i` 或 `adb logcat` 中的 HTTP 状态/错误码；不要只看 UI 提示。
- 页面元素定位可用 `adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml`；React Native 的 `testID` 在部分控件上映射为 resource-id/accessibility label，可用 `grep` 查找。

### 0.3 已知设计边界（**不要误判失败**）

1. **`/jobs/start` 恒 501 `jobs-start-unsupported`**：宿主 `ctx.jobs.start` 需要具体 producer，设计上不开放手机端启动后台任务；App 只能查看任务过程、取消任务，界面显示「宿主不提供从手机端启动后台任务的能力，只能查看与取消」。验收期望就是 501 + 明确提示，不是失败。
2. **Office 走外部查看器、CSV/TSV 走内置只读表格**：`FileViewerScreen` 对 `.doc/.docx/.xls/.xlsx/.ppt/.pptx/.odt/.ods` 等 Office 文件提供「用其他应用打开」+「分享文件」兜底；`.csv/.tsv` 走内置只读表格预览（最多 200 行 × 50 列，超长截断），不做在线 Office 转换。模拟器上没有可处理 Office 的外部应用时，出现打开失败提示属预期；不要求内置 Office 渲染。
3. **iOS 是源码级降级，不构建**：iOS 无本机回环浏览器桥（`browserNative.available=false`，`E_UNSUPPORTED` 并显示 iOS 平台说明）；无后台上传（提示保持前台，不调用 keepAlive/通知）；OTA 抛 `E_UNSUPPORTED` 并提示 App Store/TestFlight；小组件 `isSupported=false`；保活 `start()` 返回 false。只做源码与单测核对（`browser-ios-fallback.test.ts` 等），不以真机结果判失败。
4. **OTA 需同签名测试包**：更新清单 `{versionCode, versionName, apkUrl, sha256, size, channel, minVersionCode, certSha256?}`；只有 `versionCode > 当前构建 597` 且 `versionCode >= minVersionCode` 才提示更新；下载后必须校验包名 `com.dsh.mobile`、版本、SHA-256 与签名证书（清单带 `certSha256` 时必须匹配）。验收需准备同签名（与当前安装 APK 同一 keystore）且 `versionCode` 更高的测试 APK；用不同签名的包应得到 `E_CERT_MISMATCH`，这是预期降级而非失败。
5. **Release keystore 是外部前提**：`apps/mobile/android/app/build.gradle` 从 `keystore.properties` 或 `DSH_RELEASE_*` 环境变量读取真实 release keystore，缺少时 release 构建明确失败，不回退 debug keystore；**不能用 debug 包冒充 release 签名验收**。本机仅有 `debug.keystore`，Release 签名验证需等仓库外真实 keystore 提供。
6. **dsh-dev 容器实际版本是 DSH 0.3.0-rc.4**（不是仓库依赖里锁的旧代 0.1.1-rc.2；插件运行期通过 `ctx.get(...)`/网关调用宿主服务）。容器内 `node_modules` 与宿主的版本差异是已知风险，不按仓库旧 `node_modules` 证据判定宿主行为。
7. **模拟器需 `adb reverse` 到宿主 Tailscale 落点代理**：模拟器访问 `10.0.2.2:3080` 或 `127.0.0.1:3080` 都是直连宿主 web 端口，没有 Tailscale 信任头，`/status` 必 401；必须把落点代理端口映射到模拟器（`adb reverse` + `http://127.0.0.1:<PROXY_PORT>`）。当前 dsh-dev 内 Tailscale 节点 `invalid-command` 未入网，但落点代理回环端口可用（实测真实 guarded `/status` 200），经 TCP 转发即可验收。
8. **`/health` 公开，不能证明 guarded 鉴权**：验收 guarded 必须用 `/status` 或 `/host-settings`（未带信任头 401、经落点代理 200）。
9. **remote computer 是桌面端到桌面端**：见 `docs/remote-computer.md`；手机 App 不参与，parity 口径为 Host-only，验收只用桌面端/插件控制台/Node 测试。
10. **扩展窗口不恢复扩展/插件市场域**：内置浏览器可打开宿主 web 页面与扩展页面 fixture，验收以宿主 web 实际页面为准；不要求恢复扩展目录/开发包/插件市场屏幕。
11. **目标自动续跑**：`goals.create` 后宿主 `goal-round-driver` 可能自动排队后续轮次（默认上限 256）；验收时创建目标后应观察轮次增长，用「暂停」或「清除」停止自动轮次，不把自动续跑当异常。
12. **计划模式按 preset 挂载**：`standard/ptc/cordis` 预设可用；`minimal/chat` 预设没有 plan-mode，`/session/plan-mode` 应返回 `503 plan-unavailable`，App 显示「不可用」且开关禁用，**不能伪造成功**。
13. **宿主设置密钥环境来源不可覆盖**：`source` 为 `env`/`project-env`/`user-env` 时 `POST /host-settings/secret` `set` 返回 `409 credential-source-env`；`unset` 允许但来源仍是环境变量（`configured:true`）。这是设计边界，不是保存失败。
14. **公告默认空列表**：宿主 `announcements.json` 缺失/畸形返回 `{ok:true, items:[]}`；App 显示「暂无公告」，不是加载错误；过期条目被宿主和客户端双重过滤。
15. **反馈特殊拒绝**：自检/探针内容返回 `400 feedback-self-test`；只有状态读数没有真人描述返回 `400 feedback-status-only`；提交间隔 <1.5s 或 5 条/分钟触发 `429 feedback-rate-limited`（带 `retryAfterMs`）；这些是预期校验/限流，不是功能失败。
16. **`/session/goal` 的 `create` 不带 `ref`**，`edit/pause/resume/complete/clear` 必须带 `{id,revision}` CAS；`GOAL_STALE_REVISION`/冲突显示「目标已被其他操作更新，已刷新，请重试」并刷新投影。
17. **`/upload/chunk` v3 二进制与旧 JSON 分片**：新宿主协商 `wire:'bin'`（4MB 起步 / 6MB 上限，pipeline 4），老宿主无 `wire` 走 JSON 分片；`window-exceeded` 不可恢复、`unknown-upload`/`bad-offset`/`wire-mismatch` 等可重新 begin 一次。验收 mock-host 与真实宿主分别记录协商结果。
18. **`/host-web` 无令牌降级**：宿主无法获取 launch token 时返回 `{ok:true, available:false, reason:'no-launch-token'}`，App 显示「宿主网页版暂不可用」；不缓存 token，每次进入重新获取。

---

## 1. Shell / 启动引导 / Splash / OnboardingReplay

> 页面/组件：`apps/mobile/App.tsx`、`src/components/SplashOverlay.tsx`、`src/screens/OnboardingScreen.tsx`、`src/screens/settings/OnboardingReplayScreen.tsx`、`src/navigation/RootNavigator.tsx`。
> 主要环境：E1（E4 仅记录 iOS 继承同一 JS 逻辑）。

#### SHELL-01 冷启动 Splash 覆盖层（P0｜E1）
- **前置**：已安装 debug APK；应用进程完全退出（`adb shell am force-stop com.dsh.mobile`）。
- **步骤**：启动 App，观察冷启动前约 0.7s 的全屏品牌层；同时看 `logcat` 是否有动画/异常报错。
- **预期**：全屏覆盖显示「AI-HUB」与副标题、圆环/方块 Animated 淡入缩放（约 700ms）；不接收点击、无按钮；结束后自动消失，不拦截后续页面；`onFinish` 只触发一次（不会因重复回调闪回）。
- **边界/错误/降级**：系统开启「移除动画（reduce motion）」时跳过位移动画，短暂停顿（约 60ms）直接结束；动画回调异常有 1200ms 兜底超时，不会卡在启动层。
- **证据**：启动瞬间截图 `evidence/SHELL-01-splash.png`；`adb logcat -d | grep -i "splash\|ReactNativeJS.*Error"` 无异常。

#### SHELL-02 首次启动 3 页引导（P0｜E1）
- **前置**：清除 App 数据或重置引导标记（`adb shell pm clear com.dsh.mobile` 后首次启动；或卸载重装）。此状态下 `dsh.onboarding.v1` 未标记。
- **步骤**：冷启动后进入引导页；依次点「下一步」经过 3 页（欢迎/连接 Tailscale 宿主/会话与交付），观察页码圆点与顶部「跳过」；在第 3 页点「开始使用」。
- **预期**：显示「第 1 步 / 共 3 步」徽标、三页标题/正文/提示；页码圆点 3 个、当前页高亮加宽；第 3 页主按钮变为「开始使用」；完成后写入 `markOnboardingDone()` 并进入正常导航（未连接时进入 `Connect` 连接页，不是直接进会话列表）。
- **边界/错误/降级**：标记写入失败时仍进入后续页面（不阻塞）；快速双击「下一步/开始使用」只生效一次（busy 防重）；引导完成前不出现底部导航/设置入口。
- **证据**：三页截图 `evidence/SHELL-02-p1..p3.png`；重启 App 后不再出现引导（重新冷启动截图对照）。

#### SHELL-03 引导跳过与完成持久化（P0｜E1）
- **前置**：再次 `pm clear` 恢复到未完成引导状态。
- **步骤**：进入引导第 2 页点右上角「跳过」；等进入连接页后杀进程重启 App。
- **预期**：跳过立即进入后续页面；重启后不再展示引导；`markOnboardingDone` 已持久化（`isOnboardingDone()` 为 true）。
- **边界/错误/降级**：Android 物理返回键：非首页回到上一页，首页交给系统默认（不崩）；横竖屏切换时当前页重新对齐，不跳回首页。
- **证据**：跳过流程截图；重启后首屏截图；`adb logcat` 无崩溃。

#### SHELL-04 设置页「重新查看引导」入口与 replay 语义（P1｜E1）
- **前置**：已完成首次引导并连接宿主（mock 或真实）。
- **步骤**：进入设置 → 引导分组 → 点「重新查看引导」；逐页浏览，最后分别测试一次「跳过」与一次「开始使用」。
- **预期**：打开引导页（3 页相同内容），底部提示「完成或跳过都会返回设置。」；无论完成或跳过都 `goBack()` 返回设置页；不写也不清除首次启动标记；从设置返回后应用不会重新进入首次引导；再次杀进程启动仍直接进入主界面（如果有已连接会话则直接 Sessions/连接页，取决于会话状态）。
- **边界/错误/降级**：引导页返回键在第 2/3 页回到上一页，第 1 页返回设置；快速连点按钮只触发一次返回。
- **证据**：「重新查看引导」入口截图、replay 页截图、返回设置截图；杀进程重启后截图。

#### SHELL-05 导航门控：未连接 → Connect；已连接 → 主栈（P0｜E1）
- **前置**：A) 无已保存会话（`pm clear` 后跳过引导）；B) 成功连接一个宿主后保存会话。
- **步骤**：分别冷启动观察首屏；在 B 状态杀进程重启。
- **预期**：A 状态显示 `ConnectScreen`（无底部 Tab、无设置返回键）；B 状态直接进入主栈 `Sessions`（`RootNavigator` 依据 `active` 切换）；`ready` 未完成时显示内置加载屏（AI-HUB + ActivityIndicator），不闪白屏。
- **边界/错误/降级**：AsyncStorage 读取失败时 `ready` 仍置 true、按无会话处理进入 Connect；已保存会话数据损坏不影响启动崩溃（容错解析）。
- **证据**：两种首屏截图、`logcat`。

#### SHELL-06 主题跟随系统与全局外观一致性（P1｜E1）
- **前置**：设备系统为浅色或深色；App 内设置页可切换外观。
- **步骤**：设置 → 外观选「跟随系统」，切系统深浅色（`adb shell cmd uimode night yes|no`），再分别切「浅色」「深色」。
- **预期**：跟随系统时页面背景/卡片/文字/StatusBar 随系统切换；选浅色/深色后固定，重启保持；主要保留屏幕（Connect/Onboarding/Sessions/Chat/Settings/各 Wave2 页面）均按主题渲染（`useThemedStyles`），无残留写死浅色背景导致的白底白字/看不清。
- **边界/错误/降级**：偏好保存失败显示「保存外观设置失败：…」并保持原值，不崩溃。
- **证据**：系统深浅与 App 内三档截图、重启后截图；`settings-appearance`、`settings-theme-light/dark/system` 节点。

#### SHELL-07 语言切换与 Accept-Language（P1｜E1）
- **前置**：已连接宿主；可抓到宿主侧请求头（mock 宿主配合宿主抓包或 tcpdump）。
- **步骤**：设置 → 语言切到「English」，查看设置/会话/聊天等主要页面；抓一次普通请求、一次上传分片或 SSE 的 `Accept-Language`；杀进程重启确认语言保持；切回「简体中文」。
- **预期**：主要保留屏幕文案切为英文（字典 `en.ts` 覆盖），再切回中文正常；`Accept-Language` 随之变为 `en`/`zh-CN`（普通请求、上传分片、SSE 均携带）；偏好持久化。
- **边界/错误/降级**：未知 locale 回退 `zh-CN`；语言保存失败显示「保存语言设置失败：…」并保持原值。
- **证据**：中/英界面对照截图、抓包输出（`tcpdump -A -s0 -i any 'tcp port 51887' | grep -i accept-language`）、`__tests__/i18n.test.ts` 结果。

---

## 2. 连接页（ConnectScreen）

> 页面：`apps/mobile/src/screens/ConnectScreen.tsx`；逻辑：`src/state/AppContext.tsx`、`src/api/client.ts`、`src/types/session.ts`。
> 主要环境：E1 + E2（真实 guarded 路由需落点代理）。

#### CONN-01 空地址校验与按钮状态（P0｜E1）
- **前置**：无已保存会话，处于连接页。
- **步骤**：不输入任何内容，观察主按钮；尝试点击并检查是否触发网络请求。
- **预期**：主按钮禁用且显示「连接 Tailscale 宿主」；无请求发出；页面有地址占位 `http://100.x.x.x:48945` 与 Tailscale 配置说明。
- **边界/错误/降级**：程序化提交空字符串时显示「请先填写宿主的 Tailscale 地址」；输入后校验错误自动清除。
- **证据**：截图 `evidence/CONN-01.png`；`logcat` 无请求/崩溃。

#### CONN-02 主地址连接成功（P0｜E1/E2）
- **前置**：宿主 Tailscale 落点代理可用（见 0.2-C）；模拟器已 `adb reverse tcp:<PROXY_PORT> tcp:<PROXY_PORT>`；mock 场景可用 `http://10.0.2.2:51887`。
- **步骤**：在地址栏输入 `http://127.0.0.1:<PROXY_PORT>`（或 mock 地址），点「连接 Tailscale 宿主」。
- **预期**：按钮变「连接中…」且不可重复提交；请求 `GET /api/mobile/v1/status` 返回 200；保存会话（`authMode:'tailscale'`、`instanceId`、`hostName`、`hostPlatform`、`baseUrl`）后重置导航进入 `Sessions`；重启 App 直接进入主栈（无需重连）。
- **边界/错误/降级**：输入不带协议（`100.x.x.x:48945`）会补 `http://` 并截断路径/尾斜杠；失败不落盘，不产生半截会话。
- **证据**：连接成功截图、`evidence/CONN-02-logcat.log` 中的 `/status` 200、重启后截图；宿主侧 `/status` 200 响应（含 `serverTime`）。

#### CONN-03 备用地址添加/校验/删除与持久化（P0｜E1）
- **前置**：处于未连接的连接页（`ConnectScreen` 只在无 active 会话时渲染；备用地址在本页编辑，连接时作为 `manualBackupUrls` 写入会话）。
- **步骤**：先在主地址输入框填一个可用地址（或不可达地址，配合 CONN-05）；在「备用地址」输入框依次输入：空、非法地址 `ftp://x`、与主地址相同、重复地址、合法地址 `http://100.64.0.11:48945`；点「添加」；再点某条右侧「删除」；连接成功后进入设置页查看「备用地址 N 个」；杀进程重启后检查会话是否保留备用地址（设置页宿主信息），如需编辑再次断开后重进连接页。
- **预期**：非法地址（含 `ftp://x` 等显式非 http/https scheme）提示「备用地址无效，请填写 http:// 或 https:// 开头的地址」，不加入列表且不触发任何网络请求；与主地址相同提示「备用地址不能与主地址相同」；重复提示「该备用地址已在列表中」；合法地址加入本地列表（显示在备用地址区）；删除后立即从列表移除；连接成功后备用地址随会话持久化（设置页显示数量），重启后仍保留。添加按钮在输入为空时置灰（或不可点击）。
- **边界/错误/降级**：`normalizeTailscaleUrl` 拒绝显式非 http(s) scheme（`ftp://`、`file://` 等）并补全裸 `host:port` 为 `http://`；列表去重由 `mergeBackupBaseUrls` 保证；未连接时 `active` 为 null，删除只更新本地列表（`setBackupBaseUrls` 不调用），不会报错；未连接成功前不写入存储。**实现边界**：本页只展示「备用地址」编辑区，`active && refreshConnection` 的「刷新备用地址」入口在未连接态不会渲染，不要误判为缺失；候选回写通过连接/刷新连接路径验证（CONN-04）。
- **证据**：各错误提示截图、添加/删除后截图、连接后设置页备用数量截图、重启后截图；App 测试 `apps/mobile/__tests__/connect-resilience.test.tsx`（`normalizeTailscaleUrl` 拒绝 `ftp://x`/`ftp://100.64.0.1:48945`/`file:///etc/passwd`、手动备用地址合并、ConnectScreen backup management 用例）。

#### CONN-04 宿主候选 `tailscaleUrls` 自动回写（P0｜E1/E2）
- **前置**：真实宿主 `/status` 返回 `tailscaleUrls`（来自 Tailscale 状态/用户配置，且不含 LAN/relay/customRoutes）；`/status` 中可预设多条候选（如 1 条备用）。
- **步骤**：在连接页先手动添加一条备用地址（可选）；用主地址连接（可让宿主配置两条 Tailscale 地址）；连接后进入设置页查看宿主信息「备用地址」数量；杀进程重启核对持久化；在测试/单测层面调用 `refreshConnection()` 验证再次拉取 `/status` 并合并候选。
- **预期**：App 仅消费 `/status.tailscaleUrls`，不读取 `manualLanUrl`/`relayUrl`/`customRoutes`；连接后 `buildSessionFromStatus` 合并顺序为「手动备用地址在前、宿主候选在后」，去重且排除主地址；设置页备用地址数量与合并结果一致；`refreshConnection()` 成功时重新拉 `/status` 并更新会话/候选，失败返回连接错误分类（可由调用方显示错误）。
- **边界/错误/降级**：坏 URL（显式非 http(s) 如 `ftp://`、空 host 等）由 `normalizeTailscaleUrl` 丢弃，不进入备用列表；无 Tailscale 地址时 `tailscaleUrls=[]`，不把 relay/LAN 误当候选；**实现边界**：连接页仅在未连接态显示，`active && refreshConnection` 的「刷新备用地址」UI 入口在该状态不渲染，候选回写按连接/`refreshConnection` 逻辑与单测验收（不把不可见的刷新按钮判为失败）。
- **证据**：`curl` 获取 `/status` 的 `tailscaleUrls` 输出、设置页备用地址数量截图、`test/status-tailscale.test.cjs` 输出、App 测试 `apps/mobile/__tests__/connect-resilience.test.tsx`（只消费 `tailscaleUrls`、拒绝非 http(s) scheme、候选合并用例）。

#### CONN-05 主地址失败自动回退备用地址（P0｜E1）
- **前置**：主地址指向不可达端口（如 `http://127.0.0.1:9`），备用地址为可用 mock 或真实宿主地址。
- **步骤**：在连接页添加备用地址；主地址填不可达地址后点连接；观察日志/错误。
- **预期**：`MobileClient` 按顺序尝试 `[baseUrl, ...backupBaseUrls]`；主地址失败后自动切换备用地址并成功连接；成功后会话 `baseUrl` 回写为成功的备用地址、`backupBaseUrls` 去掉已选中的地址；重启保持。
- **边界/错误/降级**：所有候选失败时按最后一次/主地址错误分类显示错误；不把失败地址持久化；`onSessionPatch` 回写时机与持久化一致。
- **证据**：mock 宿主访问日志/模拟器 `logcat`（两次请求顺序）、连接成功截图、连接后设置页 baseUrl/备用数量截图；`connect-resilience.test.tsx` 中「主地址不可达时自动切换备用并回写会话」。

#### CONN-06 连接错误分类与重试（P0｜E1）
- **前置**：准备四类地址/响应：不可达/断网；超时（慢响应）；401/403（直连 3080 或错误 token）；5xx/429；其它 4xx（如 404 路由）。
- **步骤**：依次输入这些地址并点连接，观察错误框文案、是否显示「重试连接」、错误详情与提示行。
- **预期**：
  - 网络不可用/无法连接 → 「网络不可用或无法连接到宿主，请检查网络与 Tailscale 后重试。」+ 可重试；
  - 超时 → 「连接宿主超时，请稍后重试。」+ 可重试；
  - 401/403 → 「宿主拒绝了这次连接（身份未通过），请检查 Tailscale 身份后再试。」+ **不可重试**（不显示重试按钮）；
  - 5xx/429 → 「宿主暂时出错，请稍后重试。」+ 可重试；
  - 其它 4xx → 「请求未被宿主接受，请检查地址与配置。」+ 不可重试。
- **边界/错误/降级**：直连 `127.0.0.1:3080` 必为 401 身份错误（证明 guarded 生效）；输入修改后错误自动清除；快速重复点击只发一次请求；`appError` 可点「知道了/关闭」清除。
- **证据**：各错误类型截图；`adb logcat` 状态码；`curl -i` 对照（3080 直接 `/status` 401）。

#### CONN-07 地址规范化与非法输入（P1｜E1）
- **前置**：连接页可用。
- **步骤**：输入 `http://100.64.0.10:48945/`、`100.64.0.10:48945`、`https://ts.example.com/`、`ftp://x`、带路径 `http://100.64.0.10:48945/abc?x=1`，观察连接请求/错误。
- **预期**：合法 http(s) 地址规范化为 origin（补协议、去尾斜杠、截断路径/查询）；`ftp://x`、`file:///...` 等显式非 http/https scheme 被 `normalizeTailscaleUrl` 直接拒绝（不再把 scheme 当 host 补成 `http://`），连接页显示无效提示（「请输入 Tailscale 入口地址，例如 http://100.x.x.x:48945」/输入校验提示），**且不发起任何网络请求**（宿主/mock 无 `/status` 请求）。
- **边界/错误/降级**：`normalizeTailscaleUrl` 对 `http://`/`https://` 空 host、`http:///x`、非串、超长输入返回空或截断，不崩溃；裸 `host:port` 仍补 `http://`；`ftp://...` 失败属于输入无效，不应产生网络请求，也不应显示为服务端 4xx。
- **证据**：输入与无效提示截图、`logcat` 无 `/status` 请求；App 测试 `apps/mobile/__tests__/connect-resilience.test.tsx` 的「地址归一化拒绝非 http/https scheme 与空 host，裸 host:port 仍补 http」用例（覆盖 `ftp://x`、`ftp://100.64.0.1:48945`、`file:///etc/passwd`、`http://`、`https://`、`http:///x`、`example.com:48945`）。

#### CONN-08 时钟校准（`serverTime` / clock offset）（P1｜E1/E2）
- **前置**：真实宿主 `/status` 返回 `serverTime`；设备时间与宿主相差一个测试偏移（可通过设置设备时间或改宿主返回验证）。
- **步骤**：连接成功后取 `/status` 的 `serverTime`，在 App 中触发一条依赖相对时间的展示（如定时任务下次运行/更新时间）；重启 App 检查偏移仍保留；构造 `/status` 无 `serverTime` 的 mock 响应。
- **预期**：连接/刷新时计算 `clockOffsetMs = Math.round(serverTime - 本地接收时刻)` 并随会话持久化；无 `serverTime` 时不覆盖已保存偏移（首次则保持 0），不因时间差造成业务顺序/时间显示错乱。
- **边界/错误/降级**：设备墙钟前后跳变时已校准时间应跟随单调时钟锚点，不随墙钟跳变；重新校准确认恢复；`clockOffsetMs` 仅用于本地时间校准，不改变业务顺序。
- **证据**：`curl` `/status` 的 `serverTime`、`connect-resilience.test.tsx` 中 `clock calibration` 用例输出、设备与宿主时间对比记录。

#### CONN-09 统一重试策略与幂等（P1｜E1）
- **前置**：mock 宿主提供 `failonce` 场景（首次 503）；准备断网/恢复。
- **步骤**：发送含 `failonce` 的聊天消息，观察是否自动重试一次；对普通写操作（如重命名、删除、保存设置）注入一次 500，观察是否不盲目重试；对被 408/429 失败的 GET/上传分片观察退避。
- **预期**：仅 GET、`fileRead`/range 下载、上传分片、带幂等键的 `session/send` 自动重试；`session/send` 重试复用同一 `clientMessageId`（宿主幂等去重，不产生重复消息）；普通写操作不自动重试；重试按指数退避（可注入时钟单测验证）。
- **边界/错误/降级**：重试耗尽后按普通错误展示；401/403/400 不重试；重试期间 UI 显示 busy/队列，不重复提交。
- **证据**：mock 宿主日志（同一 `clientMessageId` 两次）、`connect-resilience.test.tsx` 重试用例、`client-core.test.ts` 输出。

#### CONN-10 会话持久化与单宿主语义（P0｜E1）
- **前置**：已成功连接宿主。
- **步骤**：杀进程重启；进入设置页查看宿主信息；返回连接页/断开重连。
- **预期**：重启后自动进入主栈，`active` 会话保持；`instanceId`、`hostName`、`baseUrl`、`hostPlatform`、`apiVersion` 与 `/status` 一致；只保留当前一个 Tailscale 宿主（旧多宿主/添加另一台宿主入口不存在）；设置页「断开连接」需 Alert 确认，确认后清除当前会话并回到 Connect。
- **边界/错误/降级**：无宿主时设置页显示「尚未连接宿主」且可返回；存储损坏不崩溃；断开后通知/保活/小组件状态不伪造。
- **证据**：重启截图、设置页宿主信息截图、断开确认框与 Connect 截图。

#### CONN-11 设置页宿主信息与 API 版本（P1｜E1）
- **前置**：已连接宿主。
- **步骤**：进入设置 → 宿主信息卡；对照 `/status` 响应。
- **预期**：卡片标题「当前宿主」，字段为「名称」（`hostName`）、「实例号」（`instanceId`）、「主连接地址」（`baseUrl`）、「备用地址」（`{count} 个` 或「无」）、「宿主平台」（`hostPlatform`，缺失显示「未提供」）、「协议版本」（固定「Tailscale 直连（明文 JSON）」）、「宿主 API」（来自 `/status.apiVersion`，未返回时显示「…」、请求失败显示「读取失败：{error}」）；第二张卡片标题「Tailscale 身份」，显示「认证方式」=「tailnet 成员身份（宿主信任 x-dsh-via: tailscale）」与「配对 / E2EE」=「已砍掉」。
- **边界/错误/降级**：`/status` 请求失败时 API 版本显示「读取失败：{error}」文案，不阻塞其他设置项；平台缺失显示「未提供」；设置页的「配对 / E2EE：已砍掉」是展示口径，不代表仍有配对功能。
- **证据**：设置页截图、`curl /status` 字段对照。

#### CONN-12 断开连接与重新连接（P2｜E1）
- **前置**：已连接宿主；记录原地址与备用列表。
- **步骤**：设置页滚到底部点「断开连接」→ 确认；在 Connect 重新填写同一地址连接；观察数据是否恢复。
- **预期**：确认后清除当前会话并跳转 Connect；重新连接后重新拉取 `/status`、回写地址与备用列表、恢复会话/工作区等数据（本地草稿/模板/标签不因断开被清空）。
- **边界/错误/降级**：取消确认不改变状态；断开后旧的客户端实例不再轮询（无后台报错）；重新连接失败留在 Connect 并显示分类错误。
- **证据**：断开前后截图、本地设置页草稿计数保留截图。

---

## 3. 设置页壳与基础设置（SettingsScreen）

> 页面：`apps/mobile/src/screens/SettingsScreen.tsx`、`src/screens/settings/settingsModel.ts`、`SettingsControls.tsx`、`OnboardingReplayScreen.tsx`。
> 环境：E1；通知/保活/小组件/隐私/OTA/反馈/公告子页的细节测试在后续章节。

#### SET-01 设置页分组与全部入口可达（P0｜E1）
- **前置**：已连接宿主，处于设置页。
- **步骤**：自上而下检查卡片与分组，逐个点入并返回：
  - 宿主信息、Tailscale 认证信息；
  - 外观（跟随系统/浅色/深色）、语言（简体中文/English）；
  - 过程播报开关；
  - 通知 → 通知设置；
  - 保活与小组件 → 后台保活、桌面小组件；
  - 隐私与清理 → 权限与隐私，以及下方「本地数据」卡片；
  - 反馈与公告 → 反馈、公告；
  - 更新 → 检查更新；
  - 引导 → 重新查看引导；
  - 功能 → Agent 预设、使用统计、定时任务、管理工作区、收件箱；
  - 宿主与模型 → 宿主设置、本机画像、模型渠道、模型能力、连接诊断；
  - 关于；底部「断开连接」。
- **预期**：每个入口都能进入对应真实屏幕（不是占位屏/空白），返回后回到设置页；无当前不纳入范围的功能入口（配对/E2EE/多宿主/Git/技能/插件市场/扩展/语音/插件自更新；本机 Agent 为暂缓项，本轮也没有入口）。
- **边界/错误/降级**：无 `active` 时设置页显示「尚未连接宿主」空态并可返回；主题/语言切换后入口文案同步刷新。
- **证据**：设置页长截图/分段截图 + 各子页首屏拼图；`grep` 确认导航路由存在（`settingsRoutes.test.js` 通过）。

#### SET-02 外观切换与持久化（P1｜E1）
> 详见 SHELL-06；此处验收设置壳内覆盖与错误提示。
- **前置/步骤**：见 SHELL-06；同时测试快速连续切换与 `setPreference` 抛错路径（可 mock 存储失败）。
- **预期**：当前选择高亮（`ChoiceChip` selected）；切换后立即全页面换肤；错误时显示「保存外观设置失败：…」且不回退当前值。
- **边界/错误/降级**：`prefBusy` 期间按钮禁用防并发；重新进入设置显示持久化后的选择。
- **证据**：`settings-theme-*` 选中态截图、存储失败错误截图（可用 Jest 模拟或断掉存储）。

#### SET-03 语言切换与持久化（P1｜E1）
> 详见 SHELL-07；验收 `settings-locale-*`、错误文案与重启保持。
- **前置/步骤**：切换 zh-CN/en 并检查设置/连接/聊天/文件/浏览器等页面文案，再切换回来。
- **预期**：`zh-CN`/`en` 选择高亮；文案切换完整；`Accept-Language` 同步；保存失败显示「保存语言设置失败：…」。
- **边界/错误/降级**：WebView/浏览器错误文案与 OTA 错误文案均有中英文 key（见 `settings-system.test.tsx` 断言）。
- **证据**：中/英截图、抓包、`__tests__/i18n.test.ts`。

#### SET-04 过程播报开关（P1｜E1）
- **前置**：连接宿主（mock 路由 `narration` 支持 GET/POST）。
- **步骤**：进入设置查看过程播报卡片；打开开关；等保存完成后杀进程重进确认；模拟 GET 失败后点重试。
- **预期**：初始读取 `GET /narration` 显示「已开启/已关闭」；切换调用 `POST /narration {enabled}` 并提示「已开启过程播报」/「已关闭过程播报」，副文案更新；失败显示「过程播报状态读取失败：…」/切换失败文案、可重试；开关在 busy/未加载/错误时禁用。
- **边界/错误/降级**：非布尔 body 由宿主回 400，App 显示错误并保持原值；并发点击不重复提交（seq 防旧响应覆盖）。
- **证据**：开关前后截图、mock 宿主请求日志/`test` 中 narration 集成测试输出。

#### SET-05 本地数据概览与清理（P0｜E1）
- **前置**：本机存在会话草稿、提示词模板、书签/标签、outbox、上传续传记录（先各制造 1 条：聊天输入未发送、保存模板、给会话加书签/标签、断网发送入 outbox、上传中断生成 resume）。
- **步骤**：进入设置 → 本地数据；核对三行统计（含「上传续传记录 N 条」）；依次点「清理草稿」「清理提示词模板」「清理书签与标签」「清理全部本地数据」，每次查看确认弹窗并确认。
- **预期**：三行统计准确（草稿/模板、书签/标签/待发送、上传续传）；对应计数为 0 时按钮禁用；确认弹窗包含对应数量和「仅影响本机」说明；确认后统计刷新并提示「已清理会话草稿/提示词模板/书签与标签/全部本地数据」；清理全部后草稿/模板/书签/标签/上传续传归零，outbox 与凭据不受影响（设计说明：清理不触碰宿主会话、凭据与 outbox）。
- **边界/错误/降级**：`readLocalDataSummary` 失败显示「本地数据读取失败：…」+重试；清理失败显示「清理本地数据失败：…」并保留数据；清理进行中按钮/重试禁用；`localData` 未加载时按钮禁用。
- **证据**：清理前后截图、确认弹窗截图、清理后设置页与隐私页统计对照；`localData.test.ts` / `settingsShell.test.ts` 输出。

#### SET-06 关于与版本信息（P2｜E1）
- **前置**：设置页。
- **步骤**：查看「关于」卡片。
- **预期**：显示 App 名 `AI-HUB`、版本 `0.5.178 (597)`、应用描述；与 `apps/mobile/package.json`、`src/version.ts` 一致。
- **边界/错误/降级**：版本为静态常量，不依赖网络；构建号缺失不显示 `undefined`。
- **证据**：关于卡片截图；`version.ts`/`package.json` 对照。

#### SET-07 设置页主题/语言下的空态与断开按钮（P2｜E1）
- **前置**：已连接/无连接两种状态。
- **步骤**：从主栈进入设置后断开连接；重新进入（如可进入无主机状态）观察空态；检查底部断开按钮样式与确认弹窗。
- **预期**：无连接时空态文案居中显示且返回按钮可用；断开按钮为危险色、确认弹窗标题/正文包含宿主名与「取消/断开连接」；确认后回到 Sessions 并重置到 Connect。
- **边界/错误/降级**：`removeSession` 返回 Promise 失败不崩溃；重复点击确认只执行一次。
- **证据**：空态截图、确认弹窗截图、断开后导航栈截图。

---

## 4. 会话列表（SessionsScreen）

> 页面：`apps/mobile/src/screens/SessionsScreen.tsx`、`src/storage/sessionPrefs.ts`、`src/storage/sessionDrafts.ts`、`src/storage/sessionStore.ts`。
> 环境：E1（mock 或真实宿主）。mock 宿主已种子化活跃/归档会话与正文检索数据。

#### SESS-01 会话列表加载与实时事件刷新（P0｜E1）
- **前置**：已连接宿主；mock 宿主运行；进入 `Sessions`。
- **步骤**：观察首屏加载态与会话行；在宿主侧触发一次会话事件（mock 可通过发送消息/或让另一客户端操作），观察列表是否自动更新；下拉刷新一次。
- **预期**：首屏显示加载指示，随后列出会话标题、更新时间、状态徽标（运行中/待处理/失败/已完成/置顶/定时/子代理/已归档）、未读圆点与阅读位置（第 N 轮 · 状态 · 时间）；`/events/stream` 连接后列表自动刷新（设备事件流，断线退避重连 + 15s 兜底轮询）；下拉刷新触发 `rev` 条件拉取，内容未变时只回 `unchanged` 不重绘。
- **边界/错误/降级**：加载失败显示错误 + 重试；无会话显示空态；事件流断开时顶部显示连接状态（重连中），不影响手动刷新；重复事件不产生重复会话行。
- **证据**：列表截图、`logcat` 中 `/sessions` 与 `/events/stream` 连接日志、下拉刷新前后截图；`mock-host.integration.test.js` 设备事件流用例。

#### SESS-02 活跃/已归档切换与清理归档（P0｜E1）
- **前置**：mock 宿主有归档会话。
- **步骤**：切到「已归档」视图，滚动加载更多；点「清理已归档」并确认；回到活跃视图。
- **预期**：已归档视图分页加载（不一次拉全部，`archived:true,limit:50`）；清理归档前弹出确认，确认后调用 `POST /api/mobile/v1/workspace/clear-archived {confirm:true}`，归档列表刷新、提示清理数量（`deleted`），活跃列表不受影响；取消不执行。
- **边界/错误/降级**：接口失败显示错误并可重试；已归档为空显示空态；清理中防重复提交；宿主不支持永久清理时原样展示宿主错误。
- **证据**：归档视图/确认框/清理后截图、`logcat` 请求与响应。

#### SESS-03 会话行操作菜单（重命名/置顶/归档/分支/移动/书签/标签）（P0｜E1）
- **前置**：活跃列表至少 1 条会话。
- **步骤**：点会话行 `⋯` 打开操作菜单，依次测试「重命名」「置顶」「归档」「创建分支」「移动到工作区」「添加书签」「编辑标签」；每步后刷新/杀进程重启确认持久化。
- **预期**：重命名弹窗提交后调用 `/session/rename`，标题即时更新并同步聊天页标题；置顶切换后行出现置顶标记与排序变化；归档后从活跃列表消失并出现于已归档；创建分支调用 `/session/fork` 并推入新会话页；移动到工作区调用 `/workspace/move-session` 并标记当前工作区；书签/标签存本机（`dsh.mobile.session-bookmarks.v1`/`dsh.mobile.session-tags.v1`）并显示 `书签` Badge 与前 5 个标签 + `+N`。
- **边界/错误/降级**：标签每会话最多 10 个、每个 ≤20 字，超限提示/截断；保存失败提示「书签保存失败：…」/「标签保存失败：…」；空名称/重复分支名等宿主错误按中文提示显示；操作中防重复点击。
- **证据**：各操作前后截图、重启后书签/标签仍在、`sessionPrefs.test.ts` 输出。

#### SESS-04 书签与标签筛选（P1｜E1）
- **前置**：存在带书签与标签的会话。
- **步骤**：打开「只看书签」开关；点标签 chip 过滤；选择无结果组合；点「清空筛选」。
- **预期**：筛选作用于活跃/已归档可见行；无结果显示「没有匹配的会话」+「清空筛选」；清空后恢复全量列表；筛选状态与标签 chips 展示当前选项。
- **边界/错误/降级**：多标签筛选与书签开关叠加时按交集过滤；筛选不触发额外网络请求；标签变化后 chips 即时更新。
- **证据**：筛选前后截图、无结果空态截图。

#### SESS-05 宿主正文检索（P1｜E1）
- **前置**：mock 宿主有历史消息（s-history 等）。
- **步骤**：在列表搜索框输入关键词（例如 mock 会话正文中的词），等待防抖后查看结果；搜索无匹配词；清空搜索。
- **预期**：调用 `/session/search` 返回宿主命中片段，与标题匹配合并展示；展示匹配度/片段；无匹配显示空态；清空恢复原列表；搜索失败原样展示错误并可重试。
- **边界/错误/降级**：输入快速变化时旧响应被丢弃（seq/防抖）；过长 query 由宿主 400 时显示错误；搜索不破坏当前活跃/归档切换。
- **证据**：搜索前后截图、`logcat` `/session/search` 请求与返回。

#### SESS-06 未读与阅读位置（P1｜E1）
- **前置**：宿主存在带 `completed`/`lastTurnError`/`lastTurn` 的会话（mock fixture 已种子化）。
- **步骤**：查看行上未读圆点/「未读」徽标与「第 N 轮 · 状态 · 时间」；进入该会话返回列表；再次刷新。
- **预期**：成功/失败未读分色显示；进入会话调用 `/session/read` 推进水位后未读标记消失，但轮次信息保留；返回聊天时 `useFocusEffect` 强制刷新列表。
- **边界/错误/降级**：`/session/read` 失败不影响进入聊天；无 `lastTurn` 时不显示阅读位置；未读状态与 `completed`/`lastTurnError` 字段一致，不本地臆造。
- **证据**：列表未读截图、进入后返回截图、`logcat` `/session/read` 请求。

#### SESS-07 新建会话与工作区选择（P1｜E1）
- **前置**：宿主有已登记工作区；另准备一个「无工作区」的 mock 场景（`/workspaces` 返回空 items）。
- **步骤**：点「＋ 新会话」打开「选择工作区」弹窗；查看工作区名称/路径；选择一个工作区并创建；进入新会话后观察会话列表出现新行；切到无工作区场景，再点「＋ 新会话」，查看空态提示与底部按钮，点「管理工作区 / 添加新工作区」。
- **预期**：弹窗调用 `GET /workspaces`，列出 `title/name/path/workspaceId` 命名的登记工作区；选中后调用 `POST /session/new {workspaceId}`（App 只传 `workspaceId`，不传 `cwd`），成功后关闭弹窗并进入 `Chat`，列表刷新出现新会话；无工作区时显示「电脑上还没有登记工作区。请先在电脑的 DSH 里添加一个工作区。」，底部「管理工作区 / 添加新工作区」进入 `Workspaces`，**App 不提供空工作区直接创建或默认 cwd 兜底**。
- **边界/错误/降级**：`workspaces` 读取失败显示错误可重试；`/session/new` 创建失败显示错误且不导航；未连接/无客户端时入口不可用；快速双击只创建一条（`creatingId` 防并发）。`/session/new` 的 `cwd` 必须在宿主已登记工作区内、必须是绝对路径、`..` 逃逸返回 403 `outside-allowed` 等宿主契约语义在 HOST-11 验收（`test/session-new-cwd.test.cjs`）。
- **证据**：新建流程截图、新会话行截图、`logcat` 响应 sessionId。

#### SESS-08 会话草稿恢复（P1｜E1）
- **前置**：进入任一长会话聊天页。
- **步骤**：在输入框输入「drafttest 草稿」不发送；返回列表再进入该会话；杀进程重启后再进入。
- **预期**：输入 300ms 防抖后写入 `dsh.mobile.session-drafts.v1`；重新进入/重启后输入框恢复草稿（若已有更晚草稿或 `route.params.draft` 引用则优先规则正确）；发送或清空输入后草稿被删除；最多保留 50 个会话草稿，超出按更新时间淘汰最旧。
- **边界/错误/降级**：坏 JSON/坏条目被容错丢弃；卸载/切换会话时 flush 最新输入；草稿读取异常不阻塞输入。
- **证据**：重进草稿截图、`sessionDrafts.test.ts` 输出、应用存储目录中草稿数据。

#### SESS-09 会话级书签/标签与本地数据联动（P2｜E1）
- **前置**：有书签/标签/草稿。
- **步骤**：进入设置本地数据核对「书签 N 个 · 标签 N 个（M 个会话）」与「清理书签与标签」；清理后返回列表。
- **预期**：统计与列表实际一致；清理后列表筛选与行 Badge 立即消失；不影响宿主会话内容。
- **边界/错误/降级**：清理失败保留本地数据并提示；`__proto__` 等脏 key 被丢弃不污染对象。
- **证据**：清理前后截图、`sessionPrefs.test.ts` 输出。

#### SESS-10 会话列表错误/断网降级（P1｜E1）
- **前置**：连接 mock 宿主后断开宿主/切飞行模式。
- **步骤**：下拉刷新；进入会话；恢复网络后下拉刷新。
- **预期**：断网时显示网络错误与重试，不白屏/不崩溃；已有列表数据可保留（若已加载）；恢复后刷新成功，事件流自动重连；重试按钮可点击。
- **边界/错误/降级**：连续失败不无限请求（退避）；列表页通过 `useFocusEffect` 每次聚焦强制刷新 + 15s 兜底轮询（无显式 `AppState` 监听，不按「后台回前台」判失败）；错误文案区分网络/服务端（`ApiError.status===0` 等）。
- **证据**：断网/恢复截图、`logcat` 错误与重连日志。

---

## 5. 聊天会话（ChatScreen 及子组件）

> 页面/组件：`apps/mobile/src/screens/ChatScreen.tsx`、`src/screens/chat/**`、`src/components/{Markdown,LocalImage,AttachmentImage,ActionCardView,QuestionCardView}.tsx`、`src/components/ui.tsx`。
> 环境：E1（mock 宿主已种子化图片、工具块、历史消息、排队消息等）。以下测试均假定已从 `Sessions` 进入一个会话。

#### CHAT-01 历史消息加载与向前分页（P0｜E1）
- **前置**：进入有历史的会话（mock `s-1`/`s-history`）。
- **步骤**：观察首屏历史消息（含工具调用块、图片）；滑到顶部点「加载更早消息」；观察滚动位置与提示。
- **预期**：调用 `/session/messages` 加载快照；旧消息按时间顺序显示，工具块可展开参数/输出，图片按需加载；顶部加载更早使用 `beforeSeq` 分页并保留已加载历史与滚动位置；无更多时不再请求。
- **边界/错误/降级**：加载失败显示错误可重试；历史为空显示空态；`beforeSeq` 边界不重复消息；图片加载失败可重试（`AttachmentImage`/`LocalImage`）。
- **证据**：聊天首屏/加载更早前后截图、`logcat` `/session/messages` 请求。

#### CHAT-02 发送文本与流式回复（P0｜E1）
- **前置**：连接宿主；聊天输入框可用。
- **步骤**：输入普通文本「你好，请流式回复」点发送；观察用户乐观气泡、助手流式草稿与结束状态；在生成中尝试再发一条。
- **预期**：发送调用 `/session/send`；用户消息立即显示；`/session/stream` SSE 返回 `assistant/chunk`（仅拼接 `text-delta`）实时渲染，结束后更新为完整消息并刷新投影；生成中显示「排队 / 插入当前轮」发送方式；断线时自动重连并用 `lastSeq` 续传，不重复/不丢帧。
- **边界/错误/降级**：`session/send` 失败：可重试错误（网络/5xx/408/429）进入 outbox 待发送并自动重试，不重复（复用 `clientMessageId`）；400 等不可重试错误显示「发送失败：原因」气泡、恢复输入并允许手动重试/删除；流式中断显示「连接中/重连中」状态，重连恢复后继续拼接。
- **证据**：发送/流式过程/完成截图、`logcat` SSE 帧与 `/session/send`、mock 宿主 `failonce`/`badrequest` 对照；`mock-host.integration.test.js` 与 `outbox.test.ts` 输出。

#### CHAT-03 停止生成与停止总结（P0｜E1）
- **前置**：发送一条会长时间生成的消息（mock 会流式返回；或在真实宿主触发长回复）。
- **步骤**：生成中点停止按钮；观察是否停止、是否出现「本轮交代」提示；点开停止总结查看分区。
- **预期**：停止会话后停止流式更新，显示停止状态；成功后自动拉取 `/session/stop-summary` 并打开（或在菜单「本轮交代」查看）；分区显示已完成/看过/未完成/收尾思考/对外动作次数。
- **边界/错误/降级**：宿主 `GET /session/stop-summary` 找不到可交代内容时仍返回 200 + 空 `summary`（`did/saw/unfinished` 为空、`closing` 为空、`outboundCount` 为 0，可能带 `source:'live'|'history'`），App 显示「这一轮还没有可交代的内容」而不报错；停止请求失败显示错误并保留已生成内容；停止后刷新会话投影。
- **证据**：停止前后截图、本轮交代弹窗截图、`logcat` 请求。

#### CHAT-04 Markdown 渲染与正文内联图片（P0｜E1）
- **前置**：会话中含 Markdown 与内联本地图片（mock `s-1` 已种子化 `img-mock-1` 等）。
- **步骤**：查看标题、粗体/斜体/删除线、行内代码、围栏代码块、引用、有序/无序列表、分隔线、链接；查看 `![alt](dsh-local-image:img-mock-1?w=&h=)` 图片；用 `img-large`/未知 id 测试失败路径。
- **预期**：Markdown 子集正确渲染，用户消息保持纯文本可选；含图片的段落/列表拆分为文本段与图片段纵向排列；本地图片调用 `POST /session/local-image` 以 base64 渲染 data URI，尺寸优先 query w/h → 响应 width/height → 默认 240×135，最大 260×200；loading 占位、413「图片太大，手机端取不回来」、404「图片已失效」、其它「图片加载失败」+重试；卸载/切 id 后旧响应不覆盖新图。
- **边界/错误/降级**：`svg` 按文本处理；图片请求慢/失败不阻塞其他消息渲染；Markdown 链接按策略处理（见 BRW 章节）。
- **证据**：Markdown/内联图/较大图/失效图截图、`logcat` local-image 请求与状态码。

#### CHAT-05 图片附件发送与查看（P1｜E1）
- **前置**：模拟器相册有图片（可用 `adb push` 到 `/sdcard/Pictures` 或使用模拟器自带图）。
- **步骤**：点输入栏「图片」选择图片（支持 PNG/JPEG/WebP/GIF），观察待发缩略图条，可移除；发送纯图片或配文字；再点开一张图片全屏查看并重试加载。
- **预期**：照片选择器打开，选图后显示缩略图与移除按钮；发送时 `/session/send` 的 `content` 含 `{type:'image', mediaType, data, name}`，乐观气泡即时显示；失败恢复输入与待发图片；图片加载通过 `/session/attachment` 按需下载/缓存/失败重试/全屏查看。
- **边界/错误/降级**：取消选图不报错；权限拒绝/选择失败提示；超大图片遵循压缩参数；发送中防重复提交；离线时图片随 outbox 保存并可恢复。
- **证据**：选图/待发条/发送成功/全屏查看截图、`logcat` 发送 body 摘要。

#### CHAT-06 输入增强：/ 命令、@ 引用、长文本编辑、提示词模板（P1｜E1）
- **前置**：聊天输入框为空；mock 宿主提供命令目录与引用接口。
- **步骤**：输入 `/` 查看命令联想（名称/说明/参数提示）并选择；点 `@ 引用` 打开 Modal，搜索文件与会话两个 tab，点选追加 token；点「全屏编辑」输入长文本并完成/取消；打开菜单「提示词模板」保存当前输入、填入模板、删除模板。
- **预期**：`/` 展示 `/commands` 目录并支持选择；`@` 文件走 `/file-references`、会话走 `/session-references`，300ms 防抖、`seq` 丢弃过期结果，空态「没有匹配的文件/会话」+错误重试，选择后追加 `@<path> ` 或 `@[label](dsh-session:…) ` 并提示「已引用 …」；长文本编辑完成回写输入并提示「已更新输入内容」，取消/返回丢弃；模板最多 30 条、标题 40 字、正文 4000 字，保存/填入/删除成功与失败提示正确，按钮安全区不被遮挡。
- **边界/错误/降级**：输入框为空时「保存当前输入为模板」禁用并提示「输入框为空，先写点内容」；模板/引用失败保留原输入；`appendReferenceToken` 自动补空格且不改原输入；超长输入截断。
- **证据**：命令/引用/长编辑/模板截图；`mention.test.ts`、`promptTemplates.test.ts`、`references.integration.test.js` 输出。

#### CHAT-07 消息气泡操作（P0｜E1）
- **前置**：会话有用户与助手消息。
- **步骤**：点消息气泡「操作」或长按气泡打开底部菜单；依次测试「复制文本」「引用到输入框」「重发」（用户文本消息）、「从此消息创建分支」（带/不带 atSeq）。
- **预期**：复制写入系统剪贴板；引用按行加 `>` 并保留原草稿、焦点回到输入框；重发调用 `/session/send` 并产生新消息；创建分支调用 `/session/fork`（带 `atSeq` 时截断到该消息）并进入新会话；无文本或无水位时对应按钮禁用。
- **边界/错误/降级**：操作中防重复；复制/分支失败提示错误；助手消息无「重发」按钮；菜单底部按安全区留白。
- **证据**：菜单/引用后输入框/分支后新会话截图、`logcat` 请求。

#### CHAT-08 排队消息 Dock 与发送方式（P1｜E1）
- **前置**：会话正在生成（或 mock 提供 `session/queue` 帧）。
- **步骤**：在生成中发送消息（选择「排队」或「插入当前轮」）；打开排队 Dock，测试「插话（steer）」「编辑」「移除」；等待排队消息送达。
- **预期**：`session/queue` 帧驱动 Dock 展示待发消息；`steer` 仅生成中可用；编辑调用 `/session/queue/update` 修改文本；移除后 Dock 消失；消息送达后由 `user/message` 事件刷新到消息流；按队列更新接口校验参数。
- **边界/错误/降级**：非生成中隐藏 steer；更新失败保留 Dock 并提示错误；并发更新防重复；非法 body 由宿主 400 时显示错误。
- **证据**：排队 Dock/编辑/送达后截图、`logcat` `/session/queue/update`。

#### CHAT-09 离线 Outbox 与重试（P1｜E1）
- **前置**：mock 宿主返回强制网络错误或关闭宿主；已连接过宿主。
- **步骤**：断网发送文本与图片，观察待发送气泡；恢复网络等待自动重试或手动重试；对 `failonce`（503）消息观察重试；对 `badrequest`（400）消息观察失败气泡、手动重试与删除。
- **预期**：发送前将消息（文本/图片、`clientMessageId`、宿主实例）写入 AsyncStorage；网络错误/5xx/408/429 进入「待发送 · 网络恢复后自动重试」并按指数退避（3s→30s）重试；重发前调用 `/session/delivery?clientMessageId=` 回查，已投递则移除条目并刷新不重复；400 显示「发送失败：原因」气泡，可重试或删除（删除恢复文本与待发图片）；进程重启后未发送条目自动恢复为待发送。
- **边界/错误/降级**：回查 404 标记失败「会话不存在，无法补发」，其它回查错误不挡重发；发送成功条目移除；Outbox 清理不随「清理本地数据」被删（设计说明）。
- **证据**：Outbox 待发送/失败/重试成功截图、AsyncStorage 或 `outbox.test.ts` 输出、mock 宿主日志中的幂等 `clientMessageId`。

#### CHAT-10 斜杠命令与命令执行（P1｜E1）
- **前置**：mock 宿主提供 `/commands`；聊天会话。
- **步骤**：输入 `/` 选择命令（如 `/approval`、`/question` 在 mock 中触发对应卡片；真实宿主可用 `/plan` 等）；发送并观察返回。
- **预期**：`/commands` 目录展示名称/说明/参数提示；执行结果按宿主 `command/run`/`command/done` 或文本回显显示；未知命令在真实宿主返回错误文案，不崩溃。
- **边界/错误/降级**：命令执行失败显示可读错误；命令参数校验由宿主负责；`/plan`/`/plan off` 由计划模式入口专门处理（见 CHAT-16/CHAT-17）。
- **证据**：命令目录/执行结果截图、`logcat` `/commands` 与发送请求。

#### CHAT-11 模型选择与附加选项（P0｜E1）
- **前置**：mock 宿主提供 `/session/models` 与附加 `options`（速度、输出详略等）。
- **步骤**：点顶部模型条打开模型选择器；切换模型（如 mock 中的模型）与推理强度（低/中/高）；在末尾切换附加选项（如速度「高速」、输出详略「简洁」）；观察模型条与提示。
- **预期**：模型选择器分组展示徽章/描述/当前模型高亮；切换调用 `/session/select-model` 并刷新模型条显示当前模型与档位；附加选项调用 `/session/model-option` 更新 provider 级设置并提示「已更新速度：高速」等，失败提示「更新选项失败：…」；当前选择持久化到会话投影。
- **边界/错误/降级**：模型目录加载失败显示错误可重试；切换中防重复；不支持的模型/档位由宿主报错并展示中文错误。
- **证据**：模型选择/推理强度/附加选项前后截图、`logcat` 请求；`modelOptions.test.ts`、`model-options.integration.test.js`。

#### CHAT-12 审批卡（P0｜E1）
- **前置**：mock 宿主会话发送 `/approval` 触发审批卡（或真实宿主产生 `approval/requested`）。
- **步骤**：发送 `/approval`；查看审批卡内容；点「允许一次」；再触发一次并点「拒绝」；观察结果与后续状态。
- **预期**：审批卡展示请求内容/操作详情与「允许一次 / 拒绝」按钮；选择后调用 `/approval/respond` 并收到 `approval/resolved`，卡状态更新为已处理；聊天继续正常流式回复。
- **边界/错误/降级**：重复点击只提交一次；提交失败显示错误可重试；断线后审批卡不丢失（历史/重放）。
- **证据**：审批卡/允许后/拒绝后截图、`logcat` `/approval/respond`。

#### CHAT-13 提问卡（P0｜E1）
- **前置**：mock 宿主发送 `/question` 触发提问卡（单选/多选/自由输入/plan-review）。
- **步骤**：发送 `/question`；分别测试单选、多选、自由输入提交；测试 plan-review 批准/拒绝（如出现）。
- **预期**：提问卡按题型渲染选项与输入框；提交调用 `/question/respond`，收到 `question/resolved` 后显示回答结果气泡；plan-review 批准通过对应动作提交。
- **边界/错误/降级**：未选择/空输入时对应提交禁用或提示；提交失败保留选择可重试；并发点击防重。
- **证据**：提问卡各题型/提交后截图、`logcat` `/question/respond`。

#### CHAT-14 交互动作卡（Action Cards）（P1｜E1）
- **前置**：会话 `/session/stats` 投影含 `actionCards`（mock 提供两种已适配类型；可用 fixture 触发）。
- **步骤**：查看目标条下方的动作卡标题/说明/动作类型/details 与阶段徽标；分别测试 `enable_official_plugin`（待处理：启用/暂不需要；失败且有 pendingBuilds：批准安装脚本并重试 approve / 重试 enable）、`create_personalized_page`（创建/暂不需要；失败/中断重试；创建中取消；已安装撤销；已移除恢复）；其他未适配类型显示「仅电脑处理」禁用按钮与提示，可暂不需要 dismiss。
- **预期**：点击按钮调用 `POST /action-card/act` 传 callId/verb/payload；`settled` 决策立即写回本地投影；`refused`/`unconfirmed` 显示原因；阶段徽标与按钮随投影更新；已启用/本来已启用不再给启用按钮并展示重启 DSH/错误码/待批准脚本说明。
- **边界/错误/降级**：未知 callId/缺参由宿主 404/400 时显示错误；动作进行中按钮防重复；未适配类型不发起无权限动作；dismiss 后卡片进入暂不需要状态。
- **证据**：动作卡各阶段截图、`logcat` `/action-card/act` 响应；`action-card*.integration.test.js`。

#### CHAT-15 聊天头部菜单与轮次导航/运行时间线入口（P1｜E1）
- **前置**：进入会话；`/session/turn-outline` 与 `/session/run-timeline` 可用。
- **步骤**：点 `⋯` 打开头部菜单，逐项确认：刷新、重命名、创建分支、定时任务、子代理、目标历史、轮次导航、运行时间线、提示词模板、回答来源、本轮变更、本轮交代、本次产出、会话信息、关闭；进入「轮次导航」搜索/分页/点击某轮跳转；进入「运行时间线」查看步骤。
- **预期**：菜单全部入口可点且跳转正确；轮次导航显示每轮「第 N 轮 · seq #N」、提问/回复预览，300ms 防抖服务端搜索（数字按轮号精确、文本匹配预览）、「加载更多」分页、`available:false` 兜底与空态；点击轮次跳回聊天携带 `atSeq`，聊天载入 `beforeSeq=atSeq+1&limit=60` 窗口、高亮「定位消息」并滚动到底部；运行时间线展示概览卡（标题/第 N 轮/状态/共 N 步/耗时/开始时间）与垂直步骤（思考/工具徽标、状态、durationMs、at、seq→resultSeq、#index，error 行红色高亮），`run-not-found`/`session-not-found` 走空态，其它错误可重试，底部「回到会话」。
- **边界/错误/降级**：turn=0 不丢失；越界 turn 显示空态；竞态防旧响应；缺少 sessionId 时菜单入口禁用/提示；菜单底部安全区留白。
- **证据**：菜单/轮次导航/定位消息/运行时间线截图、`logcat` 对应请求；`run-timeline.integration.test.js`、`chat-extra.integration.test.js`。

#### CHAT-16 回答来源 / 本轮变更 / 本轮交代（P1｜E1）
- **前置**：mock 会话有来源与变更 fixture；聊天有至少一轮。
- **步骤**：分别打开「回答来源」「本轮变更」「本轮交代」；测试指定 turn（从消息操作带 turn）与省略 turn（取最近一轮）；测试 `no-sources` 空态与 truncated 提示。
- **预期**：回答来源调 `/session/answer-sources`，展示网页/搜索/文件徽标、title、place（点击复制）与步骤；本轮变更调 `/session/changes`（未指定 turn 先取 `/session/turn-outline` 最新轮），展示修改/新增/删除标签与删/增文本预览、truncated 提示；本轮交代展示停止摘要分区；空态与错误分开。
- **边界/错误/降级**：未知会话/越界 turn 显示空态或错误并可重试；复制失败提示；no-sources 不报错；turn 参数校验（缺 turn 时前端补最新轮）。
- **证据**：三个弹窗截图、`logcat` 请求；`chat-insights.integration.test.js`。

#### CHAT-17 过程步骤清单与步骤详情（P1｜E1）
- **前置**：用户消息带 `turnProcess`（mock 种子化）。
- **步骤**：点击用户气泡内「过程步骤 · N」进入全屏清单；加载更早步骤；点某一步查看思考正文或工具参数/输出/差异；查看截断提示。
- **预期**：清单展示思考/工具步骤、状态与摘要；`/session/turn-steps` 游标加载更早；`/session/step` 按 `callId`/`index`/`seq`/`resultSeq` 透传显示思考或工具详情，输出截断有提示；返回后聊天状态保持。
- **边界/错误/降级**：步骤不存在/参数缺失显示错误可重试；无步骤时提示空态；加载更早不重复条目；无 `callId` 时不显示不可用入口。
- **证据**：过程步骤/更早步骤/工具详情截图、`logcat`。

#### CHAT-18 长文本全屏编辑（P2｜E1）
- **前置**：聊天输入框可用。
- **步骤**：点「全屏编辑」；输入/修改长文本；测试「完成」写回与「取消/返回」丢弃；观察草稿防抖、模板填入与发送清空联动。
- **预期**：Modal 顶部取消/标题+N 字/完成，中部可滚动多行输入，打开时光标在末尾；完成写回并提示「已更新输入内容」；取消/返回丢弃编辑；不影响草稿、模板与发送流程。
- **边界/错误/降级**：超长文本可滚动；Android 返回键关闭 Modal 不退出聊天；输入法弹出不遮挡完成按钮（底部安全区）。
- **证据**：长编辑 Modal 截图、完成回写截图。

#### CHAT-19 会话信息页（SessionInfoScreen）（P0｜E1）
- **前置**：进入聊天 → 菜单「会话信息」。
- **步骤**：查看 Token 用量、会话统计、上下文占用进度条与构成、状态徽标（计划模式/待确认/团队协作）；切换「包含子会话」并导出会话日志；进入工作区文件、轮次导航、后台任务、团队面板、计划模式、目标历史等卡片。
- **预期**：`/session/stats` 数据渲染正确（总/未缓存输入/输出/缓存读/缓存写、轮次/步数/模型用时/工具用时/解码 tokens）；上下文构成显示系统提示/工具定义/消息比例；团队/计划状态徽标与投影一致；导出日志调用 `/session-log` 返回 zip 字节（Tailscale 明文通道直传）保存为 `dsh-session-<id>.zip` 到 Downloads，显示文件名与大小；失败显示「导出失败：…」。
- **边界/错误/降级**：统计加载失败显示错误可重试；无子会话开关仍生效；下载/保存权限失败提示；导出中防重复。
- **证据**：会话信息页与导出成功截图（Downloads 中 zip 用 `adb shell ls /sdcard/Download` 验证）、`logcat` 请求。

#### CHAT-20 子代理入口与定时任务入口（P2｜E1）
- **前置**：聊天菜单可用。
- **步骤**：从聊天菜单进入「子代理」与「定时任务」；分别验证对应页面加载（详见任务章节）。
- **预期**：路由携带 `sessionId`，子代理页只展示该会话子代理目录，定时任务页可回到当前会话目标；返回聊天不丢草稿/消息。
- **边界/错误/降级**：会话不存在/无子代理时显示空态与只读提示；接口失败可重试。
- **证据**：入口与目标页截图、`logcat`。

#### CHAT-21 会话目标条、创建、编辑、暂停/继续、完成、清除（P0｜E1）
- **前置**：mock 宿主会话 s-1 种子化 goal（goal-1）；聊天页读取 `/session/stats` 的 `goal` 投影；每 20s 与回合结束后刷新。
- **步骤**：
  1) 查看目标条（阶段/轮次/更新时间/目标内容）；
  2) 点「暂停」；点「继续」；
  3) 点「编辑」修改目标描述并保存；
  4) 点「完成目标」（仅非 complete 阶段显示）；
  5) 点「清除」并在确认弹窗确认；
  6) 清除后再点「设置目标」新建目标：留空 objective、maxGoalRounds 填 0/1.5/负数、填合法值；提交成功后观察目标条；
  7) 模拟 CAS 冲突（另一客户端先改 revision）后再操作。
- **预期**：动作调用 `POST /session/goal`（`pause`/`resume`/`edit`/`clear`/`complete` 带 `{id,revision}` CAS；`create` 不带 ref）；成功提示「目标已创建/已完成」等并刷新投影；`create` 校验 objective 非空、maxGoalRounds 正整数（错误文案「目标描述不能为空」/「最大轮次必须是正整数」）；已有进行中目标再 create 显示「当前会话已有进行中的目标」；CAS 冲突提示「目标已被其他操作更新，已刷新，请重试」并自动刷新；清除后目标条消失，出现「设置目标」入口。
- **边界/错误/降级**：创建后宿主可能自动续跑（轮次增长属正常）；动作 busy 防重复；宿主 404/409/400/502 错误映射到 `goalActionErrorText`；编辑弹窗冲突显示在弹窗内。
- **证据**：目标条/创建弹窗/编辑/暂停/完成/清除/冲突提示截图、`logcat` 请求与错误码；`goals-jobs-team.test.tsx` 集成用例。

#### CHAT-22 目标历史页（GoalHistoryScreen）（P1｜E1）
- **前置**：会话有目标 create/edit/pause/resume/complete/clear 历史（mock `goal-extras` 提供；真实宿主从 `goal/change` 事件读取）。
- **步骤**：从聊天菜单或会话信息「目标历史」进入；查看列表（最新在前）；点「刷新」；滚动「加载更多」；测试空会话/缺 sessionId/网络失败；核对快照与 clear 卡片字段。
- **预期**：调用 `GET /session/goal/history?sessionId=&limit=20`；快照卡展示操作 Badge、阶段 Badge、时间、objective、修订、轮次、上限、seq、blockedReason（如有）；clear 卡显示「已清除目标 id（修订 n）」与 clearedAt；「加载更多」用 `nextBeforeSeq` 作为 `beforeSeq` 翻页并自动去重；无更多显示「没有更多历史了」/游标提示；空态「暂无目标历史」；缺 sessionId 显示「缺少会话 ID，无法读取目标历史。」；错误显示「读取目标历史失败：…」可重试；加载更多失败显示错误并可单独重试。
- **边界/错误/降级**：`hasMore:false` 不再翻页；单请求扫描页数/事件数上限 12（宿主）；分页游标按契约返回；不伪造历史。
- **证据**：历史列表/加载更多/空态/错误截图、`logcat` 请求；`goals-jobs-team.test.tsx` 历史卡片测试。

#### CHAT-23 计划模式开关（P1｜E1）
- **前置**：会话预设挂载 plan-mode（standard）；聊天页 `/session/stats` 含 `planMode` 投影（或 `plan` 投影归一）。
- **步骤**：在聊天页/会话信息页切换「计划模式」开关开、关；在有开放 turn 的生成中再切换一次观察 pending；在 `minimal/chat` 预设或模拟 `/session/plan-mode` 返回 503 时查看状态；模拟命令被拒绝（409）。
- **预期**：切换调用 `POST /session/plan-mode {sessionId, active}`（宿主走 `/plan` 或 `/plan off`）；成功返回 `{active,pending}` 后开关与 Badge 更新（已开启/已关闭/待生效：开启/待生效：关闭）；提示「已开启计划模式」/「已关闭计划模式」/「计划模式切换将在下一步生效」；不可用时 Badge「不可用」、开关禁用、提示「当前会话没有提供计划模式（预设未挂载或宿主不支持）。」；`plan-unavailable` 映射「这台宿主或当前预设不支持计划模式」；命令拒绝显示「计划模式命令被拒绝」；busy 显示「切换中…」；与目标条完全独立。
- **边界/错误/降级**：`pending` 取投影布尔标记而非 `planMode.get().pending` 目标状态；切换中防重复；投影缺失不伪造；已知会与目标条并存互不影响。
- **证据**：开关开/关/pending/不可用/错误截图、`logcat` `/session/plan-mode` 请求；`test/session-plan-mode.test.cjs`。

#### CHAT-24 后台任务弹窗与独立任务中心（P0｜E1）
- **前置**：聊天活动条展示 `session/jobs` 摘要（mock 种子化任务）。入口：聊天活动条点「任务 ›」打开 `JobsModal`；`JobsScreen` 从 `SessionInfoScreen` 的「后台任务」卡片点「打开后台任务」进入（聊天菜单没有独立 Jobs 入口）。
- **步骤**：
  1) 点聊天活动条打开「后台任务」弹窗，查看 label/kind/中文状态/detail/开始时间；对运行中任务点「取消」并确认；
  2) 进入会话信息页（`SessionInfo`）→「后台任务」卡片 → 点「打开后台任务」进入独立 JobsScreen；自动重连 `/session/stream` 的 `session/jobs`；点刷新；点某任务「详情」查看完整 ID/kind/状态/起止时间/会话 ID/detail，测试复制任务 ID 与关闭；
  3) 对任务点「查看过程」打开任务过程弹层（见 CHAT-25）；
  4) 验证 `/jobs/start` 不可用：界面不提供启动入口/调用返回 501 时提示「宿主不提供从手机端启动后台任务的能力，只能查看与取消」。
- **预期**：任务状态中文映射（运行中/已完成/失败/已取消/已终止/停止中/等待中/未知）；取消调用 `POST /jobs/cancel` 成功后本地置为已取消（或 killed），二次取消处理 404/已完成错误；详情弹窗可滚动、复制提示「已复制任务 ID」/「复制失败：…」、底部安全区留白；活动条数量随事件更新。
- **边界/错误/降级**：取消失败显示「取消任务失败（code）」；无任务显示空态；任务完成/宿主重启后消失属预期（进程内内存态）；`jobs/start` 恒 501 `jobs-start-unsupported`（设计边界）。
- **证据**：任务弹窗/任务中心/详情/取消后截图、`logcat` 请求；`jobs.test.cjs`、`goals-jobs-team.test.tsx`、任务 `action-card` 启动 501 用例。

#### CHAT-25 任务过程视图（SSE `/jobs/follow`）（P1｜E1）
- **前置**：存在运行中/已完成后台任务；进入任务中心/聊天弹窗点「查看过程」（`JobFollowModal`）。
- **步骤**：打开任务过程弹层，观察连接状态与输出累积；等待任务结束；在运行中断开网络/宿主流，观察自动重连（从 `next` 续传，最多 5 次）；重连耗尽后点「重新连接」；测试 `lossy` 缺口提示；运行中点「取消任务」。
- **预期**：连接动画/「已连接」/「实时输出中…」；`opened` 帧显示 job detail 与 from 偏移；`output` 帧追加文本（`gapBefore` 显示「[前文缺失]」）；`lossy:true` 显示「部分早期输出已被宿主淘汰，以下从偏移 N 继续」；终态 `status` 帧显示「任务已结束（status）」并停止自动重连；断线显示「连接中断，第 N 次重连（从 offset 续传）…」；重连耗尽显示「重连次数已达上限，可手动重新连接。」+「重新连接」；取消调用 `/jobs/cancel` 显示「取消中…」并更新状态；首帧前错误映射 404 `job-not-found`（「没有这个后台任务，可能已被清理」）、503 `jobs-unavailable`（「宿主没有后台任务控制服务」）；流中错误显示「任务过程流出错：…」。
- **边界/错误/降级**：`/jobs/start` 不提供；`from` 可省略（缺省合法），非法 `from`/缺 jobId 由宿主 400；SSE 15s keepalive 注释不污染帧；主动关闭/离开页面 abort 请求、无残留重连。
- **证据**：任务过程运行/输出/断线重连/终态/取消截图、`logcat` SSE 帧；`test/jobs-follow.test.cjs`、`goals-jobs-team.test.tsx`。

#### CHAT-26 团队面板（TeamPanel）（P1｜E1）
- **前置**：会话信息页可用；mock 宿主 `/session/stats` 带 `agentTeam` 投影、`/subagents` 带成员目录；`/status.teamAvailable` 可用。
- **步骤**：
  1) 进入会话信息页查看「智能体团队」面板（开关状态 Badge、成员数、任务数）；
  2) 点击开启/关闭团队协作；
  3) 查看成员列表（运行中/空闲、continuable/one-shot/diagnostic、不可继续原因、路径、描述）；
  4) 查看任务列表（pending/in_progress/completed/deleted、owner、blockedBy、ready、writeScopes）；
  5) 测试空态（无成员/无任务）；
  6) 模拟宿主无团队服务/`teamAvailable=false` 或接口 503 `host-unsupported`，检查「未加载团队插件」状态与禁用开关；
  7) 模拟非根会话切换错误（TEAM_LEAD_REQUIRED）。
- **预期**：开启/关闭调用 `/session/team-mode`，成功后 Badge 更新为「团队协作已开启/已关闭」，提示「已开启团队协作/已关闭团队协作」；成员信息来自 `/subagents`（不新增团队端点），任务来自 `/session/stats` 的 `agentTeam`；空态显示「还没有团队成员」+「开启团队协作后，子代理成员会出现在这里。」（成员）与「暂无团队任务」+「团队创建或认领任务后会显示在这里。」（任务）；插件未加载显示「未加载团队插件」+提示并禁用切换；非根会话错误文案明确；面板显示 `failure` 原因。
- **边界/错误/降级**：`/session/stats` 失败与 `/subagents` 失败分别显示各自错误（并发读取、allSettled）；任一侧 unavailable 视为插件未加载；刷新按钮加载中显示「加载中…」；只读模式下成员仍展示。
- **证据**：团队面板开/关/成员/任务/空态/未加载状态截图、`logcat` 请求；`goals-jobs-team.test.tsx` 团队用例。

#### CHAT-27 聊天页断线重连与重新同步（P1｜E1）
- **前置**：进入会话，宿主流已建立；断网/断开宿主再恢复。
- **步骤**：观察顶部连接状态；恢复网络；观察 `session/resync-required` 帧处理；点聊天菜单「刷新」（或返回列表再进入会话）触发手动刷新。
- **预期**：断线显示「○ 连接中/重连中」，自动重连并带 `lastSeq` 续传；收到 `session/resync-required` 时重新拉取会话快照/消息补齐；聊天页仅在挂载、SSE 重连、`resync-required` 与手动刷新/重进会话时同步，**不依赖 `AppState` 回前台自动刷新**（当前实现，不按此判失败）；已生成内容不丢失，不重复消息。
- **边界/错误/降级**：长时间断线保持可手动刷新（头部菜单「刷新」）；重连失败不退化为无限请求；会话被删除/不存在时提示并返回列表。
- **证据**：断网/重连状态截图、`logcat` SSE 重连与 resync 日志。

#### CHAT-28 会话导出与本地保存（P1｜E1）
- **前置**：会话信息页；宿主 `/session-log` 可用（mock 有 `session-log.integration.test.js` 契约）。
- **步骤**：保持「包含子会话」开，点「导出会话日志」；关闭开关再导出一次；检查 Downloads 文件。
- **预期**：调用 `/session-log` 下载 zip 并保存为 `dsh-session-<会话 id>.zip` 到系统下载目录，显示文件名与大小；开关控制是否包含子会话条目；失败显示「导出失败：…」；Android API 29+ 通过 MediaStore 保存无需存储权限。
- **边界/错误/降级**：大文件流式下载显示进度；取消/写盘失败提示；iOS 写 Documents 目录（E4 源码口径）。
- **证据**：导出提示截图、`adb shell ls -l /sdcard/Download/dsh-session-*.zip`、解压 `meta.json` 核对；`session-log.integration.test.js`。

#### CHAT-29 会话页主题/语言与状态保持（P2｜E1）
- **前置**：聊天会话有草稿/滚动位置/待发送/目标条/计划模式/团队状态。
- **步骤**：切换主题/语言后返回聊天；旋转屏幕；进入子页面返回。
- **预期**：聊天页所有新增组件（目标条、计划开关、团队面板、任务过程、工作区）跟随主题与语言；草稿、输入、待发图片、滚动位置保持；返回不重复初始化会话流。
- **边界/错误/降级**：语言切换后错误提示与按钮文案即时更新（无残留硬编码中文）；无 Theme 静态颜色 import。
- **证据**：深浅/英文聊天截图、草稿保留截图；`themeMigration.test.tsx`、`i18nMigration.test.tsx`。

#### CHAT-30 消息「保存为文件」（write-body）（P1｜E1）
- **前置**：已连接 mock 宿主；会话 `s-1` 有助手消息（带 `seq`）且会话有工作区 cwd（mock `/mock/workspace`）；mock 虚拟文件系统提供 `/directory/listing` 与 `/file/read`；从消息气泡「操作」菜单点「保存为文件」打开 `MessageActionModal`/`SaveBodyModal`。
- **步骤**：
  1) 打开助手消息菜单点「保存为文件」；核对 `SaveBodyModal` 标题「保存为文件」、正文预览、输入框占位「answer.md（相对会话工作区或绝对路径）」、格式默认选「Markdown」/可切「纯文本」、覆盖开关默认关闭；清空路径后点「保存」，确认提示「请填写保存路径」且不发请求；取消/关闭弹窗不改动消息；
  2) 用默认相对路径 `answer-<seq>.md`（无 seq 时为 `answer-draft.md`）、格式 Markdown、覆盖关，点「保存」；确认请求 `POST /session/write-body {sessionId, path:'answer-<seq>.md', content:<消息正文>, format:'markdown', overwrite:false}`，响应 `{ok:true,path:'<会话 cwd>/answer-<seq>.md',created:true,overwritten:false,bytes:<UTF-8 字节数>,format:'markdown',mediaType:'text/markdown; charset=utf-8'}`，提示「已保存文件：<path>（<bytes> 字节）」；到文件浏览器同一目录刷新，文件出现在 listing（大小=bytes），点开/读取内容与消息正文逐字一致；
  3) 同一路径再次保存（覆盖关）→ 显示 `file-exists` 映射文案「目标文件已存在，可开启「覆盖已存在文件」后重试」，原文件内容不变；打开覆盖开关再保存 → 响应 `created:false,overwritten:true,bytes:<新字节数>`，listing/read 内容更新为新正文；
  4) 切「纯文本」保存到另一个文件（如 `answer-<seq>.txt`，必要时用绝对路径）→ 响应 `format:'text',mediaType:'text/plain; charset=utf-8'`；`content` 原样落盘（不改写/不二次模型调用）；宿主在省略 `format` 时默认 `text` 属 API 契约，用 curl/单测核对（App UI 始终显式携带 `format`）；
  5) 错误映射：允许区外路径（如 `/etc/answer.md` 或含 `..` 的相对路径，宿主 403 `outside-allowed`）、父目录不存在（`/mock/workspace/no-such-dir/answer.md`，宿主 404 `parent-missing`）、无 cwd 会话用相对路径（409 `no-cwd`）、非法格式/内容（400 `invalid-format`/`invalid-content`）、超 256KB（413 `too-large`）；无 cwd 会话用相对路径 →「这条会话没有工作区目录，请填写绝对路径」；`outside-allowed`/`parent-missing`/`invalid-format`/`invalid-content` 宿主返回 message 时优先显示服务端说明（如 outside-allowed「这个位置不在能改的范围里（只放行工作区目录和这条会话的项目目录）」、parent-missing「上级目录不在这台电脑上」），message 为空时才回退到「保存路径不在允许的目录范围内」/「目标所在目录不存在」/「保存格式无效（仅支持 Markdown 或纯文本）」/「消息内容无效，无法保存」；未知 code →「保存失败（code）」；保存中按钮/输入禁用防重复。
- **边界/错误/降级**：`SaveBodyModal` 走键盘提交（`onSubmitEditing`）与点「保存」同路径；`saveBody()` 内部校验空路径；不在允许区外写文件；失败保留弹窗与已输入路径/格式，消息不变；`created`/`overwritten` 与 `bytes` 以宿主回包为准；`file-exists` 与 `no-cwd` 由 `saveBodyErrorText` 直接映射，其它 `ApiError` 优先用 `error.message`，`error.message` 为空才按 code 回退；非 `ApiError` 走 `errorText`；`created/overwritten` 在覆盖关闭时冲突为 409 `file-exists`。
- **证据**：保存弹窗/默认值/格式切换/成功提示/覆盖冲突/错误提示截图、`logcat` 的 `/session/write-body` 请求与回包、文件浏览器 listing 与 `file/read` 结果；`apps/mobile/__tests__/chat-extra.integration.test.js` 的 write-body 用例（绝对路径 markdown/text 与 listing/read 可见、相对路径按会话 cwd 解析与 overwrite、参数校验、outside/parent-missing/not-a-file/too-large 拒绝）；`apps/mobile/__tests__/chatModel.test.ts` 的「saveBodyErrorText 映射定向错误码与回退」。

---

## 6. 工作区 / 文件浏览器 / 文件查看器

> 页面/组件：`WorkspacesScreen.tsx`、`FilesScreen.tsx`、`FileViewerScreen.tsx`、`src/screens/components/fileViewer/**`、`src/core/{fileDownload,fileSave,fileShare,fileView,streamFile}.ts`。
> 环境：E1（mock 宿主有 `/mock/workspace` 夹具与文件接口）。跨端下载/分享/格式能力以真实 Android 模拟器测，iOS 仅核对 E4 源码降级。

### 6.1 工作区（WorkspacesScreen）

#### WS-01 工作区列表（P1｜E1）
- **前置**：连接宿主，宿主存在登记工作区（mock 已种子化）。
- **步骤**：从设置 →「管理工作区」进入；查看「N 个工作区 · 用于新会话的当前目录」数量行与每个工作区的名称/路径（无路径显示「（无路径）」）；点「浏览文件」进入文件浏览器；再测「重命名」「删除」与返回列表。
- **预期**：调用 `/workspaces` 展示已登记工作区的名称（`title/name/path/workspaceId` 优先级）与路径；每行在有 `path` 时提供「浏览文件」、另有「重命名」「删除」；仅按名称/路径/列表/浏览/重命名/删除验收，不要求额外状态标记；「浏览文件」带 `path` 进入 `Files`；返回保持列表。
- **边界/错误/降级**：加载失败显示错误 + 重试；工作区为空显示「还没有工作区」空态 +「＋ 添加工作区」入口；被删目录不崩溃（宿主返回的状态如实展示）。
- **证据**：工作区列表截图、进入 Files 截图、`logcat` 请求。

#### WS-02 添加工作区（目录浏览器/新建文件夹）（P1｜E1）
- **前置**：工作区页。
- **步骤**：点添加工作区 → 目录浏览器；查看面包屑与目录列表；切换「显示隐藏目录」；进入子目录；点「新建文件夹」创建 `mock-new-folder`；选中目录后确认添加。
- **预期**：`/directory/roots` 列出根目录，`/directory/list` 面包屑导航正常，隐藏目录开关生效（`.命名` 显示/隐藏）；`/directory/create` 成功后列表出现新目录；`/workspace/create` 成功后返回工作区列表并出现新工作区。
- **边界/错误/降级**：非法目录名/已存在目录提示；权限不足（403）显示可读错误；创建中防重复；取消不产生工作区。
- **证据**：目录选择/新建/添加后截图、`logcat` 请求。

#### WS-03 重命名 / 删除工作区登记（P1｜E1）
- **前置**：工作区列表。
- **步骤**：对某工作区执行重命名；对另一个工作区执行删除登记并确认；查看会话归属。
- **预期**：重命名调用 `/workspace/rename` 并刷新列表；删除调用 `/workspace/delete`，只删登记不删目录与会话日志，确认弹窗明确说明；删除后列表移除该项；会话不受影响。
- **边界/错误/降级**：重名/非法名提示；取消不删除；请求失败保留原列表；删除后当前选择工作区的会话归属按宿主返回刷新。
- **证据**：重命名/删除前后截图、`logcat` 请求。

#### WS-04 会话移动到工作区（P1｜E1）
- **前置**：会话列表 ≥1 条会话，工作区 ≥2 个。
- **步骤**：会话行 `⋯` →「移动到工作区」→ 选目标工作区；返回列表查看标记；进入会话信息确认 cwd/工作区。
- **预期**：调用 `/workspace/move-session`；目标工作区标记为当前并刷新；会话移动到目标工作区后列表排序/分组更新；失败显示错误。
- **边界/错误/降级**：移动到不存在工作区/会话返回 404 显示错误；重复移动到当前工作区幂等/提示；移动中防并发。
- **证据**：移动前后截图、`logcat`；`mock-host.integration.test.js` 工作区用例。

### 6.2 文件浏览器（FilesScreen）

#### FILE-01 进入文件浏览器与目录列表（P0｜E1）
- **前置**：从会话信息「工作区文件/打开文件浏览器」或工作区「浏览文件」进入；mock 宿主会话有工作区文件。
- **步骤**：观察当前路径、面包屑、上一级、刷新、隐藏文件开关；进入子目录并返回；点刷新。
- **预期**：调用 `/directory/listing`（可带 `sessionId`）；列出目录/文件、大小、修改时间、隐藏标记；目录可点击进入、面包屑可点回上级；「上一级」到根时禁用或提示；刷新重新拉取；`truncated` 时提示已截断数量。
- **边界/错误/降级**：403/404/400 显示中文错误可重试；空目录提示空态并说明隐藏文件数；会话不存在时不崩溃。
- **证据**：文件浏览器截图、`logcat` `/directory/listing`。

#### FILE-02 文件名筛选、类型过滤、排序（P1｜E1）
- **前置**：文件列表含目录、文本、图片等。
- **步骤**：在筛选框输入 `notes`（或种子化的词）；切类型「全部/目录/文件」；切排序「名称/大小/修改时间」与「升序/降序」；选择无结果组合后点「清空筛选」。
- **预期**：过滤不区分大小写/支持中文，目录优先排序，显示「显示 N / 共 M 项」与隐藏文件数；无结果提示「没有匹配的条目」+「清空筛选」；清空恢复全部；正则特殊字符按字面处理。
- **边界/错误/降级**：空列表、同大小/同时间按名称兜底排序；筛选不发起网络请求；隐藏文件在关闭显示时不参与筛选。
- **证据**：筛选/排序/无结果截图；`fileView.test.ts` 输出。

#### FILE-03 新建文件（P1｜E1）
- **前置**：文件浏览器有可写目录。
- **步骤**：点「新建文件」；测试空名称/含 `/` 名称/已存在名称；输入 `new-note.md` 与正文，确认创建。
- **预期**：校验单段文件名；调用 `/file/create` 成功后在当前目录出现新文件并提示；已存在返回 409 `file-exists` 中文提示；父目录缺失 `parent-missing` 提示。
- **边界/错误/降级**：创建中 busy 防重复；取消清空表单；错误保留在弹窗内不关闭。
- **证据**：新建弹窗/成功列表截图、`logcat`。

#### FILE-04 重命名与删除文件（P1｜E1）
- **前置**：存在可操作文件与非空目录。
- **步骤**：文件行「操作」→「重命名」改为已存在名称，触发 409 后开启「覆盖已存在文件」再试；对另一文件重命名成功；执行「删除」并取消一次、确认一次。
- **预期**：重命名默认对同名返回 409 并在弹窗内提供覆盖开关；开启覆盖后调用 `/file/rename`（overwrite）成功刷新；删除先确认，确认后 `/file/delete` 成功刷新并提示；取消不删除。
- **边界/错误/降级**：非法名称（含 `/`/空）校验；越界路径由宿主 403；删除中禁用其他操作；失败提示可读。
- **证据**：409 提示/覆盖成功/删除确认截图、`logcat`。

#### FILE-05 项目写入暂停开关（P1｜E1）
- **前置**：文件浏览器处于某个项目目录（mock 支持 `/mock/workspace`）。
- **步骤**：查看工具栏「暂停项目写入」Switch 初始状态；切换为暂停；进入子目录查看状态；切换回允许写入；模拟 GET 失败后重试。
- **预期**：调用 `GET/POST /project/writes {path,paused}`；显示「允许写入/已暂停/读取失败+重试」；切换成功提示「已暂停项目写入，插件发起的写入会先排队」/「已恢复项目写入」；状态按项目根目录隔离，子目录浏览不改变路径；GET 缺 path 400、POST 缺 path/paused 非布尔 400 由宿主校验。
- **边界/错误/降级**：请求失败保持原状态并显示「读取失败」；快速切换防抖/禁用；暂停状态在重新进入时从宿主回读。
- **证据**：开关前后截图、`logcat` `/project/writes`；`project-writes.integration.test.js`。

#### FILE-06 最近照片本地预览（P2｜E1）
- **前置**：模拟器相册有 PNG/JPEG 照片（可 `adb push`）。
- **步骤**：点工具栏「最近照片」打开系统相册；选择一张合法图片；再测试取消、选非图片/超大图片（可构造 >4.5MB 或非支持格式）。
- **预期**：调用 `launchImageLibrary`（`includeBase64`,`maxWidth:1600`）后在本地 Modal 显示标题「最近照片」、文件名、`image/<type> · 宽x高 · 大小`、data URI 图片、底部安全区关闭；不调用宿主接口；取消不报错；非 PNG/JPEG/WebP/GIF 提示「仅支持 PNG / JPEG / WebP / GIF 图片」；过大提示「图片过大（超过约 4.5MB），请选择更小的图片」；选择失败提示「选择照片失败：…」。
- **边界/错误/降级**：权限拒绝/系统页面取消不崩溃；大图宽高正确；关闭 Modal 清理状态。
- **证据**：最近照片 Modal 截图、错误提示截图；`photoPick.test.ts`。

#### FILE-07 文本/图片/二进制/空文件预览与查找/换行/引用/复制路径/分享文本（P1｜E1）
- **前置**：选择文本/Markdown/图片/二进制/空文件（mock 有 README/notes/图片等）。
- **步骤**：点文件进入预览 Modal；打开「在文件中查找」输入关键词（含 `.`/`*` 等正则特殊字符）；切换「自动换行/不换行」；点「引用到聊天」；点「复制路径」；点「分享文本」；切到图片/二进制/空文件查看分流。
- **预期**：文本按 `/file/read` 分块取回并解码渲染（超过 20000 字符截断提示）；查找显示「匹配 N 处」/「无匹配」并高亮分段，特殊字符安全；换行切换横向滚动；引用写入 `@<路径> ` 草稿并导航回聊天；复制路径到剪贴板；分享文本打开系统分享面板（`Share.share({title,message})`），失败提示「分享失败：…」；图片按 data URI 显示（加载失败提示）；二进制提示「二进制文件，不支持直接预览」+大小；空文件提示「空文件」。
- **边界/错误/降级**：读取失败显示错误可重试；图片加载失败提示；Modal 底部按安全区留白；预览切换取消旧请求。
- **证据**：文本预览/查找高亮/引用到聊天草稿/系统分享面板/二进制/空文件截图、`logcat`；`fileView.test.ts`。

#### FILE-08 文件预览保存到下载目录与用其他应用打开（P1｜E1）
- **前置**：文件预览中（文本或图片）。
- **步骤**：点「保存到下载目录」；检查系统 Downloads 与 Toast/通知；点「用其他应用打开」；模拟失败场景（无本地路径/打开失败）。
- **预期**：流式下载（range 分块、进度条、可取消）后保存到 Downloads（Android 29+ MediaStore；≤28 公共 Downloads 需存储权限），显示保存提示与通知（下载完成通知走 `dsh_downloads` 渠道）；打开调用系统打开方式选择器（按 mime/扩展名），失败在 Modal 内提示「打开失败：…」；非 Android 返回不支持提示。
- **边界/错误/降级**：取消下载提示「已取消」且不留临时文件；下载网络/403/404/413/416 分类错误文案；存储权限拒绝提示并可跳转设置；保存中/打开中防重复。
- **证据**：进度条/取消/保存成功截图、`adb shell ls -l /sdcard/Download`、`logcat`；`file-download.test.ts`、`file-save.test.ts`。

#### FILE-09 PDF 内置全屏查看（P0｜E1）
- **前置**：工作区或产物有可访问 PDF；模拟器装有 PDF 组件原生依赖（`react-native-pdf` 已构建进 APK）。
- **步骤**：在文件浏览器点 PDF 文件 → 进入 `FileViewer` 路由（自动流式下载）；观察下载进度；加载完成后翻页、缩放；测试损坏 PDF 错误与重试；切换全屏/退出全屏。
- **预期**：`FileViewerScreen` 先调用 range 下载显示进度条/取消（`file-viewer-download`），完成后 `PdfViewer` 渲染；加载进度文案、页码 Badge「第 page / total 页」；不静默忽略 SSL 错误；PDF 加载失败显示错误 +「重试」；全屏切换隐藏/恢复顶部栏，返回可退出并取消传输；底部提供分享/保存/用其他应用打开。
- **边界/错误/降级**：空文件显示「空文件」；下载失败（网络/403/404/413/416/存储）显示对应分类错误 + 重试/返回；取消后状态 `cancelled` 可重试；大文件进度可见。
- **证据**：PDF 查看器/翻页/全屏/错误重试截图、`logcat`；`file-viewer.test.tsx`。

#### FILE-10 音视频播放（P1｜E1）
- **前置**：工作区有 mp3/m4a/mp4 等音视频；`react-native-video` 已构建。
- **步骤**：点音频/视频文件进入 `FileViewer`；点播放/暂停；拖动进度条；播完/暂停；准备一个损坏媒体文件触发 `onError`；点重试。
- **预期**：先下载到本地临时文件再播放；音频显示音频卡片（♪/标题），视频全屏容器播放；控制按钮「播放/暂停」、进度条可点击 seek、时间 `mm:ss / mm:ss`（超 1h 为 `h:mm:ss`，非法 `--:--`）；缓冲显示「加载中」；播放错误显示「媒体播放失败：…」+重试，且不崩溃。
- **边界/错误/降级**：下载失败/取消同 FILE-09；后台/切换应用暂停行为按系统；不支持编码给可读错误；模拟器无硬件解码时若报错须记录为环境限制并换可播放样本复测。
- **证据**：音频/视频播放/seek/错误重试截图、`logcat`；`file-viewer.test.tsx`。

#### FILE-11 Office / 表格外部打开与分享（P1｜E1）
- **前置**：工作区有 `.docx`/`.xlsx` 等 Office 文件（可用 `adb`/宿主夹具构造），模拟器装有或未装有外部 Office/表格查看器各测一次。
- **步骤**：在文件浏览器点 Office 文件 → `FileViewer` 下载完成后进入 Office 卡片；点「用系统查看器打开」；点「分享文件」；对 CSV/TSV 测试内置表格。
- **预期**：Office 卡片标题「系统查看器」，显示文件名、mime、大小、提示「此文件类型无法在应用内预览，请用系统查看器打开，或分享/保存后在其他应用中查看。」与两个按钮「用系统查看器打开」「分享文件」；有外部查看器时可拉起系统选择器并打开成功；无外部查看器时提示「没有可打开该文件的应用，请安装查看器或改用分享」，打开失败显示「打开失败：{error}」（这是设计兜底，不要求内置 Office 渲染）；「分享文件」用 FileProvider 打开系统分享面板；CSV/TSV 走 `FileViewer` 的只读表格（从产物页进入）以表头+横向滚动渲染，最多 200 行/50 列，超出提示截断；空表提示「表格为空。」（从文件浏览器点 CSV 时旧的预览 Modal 按文本预览展示，不要求表格，不要误判失败）。
- **边界/错误/降级**：不发起在线 Office 转换；文件下载失败同 FILE-09；分享不可用提示「当前环境不支持文件分享」；CSV 引号/`""` 转义/CRLF 解析正确。
- **证据**：Office 卡片/外部打开选择器/打开失败/CSV 表格截图；`file-viewer.test.tsx`。

#### FILE-12 二进制/压缩包/空文件/无参数降级（P2｜E1）
- **前置**：工作区有 zip/二进制/空文件。
- **步骤**：分别打开这些文件进入预览/FileViewer；通过缺参数直接进入 FileViewer（如开发入口/深链无 path/uri）。
- **预期**：压缩包显示归档提示与大小，二进制显示「二进制文件，不支持直接预览」+大小（FileViewer 文案为 archiveHint/binaryHint），可分享/保存/外部打开；空文件显示「空文件」；无 path/uri 显示「缺少文件参数」；无 client 显示「尚未连接宿主」。
- **边界/错误/降级**：不可预览格式不强行 UTF-8 解码乱码；取消/返回清理下载。
- **证据**：各类提示截图、`logcat`。

#### FILE-13 文件级系统分享（图片/二进制/zip/PDF）（P1｜E1）
- **前置**：文件预览/FileViewer 已就绪；Android 原生分享桥可用。
- **步骤**：分别对图片、PDF、zip/二进制点「分享文件」；选择系统分享目标（如系统相册/文件管理器）；模拟分享不可用（iOS/Jest mock）。
- **预期**：调用 `share.shareFile`（Android FileProvider）或系统分享面板；成功后提示「已打开系统分享」；Android 无原生分享时提示不支持；iOS 降级到 `Share.share` url（单文件）或提示多文件不可用；`FileShareError` 分类映射（不可用/无效/失败）。
- **边界/错误/降级**：未下载完成时按钮禁用；分享中防重复；FileProvider 路径不暴露内部存储；失败显示「分享失败：…」。
- **证据**：各类型分享面板截图、`logcat`；`file-share.test.ts`。

#### FILE-14 文件下载流式进度、取消、错误分类（P1｜E1）
- **前置**：大文件（>几 MB）与慢响应可构造；FileViewer/Files 预览可用。
- **步骤**：打开大文件观察进度条（percent/bytes/total）；下载过程中点「取消」；触发 403/404/413/416/网络断开的下载错误；检查临时文件清理。
- **预期**：range 分块读取（64KiB 对齐，256KiB 起步），进度按已读字节更新、显示 `已下载 / 总大小` 与百分比；取消后抛出 `cancelled` 提示「已取消下载」并删除临时文件；分类错误文案：网络、无权限(403)、文件不存在(404)、文件过大(413)、范围错误(416/bad-range)、存储、服务端、未知；重试按钮可重新下载。
- **边界/错误/降级**：未知总大小时不显示假百分比（进度条占位）；下载完成后临时文件保留供保存/打开；退出页面取消在途下载。
- **证据**：进度/取消/各错误提示截图、`logcat`、`file-download.test.ts`、`file-viewer.test.tsx`。

#### FILE-15 文件查看器链接入口与历史返回（P2｜E1）
- **前置**：从 `Files` 打开 PDF/音视频/Office，或从 `Artifacts` 打开表格/Office。
- **步骤**：完成查看后返回；再次打开另一文件；重复切换文件；检查标题与文件名。
- **预期**：`FileViewer` 路由参数（`sessionId/path/name/mimeType/title`）正确显示标题与文件名；返回回到原页面且不重新发起旧文件下载（旧请求被取消）；连续打开不同文件不串数据。
- **边界/错误/降级**：无参数/错误参数显示缺参提示；下载中切换清理旧请求。
- **证据**：路由前后截图、`logcat`。

---

## 7. 产物与归档（ArtifactsScreen）

> 页面：`apps/mobile/src/screens/ArtifactsScreen.tsx`；从聊天头部菜单「本次产出」或消息操作进入。
> 环境：E1（mock 宿主有 `presentedFiles` 与 `/session/artifacts`、`/session/file`、`/session/archive` 夹具）。

#### ART-01 产物清单加载、按轮次分组与可用性统计（P0｜E1）
- **前置**：会话最近消息带 `presentedFiles`（含缺失/未授权/可用混合，mock 夹具）。
- **步骤**：从聊天菜单进入「本次产出」；查看汇总（总份数、可用/已缺失/未授权数量、总大小）与分组（「第 N 轮（M 份）」「未标注轮次（M 份）」）；点刷新。
- **预期**：读取最近消息窗口 `presentedFiles` 去重并保留首次出现 `turn`，批量调用 `/session/artifacts` stat；按轮次分组展示；状态徽标为可用/已缺失/未授权；空态提示；统计与卡片一致。
- **边界/错误/降级**：stats 失败保留清单并显示错误可重试；文件缺失/未授权仍列出来但不可预览/保存/选择（操作禁用）；重复点击刷新防重。
- **证据**：产物列表/分组/空态/错误截图、`logcat` 请求。

#### ART-02 单文件预览（文本/图片/二进制/空文件）（P0｜E1）
- **前置**：产物有文本（README）、图片、二进制、空文件。
- **步骤**：点每个文件「预览」；检查内容、截断提示、图片渲染、二进制提示、空文件；查看路径/meta。
- **预期**：文本通过 `/session/file` 取回（range/分块）解码 UTF-8，超过 20000 字符截断并提示；图片（PNG/JPEG/GIF/WebP/BMP，SVG 走文本）以 data URI 显示，加载失败有提示；非图片二进制不按 UTF-8 乱码展示，提示保存后用其他应用打开；空文件提示「空文件」；预览显示路径、大小、mime、修改时间。
- **边界/错误/降级**：404 已缺失、403 未授权显示错误；预览加载中占位；关闭 Modal 清理。
- **证据**：各类型预览截图、`logcat`。

#### ART-03 产物单文件保存到下载目录（P1｜E1）
- **前置**：产物可用且本地可写。
- **步骤**：点单文件「保存」；观察下载进度/取消（大文件）；在 Downloads 检查文件；模拟保存失败。
- **预期**：流式下载到本地并保存到系统下载目录（Android 29+ MediaStore；iOS Document），提示已保存文件名并弹 Toast/下载通知（`dsh_downloads` 渠道）；文件名安全处理（`safeFileName`）；失败显示下载分类/保存错误提示。
- **边界/错误/降级**：取消提示已取消且清理临时文件；保存中禁用其他选择/打包；存储权限拒绝引导（≤28）。
- **证据**：保存成功/通知/Downloads 文件列表截图、`logcat`。

#### ART-04 产物「用其他应用打开」与「分享文件」/「分享文本」（P1｜E1）
- **前置**：产物已加载文本或二进制。
- **步骤**：预览中触发「用其他应用打开」；触发「分享文件」；触发「分享文本」；模拟打开/分享失败。
- **预期**：打开：将已加载字节写缓存临时文件后调用系统 actionViewIntent（按 contentType/扩展名），打开中防重，失败在预览内显示「打开失败：…」，非 Android 提示不支持；分享文件：优先 `share.shareFile`（原生 FileProvider），否则 iOS `Share.share({url})`，失败显示「分享失败：…」；分享文本：`Share.share({title,message})` 打开系统分享面板，失败提示「分享失败：…」。
- **边界/错误/降级**：已缺失/未授权文件不提供打开按钮；分享中/打开中禁用重复点击；取消系统面板不算失败。
- **证据**：系统选择器/分享面板/失败提示截图、`logcat`。

#### ART-05 多选打包 zip 与按轮次分目录（P0｜E1）
- **前置**：产物清单有多份可用文件，且部分有 `turn`、部分未标注。
- **步骤**：勾选多份文件（含未标注轮次的文件）；查看已选计数与目录摘要（如 `round-2 × 2 · 平铺 × 1`）；保持「按轮次分目录打包」开启点「打包选中并保存 zip」；关闭开关再打包一次；测试清空选择与并发点击保护；测试含缺失/未授权文件的选中（应不可选）。
- **预期**：调用 `POST /session/archive` 传 `paths` 与 `folders`（按首次 turn 映射为 `round-N/`，未标注平铺根目录；目录名清洗）；客户端保存返回的 zip 字节为 `dsh-artifacts-<时间戳>.zip` 到 Downloads，提示份数、目录布局与大小；关闭开关后全部平铺（不传 folders）；已缺失/未授权不可勾选且打包时跳过；空选/全不可用返回空归档错误提示。
- **边界/错误/降级**：`empty-archive` 404、空 paths 400 提示；打包中按钮禁用、下载/保存中禁用；取消/保存失败清理并提示。
- **证据**：选择/目录摘要/打包成功提示、Downloads 中 zip 用 `unzip -l` 核对 `round-N/` 结构；`session-archive.integration.test.js`。

#### ART-06 产物列表刷新与错误处理（P2｜E1）
- **前置**：产物页。
- **步骤**：点刷新；模拟 `/session/artifacts` 失败/网络断开；返回聊天再进入。
- **预期**：刷新重新拉取并保留选择/更新状态；错误提示可重试，旧数据保留或明确清空；进入页面时重新计算分组与统计。
- **边界/错误/降级**：会话不存在显示空态/错误；快速返回取消在途请求。
- **证据**：错误/重试截图、`logcat`。

---

## 8. 上传 / 收件箱 / 分享接收

> 页面/组件：`UploadScreen.tsx`、`InboxScreen.tsx`、`src/storage/uploadResume.ts`、`src/core/streamFile.ts`、`src/screens/components/upload/**`、`src/native/system.ts`、`src/native/README.md`。
> 环境：E1（原生分享接收、通知、前台服务只在 Android 真/模拟器验证；iOS 仅 E4 源码降级）。

#### UPL-01 文件选择与分片上传（v3 二进制 / 旧 JSON）（P0｜E1）
- **前置**：连接 mock 宿主（支持 v3 wire `bin` 协商）；模拟器有测试文件（`adb push` 大文件如 10MB 到 `/sdcard/Download/`）。
- **步骤**：进入收件箱/设置「收件箱」→「上传文件」→ 点选文件；观察选择后文件信息（名称/大小/mime/来源）；点上传，观察进度条、片序号、当前片长、已传/总字节；完成后查看落点/大小；对照 mock 宿主协商日志。
- **预期**：使用 `@react-native-documents/picker` 选中并 `keepLocalCopy` 到缓存；`begin` 带 `caps:{wire:'bin',pipeline:4}` 与 `size`，宿主回 `wire:'bin'`（4MB 起步、6MB 上限、pipeline/windowBytes）后按字节偏移发送裸分片（`uploadChunkBin`），进度按宿主 `received` 字节 ACK；老宿主无 `wire` 时回退 JSON 分片 base64（256KB 起步、`maxChunkSize` 封顶、满片 1.5s 内翻倍/超 4s 减半）；`/upload/finish` 成功后显示落点（默认 `/mock/inbox/<日期>/<文件名>` 或指定目录）与大小；同名自动加后缀。
- **边界/错误/降级**：`incomplete/window-exceeded/bad-offset/wire-mismatch/unknown-upload/out-of-order` 显示对应中文错误；可恢复错误自动重新 begin 一次；`window-exceeded` 不自动重试；读取分片为空/文件缺失/提前结束有具体错误文案；大文件不整文件读入内存（`streamFile` 偏移读取 + 增量 SHA-256）。
- **证据**：上传进度/完成截图、mock 宿主请求日志（wire、chunk offset、finish）、`logcat`；`upload-v3.integration.test.js`、`upload-share.test.tsx`。

#### UPL-02 自定义落点目录（destPath）与宿主校验（P0｜E1）
- **前置**：上传页。
- **步骤**：在「落点目录（可选）」输入 `/mock/workspace`，选文件上传；再输入相对路径/越界路径 `../evil` 或空；观察提示与结果。
- **预期**：填写绝对目录时 `/upload/begin` 带 `destPath`，宿主校验绝对路径与允许范围；合法时结果落点显示指定目录；非法/越界返回 400/403 并在页面显示中文错误；留空时使用固定收件箱；输入提示当前生效落点/默认收件箱。
- **边界/错误/降级**：`normalizeDestPath` 去尾斜杠、保留根 `/`；上传失败保留输入；落点目录不存在由宿主返回错误提示。
- **证据**：自定义落点上传完成截图、`/upload/begin` 请求体日志、`upload.integration.test.js`。

#### UPL-03 断点续传与记录恢复（P0｜E1）
- **前置**：上传大文件到中途（弱网/暂停宿主/切后台）或取消；本地生成续传记录（`dsh.upload-resume.v1`，7 天有效）。
- **步骤**：上传中取消或断开 → 重新进入上传页；查看「继续上次上传」卡片（文件名、已收/总字节、下一片序号、片长、落点）；点继续；再选同一文件同一落点观察自动匹配续传；模拟宿主重启（404 `unknown-upload`）或跳号（409）再续传。
- **预期**：每片后持久化 `uploadId/nextIndex/receivedBytes/chunkSize/maxChunkSize/wire/destPath/localUri/fileHash`；重新进入显示续传卡片与「继续上次上传」/「放弃」；继续从 `receivedBytes` 偏移发送不重传已收字节；同一文件+落点自动续传并按偏移计算下一片；宿主重启/跳号自动重新 begin 从 0 重传；完成后清除记录。
- **边界/错误/降级**：记录超过 7 天失效；记录损坏容错忽略；取消上传调用 `/upload/abort`；`window-exceeded` 不自动重试；设置本地数据统计「上传续传记录 N 条」。
- **证据**：续传卡片/继续完成截图、宿主 chunk 请求偏移日志、AsyncStorage 记录（`run-as` 查看）、`uploadResume.test.ts`。

#### UPL-04 上传取消与错误提示（P1｜E1）
- **前置**：上传进行中。
- **步骤**：点「取消上传」；观察进度条、状态、续传记录；测试各类服务端错误（缺片/重复片/跳号/未知 uploadId）。
- **预期**：取消调用 `/upload/abort`，按钮变「取消中…」，完成后状态为已取消/失败并保留可恢复记录（设计：取消后记录保留可续传）；缺片/重复片/跳号/未知 uploadId 显示中文错误与恢复策略；重复片幂等（不重复计费/不报错）；跳号 409。
- **边界/错误/降级**：上传按钮在 locked（上传中）禁用；取消后不再发送后续分片；错误后重试不产生重复文件。
- **证据**：取消前后截图、`logcat` 错误码、`upload.integration.test.js`。

#### UPL-05 流式大文件读取与增量哈希（P1｜E1）
- **前置**：10MB+ 大文件；上传页显示流式提示。
- **步骤**：选择大文件开始上传；在宿主机/模拟器监控内存与分片大小；切换后台再回前台（若未开启保活）。
- **预期**：按 1MB 块读取与增量 SHA-256，不整文件 base64；内存占用不随文件大小线性增长；页面提示「大文件按偏移分片流式读取并增量校验 SHA-256，不会把整个文件读入内存。」；完成文件哈希与宿主一致（finish 回放）。
- **边界/错误/降级**：文件在读取中被修改触发 `E_STREAM_EOF`/空分片提示；文件消失 `E_STREAM_NOT_FOUND`；读取失败 `E_STREAM_READ`。
- **证据**：上传日志/内存监控（`adb shell dumpsys meminfo com.dsh.mobile` 前后对比）、`streamFile.test.ts`。

#### UPL-06 后台上传、前台服务与通知（P0｜E1）
- **前置**：Android 13+ 已授予通知权限（或先走权限请求）；上传页；Android 原生 share/keepAlive 可用。
- **步骤**：上传大文件；下拉通知栏查看进行中通知与进度；切到其他 App 观察服务继续；完成/失败时查看通知；点完成通知（应跳到收件箱或上传页）；上传前已开启保活再上传，结束后检查保活仍运行。
- **预期**：Android 上传期间启动 T3 `keepAlive.start` 前台服务（`dataSync` 类型 + 常驻通知；若用户已开启保活则不重复启动、结束后也不关闭用户自己的保活）、`notifications.show` 发送进度通知（节流 750ms，进度 id 4210）、完成后取消进度并发完成通知（id 4211，`dsh_downloads` 渠道），失败发失败通知并释放保活；通知点击数据 `{type,screen}` 解析后导航到 Upload/Inbox；iOS 不调用 keepAlive/通知并显示「iOS 不承诺后台上传：保持应用在前台」。
- **边界/错误/降级**：通知权限被拒绝时上传仍进行，不伪造通知；通知/保活原生失败被吞掉不阻断上传；取消上传停止保活；完成通知自动取消（autoCancel）。
- **证据**：上传中/完成/失败通知截图、`adb shell dumpsys activity services com.dsh.mobile | grep -i KeepAlive`、`adb logcat`；`upload-share.test.tsx` 的 `uploadBackground` 用例。

#### UPL-07 系统分享接收（SEND / SEND_MULTIPLE）与分享队列（P0｜E1）
- **前置**：Android 已安装 App；模拟器有可分享文件（用文件管理器/相册分享或 `adb shell am start -a android.intent.action.SEND ...`）。
- **步骤**：
  1) 在系统文件管理器/相册长按文件 → 分享 → 选择 AI-HUB（单文件）；
  2) 发送多文件（SEND_MULTIPLE）；
  3) 从其他应用「用 AI-HUB 打开」文件；
  4) 观察是否自动跳转上传页并显示「来自分享」卡片与文件列表；选择条目上传；查看收件箱顶部「来自分享」卡片。
- **预期**：MainActivity 的 `SEND`/`SEND_MULTIPLE` 把 payload 入队，启动/回到前台/收到 `DshShareReceived` 时 `receivedShares.drain()` 入队并导航 `Upload`；`SharedQueueCard` 显示「来自分享」计数、文件名/大小/来源；点选条目自动预填（`upload.share.prefill`）并可直接流式上传，无需重新挑选；`InboxScreen` 顶部 `SharedInboxCard` 显示数量/最近文件名/「去上传」；纯文本分享不产生文件条目（队列为空）；同 id 条目去重。
- **边界/错误/降级**：`localPath` 为 null 时回退 `uri`（`content://`）；缺少可读路径时提示「该分享文件缺少可读取的本地路径，无法上传」；原生复制失败不崩溃；重复分享同文件去重；分享接收只在 Android（iOS 降级仅源码口径）。
- **证据**：分享后上传页/收件箱截图、`adb shell am start ...` 日志、`logcat` `DshShareReceived`；`upload-share.test.tsx` 队列/事件用例。

#### UPL-08 上传页入口与提示布局（P2｜E1）
- **前置**：上传页（从收件箱或设置进入）。
- **步骤**：查看页面卡片（说明、落点、最近选择、进度、结果、续传）；切换主题/语言；检查空态与按钮禁用逻辑。
- **预期**：所有文案走 `t()`（中/英），跟随主题；未连接 client 时选文件/上传按钮禁用；上传中锁定其他操作并提示 Android 后台提示 / iOS 提示；结果卡片含落点（可选中复制）与大小、可「继续上传/再传一个」；错误/提示可关闭。
- **边界/错误/降级**：返回键在锁定状态处理（不丢上传/或明确提示）；长文件名截断显示；底部安全区留白。
- **证据**：上传页中/英/深浅截图、按钮禁用态截图。

#### UPL-09 收件箱概览与自动清理（P1｜E1）
- **前置**：进入收件箱（设置 → 收件箱）；mock 收件箱有文件/残片数据。
- **步骤**：查看收件目录、文件数、占用、够龄可清理项、暂存残片、最旧文件、保留时长；切换「自动清理够龄文件」；点「清理够龄文件」并确认；观察清理数量/释放空间与刷新。
- **预期**：调用 `/inbox/status` 展示字段；`/inbox/auto` 切换自动清理并持久化；`/inbox/clear` 经确认后清理并提示数量/释放空间、刷新状态；保留时长/最旧文件格式正确；空收件箱显示空态。
- **边界/错误/降级**：清理确认取消不执行；接口错误显示可重试；无足够龄项时清理按钮禁用/提示；清理中防重复；`SharedInboxCard` 与收件箱状态并存更新。
- **证据**：收件箱/清理确认/清理完成/空态截图、`logcat`；`mock-host.integration.test.js` 收件箱用例。

#### UPL-10 收件箱「来自分享」卡片与空态（P2｜E1）
- **前置**：无分享文件/有分享文件两种状态。
- **步骤**：查看收件箱顶部卡片；无分享时显示「暂无来自分享的文件」；分享一个文件后回来看计数与最近文件名；点「去上传」。
- **预期**：卡片标题「来自分享」、计数 Badge（0 为 neutral，>0 为 accent）、空态/提示文案正确；有分享时显示前两条文件名；点「去上传」进入 Upload；分享队列仅在内存、杀进程清空（原生队列已 drain）。
- **边界/错误/降级**：队列更新实时刷新（subscribe）；空队列不残留旧条目。
- **证据**：空/非空卡片截图、跳转截图；`upload-share.test.tsx` 屏幕渲染用例。

---

## 9. 模型 / 渠道 / 宿主设置与密钥 / 模型能力 / 本机画像 / Agent 预设

> 页面：`ChannelsScreen.tsx`、`HostSettingsScreen.tsx`、`src/screens/settings/HostSecretPanel.tsx`、`hostSecretModel.ts`、`ModelMetaScreen.tsx`、`DeviceProfileScreen.tsx`、`AgentPresetsScreen.tsx`。
> 环境：E1（UI + mock 夹具）；真实宿主凭据/设置语义另见 HOST 章节（E2/E3）。

### 9.1 模型渠道（ChannelsScreen）

#### MODEL-01 渠道列表（自建 + 宿主提供方只读）（P1｜E1）
- **前置**：设置 → 模型渠道；mock 宿主有自建渠道与宿主提供方种子。
- **步骤**：查看渠道卡片（名称、状态/生效中徽标、协议、地址、模型清单）；区分自建渠道与宿主提供方；刷新。
- **预期**：调用 `/channels`（或对应渠道列表接口）展示全部渠道；宿主提供方带只读/生效中徽标且不可编辑/删除；自建渠道显示编辑/删除/获取模型操作；空态提示。
- **边界/错误/降级**：加载失败显示错误可重试；长地址/模型清单截断；API Key 不显示明文、不经过手机。
- **证据**：渠道列表截图、`logcat` 请求。

#### MODEL-02 新建/编辑自建渠道与获取模型（P1｜E1）
- **前置**：渠道页。
- **步骤**：点「新建渠道」；测试空名称/空地址；依次切换四种端点协议并填写名称、可选 id、地址、模型列表；点「获取模型」（`/channels/discover`）；保存 `POST /channels/save`；再次进入编辑修改并保存。
- **预期**：表单校验必填项与协议；获取模型由宿主代问，成功回填/展示模型清单，失败显示中文提示；保存成功后列表出现新渠道/更新内容并回显；同一 id 重复保存按宿主规则更新/报错。
- **边界/错误/降级**：网络/上游失败提示；保存中 busy 防重复；取消不保存；模型列表格式非法校验提示。
- **证据**：新建/发现模型/保存成功/编辑后截图、`logcat` 请求。

#### MODEL-03 删除渠道确认（P1｜E1）
- **前置**：存在一个自建渠道。
- **步骤**：点删除并取消一次；再点删除并确认。
- **预期**：弹确认框；取消不调用；确认调用 `POST /channels/delete` 并刷新列表、提示成功；宿主提供方无删除按钮。
- **边界/错误/降级**：删除失败保留条目并提示；删除中防重复；正在生效的渠道删除由宿主决定（可能提示/自动切换）。
- **证据**：确认框/删除后截图、`logcat`。

### 9.2 宿主设置与密钥槽（HostSettingsScreen + HostSecretPanel）

#### MODEL-04 宿主设置概览与命名空间展示（P1｜E1/E2）
- **前置**：设置 → 宿主设置；mock 或真实宿主 `/host-settings` 可用。
- **步骤**：查看配置文档/写入能力概览、模型提供方及启用状态；逐个命名空间检查值（字符串/布尔/数字/对象）、即时或重启生效、修订号、密钥槽已设置状态；测试加载失败与刷新。
- **预期**：并行读取 `/host-settings` 与 `/llm/providers`；按命名空间展示设置项与生效方式；密钥槽只显示已设置/未设置，不显示值；`writable=false` 时不提供编辑（或明确只读提示）。
- **边界/错误/降级**：加载失败显示错误 + 重试；局部字段缺失不崩溃；刷新保留展开状态按实现。
- **证据**：宿主设置概览/命名空间截图、`logcat` 请求。

#### MODEL-05 宿主设置字段/JSON 编辑与 CAS 冲突（P1｜E1）
- **前置**：宿主设置可写命名空间；mock 支持 `/host-settings/mutate`。
- **步骤**：点「编辑设置」；用布尔开关/枚举/数字/文本表单修改字段并保存；对嵌套 map 字段展开到多段 path 编辑/清空（最多 4 层）；切到整对象 JSON 编辑修改；模拟 `settings/conflict`（revision 过期）。
- **预期**：表单按 `fields` schema 渲染；保存调用 `/host-settings/mutate` 并带当前 revision；成功后回显新值、刷新 revision 并提示保存成功；冲突时编辑器内显示冲突错误并保留用户输入；JSON 语法错误阻止提交；保存中防重复。
- **边界/错误/降级**：`fields` 为空/数组/复杂对象可切 JSON；无写入能力时禁用；保存失败不丢弃编辑内容。
- **证据**：字段编辑/JSON 编辑/保存成功/冲突截图、`logcat` 请求；`mock-host.integration.test.js` 对应断言。

#### MODEL-06 密钥槽展示、状态与来源（P0｜E1/E2）
- **前置**：宿主设置命名空间在 `settings.describe` 中声明 `credentialRef` 或 `credentialRefs`（如 `web-search-deepseek` 单 ref、`web-deepseek-api` 多 ref `searchApiKeyEnv`/`fetchApiKeyEnv`）。
- **步骤**：进入对应命名空间的密钥面板，查看每个 ref 槽（ref 名、可选字段名、状态徽标、来源说明）；等待 describe 加载；触发 describe 失败。
- **预期**：每个命名空间仅展示声明的 ref（单/多 ref 均展开展示，不重复）；状态为「已配置/未配置」，来源显示 `file`（本机托管文件）/`env`/`project-env`/`user-env`（环境来源标注不可覆盖文案）/其他；writable:false 时禁用写入；加载失败在槽内显示本地化错误（`credentials-unavailable`/`namespace-not-found` 等），不泄露服务端 message/值。
- **边界/错误/降级**：无 `credentialRef`/`credentialRefs` 的命名空间不渲染密钥面板；`masked` 不显示；环境来源/不可写槽不显示可编辑输入（只读提示）。
- **证据**：单 ref/多 ref/环境来源/不可写/加载失败截图、`logcat` `/host-settings/secret` describe 响应（确认无 value/masked）。

#### MODEL-07 密钥写入、清空与不回显（P0｜E1/E2）
- **前置**：可写且来源为 `file`（或未配置）的密钥槽；真实宿主可用 `ctx.credentials`；mock 支持 `host-settings-secret`。
- **步骤**：
  1) 输入空/全空白，点保存；
  2) 输入测试密钥 `sk-test-secret-123`，点保存，查看槽状态与输入框；
  3) 杀进程重启后再次进入，查看状态；
  4) 点清除，确认弹窗确认；
  5) 检查日志/界面/网络响应中是否出现该密钥或 masked。
- **预期**：空值被本地校验拦截（「密钥不能为空」类提示），不发请求；保存调用 `POST /host-settings/secret {ns, ref, action:'set', value}`，输入框为密码遮罩（`secureTextEntry`）且发送后清空；成功后状态变已配置、来源 `file`、提示设置成功；界面/日志/响应均不含密钥值与 `masked`；清除调用 `action:'unset'` 需确认，成功后状态未配置；重启后状态与宿主一致。
- **边界/错误/降级**：`credential-source-env`（409）显示来源环境提示且不发宿主 set；`credential-not-writable`（403）、`credentials-unavailable`（503）、`secret-ref-not-declared`（400）、`namespace-not-found`（404）、`bad-request`（400）、网络错误分别映射本地化文案；保存/清除 busy 防重复；清除失败保持原状态；30s 文件锁等待期间不崩（超时/错误提示）。
- **证据**：写入前后截图、清除确认/完成截图、`logcat` 脱敏检查（`grep -i 'sk-test'` 应无命中）、真实宿主 `POST` 响应 JSON 检查；`test/host-settings-secret.test.cjs`、`settings-feedback.test.tsx`。

#### MODEL-08 多 credentialRef 独立写入（P1｜E1/E2）
- **前置**：`web-deepseek-api` 命名空间（`searchApiKeyEnv`/`fetchApiKeyEnv` 两个 ref，可相同或不同）。
- **步骤**：分别对两个槽设置/清除不同 ref；检查彼此独立；对未声明 ref 用 curl 直接请求宿主。
- **预期**：两个槽分别调用对应 ref 的 describe/set/unset，互不覆盖；未声明 ref 请求返回 `400 secret-ref-not-declared`；相同 ref 去重只显示一个槽（按模型逻辑）；`web-search-deepseek` 单 ref 使用默认 `DEEPSEEK_API_KEY`。
- **边界/错误/降级**：某槽环境来源被拒不影响另一槽；某个字段缺失回退默认 ref；`hostSecretRefs` 容错非数组/坏条目。
- **证据**：两槽独立状态截图、未声明 ref 的 `curl` 400 输出；`host-settings-secret.test.cjs` 多 ref 用例、`settings-feedback.test.tsx`。

### 9.3 模型能力（ModelMetaScreen）

#### MODEL-09 模型能力列表与编辑保存（P1｜E1）
- **前置**：存在自建渠道模型；mock 提供 `/model-meta`、`/model-meta/apply`。
- **步骤**：进入模型能力页查看当前能力（上下文窗口/输出上限/读图/推理档位）；点某模型编辑并保存；测试非法值：上下文为空/输出上限小于上下文/推理档位非法；测试对宿主外部渠道模型保存（409）与不存在模型（404）。
- **预期**：调用 `/model-meta` 列出模型与当前能力；编辑保存调用 `POST /model-meta/apply`，成功刷新并提示；409 外部渠道、404 模型不存在、400 参数不合法显示中文错误；仅 `off` 推理档位归一为空；输出上限不得小于上下文。
- **边界/错误/降级**：加载失败可重试；保存中禁用；切换渠道/刷新保留选择按实现。
- **证据**：能力列表/编辑/保存成功/各错误截图、`logcat`；`model-meta.integration.test.js`。

#### MODEL-10 公开模型资料搜索与填入（P1｜E1）
- **前置**：模型能力页。
- **步骤**：在搜索框输入模型名（如 `deepseek-chat`）；点「搜索」按钮或在键盘按搜索键（`onSubmitEditing`）触发 `GET /model-meta?q=deepseek-chat&limit=10`；点结果「填入」；观察表单变化；搜索无结果；搜索请求失败；空关键词提交；搜索进行中再次点击/回车。
- **预期**：仅在显式点击「搜索」或键盘提交时发请求（无输入防抖、无过期响应丢弃）；展示匹配的公开模型资料（上下文/输出/读图等）；点「填入」把上下文窗口/输出上限/读图能力写入表单但不自动保存；无结果提示「没有匹配的公开模型资料。」；空关键词提示「先输入模型名关键词，再搜索公开资料」且不发请求；失败可重试且不覆盖已填内容。
- **边界/错误/降级**：搜索进行中 `metaLoading` 使输入框不可编辑、搜索按钮禁用并显示「搜索中…」（按钮禁用防并发）；填入后可手动修改；未知字段忽略。
- **证据**：搜索结果/填入后表单截图、`logcat` 请求。

### 9.4 本机画像与学习开关（DeviceProfileScreen）

#### MODEL-11 本机画像展示与刷新（P1｜E1）
- **前置**：设置 → 本机画像；mock 宿主提供 `/device-profile`。
- **步骤**：查看设备名、系统、更新时间、修订、用途说明、工作区与最近会话信号；点「刷新画像」；模拟加载失败重试。
- **预期**：读取 `/device-profile` 展示全部字段；刷新调用 `/device-profile/refresh` 后更新更新时间/修订与内容；失败显示错误 + 重试。
- **边界/错误/降级**：画像为空时显示说明空态；刷新中防重复；无信号字段隐藏或不显示 undefined。
- **证据**：画像页/刷新前后/错误截图、`logcat`。

#### MODEL-12 归纳用途与学习开关（P1｜E1）
- **前置**：本机画像页；学习开关读取成功。
- **步骤**：点「归纳用途」（`POST /device-profile/study`）；分别模拟 `learning-disabled`、`no-channel`、`summary-failed` 错误；切换「被动学习」「模型归纳」开关，观察局部更新与回显；杀进程重进确认持久化。
- **预期**：归纳成功更新用途说明并提示；三种错误显示对应中文提示（学习已关闭/没有可用模型渠道/总结失败）；学习开关通过 `GET/POST /learning-switches` 局部更新并回显，失败保留原值并提示，加载失败可重试。
- **边界/错误/降级**：归纳中 busy；开关保存失败回滚；非模型归纳依赖被动学习时的提示按实现。
- **证据**：归纳成功/三类错误/开关前后截图、`logcat`。

### 9.5 Agent 预设（AgentPresetsScreen）

#### MODEL-13 预设列表与查看正文（P1｜E1）
- **前置**：设置 → Agent 预设；mock 提供随附/用户预设、默认档、加载失败诊断。
- **步骤**：查看随附/用户预设、默认档、描述、加载失败诊断；点「查看」读取 `/agent-presets/read` 正文（等宽文本可选中）；关闭返回。
- **预期**：列出预设并区分随附/用户、默认档；查看调用 `/agent-presets/read` 展示完整正文；加载失败诊断可见；空态提示。
- **边界/错误/降级**：读取失败显示错误可重试；长正文可滚动；作者不可编辑状态（`authorable=false`）提示只读并禁用复制/删除。
- **证据**：预设列表/正文截图、`logcat`。

#### MODEL-14 复制为用户预设、设为默认、删除（P1｜E1）
- **前置**：Agent 预设页。
- **步骤**：对随附预设点「复制」：测试非法标识（大写/空格/重名）、填写可选显示名后成功；对新预设点「设为默认」；失败/不存在预设查看禁用与原因；删除用户预设；确认随附预设无删除按钮；测试 `authorable=false` 时复制/删除禁用提示。
- **预期**：复制调用 `/agent-presets/copy` 校验小写标识与重名，成功后列表出现用户预设；设为默认调用 `/agent-presets/default`，失败时禁用并显示原因；删除调用 `/agent-presets/remove` 需确认；随附预设不可删除；只读模式禁用并提示。
- **边界/错误/降级**：宿主 400/404/409 显示中文错误；操作中 busy；取消不执行；删除默认预设按宿主返回状态刷新。
- **证据**：复制限制/复制成功/设为默认/删除/只读提示截图、`logcat`；`mock-host.integration.test.js` 预设用例。

---

## 10. 定时任务 / 子代理 / 统计 / 诊断

> 页面：`SchedulesScreen.tsx`、`SubagentsScreen.tsx`、`StatsScreen.tsx`、`DiagnosticsScreen.tsx`。
> 环境：E1（mock 宿主有对应 fixture）。全部为已保留范围能力，不涉及 Git/技能/插件市场。

### 10.1 定时任务（SchedulesScreen）

#### TASK-01 定时任务目录与筛选（P1｜E1）
- **前置**：设置或聊天菜单进入「定时任务」；mock 有任务种子。
- **步骤**：查看卡片（标题、状态、类型、规则摘要、投递目标、下次排期、最近投递、更新时间）；切换「全部/运行中/已停用」；点刷新；核对聊天传入的 `sessionId` 目标提示。
- **预期**：调用 `/schedule/catalog`；下次排期按宿主 `serverNow` 计算相对时间；筛选正确；空态提示；聊天入口进入时若带 sessionId 可定位/默认目标。
- **边界/错误/降级**：加载失败可重试；时间为空/过去时间显示合理文案；任务列表刷新保留筛选。
- **证据**：任务列表/筛选/空态截图、`logcat`。

#### TASK-02 新建/编辑定时任务（7 种规则 + 3 种投递目标）（P1｜E1）
- **前置**：定时任务页。
- **步骤**：分别新建 `every`/`after`/`daily`/`weekly`/`cron`/`at`/`rrule` 规则任务；切换目标 `new_once`/`new`/`session`；测试非法规则/缺字段；编辑已有任务并保存。
- **预期**：表单按规则类型显示所需参数并校验；保存调用对应创建/更新接口；成功刷新列表；编辑回显原参数；非法输入显示错误；`serverNow` 仅展示不篡改宿主时间。
- **边界/错误/降级**：cron/rrule 非法表达式校验；必填目标/标题校验；保存中防重复；取消不保存。
- **证据**：各规则类型表单/保存后列表/错误截图、`logcat`；`mock-host.integration.test.js` 定时任务用例。

#### TASK-03 暂停/恢复/立即执行/删除与 CAS 冲突（P1｜E1）
- **前置**：存在定时任务。
- **步骤**：暂停一个运行中任务；恢复；点「立即执行」；删除并确认；模拟携带过期 `expectedUpdatedAt` 触发 409 冲突。
- **预期**：更新/暂停/恢复/删除都带 `expectedUpdatedAt` 走宿主 CAS；成功刷新状态/提示；立即执行触发一次执行并刷新最近投递；409 冲突提示刷新并重新加载列表；取消删除不执行。
- **边界/错误/降级**：任务不存在 404 提示；操作中 busy；删除中防重复；立即执行失败显示错误。
- **证据**：暂停/恢复/立即执行/删除/冲突提示截图、`logcat`。

#### TASK-04 运行记录分页（P1｜E1）
- **前置**：某任务有多条运行记录。
- **步骤**：打开运行记录弹窗；查看保留策略与不可用/清理提示；点「加载更早」。
- **预期**：调用 `/schedule/history` 展示记录；`nextBefore` 分页加载更早；无更多时停止；历史不可用/被清理时显示明确提示。
- **边界/错误/降级**：加载失败在弹窗内提示可重试；空记录显示空态；分页去重。
- **证据**：运行记录/加载更早截图、`logcat`。

### 10.2 子代理（SubagentsScreen）

#### TASK-05 子代理目录展示（P1｜E1）
- **前置**：会话有子代理（mock 种子化）；从聊天菜单「子代理」进入 `SubagentsScreen`（`SessionInfoScreen` 没有子代理入口）。
- **步骤**：查看子代理卡片（可继续/一次性/外部/未知模式徽标、运行中/空闲、含下级、不可投递、描述、路径、层级、父会话）与诊断条目（记录损坏/宿主不支持/不可用）；测试父会话/根会话不可用时只读提示。
- **预期**：调用 `/subagents?sessionId=`；字段与徽标正确；诊断条目单独分组说明；不可投递/只读时禁止续话并提示原因。
- **边界/错误/降级**：加载失败显示错误可重试；空目录提示空态；未知模式回退文案；长描述/路径截断。
- **证据**：子代理列表/诊断/空态截图、`logcat`。

#### TASK-06 子代理续话与打断（P1｜E1）
- **前置**：存在可继续且可投递的子代理（运行中/空闲至少各一个）；宿主 `capabilities.steer` 控制是否开放 steer。
- **步骤**：对可继续子代理点「续话」，输入文本，测试排队/插入当前轮（若 capabilities.steer 为真）；发送；对运行中子代理点「打断」；对不可继续/不可投递项确认按钮禁用。
- **预期**：续话调用 `/subagents/prompt`（带 mode 与文本），成功后刷新状态提示；打断调用 `/subagents/interrupt`，仅运行中可用；失败显示错误；只读/不可投递项提示且禁用。
- **边界/错误/降级**：空文本校验；请求中防重复；子代理已结束时返回 404/409 提示；打断失败保留原状态。
- **证据**：续话弹窗/发送后/打断后截图、`logcat`；`mock-host.integration.test.js` 子代理用例。

### 10.3 使用统计（StatsScreen）

#### TASK-07 统计概览与六档范围切换（P1｜E1）
- **前置**：设置 → 使用统计；mock 有 `/stats/overview` 六档数据。
- **步骤**：查看 KPI（会话数、总 tokens、轮次、步数、活跃用时、活跃天数）、Token 构成（未缓存输入/缓存读/缓存写/输出/未追踪）、每日活动柱状图、近 8 周热力图、上下文构成、模型用量与会话用量排行；切换六个范围（今天/昨天/近 3 天/近 7 天/近 30 天/全部）；点刷新。
- **预期**：读取 `/stats/overview` 并缓存六档 `ranges`；范围切换优先用已返回缓存，刷新带 `fresh=1`；宿主 364 天窗口截取 56 天热力图；空数据范围显示 0/空图表不崩溃；排行按量排序。
- **边界/错误/降级**：加载失败显示错误可重试；某范围缺失时按需拉取；大数字格式化正确；切换竞态丢弃旧响应。
- **证据**：统计页各范围/刷新/空数据截图、`logcat`；`mock-host.integration.test.js` 统计用例。

### 10.4 连接诊断（DiagnosticsScreen）

#### TASK-08 诊断概览与中转状态（P1｜E1）
- **前置**：设置 → 连接诊断；mock `/relay/config`、`/relay/diagnostics` 可用。
- **步骤**：查看宿主版本/平台/网页端口、中转开关、隧道状态、端口配置、后台服务重启次数与错误、镜像推送、中转与直连配置（中转地址、局域网直连/发现、端口、配对策略、出站协议族、手填地址、注册密钥是否已设）、地址候选（局域网/公网/IPv6/手填）、故障台账与最近一次配置应用 JSON；刷新。
- **预期**：并行读取两个接口并分区展示；缺失字段显示占位；密钥只显示是否已设不回显；故障台账/配置 JSON 可读；刷新更新。
- **边界/错误/降级**：单个接口失败显示局部错误可重试不阻塞另一区；无候选显示空态；诊断页只读渲染上游返回的 `pairingPolicy`（「配对策略」为宿主配置字段，不提供修改）；设置页另显示「配对 / E2EE：已砍掉」，两处口径不矛盾。
- **证据**：诊断概览截图、`logcat` 请求。

#### TASK-09 端口自检、中转测速、重连与重启后台服务（P1｜E1）
- **前置**：诊断页；mock 支持 `/relay/check-port`、`/relay/probe`、`/relay/reconnect`、`/relay/restart-sidecar`。
- **步骤**：点端口自检测试可用/被占用/宿主网页端口/超出范围；点当前中转地址测速；点「重新连接隧道」并确认；点「重启后台服务」并确认；刷新诊断页查看重启次数。
- **预期**：端口自检区分四种结果并显示文案；测速返回延迟/错误并过滤无效；重连/重启需确认，成功后刷新诊断且后台服务重启次数增加（诊断所见）；失败显示宿主错误。
- **边界/错误/降级**：缺参/非法端口由宿主 400 显示错误；操作中 busy；取消确认不执行；重启后连接短暂中断属预期。
- **证据**：自检各分支/测速/重启前后截图、`logcat`；`relay.integration.test.js`、`mock-host.integration.test.js` 诊断用例。

---

## 11. 浏览器 / 预览（BrowserScreen + previewClient）

> 页面/逻辑：`BrowserScreen.tsx`、`src/core/previewClient.ts`、`src/native/browser/**`、`src/components/Markdown.tsx`、`src/core/preview.ts`、Android 回环桥 Kotlin（T6a）。
> 环境：E1（Android 回环桥 + mock 宿主的错误/空态/纯函数策略）；**E1+E2/E3**（真实宿主落点代理 + 本机 dev server 提供 `/host-web` 与 `/preview` WebSocket，才能验页面加载/WS/HMR/扩展静态页/HTTPS）；E3（宿主 preview 管道/host-web 单测）；E4（iOS 降级只核对源码/单测）。**mock-host 没有 `/host-web` 与 `/preview` WebSocket，只能验 UI 状态/错误页/纯函数；页面加载失败不要判为浏览器缺陷。**
> 入口：聊天中 Markdown 里的本机/私网链接（localhost/127.0.0.1/10.x/172.16-31.x/192.168.x/100.64.x/169.254.x/保留域名 `.localhost/.test/.local/.internal/.lan/.home.arpa` 或 IPv6 fc00::/7、fe80::/10）或与宿主 web 端口匹配的 `http://localhost:<hostWebPort>/...` 链接。

#### BRW-01 Markdown 链接策略与入口分流（P0｜E1+E2/E3）
- **前置**：聊天中渲染含以下链接的 Markdown：`http://localhost:3001/`、`http://192.168.1.10:5173`、`http://100.64.0.10:48945/`、`https://example.com/`、`javascript:alert(1)`；内网链接指向模拟器可访问的宿主机服务（`10.0.2.2` 或 adb reverse 后的 `127.0.0.1`）。mock-host 只能验链接分流/错误页与 `resolveMarkdownLink` 纯函数（E1+E3）；真实打开预览页面需 E1+E2（见 BRW-03）。
- **步骤**：依次点击这些链接，观察打开方式。
- **预期**：本机/私网/保留域名链接 → 进入内置 `Browser`（mode preview）；与宿主 web 端口匹配的 localhost 链接 → 自动走 webapp 登录并保留路径（`mode=webapp`）；公网链接 → 系统浏览器；非法协议（javascript: 等）被 `block` 不打开；独立渲染无导航上下文时退回 `Linking.openURL`。全局策略默认 `local-in-app`，可用 `setMarkdownLinkPolicy('system')` 切换为全部系统打开。
- **边界/错误/降级**：host 未允许（非私网/保留域名）→ `host-not-allowed` 错误提示；无 client → 「尚未连接宿主，无法打开预览。」；URL 含 userinfo/非法端口解析失败 → 无效地址提示；`https` 目标走宿主 pipe 并在界面显示 HTTPS 徽标和说明。
- **证据**：四种链接点击结果（策略分流/错误页在 mock 可验；页面成功加载需真实宿主 E1+E2）截图、`logcat`；`browser-preview.test.ts` Markdown/导航用例（E3）。

#### BRW-02 host-web 登录（webapp 模式）（P0｜E1+E2/E3）
- **前置**：模拟器可访问宿主；`GET /host-web` 返回 `{ok:true,available:true,port,token}`（**mock-host 不提供 `/host-web` 与 `/preview` WS**；完整验收需真实宿主经 Tailscale 落点代理，E1+E2，或 E3 单测注入）；从匹配 host web 端口的 localhost 链接进入或直接构造 Browser webapp 入口（如开发入口/链接路径）。
- **步骤**：进入内置浏览器 webapp 模式；观察加载、登录、跳转；检查地址栏不显示 token；测试 token 过期（401）自动重取；测试 `available:false`/reason。
- **预期**：调用 `client.hostWeb()` 获取端口与一次性 token（不缓存，每次现取），组装 `http://127.0.0.1:<localPort>/connect?token=...` 交给回环桥打开；登录后跳转目标路径（`pendingPath`）且地址栏显示目标地址（隐藏 token）；页面正常交互（WS/HMR 经回环桥）；收到 401 时自动重新 `hostWeb()`、重启回环桥并重登，连续刷新超过预算（默认 2 次）显示「宿主登录令牌刷新次数过多，请返回重试。」；`available:false`（reason `no-launch-token`/`no-port` 等）显示「宿主网页版暂不可用（reason）」。
- **边界/错误/降级**：`hostWeb()` 失败显示「获取宿主网页版登录令牌失败。」；并发刷新去重；页面成功加载后重置刷新预算（避免死循环）；无原生桥（iOS）直接降级不请求宿主；token 不写入日志/错误文案。
- **证据**：webapp 登录成功页面、401 刷新提示、host-web 不可用提示截图、`logcat` 无 token 明文；`browser-preview.test.ts`。
- **提示**：mock-host 不实现 `/host-web` 与 `/preview` WebSocket，不能验登录/页面加载；该点完整验收走真实宿主（E1+E2）或单测（E3）。mock 仅记录 `available:false`/请求失败等错误态。

#### BRW-03 本机/私网预览与 WS/HMR（P0｜E1+E2/E3）
- **前置**：宿主可达本机 dev server（如 `python3 -m http.server 4173 --bind 127.0.0.1` 或带 WebSocket 的页面）；模拟器经 adb reverse 能访问宿主服务；从 Markdown 链接或地址栏打开 `http://127.0.0.1:4173/`（或 `http://10.0.2.2:4173`，需在允许网段 10/8）。**mock-host 无 `/preview` WebSocket，不能验页面加载/WS/HMR**；需真实宿主落点代理 + 本机 dev server（E1+E2），或 `test/preview-pipe.test.cjs`（E3）。
- **步骤**：进入内置浏览器，观察页面加载；若页面有 WebSocket/HMR 测试，确认连接保持/更新；测试同目标页面内导航、下载/子资源加载。
- **预期**：Android 回环桥启动本地临时端口，WebView 只访问 `http://127.0.0.1:<localPort>`；桥把每个连接 WS 升级到 `/api/mobile/v1/preview?port=&host=&scheme=[&mode=webapp]`（由 `client.previewConnection` 构造并带 Tailscale 信任头）；页面 HTTP/WS/HMR 正常；同目标绝对地址改写到回环桥，其他私网目标切换预览会话；子帧只允许回环桥/内联协议。地址栏显示原始目标地址。
- **边界/错误/降级**：宿主不可达/开发服务未启动 → `bridge-upgrade`/`webview-error` 错误页可重试；WS 401（preview 模式）→ 「预览连接未通过鉴权（401）。」不重取 host-web；预览连接异常显示子资源/HTTP 状态横幅；`host` 非私网被宿主拒绝。
- **证据**：预览页面截图、`logcat` 中本地端口与 WS 升级日志、宿主侧 preview 请求日志；`test/preview-pipe.test.cjs`、`browser-preview.test.ts`。

#### BRW-04 浏览器 UI：标题/返回/刷新/地址栏/载入状态（P1｜E1+E2/E3）
- **前置**：浏览器已打开任一真实页面（E1+E2，需真实宿主 `/preview` 管道）；mock-host 只能验错误页/空态/地址栏有效性与非法地址纯逻辑（E1+E3），不能验真实页面标题/后退历史。
- **步骤**：查看工具栏标题/加载指示；点刷新；点返回（页面可后退时后退，否则退出浏览器）；在地址栏输入内网地址、无协议地址、公网地址、非法地址；点「前往」或键盘 Go。
- **预期**：标题随页面 title 更新；刷新重新加载；Android 物理返回键在可后退时先 WebView 后退、否则退出；地址栏：有 scheme 原样解析、无 scheme 补 `http://`；允许的内网主机走 `openUrl` 预览，公网走系统浏览器，非法协议/解析失败显示横幅「地址无效，请输入 http:// 或 https:// 地址。」；加载中显示指示器，错误页有「重试」「返回」。
- **边界/错误/降级**：`onOpenWindow` 新窗口链接按同一导航策略处理；空地址提交忽略；长 URL 单行滚动；多次快速刷新/导航按 generation 取消旧会话，不残留旧回环桥监听。
- **证据**：浏览器工具栏/地址栏/错误页截图（mock 仅错误/空态）、`logcat`；`browser-preview.test.ts` 导航用例（E3）；真实页面加载证据需 E1+E2。

#### BRW-05 导航拦截与外部链接（P1｜E1+E2/E3）
- **前置**：**真实预览页面（E1+E2，需宿主 `/preview` WS）**包含同目标链接、其他私网链接（如 `http://localhost:9999/`）、公网链接、`about:blank`/`data:`/`blob:` 链接、新窗口 `target=_blank`；mock-host 无法加载页面，只能验证错误页与 `classifyBrowserNavigation` 纯函数（E1+E3）。
- **步骤**：逐一点击并观察。
- **预期**：回环桥自身/about/data/blob 允许；同目标绝对地址 rewrite 到回环桥；其他私网/保留域名切换为新的预览会话（重定向到新目标）；公网链接交给系统浏览器；非法/不允许协议 block；`target=_blank` 通过 `onOpenWindow` 复用同一策略。子帧只允许回环桥自身或内联协议，避免子帧直连手机 localhost。
- **边界/错误/降级**：系统浏览器打开失败显示横幅「无法用系统浏览器打开该链接。」；新预览目标启动失败显示错误页；切换目标时旧桥停止。
- **证据**：各链接行为截图、`logcat`；`browser-preview.test.ts` `classifyBrowserNavigation` 用例。

#### BRW-06 错误页、降级与取消（P1｜E1+E3/E4）
- **前置**：构造下列场景：无 client；缺原生模块/非 Android；host-web 不可用；预览根启动失败；bridge 升级非 401 失败；WebView 加载错误；HTTP 401/5xx 子资源错误；取消/退出页面。mock-host 可验无 client/host-web 不可用/bridge 升级失败/WebView 错误等错误态（E1）；真实页面子资源/HTTPS 错误需 E1+E2；纯逻辑与 iOS 降级用 E3/E4。
- **步骤**：分别触发并查看错误页/横幅/重试/返回；确认离开页面后连接释放。
- **预期**：错误文案映射：无 client「尚未连接宿主，无法打开预览。」；unsupported「当前平台不支持内置浏览器回环桥…」/iOS 说明；host-web 失败；`bridgeFailed`/`bridgeUpgrade {status}`；`tokenRefresh`；`cancelled` 静默；`webviewError`；`httpStatus` 横幅；错误页显示标题、详情（可选 status）、重试与返回；离开页面 `controller.dispose()` 停止回环桥并释放连接，迟到启动结果立即回收，不泄漏本地监听端口。
- **边界/错误/降级**：错误页重试重新走完整会话建立；不支持平台不先请求宿主（快速失败）；`https` 时不忽略 WebView SSL 错误，证书错误按失败展示。
- **证据**：各错误页/横幅截图、`logcat`；`browser-ios-fallback.test.ts`、`browser-preview.test.ts`。
- **iOS 降级（E4）**：`resolveBrowserBridgeSupport()` 在 iOS 返回明确不支持记录（`ios-native-bridge-unimplemented`），`createBrowserNative` 不调用原生模块并抛 `E_UNSUPPORTED`，`PreviewSessionController` 映射为 `PreviewError('unsupported')`；`Info.plist` 保持 `NSAllowsArbitraryLoads=false`、`NSAllowsLocalNetworking=true`（localhost 例外）用于说明/将来回环桥，WKWebView 不覆盖 SSL 错误回调；中英文案包含 iOS 降级说明（`__tests__/browser-ios-fallback.test.ts` 通过）。不要求 iOS 构建。

#### BRW-07 扩展页面 web fixture（P1｜E1+E2/E3）
- **前置**：按口径「扩展窗口不恢复插件市场/扩展桥；内置浏览器可打开宿主 web/扩展页面，验收以宿主 web 实际页面为准」。**mock-host 无 `/host-web` 与 `/preview` WS，不能加载扩展静态页**；需真实宿主落点代理（E1+E2）或宿主 web 单测/静态检查（E3）。准备宿主 web 上已注册的扩展页面 URL，或本机静态夹具：用 `python3 -m http.server 4174 --bind 127.0.0.1` 在 `docs/extension-sample/` 目录提供 `index.html`（如用 `--directory docs/extension-sample`），通过 Markdown 私网链接从聊天打开。
- **步骤**：打开扩展页面 fixture（含脚本/交互按钮/回执事件）；观察页面加载、点击按钮、样式与事件；测试从宿主 web 入口打开（webapp 模式）。
- **预期**：页面完整加载（JS/CSS/图片），与宿主 web 实际页面一致；扩展桥不再注入（不要求 `dsh-extension-reply` 等宿主侧扩展 SDK 行为，页面只是普通 web 内容）；不出现扩展目录/插件市场入口；点击内部按钮不崩溃、不要求原生桥；host web 打开的页面可正常登录并显示。
- **边界/错误/降级**：扩展页面未安装/未注册时宿主 web 404 显示浏览器 HTTP 错误页；静态服务器停掉后显示加载错误；不把缺失的扩展管理 UI 判失败。
- **证据**：扩展 fixture 页面截图、`logcat`、宿主 web 页面访问记录；`docs/extension-sample/README.md` 说明。

#### BRW-08 HTTPS 目标与证书策略（P1｜E1+E2/E3）
- **前置**：宿主侧有一个 HTTPS dev server（自签证书，可用 `node`/`openssl` 起 443 或高位端口），地址属于允许的私网/本机；从 Markdown 链接或地址栏打开 `https://localhost:<port>/`。需真实宿主 preview 管道（E1+E2；mock 不支持 `/preview` WS），另以 `test/preview-pipe.test.cjs` 的 https 断言（E3）补充。
- **步骤**：进入浏览器观察 HTTPS 徽标与说明文案；测试自签证书页面加载（宿主侧放行自签）；测试宿主侧连接失败/证书错误的降级文案。
- **预期**：目标 `scheme=https` 交给宿主预览管道，由电脑端发起 TLS（宿主既有策略允许本机自签）；手机 WebView 只访问本地回环明文且不开启 SSL 忽略错误；界面显示 `HTTPS` 徽标与说明（本地回环只是明文传输，真正的 TLS 在宿主侧）；若宿主 TLS 失败，回环桥返回错误页（不是静默忽略证书）。
- **边界/错误/降级**：公网 HTTPS 链接直接走系统浏览器，不进内置浏览器；不允许的 host 被拦住；自签策略以宿主实现为准，不要求手机信任自签证书。
- **证据**：HTTPS 徽标/说明/加载结果/错误页截图、宿主侧 TLS 日志、`logcat`；`test/preview-pipe.test.cjs` 的 https 断言。

#### BRW-09 并发连接、token 刷新预算与取消（P2｜E1+E2/E3）
- **前置**：需要真实 host-web 会话（E1+E2，**mock-host 无 `/host-web`**）或单测注入可强制返回 401 的 client/bridge（E3）；后端可强制返回 401 两次以上。
- **步骤**：快速触发多次 401；观察刷新提示与最终错误；在启动过程中返回上一页；同时打开两个浏览器会话/重复导航。
- **预期**：401 触发「登录已过期，正在重新获取宿主令牌…」，并发刷新去重；连续超过 `maxTokenRefreshes=2` 报 `token-refresh-exhausted`；页面成功加载后预算重置；启动中取消/离开会停止已启动或迟到的回环桥，不留下孤儿端口；多次导航只保留最新 generation。
- **边界/错误/降级**：取消不弹错误；token 获取失败显示横幅；刷新期间禁用重复触发。
- **证据**：真实 host-web 下的刷新提示/失败截图（E1+E2）、`logcat` 端口与连接日志；`browser-preview.test.ts` 401/取消用例（E3）；mock 仅记录错误态。

#### BRW-10 浏览器内主题/语言与无障碍（P2｜E1+E2/E3）
- **前置**：浏览器错误/加载状态（mock-host 可验错误/空态 UI Chrome，E1；真实页面加载需 E1+E2；主题/语言断言可用 E3 单测补充）。
- **步骤**：切换浅/深色与中/英文后重进浏览器错误/加载界面；检查按钮可点区域与返回键行为。
- **预期**：浏览器 UI Chrome（工具栏、错误页、横幅、地址栏）跟随主题与语言；`testID`（`browser-back/refresh/address/go/banner/error-message/webview`）可用于自动化；按钮可点击区域足够；HTML 页面本身主题由页面决定。
- **边界/错误/降级**：语言切换后既有会话错误文案不刷新为已知限制（下次状态更新时刷新）；深色文字对比度可读。
- **证据**：深浅/中英错误页/错误态 UI Chrome 截图（mock E1；真实页面加载需 E1+E2）、`logcat`；`browser-preview.test.ts` 的地址栏/错误映射用例（E3）。

---

## 12. 原生系统（通知 / 保活 / 小组件 / OTA / 权限 / 下载分享）

> 页面/桥：`NotificationSettingsScreen.tsx`、`PrivacyScreen.tsx`、`UpdateScreen.tsx`、`src/native/system.ts`、`src/native/mock.ts`、`src/core/permissions.ts`、`src/screens/settings/systemSettingsModel.ts`、`otaModel.ts`、`permissionAdapter.ts`。
> 环境：E1（Android 原生）；E4（iOS 降级只核对源码/单测）。mock 桥（`systemNative.available=false`）用于 Jest/Web，不用于真机验收。

#### NAT-01 Manifest 权限与原生配置核对（P0｜E1）
- **前置**：已构建 APK（debug/release 任一）；`aapt`/`apkanalyzer` 可用。
- **步骤**：
```bash
aapt dump permissions apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
aapt dump xmltree apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk AndroidManifest.xml | grep -E "POST_NOTIFICATIONS|FOREGROUND_SERVICE|REQUEST_INSTALL_PACKAGES|REQUEST_IGNORE_BATTERY_OPTIMIZATIONS|RECEIVE_BOOT_COMPLETED|WRITE_EXTERNAL_STORAGE|SEND|SEND_MULTIPLE|FileProvider|DshWidgetProvider|KeepAliveService"
```
- **预期**：权限包含 `POST_NOTIFICATIONS`、`FOREGROUND_SERVICE`（及具体 `foregroundServiceType`，按实际如 `dataSync`）、`REQUEST_INSTALL_PACKAGES`、`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`、`WRITE_EXTERNAL_STORAGE` 且 `maxSdkVersion="28"`；`MainActivity` 有 `SEND`/`SEND_MULTIPLE` intent-filter；FileProvider 配置存在；`DshWidgetProvider` 与 `KeepAliveService` 已注册；不再含旧 `dshmobile://pair` scheme；iOS 不核对（E4）。
- **边界/错误/降级**：release 构建若缺 keystore 而失败，记录为外部前提（不阻塞 debug 权限核对）；权限名/组件缺失即失败。
- **证据**：上述命令完整输出、`apps/mobile/android/app/src/main/AndroidManifest.xml` 对照、`evidence/NAT-01-aapt.txt`。

#### NAT-02 通知权限状态、申请与拒绝引导（P0｜E1）
- **前置**：设置 → 通知 → 通知设置；Android 13+ 模拟器首次安装后通知权限为 `prompt`；Android <13/已授权可用 `adb shell cmd notification`? 用系统设置验证。
- **步骤**：
  1) 查看通知权限状态行（`notify-permission-status`）；
  2) 点「请求授权」，在系统弹窗选「允许」；
  3) 卸载重装/在系统设置撤销权限后再进入，状态为「未授权」，查看拒绝引导与「打开系统设置」；
  4) 用 `adb shell pm grant/revoke com.dsh.mobile android.permission.POST_NOTIFICATIONS` 切换状态核对。
- **预期**：状态显示「已授权/未授权/无需授权/当前不可用/状态未知」映射正确；`prompt` 时显示「请求授权」按钮并触发系统弹窗；授权后状态刷新为已授权且隐藏请求按钮；拒绝后显示「通知权限被拒绝，请到系统设置中允许本应用发送通知。」+「打开系统设置」；读取失败显示错误+重试；原生桥不可用时显示 `permission.unavailableGuide` / 降级且不伪造授权。
- **边界/错误/降级**：`requestPermission` 异常显示「请求权限失败：…」；`openSettings` 失败显示错误；Android <13 不申请运行时权限（走系统通知设置分支）；状态查询中禁用按钮。
- **证据**：各状态截图、系统权限弹窗、`adb shell dumpsys package com.dsh.mobile | grep POST_NOTIFICATIONS`。

#### NAT-03 通知渠道与偏好持久化（P1｜E1）
- **前置**：通知设置页；通知权限已授予或未授予均可查看偏好。
- **步骤**：切换「启用通知」总开关；在总开关开启时逐一切换三个渠道「通用通知（dsh_default）」「下载完成（dsh_downloads）」「后台保活常驻（dsh_keepalive）」；关闭总开关再观察渠道开关状态；杀进程重启后核对偏好；读取/保存失败模拟。
- **预期**：总开关与渠道开关写入 AsyncStorage `dsh.mobile.notificationPrefs.v1` 并持久化；总开关关闭时渠道开关显示关闭且禁用（`value={enabled && channels[key]}`）；行内显示渠道 id；保存失败显示「保存通知偏好失败：…」并保持原值；读取失败可重试；默认值全部开启。
- **边界/错误/降级**：坏 JSON 回退默认值；通知偏好不自动修改系统通知设置；渠道列表与 Android 预置渠道 ID 一致。
- **证据**：偏好各状态/重启后截图、`logcat`；`settings-system.test.tsx` prefs 用例。

#### NAT-04 测试通知发送（P1｜E1）
- **前置**：通知权限已授予、总开关开启。
- **步骤**：点「发送测试通知」；下拉通知栏查看；再在总开关关闭/权限未授予时检查按钮禁用与提示；模拟原生发送失败。
- **预期**：按钮在总开关关闭或权限未授予时禁用，并显示「请先开启通知总开关。」/「请先授予通知权限。」；发送成功提示「已发送测试通知（#id）」并在通知栏出现「AI-HUB 测试通知」；发送失败提示「发送测试通知失败：…」；原生不可用提示「当前环境不支持发送通知。」。
- **边界/错误/降级**：发送中 busy；快速连点防重复；通知渠道被系统关闭时通知不显示属系统行为（记录系统设置）。
- **证据**：测试通知截图、`adb shell dumpsys notification --noredact | grep -A3 "AI-HUB"`、`logcat`。

#### NAT-05 通知点击回调与待处理点击跳转（P1｜E1）
- **前置**：存在带 `data`（`type`/`screen`）的通知（上传完成通知、测试或下载通知）；App 在前台/后台/被杀三种状态各测一次。
- **步骤**：从通知栏点击下载完成/上传完成通知；观察是否进入 `Upload` 或 `Inbox`；冷启动时点击通知（`getPendingClick`）；点击普通无 route 数据的通知观察是否忽略。
- **预期**：`DshNotificationOpened` 转为回调；`resolveUploadNotificationRoute` 依据 `data.type/screen` 解析 Upload/Inbox 并导航；导航未 ready 或路由不存在时暂存 `pendingRoute`，在 `navReady`/state 变化后重试；冷启动 pending click 读取后清理并跳转；无匹配 data 的通知不导航；已在目标路由不重复导航。
- **边界/错误/降级**：清理 pending 失败不阻断跳转；点击无 id 的非法 payload 被忽略；重复点击同一通知幂等；`onNotificationClick` 订阅释放正常。
- **证据**：点击通知前后页面截图、`logcat` `DshNotificationOpened`；`upload-share.test.tsx` `uploadEvents` 用例。

#### NAT-06 后台保活开关、前台服务与默认关闭（P0｜E1）
- **前置**：设置 → 保活与小组件 → 后台保活；Android 原生桥可用；模拟器 API 34。
- **步骤**：
  1) 冷启动后观察保活默认状态（应为「已关闭」）；
  2) 打开「开启后台保活」开关，查看状态与通知栏常驻通知；
  3) `adb shell dumpsys activity services com.dsh.mobile | grep -i KeepAlive` 检查服务；
  4) 关闭开关，检查服务停止与通知消失；
  5) 杀进程重启确认不自动开启；
  6) 在原生不可用/iOS 环境核对提示。
- **预期**：默认关闭、不随启动自动开启；开启调用 `keepAlive.start({title,body})` 显示 `dataSync` 前台服务与常驻通知（`dsh_keepalive` 渠道，标题「AI-HUB 保持连接」），状态「运行中」并提示「后台保活已开启」；关闭调用 `stop`、状态「已关闭」并提示「后台保活已关闭」；刷新状态通过 `isRunning`；接口失败显示「读取保活状态失败/切换保活状态失败」+重试；原生不支持提示「当前设备或环境不支持后台保活，已保持关闭。」；页面固定显示 Android 限制与 iOS 降级说明。
- **边界/错误/降级**：Android 省电/厂商策略可能杀服务，属系统限制（可用忽略电池优化缓解，提示里已说明）；退出 App/切后台后服务是否存活记录实际结果；上传时自行启动的保活结束后自动停止且不关闭用户已开启的保活（见 UPL-06）。
- **证据**：开关前后/通知栏/`dumpsys` 输出/重启后截图、`logcat`；`settings-system.test.tsx`。

#### NAT-07 桌面小组件支持、配置保存与刷新（P1｜E1）
- **前置**：设置 → 保活与小组件 → 桌面小组件；Android 支持小组件；模拟器桌面可添加小部件。
- **步骤**：
  1) 查看支持徽标（Android 应为支持；mock/iOS 为不支持）；
  2) 填写宿主 `100.x.x.x:48945`、会话「测试会话」、状态「空闲」，打开/关闭「离线占位」；
  3) 点「保存并刷新」；查看「当前数据」行；
  4) 点「刷新小组件」；
  5) 在模拟器桌面添加 AI-HUB 小组件，观察显示内容；再开启离线占位保存，观察「未连接」占位；
  6) 杀进程重启，配置仍在；模拟不支持环境（Jest/mock/iOS）提示。
- **预期**：配置持久化 `dsh.mobile.widgetConfig.v1`；保存调用 `widget.update(widgetDataFromConfig)` + `widget.refresh()`，提示「小组件配置已保存并刷新」，不支持时提示「小组件配置已保存；当前环境不支持桌面小组件。」；刷新调用 `widget.refresh()` 提示「小组件已刷新」；当前数据显示宿主/会话/状态/更新时间（空值显示 `-`）；小组件展示摘要或离线「未连接」占位；支持状态来自 `widget.isSupported`；失败显示「保存小组件配置失败/刷新小组件失败：…」。
- **边界/错误/降级**：原生更新失败不影响配置保存；不支持平台徽标「不支持」+提示（仅保存本机）；空字段不崩溃；应用更新后小组件数据通过 `getData` 恢复。
- **证据**：配置页/当前数据/桌面小组件（在线与离线）/不支持提示截图、`adb shell dumpsys appwidget | grep -i dsh`、`logcat`；`settings-system.test.tsx`。

#### NAT-08 下载保存到系统下载目录与下载完成通知（P1｜E1）
- **前置**：文件预览/Files/Artifacts 有可下载文件；通知权限已授予；Android API 34（MediaStore）与 API ≤28 条件（需 API 28 模拟器/真机，见限制清单）。
- **步骤**：保存文件到下载目录；观察进度、Toast/提示与通知栏「下载完成」；检查 Downloads 文件可被系统文件管理器打开；测试文件名重复/特殊字符；模拟保存失败/权限拒绝。
- **预期**：通过 `downloader.saveUriToDownloads`（API 29+ MediaStore；≤28 写公共 Downloads 并请求 `WRITE_EXTERNAL_STORAGE`）保存；完成发 `dsh_downloads` 渠道普通通知（`notifications.show` 或 native downloader 自动发）；系统 Downloads 出现文件且大小一致；保存失败按存储错误提示；`FileProvider`/路径不泄漏。
- **边界/错误/降级**：≤28 未授权时引导存储权限（隐私页显示「仅 Android 9 及以下需要存储权限」）；iOS 写 Documents（E4）；取消/覆盖同名策略按实现（浏览器保存为覆盖/新文件须记录）。
- **证据**：通知截图、`adb shell ls -l /sdcard/Download`、`logcat`。

#### NAT-09 OTA 检查更新：无更新/有更新/不可用/非法清单（P0｜E1）
- **前置**：设置 → 检查更新；本机版本 `0.5.178 (597)`；准备本地 mock manifest 服务（`python3 -m http.server 4180` 于宿主，模拟器访问 `http://10.0.2.2:4180/app-release.json`；或 `adb reverse` 后用 `127.0.0.1`）。
- **步骤**：
  1) 查看当前版本与默认/已保存更新地址；
  2) 输入非法 URL / 404 / 非 JSON / 缺字段 / 非法 sha256 / 非法版本；
  3) 提供 `versionCode: 597`（等于当前）清单，点检查；
  4) 提供 `versionCode: 598, minVersionCode: 700` 清单；
  5) 提供合法 `versionCode: 598` 清单；
  6) 模拟清单请求超时/断网。
- **预期**：当前版本显示「版本 0.5.178（构建 597）」；地址校验「更新清单地址不是合法的 http(s) 地址。」；HTTP 错误显示「读取更新清单失败（HTTP N）。」；非对象/缺字段显示对应 `invalidManifest/invalidVersion/invalidHash/invalidSize/invalidCert`；`versionCode<=597` 显示「当前已是最新版本。」（no-update）；`minVersionCode>597` 显示「当前版本过低，需要先升级到构建 700 或更高版本。」；合法 598 显示「发现新版本，可以下载并校验。」并显示版本/大小/渠道/SHA-256；超时/断网显示对应提示；**15 秒超时 abort 保护**（清单请求 `setTimeout(..., 15000)` 后显示「检查更新超时，请检查网络后重试。」）；地址仅合法时保存到 `dsh.mobile.otaManifestUrl.v1`。
- **边界/错误/降级**：iOS 环境显示「iOS 暂不支持应用内下载安装 APK…」提示；Android 无原生安装模块显示「当前环境没有可用的原生安装模块…」；不做后台自动检查更新。
- **证据**：各阶段截图、`logcat`、`settings-system.test.tsx` OTA model 用例。

#### NAT-10 OTA 下载、取消、校验失败与安装成功（P0｜E1）
- **前置**：同 NAT-09 合法 `versionCode: 598` 清单；准备同签名（debug.keystore 或当前安装 APK 同一签名）且 versionCode=598 的测试 APK `OTA_TEST_APK`（仓库外本地准备；勿提交）；计算 `sha256sum`、`apksigner verify --print-certs` 证书指纹；清单 `apkUrl` 指向该 APK（可 `http://10.0.2.2:4180/aihub-test.apk`），`certSha256` 填证书指纹；确认「安装未知应用」权限状态。
- **步骤**：
  1) 点「下载并校验」，观察进度与通知/取消按钮；中途取消一次；
  2) 重新下载完成，观察校验与「安装包校验通过，可以安装。」；
  3) 提交篡改 APK 或错误 `sha256` 清单，触发哈希失败；
  4) 提交签名不同的 APK（或错误 `certSha256`），触发证书失败；
  5) 清单包名/版本与 APK 不一致（或 `versionCode` 字段不符）验证失败路径；
  6) 首次安装且未允许未知来源：查看提示，点「打开安装权限设置」开启后返回重试；
  7) 允许未知来源后点「安装更新」，确认系统安装器出现并完成安装，重启 App 查看版本变为 0.5.178 (598)（测试包版本名按构建）。
- **预期**：下载由原生 `ota.downloadApk({url,fileName,expectedSha256})` 执行，进度通过 `DshOtaProgress`（按 taskId 过滤）；取消调用 `ota.cancelDownload` 并提示「已取消下载。」；完成后调用 `ota.verifyApk` 校验 `sha256`/证书/包名/版本，`validateApkVerify` 失败分别显示 `ota.error.hashMismatch/certMismatch/packageMismatch/versionMismatch`；通过后「安装包校验通过，可以安装。」；安装前调用 `ota.getInstallerStatus()`，`unknownSourcesAllowed=false` 或 `canInstall=false` 时在 `update-notice` 提示「需要允许「安装未知应用」，请开启后返回重试。」并显示「打开安装权限设置」；点该按钮后提示「已尝试打开安装权限设置，开启后返回重试。」；若原生返回 `E_UNKNOWN_SOURCES`，App 同样转成 `ota.install.unknownSources` 提示「需要允许「安装未知应用」，请开启后返回重试。」并回到可重试状态（不渲染 `ota.error.unknownSources`）；允许后 `ota.installApk` 再次校验并拉起系统安装器，提示「已拉起系统安装器，请在系统界面确认安装。」；系统确认后安装成功、下次启动版本更新。
- **边界/错误/降级**：不同签名包必须被拒（`E_CERT_MISMATCH`）；哈希不匹配必须被拒；`E_UNSUPPORTED`（iOS/无原生桥）提示不支持；`E_HTTP/E_DOWNLOAD/E_INVALID_HASH/E_INVALID_CERT/E_CANCELLED` 映射文案；下载/校验/安装中 busy 防重复；`installNotStarted` 显示提示；通知「权限/未知来源」拒绝时可恢复（回到 ready 态重试）。
- **证据**：下载进度/取消/哈希失败/证书失败/无权限提示/安装器/安装后版本截图、`logcat`、`apksigner verify --print-certs` 与 `sha256sum` 输出、清单 JSON 文件；`settings-system.test.tsx` OTA 验证用例。

#### NAT-11 系统权限页（通知/存储/安装未知应用/电池优化）（P1｜E1）
- **前置**：设置 → 隐私与清理 → 权限与隐私（`PrivacyScreen`）。
- **步骤**：查看四项权限卡片状态（通知/存储/安装未知应用/忽略电池优化）与说明；对可请求项点「请求权限」；对未授权/需设置项点「打开系统设置」；逐项用 `adb shell pm grant/revoke` 或系统设置切换后刷新；在 Jest/mock 或不可用环境运行。
- **预期**：状态文案「已授权/未授权/无需授权/当前不可用/状态未知」；`storage` 在 Android 29+ 显示「无需授权」（按 API 级别策略），≤28 才请求；`installUnknownApps` 打开「安装未知应用」设置页（`ota.openUnknownSourcesSettings`），`batteryOptimization` 打开忽略电池优化弹窗（`permissions.request('batteryOptimization')`），其余走 `Linking.openSettings()`；请求结果提示「{name}：{status}」；失败提示对应错误；原生桥不可用（`available=false`）显示「原生桥不可用，已降级（reason），不会伪造授权结果。」且不伪造 granted；`openSettings` 失败显示「无法打开对应的系统设置页。」。
- **边界/错误/降级**：降级状态不提供请求按钮，仅可重试读取；权限页「刷新」按钮同时刷新权限/本地数据/反馈线程；系统返回后页面不会自动刷新（无 focus/AppState 自动刷新，仅挂载与手动刷新），点「刷新」后重新读取权限状态并更新。
- **证据**：四项权限状态/请求后/系统设置跳转/降级提示截图、`logcat`；`permissions.test.ts`、`settings-system.test.tsx`。

#### NAT-12 iOS 原生降级源码核对（P2｜E4）
- **前置**：无需构建；阅读 `apps/mobile/ios/DshApp/DshSystemModule.m`、`SceneDelegate.swift`、`Info.plist`、`src/native/system.ts`、`src/native/browser/index.ts`、`src/core/permissions.ts`。
- **步骤**：核对源码与测试：`systemNative` 在 iOS/缺原生模块时回退 mock 并 `available=false`；`ota.downloadApk/verifyApk/installApk` 抛 `E_UNSUPPORTED`；`widget.isSupported=false`；`keepAlive.start` 返回 false；`share` 用 `UIActivityViewController` 或退回 `Share`；`receivedShares` 从 SceneDelegate 队列读取；`Info.plist` 不含旧配对相机说明、保留相册与本地网络用途说明；浏览器在 iOS 直接降级 `E_UNSUPPORTED`。
- **预期**：源码与 `src/native/README.md` 一致；相关单测（`browser-ios-fallback.test.ts`、`settings-system.test.tsx`、`upload-share.test.tsx`）通过；不出现向 iOS 伪造成功的行为。
- **边界/错误/降级**：不要求 iOS 构建/真机；不把 iOS 未跑通页面判为失败；若发现源码与降级口径不一致，记录为缺陷。
- **证据**：源码文件路径与关键片段、单测输出；在验收记录中标注「E4 未构建」。

---

## 13. 反馈 / 公告 / 隐私清理 / 引导重看

> 页面：`FeedbackScreen.tsx`、`AnnouncementsScreen.tsx`、`PrivacyScreen.tsx`、`src/screens/settings/{feedbackModel,announcementsModel}.ts`、`OnboardingReplayScreen.tsx`。
> 环境：E1（mock 有 `feedback.cjs`/`announcements.cjs` 夹具；真实宿主见 E2/E3）。真实宿主 `GET /announcements` 读取 `$DSH_HOME/announcements.json` 或 state `announcementsFile`，不访问外网。

### 13.1 反馈（FeedbackScreen）

#### FB-01 反馈表单校验与提交成功（P0｜E1）
- **前置**：设置 → 反馈；已连接宿主（mock 反馈路由可用）。
- **步骤**：
  1) 不填内容观察提交按钮；
  2) 输入「问题现象：上传页返回 400；复现步骤：选择 10MB 文件上传」并查看字数计数；
  3) 输入超长内容（4000 字上限，界面 `maxLength` 限制）；
  4) 点「提交反馈」；
  5) 查看成功提示、线程编号、本地线程记录与历史；
  6) 模拟空内容/400/500/超时错误（可停宿主/改 mock）。
- **预期**：内容为空按钮禁用（强制提交时提示「请填写反馈内容。」）；计数显示 `N/4000 字`；超长提示「反馈内容不能超过 4000 字。」；提交调用 `POST /feedback {content}`；成功提示「反馈已提交，线程编号：<key>」（带 message 时「（message）」），线程 key 自动保存到本地 `dsh.mobile.feedback.v1` 并出现在「本地线程记录」；提交中按钮 busy；失败按错误码显示中文提示且不生成本地记录。
- **边界/错误/降级**：无宿主显示「当前没有连接宿主，无法提交或读取反馈。」并禁用提交；本地记录保存失败仍提示已提交并显示「反馈已提交，但本地线程记录保存失败：…」；获取/存储线程记录失败提示；超时/网络/服务端错误文案正确。
- **证据**：表单/提交成功/本地线程记录/各错误截图、`logcat` 请求；`settings-feedback.test.tsx`、`mock-routes/feedback.cjs`。

#### FB-02 线程编号续补与本地线程管理（P1｜E1）
- **前置**：已有一条本地线程记录（来自 FB-01）。
- **步骤**：点本地线程条目载入历史并进入「当前」状态；切到表单在线程编号输入框填入已有 key（或经路由参数 `threadKey` 进入）；再提交一条追加内容；点某条本地线程「移除」；点「清除全部本地记录」确认；测试本地记录匹配坏数据/超 50 条。
- **预期**：点击线程设置 `activeKey` 并拉取 `/feedback/thread?threadKey=` 展示历史；表单线程编号可选，续补时传 `threadKey`，成功后更新该线程最近使用时间/预览并置顶；「移除」只删本地记录并提示；「清除全部」需确认并提示「已清除本地线程记录」，服务端线程不受影响（页面注明）；本地最多 50 条，坏条目丢弃。
- **边界/错误/降级**：线程编号 >200 字提示「线程编号不能超过 200 个字符。」；移除/清理失败显示「清理本地反馈线程记录失败：…」；无选中线程时历史区显示「选择一个本地线程，或提交反馈后查看历史回复。」；线程不存在（404）显示「没有找到这条反馈线程。」。
- **证据**：续补/历史/移除/清除确认截图、`logcat`；`settings-feedback.test.tsx` 本地存储用例。

#### FB-03 反馈线程历史读取（P1｜E1）
- **前置**：本地线程或路由参数指定存在线程；mock 线程有消息/状态数据。
- **步骤**：打开反馈页并选择线程；查看状态（进行中/已关闭）、线程编号、消息列表（官方回复/我、内容、时间、附件）；点「刷新历史」；模拟加载失败重试；模拟空消息线程。
- **预期**：调用 `/feedback/thread?threadKey=` 展示 `status` 映射「进行中/已关闭」、`author` 映射「官方回复/我」、消息列表；加载中显示「正在读取线程历史…」；失败显示错误 + 重试按钮；空消息显示「这条线程暂时没有消息。」；刷新按钮请求中 busy/禁用。
- **边界/错误/降级**：缺 key 由宿主 400、404 映射本地化；附件仅展示不猜测；内容可滚动/换行。
- **证据**：历史有消息/空/错误重试截图、`logcat`。

#### FB-04 反馈错误/限流/自检拒绝映射（P1｜E1/E2）
- **前置**：真实宿主或 mock-routes 支持错误码；真实宿主限流规则（≥1.5s 间隔、5 条/分钟）。
- **步骤**：在真实宿主快速连续提交两次触发 429；提交自检探针类内容（如包含「自检」「probe」等触发条件，参考 `feedback.js` 规则/契约）触发 400 self-test；提交只有状态读数无描述触发 status-only；模拟 504 timeout、502 failed、400 bad-request。
- **预期**：429 显示「提交太频繁，请稍后再试。」或带 `retryAfterMs` 换算的「请 {seconds} 秒后再试。」；self-test 显示「自检或探针类内容不会提交到真人反馈队列。」；status-only 显示「只有状态读数、没有真人描述的内容不会提交到反馈队列。」；504 显示「反馈提交超时，网络可能不通。」；502 显示「反馈提交失败，请稍后重试。」；无密钥回显。
- **边界/错误/降级**：限流不改本地记录；错误后输入内容保留；真实宿主 30s 上游超时由宿主处理为 504。
- **证据**：各错误提示截图、宿主 curl 响应（429 `retryAfterMs`、400 错误码）、`test/mobile-feedback-route.test.cjs` / `test/feedback.test.cjs`。

#### FB-05 反馈路由参数与深链入口（P2｜E1）
- **前置**：通过 `Feedback` 路由带 `threadKey` 参数进入（可从本地测试导航/深链或内部跳转）。
- **步骤**：进入带参页面，观察自动选中线程与历史加载；返回。
- **预期**：`route.params.threadKey` 正确预填线程编号并载入历史；返回正常；参数为空/不存在不影响直接进入。
- **边界/错误/降级**：无效 key 显示线程不存在错误，页面仍可用。
- **证据**：入口/历史截图、`logcat`。

### 13.2 公告（AnnouncementsScreen）

#### ANN-01 公告空态（P0｜E1/E2）
- **前置**：mock 未配置公告或宿主 `announcements.json` 缺失/畸形/空数组；设置 → 公告。
- **步骤**：进入公告页；观察加载与空态；点刷新；停止宿主/断网观察错误。
- **预期**：加载中显示「正在读取公告…」（`announcements-loading`）；无公告显示「暂无公告」+「宿主发布新公告后会显示在这里。」（`announcements-empty`）；宿主文件缺失/畸形仍返回 `{ok:true,items:[]}` 不应报错；无宿主显示「当前没有连接宿主，无法读取公告。」；请求失败显示「公告读取失败：…」+重试。
- **边界/错误/降级**：刷新按钮请求中禁用；错误后重试成功恢复列表；空态不显示旧列表残留。
- **证据**：空态/无宿主/错误重试截图、`logcat` `/announcements` 响应；`test/announcements.test.cjs`。

#### ANN-02 公告非空列表、级别与过期过滤（P0｜E1/E2）
- **前置**：mock 路由 `announcements.cjs` 返回一条有效 `ann-1` 与一条已过期 `ann-expired`（已滤除）；真实宿主可在容器 `/data/dsh/announcements.json` 写入 fixture（或 state `announcementsFile` 指向测试文件）包含有效、过期、warning/critical 级别与 `url`。
- **步骤**：进入公告页，查看条目内容（标题/正文/级别/发布时间/有效期/链接）；点刷新；在宿主文件新增公告后刷新；将某条 `expiresAt` 设为过去后刷新；写入 `url: "javascript:alert(1)"` 测试无效链接。
- **预期**：只展示 `expiresAt > now` 的有效条目，已过期不出现；按 `publishedAt` 降序排列；级别徽标：`info`→「通知」、`warning`→「注意」、`critical`→「重要」、未知级别 neutral；显示「发布于 <时间>」与（有有效期时）「· 有效期至 <时间>」；无有效条目时回退空态；非 http(s) URL 被客户端拒绝渲染为链接（`isHttpUrl` 校验），不会调用跳转；没有外网依赖。
- **边界/错误/降级**：缺 `id` 或 `title` 丢弃非法条目（`body` 可为空，缺省按空串渲染）；宿主侧还要求 `publishedAt` 为合法时间，否则丢弃整条；`expiresAt` 缺失永久有效；非法/非 http(s) `url` 只丢弃链接、保留公告；时间格式按本地化；刷新时旧请求被 seq 丢弃。
- **证据**：非空公告/每级别/过期前后对比截图、宿主 `curl /announcements` 响应（通过落点代理时）、`test/announcements.test.cjs`。

#### ANN-03 公告链接打开与错误（P1｜E1）
- **前置**：公告含合法 `https://example.com/announcements/1`。
- **步骤**：点「打开链接」；模拟无效链接（如 `ftp://`/`javascript:` 通过宿主直投）与系统无法打开链接。
- **预期**：合法 http(s) 链接通过 `Linking.openURL` 打开系统浏览器；无效地址显示「公告链接不是合法的 http(s) 地址。」；打开失败显示「打开公告链接失败：…」；错误框 testID 为 `announcements-link-error`，再次点击任一公告链接时清除/更新。
- **边界/错误/降级**：不内置打开（公告链接走系统浏览器，不走内置浏览器策略）；无链接不显示按钮。
- **证据**：跳转截图/错误横幅截图、`logcat`。

#### ANN-04 公告刷新与列表契约（P2｜E1/E2）
- **前置**：公告页。
- **步骤**：多次刷新；从设置返回再进入；核对字段排序/过滤/ID 去重；模拟 200 但 items 含非数组/非法条目。
- **预期**：刷新重新请求并更新；页面显示与 `/announcements` 契约一致（`id,title,body,url?,publishedAt,expiresAt?,level?`）；非数组按空列表；重复 id 的展示按宿主返回不崩溃（客户端不额外臆造）。
- **边界/错误/降级**：网络慢时显示 loading，不阻塞返回；错误提示可重试。
- **证据**：刷新前后截图、`logcat`、`packages/protocol/src/contracts/api/announcements.ts` 对照。

### 13.3 隐私与本地数据（PrivacyScreen）

#### PRIV-01 权限状态与降级展示（P1｜E1）
- **前置**：隐私页（`PrivacyScreen`）已连接宿主；准备原生桥正常、原生桥不可用（`available=false`）两种环境。
- **步骤**：进入隐私页查看 `privacy-permissions` 卡片上的四项权限、状态 Badge、说明文案、降级提示、请求/打开设置按钮；点页面「刷新」（`privacy.refresh`）；再从系统设置返回，观察页面是否自动更新。
- **预期**：与 NAT-11 一致；降级（原生桥不可用）显示「原生桥不可用，已降级（…），不会伪造授权结果。」；不显示不可能操作的按钮；权限/本地数据/反馈线程只在挂载与手动点「刷新」时重新读取，**从系统设置返回或回前台不会自动刷新**（当前实现，不判失败），手动「刷新」后能更新状态。
- **证据**：隐私页权限卡片（正常/降级）截图、`logcat`。

#### PRIV-02 本地数据卡片与清理（P1｜E1）
- **前置**：本机有草稿/模板/书签/标签/上传续传/outbox。
- **步骤**：进入隐私页查看三行统计（含上传续传记录）；依次清理草稿/模板/书签与标签/全部；确认弹窗与结果提示；与设置页本地数据卡片交叉核对。
- **预期**：复用 `readLocalDataSummary` / `clearLocal*`：统计准确，按钮在对应为 0 时禁用，确认文案包含数量说明，清理后统计刷新并提示，outbox 与宿主数据不被清；`privacy-local-data` 卡片与设置页行为一致。
- **边界/错误/降级**：读取/清理失败提示并保留数据；清理中禁用；`localData` 加载中不显示假 0。
- **证据**：清理前后隐私页/设置页截图。

#### PRIV-03 反馈线程记录展示与清理（P1｜E1）
- **前置**：本机 `dsh.mobile.feedback.v1` 有 ≥1 条记录（先提交反馈）。
- **步骤**：进入隐私页查看「本机共有 N 条反馈线程记录」与线程 key 列表（最多显示前 10 条）；点「清除反馈线程记录」并确认；取消一次再确认一次；模拟读取/清理失败。
- **预期**：`privacy-thread-count` 显示数量；列表显示 key；清除前确认弹窗说明「确定清除本机保存的 N 条反馈线程记录？服务端线程不受影响。」；确认后提示「已清除本机反馈线程记录」，列表/数量归零、按钮禁用；失败显示读取/清除错误；服务端线程仍可按 key 查询。
- **边界/错误/降级**：无记录时按钮禁用；清除本地记录不影响反馈页已提交的本地状态刷新（重新进入同步）；只清理本机。
- **证据**：清除前后隐私页/反馈页截图、存储检查。

#### PRIV-04 隐私说明文案与主题/语言（P2｜E1）
- **前置**：隐私页。
- **步骤**：查看「隐私说明」四段（本机数据、宿主密钥、反馈、权限）；切换主题/语言。
- **预期**：四段说明完整且与实现一致（本机数据只存本机；密钥只存宿主凭据服务且不回显；反馈本机仅存线程编号/预览/最近使用；权限拒绝降级不伪造）；中英文齐全；跟随主题。
- **边界/错误/降级**：无。
- **证据**：隐私说明中/英截图。

### 13.4 引导重看（OnboardingReplay）

#### ONB-01 重看引导不改变首次启动门控（P1｜E1）
- **前置**：已完成首次引导并进入主界面（`isOnboardingDone()` 为 true）。
- **步骤**：设置 → 重新查看引导；分别测试「跳过」与完成 3 页「开始使用」；返回设置后杀进程重启；再检查 AsyncStorage 中 `dsh.onboarding.v1` 标记。
- **预期**：两种退出都返回设置；首次启动标记保持存在（不被写入也不被清除）；重启后不重新进入首次引导，而是按会话状态进入连接页/主栈；replay 页底部提示「完成或跳过都会返回设置。」。
- **边界/错误/降级**：若首次引导标记存储读取异常导致显示引导，属存储故障，应记录；replay 不写标记代码路径（`shouldPersistOnboardingCompletion` 返回 false）。
- **证据**：replay 前后截图、重启截图、存储键检查、`onboardingStore.test.ts`/`settingsShell.test.ts` 输出。

---

## 14. Host-only 验证（E2/E3：dsh-dev 容器 + 桌面端）

> 这些测试点**不通过模拟器 UI**，而是通过容器命令、curl（经 Tailscale 落点代理）与 Node 测试验证。remote computer 为桌面端到桌面端，手机 App 不参与。

#### HOST-01 dsh-dev 容器插件加载与公开/guarded 基线（P0｜E2）
- **前置**：`dsh-dev` 容器运行；插件挂载可读；记录实际容器名/版本/挂载/端口。
- **步骤**：
```bash
docker ps --filter name=dsh-dev --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'
docker exec dsh-dev dsh --version
docker exec dsh-dev node -v
docker exec dsh-dev node -p "require('/data/dsh/profiles/web/node_modules/dsh-mobile-plugin/package.json').version"
docker exec dsh-dev sh -c 'readlink -f /data/dsh/profiles/web/node_modules/dsh-mobile-plugin'
curl -sS -i http://127.0.0.1:3080/api/mobile/v1/health
curl -sS -i http://127.0.0.1:3080/api/mobile/v1/status
curl -sS -i -H 'x-dsh-via: tailscale' http://127.0.0.1:3080/api/mobile/v1/status
curl -sS -i http://127.0.0.1:3080/api/mobile/v1/host-settings
docker logs --tail=100 dsh-dev | grep -iE "dsh-mobile|error|warn"
```
- **预期**：容器 `dsh-dev:0.3.0-rc.4`，DSH `0.3.0-rc.4`，Node `v24.24.0`，插件版本 `0.5.197`，挂载 realpath `/workspace/dsh-mobile-plugin`；`/health` 200 `{"ok":true,"service":"dsh-mobile-plugin","instanceId":…,"apiVersion":"1"}`；`/status` 401 `unauthorized`；伪造 `x-dsh-via: tailscale` 仍 401；`/host-settings` 401；日志无插件崩溃/重复加载错误。
- **边界/错误/降级**：若容器重建/端口不同，以实际 `docker ps` 记录为准；`/health` 200 仅证明服务存活，**不证明 guarded 鉴权**；任何 200 的 `/status` 直连都应按鉴权缺陷记录。
- **证据**：上述命令完整输出、`evidence/HOST-01.txt`。

#### HOST-02 Tailscale 落点代理与 guarded `/status` 字段（P0｜E2）
- **前置**：容器内 Tailscale 节点已启动且落点代理监听；或宿主侧运行同插件实例。当前实测 `GET /api/relay/tailscale` 返回 `{"ok":true,"status":{...}}`，其中 `status.running:false`、`status.online:false`、`status.error:"invalid-command"`（注意实际字段在外层 `status` 包装内），必须先在验收记录中解决/说明。
- **步骤**：
```bash
curl -sS http://127.0.0.1:3080/api/relay/tailscale
# 找到落点代理回环端口 <PROXY_PORT>（容器内 ss -ltnp / docker exec，或宿主直跑实例的进程监听）
curl -sS -i http://127.0.0.1:<PROXY_PORT>/api/mobile/v1/status
curl -sS http://127.0.0.1:<PROXY_PORT>/api/mobile/v1/status | python3 -m json.tool
curl -sS -i http://127.0.0.1:<PROXY_PORT>/api/mobile/v1/host-settings
```
- **预期**：`/api/relay/tailscale` 返回外层 `{ok:true,status:{...}}`，其中 `status.available:true`、`status.running:true`、`status.online:true`（或至少 `status` 表明落点代理已监听）；经代理 `/status` 200，字段含 `serverTime`（number 毫秒，接近当前时间）与 `tailscaleUrls`（string[]，只来自 Tailscale 状态/用户配置，不含 LAN/relay/customRoutes），响应不含错误；`/host-settings` 200 返回命名空间及 `revision/secrets/writable` 等；直连 3080 仍 401；用错误 token/仅伪造 via 均 401。
- **边界/错误/降级**：Tailscale 节点未启动时记录为环境阻塞（不得判 App 失败）；若落点代理端口未发布到宿主，先做端口转发（或在宿主侧直跑插件）再验；拒绝在验收脚本里打印/持久化进程内 token。
- **证据**：tailscale 状态 JSON、经代理的 `/status` 与 `/host-settings` 响应、401 对照、端口转发/代理启动命令记录；`test/status-tailscale.test.cjs`、`test/tailscale-auth.test.cjs`。

#### HOST-03 guarded 连接与权限边界测试（P0｜E3）
- **前置**：仓库测试可运行。
- **步骤**：运行 `node --test test/tailscale-auth.test.cjs test/status-tailscale.test.cjs test/permissions.test.cjs test/control-plane-routes.test.cjs`；构造：无 via 无 token、仅 via、仅 token、错误 token、正确 via+token、带残留设备凭据头。
- **预期**：只有正确 `x-dsh-via: tailscale` + 正确 token 返回 200/全权 Tailscale 客户端（permissions 含 config/files.write）；其它均 401；tailscale 通道忽略残留设备凭据；转发器覆盖客户端伪造的 via/token；逐路由权限对未分类路由 fail-closed 403 `permission-unclassified`，权限不足 403 `permission-denied`；公开路由仅 `/health` 与 `POST /remote-computers/pair`。
- **边界/错误/降级**：测试中若发现 `health` 被当作鉴权证据的用例，应改判；不修改测试门禁绕过。
- **证据**：测试输出全文、关键断言摘录。

#### HOST-04 `/host-settings/secret` 宿主语义（P0｜E2/E3）
- **前置**：真实宿主 `ctx.credentials` 可用或 mock 测试；namespace `web-search-deepseek`（单 ref）与 `web-deepseek-api`（多 ref）。
- **步骤**：经落点代理/测试调用 `POST /host-settings/secret`：
  1) `action:'describe'`（多个 ref）；
  2) `action:'set'` 合法非空；
  3) `action:'set'` 空 value；
  4) `action:'unset'`；
  5) 未声明 ref；未知 ns；
  6) 环境来源（`env`/`project-env`/`user-env`）时 set / unset；
  7) `writable:false` 场景；
  8) 检查响应与日志无 value/masked、无密钥回显。
- **预期**：describe 返回 `{ok:true,ns,ref,configured,source?,writable}` 不含 masked；set 成功返回重新 describe 的安全视图；空值 400 `bad-request`；未声明 ref 400 `secret-ref-not-declared`；未知 ns 404 `namespace-not-found`；环境来源 set 409 `credential-source-env` 且不调用宿主 set，unset 200 但 source 仍为 env、configured:true；writable false 403 `credential-not-writable`；缺 credentials 服务 503 `credentials-unavailable`；`web-deepseek-api` 两个 ref 独立读写；不修改/回显环境变量值；不写日志。
- **边界/错误/降级**：30s 文件锁等待失败返回宿主错误但响应不泄漏；不 import 缺失宿主包；不把插件设备凭据库当宿主凭据。
- **证据**：curl 请求/响应（脱敏后）、`test/host-settings-secret.test.cjs` 输出、容器日志脱敏检查。

#### HOST-05 目标 / 计划模式宿主接口（P1｜E2/E3）
- **前置**：真实宿主（DSH 0.3.0-rc.4）或 mock；会话 preset 为 standard（含 plan-mode）与 minimal/chat（无 plan-mode）。
- **步骤**：
  1) `GET /session/goal/history?sessionId=…` 空会话；
  2) `POST /session/goal {action:'create', objective, maxGoalRounds}`（不带 ref）；再次 create 冲突；
  3) `POST /session/goal` pause/resume/edit/complete/clear 带 CAS ref；用过期 revision 再操作；
  4) 非法 objective/ maxGoalRounds；
  5) 修改后再次读 `/session/goal/history` 验证 create/edit/pause/resume/complete/clear 事件齐全、分页 `hasMore/nextBeforeSeq`；
  6) `POST /session/plan-mode {sessionId, active:true}` 与 `active:false`，查看响应 `{active,pending}` 与 plan 投影；
  7) 在 minimal/chat 预设重复 plan-mode；构造命令拒绝。
- **预期**：history 返回 `{ok:true,items,hasMore,nextBeforeSeq}`，items 最新在前且仅 `goal/change` 派生；空会话 items=[]；create 返回 `{ok:true,ref:{id,revision}}`，已有非完成目标 409 `GOAL_ALREADY_EXISTS`；edit/pause/resume/complete/clear CAS 生效，过期 409 `GOAL_STALE_REVISION`，不存在 404 `GOAL_NOT_FOUND`，非法参数 400 `GOAL_INVALID_*`；plan-mode 经 `commands/execute('/plan'|'/plan off')` 返回投影 active/pending（pending 为布尔标记）；无 plan-mode 预设/缺投影/缺网关返回 503 `plan-unavailable`；命令拒绝 409 `plan-command-failed`；不伪造成功。
- **边界/错误/降级**：create 后 goal-round-driver 可能自动续跑（观察轮次增长，用 pause/clear 停止）；单请求历史扫描页数受 12 页限制；不对 subagent-owned 会话伪造成功。
- **证据**：请求/响应记录、`test/session-plan-mode.test.cjs`、`test/session-goal.test.cjs`、`test/jobs-follow.test.cjs` 与相关 goal 测试输出。

#### HOST-06 `/jobs/follow` 与 `/jobs/start` 501（P1｜E2/E3）
- **前置**：真实宿主存在运行中/已完成 job（由会话工具/后台命令产生）；缺 jobController 或未知 job 用测试构造。
- **步骤**：
  1) 运行 `node --test test/jobs-follow.test.cjs`；
  2) 经落点代理 `GET /api/mobile/v1/jobs/follow?sessionId=…&jobId=…&from=0` 观察 SSE 帧（`data:`）；
  3) 带 `from=next` 续传；省略 `from`（合法）；带非法 `from`（负数/小数/非数字）或缺少 `jobId`；
  4) 不存在/不属于会话的 jobId；
  5) 调用 `/jobs/start`；
  6) 断开客户端观察请求关闭与服务端资源释放。
- **预期**：SSE 帧依次 `opened`→`output`（chunks/next/lossy）→`status` 后正常关闭；`from` 可选：给定时原样传给 `jobController.follow({sessionId?,jobId,from})`，省略时合法且按 `{sessionId?,jobId}` 调用（不补 `from`）；**非法 `from` 或缺少 `jobId` 返回 400 `bad-request`**；不存在/不属于该会话的 job 返回 404 `job-not-found`（不泄漏存在性）；流中途错误发 `{type:'error',...}` 后关闭；缺服务 503 `jobs-unavailable`；`/jobs/start` 恒 501 `jobs-start-unsupported`；15s 心跳注释；**只有在响应 `res.on('close')` 时才 `abort()` 迭代器**（不得用 `req.on('close')`，请求读完即触发会误杀活流）。
- **边界/错误/降级**：任务在宿主重启后消失属进程内内存态；`from` 到被淘汰偏移返回 `lossy:true` 并从 `next` 继续；不提供任意命令启动。
- **证据**：SSE 原始帧记录、curl 状态码、测试输出、`lib/mobile/jobs-follow.js`/`jobs-control.js` 对照。

#### HOST-07 反馈与公告宿主路由（P1｜E2/E3）
- **前置**：真实宿主经落点代理；mock 测试。
- **步骤**：
  1) 经代理 `POST /feedback` 提交正常内容 → 拿到 `threadKey`；
  2) 1.5s 内再次提交 → 429；提交自检/状态读数内容 → 400 对应 code；
  3) `GET /feedback/thread?threadKey=` 读取线程与消息；缺 key 400；不存在 404；
  4) `GET /announcements` 默认（无文件/畸形）→ `{ok:true,items:[]}`；
  5) 在容器 `/data/dsh/announcements.json`（或 state `announcementsFile`）写入有效/过期 fixture → 返回仅有效并按 publishedAt 降序；恢复/删除文件；
  6) 验证响应无密钥回显、不访问外部网络。
- **预期**：与契约一致；反馈限流 `retryAfterMs`、上游失败 502 `feedback-failed`、超时 504 `feedback-timeout`；thread 返回 `{ok:true,thread:{id,thread_key,status,messages:[...]}}`；announcements 字段 `{id,title,body,url?,publishedAt,expiresAt?,level?}`，缺失/畸形不报错。
- **边界/错误/降级**：真实宿主反馈会真正提交到配置的分发平台（测试内容可能进入真人队列；使用明显测试标注或按环境配置避免污染）；公告文件写入容器不影响仓库。
- **证据**：curl 输出、测试输出、容器文件修改前后清单；`test/announcements.test.cjs`、`test/feedback*.test.cjs`。

#### HOST-08 host-web 令牌与网页登录（P0｜E2/E3）
- **前置**：真实宿主 web profile（有 webServer 端口与 authentication-token）；经落点代理。
- **步骤**：
  1) 经代理 `GET /api/mobile/v1/host-web`；
  2) 用返回 `port/token` 在本机请求 `http://127.0.0.1:<port>/connect?token=<token>` 观察 200/Set-Cookie（不打印 token 到持久日志）；
  3) 连续请求两次确认每次返回可用令牌（不缓存旧值）；
  4) 模拟无端口/无令牌（测试构造）核对 `{available:false,reason}`；
  5) 走 `webserver/entry-url` 兜底路径（0.3.0-rc.4 无 `browserAuth`）。
- **预期**：正常时 `{ok:true,available:true,port,token}`；登录页接受 token 并建立会话；无端口/令牌时 `{ok:true,available:false,reason:'no-port'|'no-launch-token'}`，不抛 500；只接受环回且端口匹配的 entry token，不串用其他服务入口令牌；旧 `connection.browserAuth` 路径在这代宿主不生效但兼容保留。
- **边界/错误/降级**：`host-web` 不缓存 token；token 属凭据，证据中脱敏；无头部署可能无该入口返回 unavailable。
- **证据**：脱敏后的 `/host-web` 响应、登录 200/302 状态、`test/host-web.test.cjs` 输出。

#### HOST-09 预览管道 `/api/mobile/v1/preview`（P0｜E3）
- **前置**：仓库测试；本机 dev server（HTTP/HTTPS/WS）；宿主可运行。
- **步骤**：运行 `node --test test/preview-pipe.test.cjs test/preview-webapp-via.test.cjs test/preview-quic.test.cjs`；手工起一个本机 HTTP+WS dev server（`python3 -m http.server` 或 node ws 脚本）与一个自签 HTTPS server；通过 WS 连接 `/api/mobile/v1/preview?port=…&host=127.0.0.1&scheme=http`（带 Tailscale 信任头或测试作者化入口）发送 HTTP 请求；测试非法 host（公网 IP）、受保护端口、webapp 模式。
- **预期**：预览管道拨号目标按 `host/scheme` 解析（宿主绑非回环也能通），Host 头与升级头原样穿过，字节无损；`via` 被覆盖为合法预览归属且 keepalive 每次覆盖；公网/不允许主机 403；受保护端口（宿主 web 自身等）拒绝；`mode=webapp` 的 401 行为符合契约；控制面 `localOnly` 仍拒绝预览管道过来的 `/api/relay/config`（403/local_only）；https 自签由宿主侧发起 TLS 并可用；关闭/清理释放 socket。
- **边界/错误/降级**：预览只允许本机/私网/保留域名（与客户端 `isAllowedPreviewHost` 同判据）；不静默忽略证书错误（手机侧）；测试不依赖外部网络。
- **证据**：测试输出、WS 交互日志、dev server 收到的请求行/Host 头摘录。

#### HOST-10 remote computer 桌面端到桌面端（P0｜E3）
- **前置**：两台桌面端（A 提供访问、B 访问）均安装并启用支持远程电脑的插件；见 `docs/remote-computer.md`。手机 App 不参与。
- **步骤**：
  1) A 打开插件控制台「远程电脑」生成并复制绑定信息（10 分钟有效、一次性）；
  2) B 粘贴添加绑定；B 点击「在桌面端打开」；
  3) 验证窗口（随包桌面壳优先，缺失时回退系统浏览器）标题带设备名、页面可操作；
  4) 验证快捷键（新建会话/开关侧栏/搜索/添加工作区/打开设置）仅作用于远程窗口；
  5) 等待临近 1 小时到期观察续期提示与自动续期（不刷新页面）；关闭窗口后访问保留/到期失效；
  6) A 在「可访问本机的电脑」撤销 B；B 移除绑定；
  7) 核对 `POST /api/mobile/v1/remote-computers/pair` 公开路由与 `/api/mobile/v1/remote-computers/tunnel` 升级路由可用，手机不参与。
- **预期**：绑定信息 10 分钟/一次性；打开远程网页加密字节、默认只监听本机回环；访问时限 1 小时并在窗口开启时自动续期；撤销后连接断开（不停止 A 已有任务）；授权记录一年过期；壳/普通浏览器打开区分入口；快捷键按本机保存不影响两端 DSH；手机 App 不涉及也不需改动。
- **边界/错误/降级**：无对应平台壳时回退系统浏览器仍可用；绑定过期/重复使用被拒；网络切换自动重选线路不打断实时连接；撤销后需重新打开。
- **证据**：A/B 控制台截图、远程窗口标题/页面截图、撤销后断开截图、`test/remote-browser-*.test.cjs` 相关测试输出（如存在）。

#### HOST-11 契约、路由表与权限分类门禁（P0｜E3）
- **前置**：仓库可运行 Node/pnpm。
- **步骤**：
```bash
pnpm run quality   # 含 check-docs / check-api-contract --strict-docs / check-vectors / sync-protocol-e2ee / sync-route-policy / sync-route-table / test:scripts
pnpm run test:packages
pnpm run test:app
node scripts/run-tests.mjs
node --test test/session-new-cwd.test.cjs   # /session/new cwd 边界（HOST 契约）
```
- **预期**：新增路由（`/status` 字段、`/host-settings/secret`、`/session/goal/history`、`/session/plan-mode`、`/session/write-body`、`/jobs/follow`、`/feedback`、`/feedback/thread`、`/announcements`）在 `packages/protocol` DTO、`packages/protocol/src/routes.js`（生成物不手改）、`lib/mobile/permissions.js`（`/host-settings/secret` CONFIG、`/session/plan-mode` INPUT、`/session/write-body` FILES_WRITE、`/jobs/follow` VIEW、`/session/goal/history` VIEW、反馈/公告 VIEW）与 `docs/mobile-api-contract.md` 一致；`pnpm run quality`（含路由表/路由策略/契约检查）与测试全通过；parity 计数为**全量 76 条 = 57 已实现 / 3 部分 / 16 未实现；保留范围 60 条 = 57 / 3 / 0**；`/session/new` 的宿主契约：App 只传 `workspaceId`，Host 对 `cwd` 路径要求绝对路径且落在已登记工作区内，相对路径 400 `bad-request`、越界（含 `..` 逃逸）403 `outside-allowed` 且不调用 `session.create`，`workspaceId` 路径不读工作区清单直接交给宿主 attach（`test/session-new-cwd.test.cjs`）。
- **边界/错误/降级**：生成物不一致视为失败；不得修改 `check-parity.cjs` 门禁绕过；App 依赖/类型 re-export protocol。
- **证据**：各命令完整输出与退出码、路由表 diff 为空、`test/session-new-cwd.test.cjs` 输出。

#### HOST-12 桌面面板与 Tailscale 配置入口（P2｜E2/E3）
- **前置**：宿主面板可访问（容器内 web 面板或本机）；Tailscale 节点配置需要 auth key。
- **步骤**：在面板「Tailscale 线路」查看状态/入口地址/错误；填入 auth key 启动/断开节点；检查 `/api/relay/tailscale` 的 `{ok,status}` 状态与手机连接页地址；重启容器/节点后检查状态与节点身份是否保留（断开后再连不需再填 key）。
- **预期**：面板显示节点状态（available/enabled/bound/running/online/ip4/dnsName/url/error）；`/api/relay/tailscale` 回包为 `{"ok":true,"status":{...}}`（字段在 `status` 内，非顶层；错误时为 `{ok:false,error:{code,message},status:{...}}`）；启动成功后提供 `http://100.x.x.x:48945` 入口；手动断开清空 tailscaleUrl、保留身份；错误只留固定错误码；不把 auth key 返回/写日志。
- **边界/错误/降级**：当前容器 Tailscale `error:"invalid-command"` 需先解决（可能是 tailcat-host 二进制/架构问题）；无 auth key 时保持未入网状态；局域网/中转不参与 App 连接。
- **证据**：面板截图、`/api/relay/tailscale` 状态 JSON、容器启动日志（脱敏）。

#### HOST-13 插件安装与重启稳定性（P1｜E2）
- **前置**：dsh-dev 容器；插件挂载/链接。
- **步骤**：记录容器启动命令/profile 链接；`docker restart dsh-dev`（若允许）后重新检查 `/health`、`/status` 401、经代理 `/status` 200、日志；检查插件版本/路由表是否装载；检查反馈/公告文件状态。
- **预期**：重启后插件自动加载且健康；路由与鉴权行为一致；无旧配对/E2EE 路由残留（请求 `/api/mobile/v1/pair` 404/不存在，见契约历史清单）；T1 路由可用；日志无错误循环。
- **边界/错误/降级**：重启容器属环境操作，需记录允许/影响；若无法重启则记录跳过原因；不要修改仓库外容器配置作为交付。
- **证据**：重启前后命令输出、`docker logs` 片段（脱敏）。

#### HOST-14 流式/上传/下载在真实宿主的端到端抽查（P2｜E1/E2）
- **前置**：模拟器经 `adb reverse` 连接到真实宿主落点代理，Tailscale 节点可用。
- **步骤**：在 App 上完成一次：会话发送并收到流式回复；上传一个 5MB 文件到收件箱（观察 v3 wire 协商）；打开产物/文件并下载保存；发起一次 `/jobs/follow` 查看过程（若宿主有 job）；打开一次 host-web 浏览器。
- **预期**：各链路均走明文 Tailscale 通道并成功；宿主日志可见对应请求且无信封/E2EE 解密错误；下载完成通知/上传完成后落点正确；`/status` 的 `serverTime` 被 App 解析；主页/设置/聊天无 401。
- **边界/错误/降级**：若 Tailscale 节点仍不可用，此点标记阻塞并引用 HOST-02 记录；mock 验收不能替代该真实链路抽查。
- **证据**：App 截图、宿主日志片段、收件箱/下载目录文件、上传协商日志（wire:'bin'）。

---

## 15. 模拟器限制与需要真机 / Tailscale 真环境 / 外部前提的项目

> 以下项目不要在 `story-34` 模拟器上「通过」就判定完成；要么明确标记为模拟器已覆盖的范围，要么在真机/真 tailnet/桌面端环境中补验。

| 测试点 | 项目 | 为什么模拟器不能单独完成 | 需要的环境/前提 |
| --- | --- | --- | --- |
| **CONN-02/04/05/06、HOST-02/14** | 真实 Tailscale 连接与 guarded 链路端到端 | 模拟器只能通过 `adb reverse` 命中宿主回环上的落点代理；本轮已用容器 `40459` 落点代理 + TCP 桥 + `adb reverse` 验证 guarded `/status` 200，但无法验证手机系统 Tailscale 加入 tailnet、跨设备 `100.x:48945` 直连、tailnet 身份与真实断网/换网。 | 一台真机安装并登录系统 Tailscale（同一 tailnet），宿主内置 Tailscale 节点运行并显示 `100.x` 地址；容器当前 `status.error:"invalid-command"` 未入网，需先修复/启动，或宿主侧运行插件。 |
| **HOST-02/04/11/14** | 容器内 Tailscale 节点与落点代理 | 当前 `dsh-dev` 的 `/api/relay/tailscale` 返回 `running:false,status.error:"invalid-command"`；落点代理回环端口可用（重启后端口会变），本轮已用 `socat`/Node TCP 桥 + `adb reverse` 实测 guarded 路由。 | 修复 tailcat-host/节点启动；或按本轮方法把落点代理端口转发到宿主回环后再 `adb reverse`；记录 `<PROXY_PORT>` 与转发命令。 |
| **NAT-06** | 后台保活长期存活 | 模拟器无厂商省电策略/后台限制差异，切后台/锁屏/长时间挂起与真机不同；无法验证厂商杀服务与忽略电池优化效果。 | Android 真机（品牌设备）安装 APK；覆盖锁屏/切后台/重启后行为与忽略电池优化设置。 |
| **NAT-02/04/05** | 通知权限弹窗、渠道行为、通知点击冷启动 | 各 OEM 通知权限/渠道/后台限制有差异；模拟器可验基础流程，真机可验系统掉电/渠道被禁/冷启动点击。 | Android 真机；Android 13+ 系统通知权限与渠道管理。 |
| **NAT-07** | 桌面小组件宿主行为 | 模拟器 Launcher 的小组件添加/刷新/重启恢复与真机桌面不同。 | Android 真机添加小组件，验证在线/离线/重启/应用更新后刷新。 |
| **UPL-06** | 后台上传/前台服务在真实后台策略下 | 模拟器对前台服务/省电较宽松；真机可能被厂商限制。 | Android 真机；含通知权限拒绝/允许两种情况。 |
| **UPL-07** | 真实第三方应用分享接收（SEND / SEND_MULTIPLE / content://） | adb 可模拟 intent，但真实应用的 `content://` 临时授权、多文件、相册/文件管理器/聊天应用分享路径需真机第三方应用覆盖；iOS open-in 不构建。 | Android 真机安装至少 2 个真实分享源应用。 |
| **FILE-09/10/11** | PDF/音视频/Office 外部查看器与解码 | 模拟器可能缺少外部 Office/PDF 查看器或特定音视频解码器；存在外部应用时行为取决于系统选择器。 | Android 真机（可安装 WPS/系统 PDF/视频播放器）；至少验证一次有外部查看器与无外部查看器两种降级。 |
| **FILE-08/ART-03、NAT-08/11** | Android 9（API 28）及以下存储权限路径 | `story-34` 是 Android 14（API 34），走 MediaStore 路径，无法覆盖 API ≤28 的 `WRITE_EXTERNAL_STORAGE` 请求与公共 Downloads 写入。 | 另建 API 28 模拟器或使用 Android 9 真机。 |
| **NAT-10** | OTA 真实安装/升级与同签名校验 | 需要同签名且更高 versionCode 的测试 APK；系统未知来源安装 UI/OEM 安装器交互需真机确认；生产升级路径需要真实 Release keystore。 | 仓库外准备同签名测试包（`OTA_TEST_APK`，同 debug.keystore 用于调试或同真实 release keystore）；真实升级需仓库外 release keystore 与 release 签名包。 |
| **Release 构建/签名验收（最终门禁）** | Release APK 构建与签名 | 仓库内只有 debug.keystore；`build.gradle` 缺真实 release keystore 会明确失败，不能用 debug 包冒充。 | 仓库外提供 `apps/mobile/android/keystore.properties` 或 `DSH_RELEASE_STORE_FILE/DSH_RELEASE_STORE_PASSWORD/DSH_RELEASE_KEY_ALIAS/DSH_RELEASE_KEY_PASSWORD`；记录签名证书指纹与构建命令。 |
| **HOST-10** | remote computer 桌面端到端 | 桌面端到桌面端流程，手机 App 不参与；模拟器无法提供第二个桌面端/桌面壳/授权窗口/1 小时续期/撤销。 | 两台桌面电脑（A 提供、B 访问），按 `docs/remote-computer.md` 实测配对、窗口、续期、撤销；以及 `remote-browser-*` 相关 Host 测试。 |
| **BRW-01/02/03/04/05/06/07/08/09/10、HOST-08/09** | 内置浏览器真实页面加载、host-web 登录、WS/HMR、扩展静态页、HTTPS 自签预览 | mock-host 不提供 `/host-web` 与 `/preview` WebSocket；mock 只能验收 UI 状态/错误页/纯函数策略，不能验真实页面加载、WebView 导航、host-web 登录、WS/HMR、扩展静态页与 HTTPS 预览。 | 真实宿主经 Tailscale 落点代理 + 本机 dev server（HTTP/WS/HTTPS）；`adb reverse` 使模拟器可访问宿主回环服务；宿主侧 `/host-web` 令牌实测；纯函数与并发/取消可用 `browser-preview.test.ts` 等单测补充。 |
| **HOST-04/07** | 真实宿主凭据写入与真实反馈提交 | 会修改宿主 `$DSH_HOME/.credentials.yaml` 或向反馈分发平台提交真实记录；需避免污染生产/真人队列，且环境变量来源拒绝覆盖依赖真实进程 env。 | 独立测试用宿主/`DSH_HOME` 或明确允许的测试数据；mock-host 覆盖 UI 与错误码，真实宿主仅做受控抽样并清理/记录。 |
| **E4 全部 iOS 项（BRW-06、NAT-06/07/10/12、UPL-06 等）** | iOS 构建与真机运行 | 本机不构建 iOS；只核对源码与单测降级口径。 | 如需真机验收，需要 macOS/Xcode 与打包签名环境（本轮明确不要求，不判失败）。 |
| **FB-04/ANN-02/ANN-04** | 真实宿主公告文件与反馈限流 | 公告真实文件在容器 `$DSH_HOME/announcements.json` 或 state `announcementsFile`，需在容器内构造/清理；反馈限流依赖真实宿主进程状态。 | 在容器/测试宿主写入临时 fixture 并恢复；使用非生产反馈内容或专用测试宿主。 |

### 15.1 优先级验收清单

> 计数：共 **174** 个测试点 = **P0 58** + **P1 95** + **P2 21**。建议顺序：先 P0 全部通过 + E2 Host 基线 + E3 Host 门禁，再补 P1，最后 P2 与真机补验。每个勾选项都应在验收记录中附对应证据路径与命令输出。

### P0（按页面顺序勾选）

- [ ] **SHELL-01** 冷启动 Splash 覆盖层（E1）
- [ ] **SHELL-02** 首次启动 3 页引导（E1）
- [ ] **SHELL-03** 引导跳过与完成持久化（E1）
- [ ] **SHELL-05** 导航门控：未连接 → Connect；已连接 → 主栈（E1）
- [ ] **CONN-01** 空地址校验与按钮状态（E1）
- [ ] **CONN-02** 主地址连接成功（E1/E2）
- [ ] **CONN-03** 备用地址添加/校验/删除与持久化（E1）
- [ ] **CONN-04** 宿主候选 `tailscaleUrls` 自动回写（E1/E2）
- [ ] **CONN-05** 主地址失败自动回退备用地址（E1）
- [ ] **CONN-06** 连接错误分类与重试（E1）
- [ ] **CONN-10** 会话持久化与单宿主语义（E1）
- [ ] **SET-01** 设置页分组与全部入口可达（E1）
- [ ] **SET-05** 本地数据概览与清理（E1）
- [ ] **SESS-01** 会话列表加载与实时事件刷新（E1）
- [ ] **SESS-02** 活跃/已归档切换与清理归档（E1）
- [ ] **SESS-03** 会话行操作菜单（重命名/置顶/归档/分支/移动/书签/标签）（E1）
- [ ] **CHAT-01** 历史消息加载与向前分页（E1）
- [ ] **CHAT-02** 发送文本与流式回复（E1）
- [ ] **CHAT-03** 停止生成与停止总结（E1）
- [ ] **CHAT-04** Markdown 渲染与正文内联图片（E1）
- [ ] **CHAT-07** 消息气泡操作（E1）
- [ ] **CHAT-11** 模型选择与附加选项（E1）
- [ ] **CHAT-12** 审批卡（E1）
- [ ] **CHAT-13** 提问卡（E1）
- [ ] **CHAT-19** 会话信息页（SessionInfoScreen）（E1）
- [ ] **CHAT-21** 会话目标条、创建、编辑、暂停/继续、完成、清除（E1）
- [ ] **CHAT-24** 后台任务弹窗与独立任务中心（E1）
- [ ] **FILE-01** 进入文件浏览器与目录列表（E1）
- [ ] **FILE-09** PDF 内置全屏查看（E1）
- [ ] **ART-01** 产物清单加载、按轮次分组与可用性统计（E1）
- [ ] **ART-02** 单文件预览（文本/图片/二进制/空文件）（E1）
- [ ] **ART-05** 多选打包 zip 与按轮次分目录（E1）
- [ ] **UPL-01** 文件选择与分片上传（v3 二进制 / 旧 JSON）（E1）
- [ ] **UPL-02** 自定义落点目录（destPath）与宿主校验（E1）
- [ ] **UPL-03** 断点续传与记录恢复（E1）
- [ ] **UPL-06** 后台上传、前台服务与通知（E1）
- [ ] **UPL-07** 系统分享接收（SEND / SEND_MULTIPLE）与分享队列（E1）
- [ ] **MODEL-06** 密钥槽展示、状态与来源（E1/E2）
- [ ] **MODEL-07** 密钥写入、清空与不回显（E1/E2）
- [ ] **BRW-01** Markdown 链接策略与入口分流（E1+E3）
- [ ] **BRW-02** host-web 登录（webapp 模式）（E1+E2/E3）
- [ ] **BRW-03** 本机/私网预览与 WS/HMR（E1+E2/E3）
- [ ] **NAT-01** Manifest 权限与原生配置核对（E1）
- [ ] **NAT-02** 通知权限状态、申请与拒绝引导（E1）
- [ ] **NAT-06** 后台保活开关、前台服务与默认关闭（E1）
- [ ] **NAT-09** OTA 检查更新：无更新/有更新/不可用/非法清单（E1）
- [ ] **NAT-10** OTA 下载、取消、校验失败与安装成功（E1）
- [ ] **FB-01** 反馈表单校验与提交成功（E1）
- [ ] **ANN-01** 公告空态（E1/E2）
- [ ] **ANN-02** 公告非空列表、级别与过期过滤（E1/E2）
- [ ] **HOST-01** dsh-dev 容器插件加载与公开/guarded 基线（E2）
- [ ] **HOST-02** Tailscale 落点代理与 guarded `/status` 字段（E2）
- [ ] **HOST-03** guarded 连接与权限边界测试（E3）
- [ ] **HOST-04** `/host-settings/secret` 宿主语义（E2/E3）
- [ ] **HOST-08** host-web 令牌与网页登录（E2/E3）
- [ ] **HOST-09** 预览管道 `/api/mobile/v1/preview`（E3）
- [ ] **HOST-10** remote computer 桌面端到桌面端（E3）
- [ ] **HOST-11** 契约、路由表与权限分类门禁（E3）

### P1（按页面顺序勾选）

- [ ] **SHELL-04** 设置页「重新查看引导」入口与 replay 语义（E1）
- [ ] **SHELL-06** 主题跟随系统与全局外观一致性（E1）
- [ ] **SHELL-07** 语言切换与 Accept-Language（E1）
- [ ] **CONN-07** 地址规范化与非法输入（E1）
- [ ] **CONN-08** 时钟校准（`serverTime` / clock offset）（E1/E2）
- [ ] **CONN-09** 统一重试策略与幂等（E1）
- [ ] **CONN-11** 设置页宿主信息与 API 版本（E1）
- [ ] **SET-02** 外观切换与持久化（E1）
- [ ] **SET-03** 语言切换与持久化（E1）
- [ ] **SET-04** 过程播报开关（E1）
- [ ] **SESS-04** 书签与标签筛选（E1）
- [ ] **SESS-05** 宿主正文检索（E1）
- [ ] **SESS-06** 未读与阅读位置（E1）
- [ ] **SESS-07** 新建会话与工作区选择（E1）
- [ ] **SESS-08** 会话草稿恢复（E1）
- [ ] **SESS-10** 会话列表错误/断网降级（E1）
- [ ] **CHAT-05** 图片附件发送与查看（E1）
- [ ] **CHAT-06** 输入增强：/ 命令、@ 引用、长文本编辑、提示词模板（E1）
- [ ] **CHAT-08** 排队消息 Dock 与发送方式（E1）
- [ ] **CHAT-09** 离线 Outbox 与重试（E1）
- [ ] **CHAT-10** 斜杠命令与命令执行（E1）
- [ ] **CHAT-14** 交互动作卡（Action Cards）（E1）
- [ ] **CHAT-15** 聊天头部菜单与轮次导航/运行时间线入口（E1）
- [ ] **CHAT-16** 回答来源 / 本轮变更 / 本轮交代（E1）
- [ ] **CHAT-17** 过程步骤清单与步骤详情（E1）
- [ ] **CHAT-22** 目标历史页（GoalHistoryScreen）（E1）
- [ ] **CHAT-23** 计划模式开关（E1）
- [ ] **CHAT-25** 任务过程视图（SSE `/jobs/follow`）（E1）
- [ ] **CHAT-26** 团队面板（TeamPanel）（E1）
- [ ] **CHAT-27** 聊天页断线重连与重新同步（E1）
- [ ] **CHAT-28** 会话导出与本地保存（E1）
- [ ] **CHAT-30** 消息「保存为文件」（write-body）（E1）
- [ ] **WS-01** 工作区列表（E1）
- [ ] **WS-02** 添加工作区（目录浏览器/新建文件夹）（E1）
- [ ] **WS-03** 重命名 / 删除工作区登记（E1）
- [ ] **WS-04** 会话移动到工作区（E1）
- [ ] **FILE-02** 文件名筛选、类型过滤、排序（E1）
- [ ] **FILE-03** 新建文件（E1）
- [ ] **FILE-04** 重命名与删除文件（E1）
- [ ] **FILE-05** 项目写入暂停开关（E1）
- [ ] **FILE-07** 文本/图片/二进制/空文件预览与查找/换行/引用/复制路径/分享文本（E1）
- [ ] **FILE-08** 文件预览保存到下载目录与用其他应用打开（E1）
- [ ] **FILE-10** 音视频播放（E1）
- [ ] **FILE-11** Office / 表格外部打开与分享（E1）
- [ ] **FILE-13** 文件级系统分享（图片/二进制/zip/PDF）（E1）
- [ ] **FILE-14** 文件下载流式进度、取消、错误分类（E1）
- [ ] **ART-03** 产物单文件保存到下载目录（E1）
- [ ] **ART-04** 产物「用其他应用打开」与「分享文件」/「分享文本」（E1）
- [ ] **UPL-04** 上传取消与错误提示（E1）
- [ ] **UPL-05** 流式大文件读取与增量哈希（E1）
- [ ] **UPL-09** 收件箱概览与自动清理（E1）
- [ ] **MODEL-01** 渠道列表（自建 + 宿主提供方只读）（E1）
- [ ] **MODEL-02** 新建/编辑自建渠道与获取模型（E1）
- [ ] **MODEL-03** 删除渠道确认（E1）
- [ ] **MODEL-04** 宿主设置概览与命名空间展示（E1/E2）
- [ ] **MODEL-05** 宿主设置字段/JSON 编辑与 CAS 冲突（E1）
- [ ] **MODEL-08** 多 credentialRef 独立写入（E1/E2）
- [ ] **MODEL-09** 模型能力列表与编辑保存（E1）
- [ ] **MODEL-10** 公开模型资料搜索与填入（E1）
- [ ] **MODEL-11** 本机画像展示与刷新（E1）
- [ ] **MODEL-12** 归纳用途与学习开关（E1）
- [ ] **MODEL-13** 预设列表与查看正文（E1）
- [ ] **MODEL-14** 复制为用户预设、设为默认、删除（E1）
- [ ] **TASK-01** 定时任务目录与筛选（E1）
- [ ] **TASK-02** 新建/编辑定时任务（7 种规则 + 3 种投递目标）（E1）
- [ ] **TASK-03** 暂停/恢复/立即执行/删除与 CAS 冲突（E1）
- [ ] **TASK-04** 运行记录分页（E1）
- [ ] **TASK-05** 子代理目录展示（E1）
- [ ] **TASK-06** 子代理续话与打断（E1）
- [ ] **TASK-07** 统计概览与六档范围切换（E1）
- [ ] **TASK-08** 诊断概览与中转状态（E1）
- [ ] **TASK-09** 端口自检、中转测速、重连与重启后台服务（E1）
- [ ] **BRW-04** 浏览器 UI：标题/返回/刷新/地址栏/载入状态（E1+E2/E3）
- [ ] **BRW-05** 导航拦截与外部链接（E1+E2/E3）
- [ ] **BRW-06** 错误页、降级与取消（E1+E3/E4）
- [ ] **BRW-07** 扩展页面 web fixture（E1+E2/E3）
- [ ] **BRW-08** HTTPS 目标与证书策略（E1+E2/E3）
- [ ] **NAT-03** 通知渠道与偏好持久化（E1）
- [ ] **NAT-04** 测试通知发送（E1）
- [ ] **NAT-05** 通知点击回调与待处理点击跳转（E1）
- [ ] **NAT-07** 桌面小组件支持、配置保存与刷新（E1）
- [ ] **NAT-08** 下载保存到系统下载目录与下载完成通知（E1）
- [ ] **NAT-11** 系统权限页（通知/存储/安装未知应用/电池优化）（E1）
- [ ] **FB-02** 线程编号续补与本地线程管理（E1）
- [ ] **FB-03** 反馈线程历史读取（E1）
- [ ] **FB-04** 反馈错误/限流/自检拒绝映射（E1/E2）
- [ ] **ANN-03** 公告链接打开与错误（E1）
- [ ] **PRIV-01** 权限状态与降级展示（E1）
- [ ] **PRIV-02** 本地数据卡片与清理（E1）
- [ ] **PRIV-03** 反馈线程记录展示与清理（E1）
- [ ] **ONB-01** 重看引导不改变首次启动门控（E1）
- [ ] **HOST-05** 目标 / 计划模式宿主接口（E2/E3）
- [ ] **HOST-06** `/jobs/follow` 与 `/jobs/start` 501（E2/E3）
- [ ] **HOST-07** 反馈与公告宿主路由（E2/E3）
- [ ] **HOST-13** 插件安装与重启稳定性（E2）

### P2（按页面顺序勾选）

- [ ] **CONN-12** 断开连接与重新连接（E1）
- [ ] **SET-06** 关于与版本信息（E1）
- [ ] **SET-07** 设置页主题/语言下的空态与断开按钮（E1）
- [ ] **SESS-09** 会话级书签/标签与本地数据联动（E1）
- [ ] **CHAT-18** 长文本全屏编辑（E1）
- [ ] **CHAT-20** 子代理入口与定时任务入口（E1）
- [ ] **CHAT-29** 会话页主题/语言与状态保持（E1）
- [ ] **FILE-06** 最近照片本地预览（E1）
- [ ] **FILE-12** 二进制/压缩包/空文件/无参数降级（E1）
- [ ] **FILE-15** 文件查看器链接入口与历史返回（E1）
- [ ] **ART-06** 产物列表刷新与错误处理（E1）
- [ ] **UPL-08** 上传页入口与提示布局（E1）
- [ ] **UPL-10** 收件箱「来自分享」卡片与空态（E1）
- [ ] **BRW-09** 并发连接、token 刷新预算与取消（E1+E2/E3）
- [ ] **BRW-10** 浏览器内主题/语言与无障碍（E1+E3）
- [ ] **NAT-12** iOS 原生降级源码核对（E4）
- [ ] **FB-05** 反馈路由参数与深链入口（E1）
- [ ] **ANN-04** 公告刷新与列表契约（E1/E2）
- [ ] **PRIV-04** 隐私说明文案与主题/语言（E1）
- [ ] **HOST-12** 桌面面板与 Tailscale 配置入口（E2/E3）
- [ ] **HOST-14** 流式/上传/下载在真实宿主的端到端抽查（E1/E2）
