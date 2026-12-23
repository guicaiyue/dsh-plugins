# 手机端内置 DSH 方案 v2

> 状态：**已部分实施（x86_64 dev 本机引擎跑通，见 §13–§14）**；arm64 / 插件 bootstrap / release 内嵌仍待做。  
> **现状（2026-12-21 实测）**：APK 仍是纯远程 DSH 管理工具——`apps/mobile` 对 `@deepseek-ai/dsh` 零依赖，`android/app/src/main/assets` 不存在，`release-app.yml` 的 manifest 没有 `engine` 字段，仓库里也没有 `apps/mobile/runtime/`。`@deepseek-ai/dsh@0.3.0-rc.1` 只是本机桌面引擎与本文的目标 pin，**没有进过 APK**。  
> 依据：`docs/mobile/architecture-review.md`、Horon 节点 337/282/521/525、当前仓库实测（HEAD `84004e7`，2026-12-21）。  
> 上一轮的结论是「先定运行时路线，再谈仓库结构」。本文把路线、仓库改动、分阶段验收一次写清，并明确哪些事本轮不做。

## 0. 目标（不是现状）

下面 1–5 是**要改成的目标形状**，不是已经交付的能力：

1. **APK 只带引擎**：PRoot + Ubuntu 24.04 arm64 rootfs + Node 24.22.3 + pnpm 12.16.1 + 官方 `@deepseek-ai/dsh@0.3.0-rc.1`（版本以 `engine.json` 为准）。
2. **插件不进 APK**：插件装在 Android app 私有目录的 `DSH_HOME/profiles/web`，由 DSH 自己的 `pluginManager` / pnpm 从 GitHub Release 安装与升级。改插件不重打 APK；改引擎（DSH 版本、Node、rootfs）才重打 APK。
3. **App 增加 local 模式**：用 `react-native-webview` 加载本机 `dsh web` 的 URL（`http://127.0.0.1:<port>/?token=...`）。remote 模式保留现在的 Tailscale + bridge + 手写 RN 屏，不动。
4. **仓库补的是「引擎真源 + 移动可用性分级 + 门禁」**，不是「App 对每个插件的构建边」。
5. **路线先走 PRoot**：这是当前唯一不改 DSH 源码、又能直接复用 `node-pty` / `koffi` 的 `linux-arm64` glibc prebuild 的路线；Phase 0 先在本机 x86_64 AVD 上用 x86_64 dev runtime 做 go/no-go，arm64 真机只做最终验收，失败再评估 libnode JNI，不先写仓库结构。

一句话：**APK = DSH 的 Android 宿主壳 + 一份锁死的 Linux/Node/DSH 运行时；插件 = profile 里的独立包。**

## 1. 当前基线（实测，不是推断）

| 事实 | 实测 |
| --- | --- |
| 可发布插件 | **6 个**：archify / context-domains / credentials-vaultwarden / horon / mobile-plugin / plugin-updater（SH5 删掉旧 `dsh-cockpit` / `dsh-leftpanel` / `dsh-design-system` 三个外壳包；外壳改由私有装配包 `dsh-harness` + `modules/shell` + `libs/ui` 提供，不进 Release 分发） |
| App 与插件依赖 | `apps/mobile` 唯一的 workspace 依赖是 `@dsh-mobile/protocol`；对插件包零 import、零依赖边 |
| 移动 API 面 | `packages/protocol/src/routes.js` 由 bridge 的 `lib/routes/mobile-api.js` 生成，**215 条**；App 有 30+ 个手写 `*Screen` 对着它 |
| 引擎 pin | 没有。只有各包 `engines.dsh` 区间与 `tools/check-dsh-compat.mjs` 的 `0.3.0-rc.3/rc.4`；没有 `dsh.lock.json` / `pins.json` / 精确 DSH 版本 |
| Android 打包位 | `apps/mobile/android/app/src/main/assets` 当前不存在；`build.gradle` 没有 runtime / libnode / 插件目录引用 |
| Android ABI | `apps/mobile/android/gradle.properties:28`：`reactNativeArchitectures=arm64-v8a`（单一 ABI） |
| 原生依赖 | DSH 0.3.0-rc.1 依赖 `koffi 3.1.1` + `node-pty 1.2.0-beta.15`；`node-pty/prebuilds` 只有 darwin/linux(glibc)/win32 六个，**无 android**；`koffi` 同样没有 android 目录 |
| Node 要求 | DSH 各包 `engines.node = ^24.22.3 || >=26.13.1` |
| App 里的 WebView | `react-native-webview@14.0.1` 已在依赖里；`BrowserScreen` 已有 WebView + `DshBrowser` 原生回环桥，但那是给 remote `/preview` 用的，不是本机引擎 |
| 后台服务 | `KeepAliveService.kt` 存在，`foregroundServiceType="dataSync"`，默认不启动 |
| 边界门禁 | `tools/project.json` 跑 `eslint packages`；`eslint.boundaries.config.mjs` 只匹配 `packages/**`。**`apps/**` 目前不在边界检查范围内**；`type:app` 约束没有声明 |
| 发版 | `release.yml` 按包标签；`release-app.yml` 按 `mobile-app-v*`。`release-manifest.json` 目前只有 App 坐标 + APK 哈希 + 证书指纹，**没有 engine 字段** |
| 本机实测 | `dsh --version` → `0.3.0-rc.1`；`dsh web --no-open --port 0` 会打印 `dsh web: http://127.0.0.1:<port>/?token=...` |
| 已知欠账 | 仓库树仍以移动仓验过的 `cordis 4.0.4` / `dsh-tools 0.1.1-rc.2` 为基线，而 `engines.dsh` 已放开到 `^0.3.0-rc.1`；0.3 API 适配是独立欠账（记忆 521），不要和 runtime 迁移混成一轮 |

## 2. 目标模型

```text
┌──────────────────────────── APK ────────────────────────────┐
│  RN App（现有 30+ 屏，remote 模式继续用）                    │
│    ├─ local 模式：WebView → 127.0.0.1:<port>                │
│    └─ remote 模式：现有 Tailscale + bridge + 手写屏         │
│                                                              │
│  assets/runtime/<engineVersion>/rootfs.tar.zst               │
│  jniLibs/arm64-v8a/libproot.so                              │
└──────────────────────────────────────────────────────────────┘
                              │ 首次启动解压、校验
                              ▼
              files/runtime/<engineVersion>/rootfs
              files/dsh-home/profiles/web
                              │
              proot -r rootfs -b dsh-home ...
                              ▼
              Node 24 → dsh web --host 127.0.0.1 --port 0
                              │ 打印 URL + token
                              ▼
              WebView 加载 DSH 自带 web UI（插件 client bundle
              由 DSH 前端用 __ModuleLoader__ 装载）
```

版本关系：

| 变更 | 是否重打 APK | 说明 |
| --- | --- | --- |
| 插件代码 / 插件发版 | **否** | 插件在 `DSH_HOME/profiles/web`，由 updater / pnpm 升级 |
| DSH 版本、Node 版本、rootfs、proot | **是** | 引擎在 APK 的 runtime 资产里 |
| App 的 RN 壳 / 原生模块 | 是 | 与引擎版本独立，但同属 APK |

### 2.1 APK 与插件的耦合边界

实施后不是「APK 里塞满插件」，也不是「APK 完全不知道插件」：

| 层面 | APK 与插件的关系 | 具体做法 |
| --- | --- | --- |
| 构建期 | **不绑** | APK 构建图只有 engine rootfs + proot + RN 壳；`plugins.json` 只是策略清单，不含插件代码；改插件不重打 APK |
| 运行期 | **感知** | APK 只提供 WebView + 本机 DSH web；插件页面由 DSH 前端装载；安装/升级由 `dsh-plugin-updater` 管，新增插件不改 APK |
| 远程模式 | **只和一个插件有协议关系** | 宿主侧的 `dsh-mobile-plugin`（bridge）是远程路径的唯一插件级协议对象；APK 通过 `packages/protocol` 的 215 条路由与它说话，不 import 插件包 |
| 本地模式 | **不需要 bridge** | 直连 `127.0.0.1:<port>`，`dsh-mobile-plugin` 标为 `desktop-only`，不进本地 profile |

所以「APK 开发会考虑插件」指的是：**构建期解耦、运行期开放**——插件通过 DSH 的 web UI 自动出现，APK 不写每个插件的原生屏；「只和一个远程链接插件有管理」准确说是：**远程路径只有 bridge 这一个插件级协议对象，本地路径没有插件级绑定**。插件本身的安装、升级、启停仍由 DSH/updater 统一管理。

## 3. 运行时路线：为什么先 PRoot

| 路线 | 做法 | 优点 | 代价 / 风险 | 本轮结论 |
| --- | --- | --- | --- | --- |
| **PRoot + glibc rootfs** | APK 带 `proot` + Ubuntu 24.04 arm64 rootfs；里面装 Node 24 + DSH + pnpm；`dsh web` 监听 127.0.0.1 | 官方 DSH 不改源码；`node-pty`/`koffi` 的 `linux-arm64` prebuild 直接可用；pnpm 可用；dsh-Go 已走通过 | rootfs 体积；PRoot ptrace 开销；Android 10+ W^X / SELinux 需实测；Doze 要前台服务 | **先做** |
| libnode JNI | libnode 作为 JNI 库进进程；DSH 以 JS 运行时方式启动 | APK 小、无双进程、生命周期好 | Node 24 for Android、koffi/node-pty 的 bionic 构建都要自己解决；仓库零基础；工期最长 | 仅当 PRoot 的 Phase 0 不达标时评估 |
| 继续 remote | 手机只做客户端，引擎在桌面 | 零风险，现状 | 不满足「手机上跑所有插件」 | 只作为 remote 模式保留 |

PRoot 的关键前提，Phase 0 必须逐条验：

- Android 10+ 对 app 私有目录的执行限制：`proot` 本体不能从 `files/` 直接 exec，要作为 `jniLibs/arm64-v8a/libproot.so` 打包，并在 manifest 开 `android:extractNativeLibs="true"`（或 Gradle `packaging { jniLibs { useLegacyPackaging = true } }`），从 `nativeLibraryDir` 启动；rootfs 里的 Node 由 PRoot 自己加载，不走 kernel `execve`。
- SELinux 是否允许 app 域 ptrace 自己的子进程；`logcat` 里不能出现致命的 `avc: denied`。
- `dsh web` 的 `?token=` 能打印并被 App 解析；WebView 能完成登录。
- 官方 DSH 不要求 patch；如果必须 patch，必须登记到 `engine.json.patches[]` 并锁 commit，不能出现「构建时悄悄改一行」。

Phase 0 的 go/no-go（不达标就不进入仓库改造）：

| 指标 | 目标 |
| --- | --- |
| `dsh --version` | 在模拟器/设备里打印 `0.3.0-rc.1` |
| `dsh web` | 打印 `http://127.0.0.1:<port>/?token=...`，本机 `curl` 返回 200 |
| WebView | 能加载 DSH 首页，切一个插件页（如驾驶舱） |
| 冷启动 | 首次解压后二次启动 < 30s（待实测校准） |
| 内存 | 空闲 RSS < 800MB（待实测校准） |
| APK | < 300MB（待实测校准；超过则考虑 asset pack / 下载式 rootfs） |
| 稳定性 | 10 分钟不崩、不出现致命 SELinux 拒绝 |

## 4. 运行时包（APK 里到底放什么）

### 4.1 目录

```text
apps/mobile/runtime/
  engine.json                 # 引擎真源：DSH/Node/pnpm/rootfs/proot 的精确版本与哈希
  plugins.json                # 移动 profile 的安装策略（不装插件代码）
  build/
    build-runtime.sh          # 在 linux/arm64 或 qemu 下构建 rootfs + tarball
    verify-runtime.mjs        # 校验 engine.json、产物哈希、体积、版本
    bootstrap-profile.mjs     # 首次启动在设备上装插件（可选，见 §6）
  README.md
```

APK 内生成物（**不入库**，CI/本地构建时生成）：

```text
apps/mobile/android/app/src/main/assets/runtime/<engineVersion>/
  rootfs.tar.zst
  runtime.json                # {engine, node, pnpm, rootfsSha256, prootSha256, size}
apps/mobile/android/app/src/main/jniLibs/arm64-v8a/libproot.so
```

`.gitignore` 增加 `apps/mobile/android/app/src/main/assets/runtime/` 和 `apps/mobile/android/app/src/main/jniLibs/`（proot 二进制可由脚本下载/构建，不把大二进制塞进 git）。

### 4.2 rootfs 内容

包含：

- Ubuntu 24.04 arm64 最小 rootfs（`debootstrap` 或 `docker --platform linux/arm64`）；
- `ca-certificates`、`curl`、`xz-utils`、`git`（archify 的 git 能力要用；不需要 chromium）、`python3.12` + `python3-venv`（horon 的 Python 侧；是否预装由 Phase 5 定）；
- Node 24.22.3 官方 `linux-arm64` tarball（`/opt/node`，`/usr/local/bin/node` 软链）；
- pnpm 12.16.1（corepack 或独立 tarball；不要依赖设备上的 npm）；
- `npm i -g @deepseek-ai/dsh@<engineVersion>`（官方包，不 patch）；
- `tini` 或等价 init（可选，PRoot 下 PID 1 的信号处理更稳）。

不包含：

- 任何插件源码 / 插件 tarball / 插件 `node_modules`；
- `apps/mobile` 的 RN 产物；
- 用户 profile、会话、密钥。

### 4.3 首次启动解压

1. 读 APK `assets/runtime/<version>/runtime.json`，校验 `rootfsSha256`。
2. 解压到 `files/runtime/<version>/rootfs`（保留 `.complete` 标记；解压失败删半成品）。
3. 创建 `files/dsh-home/profiles/web`（从 rootfs 里的 shipped profile 模板复制，或空 profile）。
4. 启动 `proot`，绑定：
   - `-r files/runtime/<version>/rootfs`
   - `-b files/dsh-home:/dsh-home`
   - `-b /proc -b /dev -b /sys`（按需）
   - `-w /dsh-home`
5. 环境变量：`DSH_HOME=/dsh-home`、`HOME=/dsh-home`、`TERM=xterm-256color`、`LANG=C.UTF-8`。
6. 启动 `dsh web --no-open --host 127.0.0.1 --port 0`，从 stdout 解析 `dsh web: <url>`。
7. 健康检查：对 URL 发 `GET`，拿到 200/302 后再交给 WebView。

升级：

- 新 APK 带新 `<version>`，解压到新目录；旧目录保留到新版本健康检查通过，再异步删。
- `DSH_HOME` 不随 rootfs 删除；插件、会话、设置保留。
- 健康检查失败：回滚到上一版 rootfs，App 提示「引擎启动失败，已回退」。

### 4.4 体积与性能预算

Phase 0 先测，不通过不写死。建议预算：

| 项 | 预算 |
| --- | --- |
| rootfs tar.zst | ≤ 220MB |
| APK（含 RN + rootfs + proot） | ≤ 300MB |
| 首次解压 | ≤ 60s（中端机） |
| 二次冷启动到 WebView 可交互 | ≤ 30s |
| 空闲 RSS | ≤ 800MB |
| 10 分钟前台耗电 | 与 remote 模式同量级（待测） |

如果 PRoot 体积/启动不达标，先考虑「rootfs 按 ABI 拆分 / asset pack / 首次下载」；不要直接跳到 libnode JNI。

### 4.5 开发环境：本机 x86_64 AVD 优先，真机只做最终验收

当前本机 AVD `story-34` 是 **x86_64**（`~/.android/avd/story-34.avd/config.ini`：`abi.type=x86_64`、`hw.cpu.arch=x86_64`），而 release APK/rootfs 规划是 **arm64-v8a**。所以「真机」不是开发前提，只是最后验收项；开发阶段用本机模拟器即可，但需要一份 **x86_64 dev runtime**：

| 用途 | ABI | 运行时 | 说明 |
| --- | --- | --- | --- |
| 日常开发 / Phase 0–5 | x86_64 | Node x86_64 + linux-x64 glibc prebuild + proot x86_64 + Ubuntu x86_64 rootfs | 本机 `story-34` AVD 直接跑；debug 构建用 `-PreactNativeArchitectures=x86_64` |
| Release APK | arm64-v8a | Node arm64 + linux-arm64 prebuild + proot arm64 + Ubuntu arm64 rootfs | `gradle.properties` 默认；只有引擎/ABI 变化才重打 |

落地方式：Phase 2 在 `engine.json` 增加 `targets`（或单独 `engine.dev.json`），至少包含 `android-x86_64-dev` 与 `android-arm64` 两组；`runtime:build --target` 按 ABI 产出，APK 打包时按构建变体取对应 rootfs。门禁与 `verify-runtime.mjs` 对两组都校验。

真机只在以下验收项需要，不是阻塞开发的步骤：

- arm64 真实性能/启动时间/内存/耗电；
- Doze、后台被杀、OEM 省电策略；
- 真实 Tailscale 网络与系统 WebView 行为。

## 5. Android 集成

### 5.1 原生模块 `DshRuntime`

新增：

```text
apps/mobile/android/app/src/main/java/com/dsh/mobile/runtime/
  DshRuntimeModule.kt
  DshRuntimePackage.kt
  DshRuntimeService.kt
  RuntimeInstaller.kt
  RuntimeProcess.kt
```

JS 侧：

```text
apps/mobile/src/native/runtime/index.ts
apps/mobile/src/native/runtime/types.ts
```

接口（稳定、可测）：

| 方法 | 返回 | 说明 |
| --- | --- | --- |
| `prepare()` | `{version, status, progress}` | 校验/解压 rootfs；幂等 |
| `start()` | `{url, port, token, version}` | 启动 proot + dsh web；解析 URL |
| `stop()` | `void` | 停服务、杀进程树 |
| `status()` | `{running, version, url, pid, startedAt}` | 不含 token（日志也不打） |
| `logs()` | `string[]` | 最近 N 行，token 脱敏 |
| `wipe()` | `void` | 删 rootfs + dsh-home（二次确认） |
| `onEvent` | `progress` / `log` / `exit` / `error` | `NativeEventEmitter` |

关键实现点：

- `ProcessBuilder` 启动 `nativeLibraryDir/libproot.so`，参数按 §4.3；不要从 `files/` 直接 exec。
- 读 stdout/stderr 用两个线程；`dsh web:` 行解析 URL；token 只放内存 + WebView URL，不写日志、不写 SharedPreferences。
- 进程退出：广播 `exit`；服务根据策略重启（最多 3 次，退避）。
- `stop()` 杀进程组；PRoot 可能留下子进程，用 `pkill -P` 或进程组信号，确保没有孤儿 Node。
- 端口用 `--port 0`，避免固定端口冲突；URL 由启动输出决定。

### 5.2 前台服务

`DshRuntimeService`：

- `foregroundServiceType="specialUse"`（Android 14+ 需 `FOREGROUND_SERVICE_SPECIAL_USE` 权限与 `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" .../>`）；如果目标 SDK 暂时不接受，退回 `dataSync` 并在文档写明。
- 常驻通知：「DSH 本机引擎运行中」+ 停止按钮；低优先级、静默。
- `PARTIAL_WAKE_LOCK` 仅在引擎运行期间持有；`START_STICKY`。
- 与现有 `KeepAliveService` 分开：`KeepAliveService` 继续服务 remote 连接；本地引擎用 `DshRuntimeService`，避免语义混在一起。
- 用户关闭「后台运行」时，前台服务停止，App 进入后台后引擎暂停；回到前台再恢复。

### 5.3 WebView

新增 `LocalWebScreen`（不要复用 `BrowserScreen` 的 remote preview 语义）：

- `source={{ uri: url }}`；`javaScriptEnabled`、`domStorageEnabled`、`allowsInlineMediaPlayback`；`mixedContentMode` 不放开。
- 文件选择：`onShowFileChooser` 交给现有文件选择器；下载：`onDownloadStart` 走现有下载/保存逻辑。
- 外链：`onShouldStartLoadWithRequest` 只允许 `127.0.0.1:<port>` 与 DSH 自己的路径；外部 `http(s)` 用系统浏览器/内置 BrowserScreen 打开。
- 返回键：WebView 内历史优先；到根后退回 App。
- 错误页：引擎未启动 / 进程退出 / 端口不可达时显示重试与日志入口。

### 5.4 App 模式

`ConnectScreen` 增加两个入口：

- **本机运行（新）**：检查存储/权限 → 启动 `DshRuntimeService` → 进度页 → `LocalWebScreen`。
- **连接远程宿主（现有）**：完全保留现有 Tailscale 流程与 30+ 屏。

`SettingsScreen` 增加「本机引擎」分组：版本、rootfs 占用、启动/停止、查看日志、清理数据、重新安装 profile。

local / remote 是**运行时 mode**（存在 App 状态里，连接层按 URL + 凭证抽象），不要照 dsh-Go 的 `enum HostKind { local, ssh, relay }` 写成编译期枚举——那份代码 22 个文件 73 处，加第四条传输就得 fork（记忆 282）。本方案只加「本机 URL」这一种输入，不扩传输枚举。

## 6. 插件模型

### 6.1 位置

```text
files/dsh-home/
  profiles/web/
    package.json
    pnpm-lock.yaml
    node_modules/
  sessions/
  ...
```

插件安装在 `profiles/web`，不在 rootfs；引擎升级替换 rootfs 不影响 profile。

### 6.2 谁装插件

首选：**DSH 自己的 `pluginManager.installBundle(url)`**（与桌面 updater 同一条路径）。设备上的 pnpm 来自 rootfs，`profile.packageManager.command` 指向 rootfs 内的 pnpm。

首次启动：

- `bootstrap-profile.mjs`（或原生侧调用 DSH 的 manager）读取 `plugins.json` 的安装列表；
- 从 GitHub Release 解析每个插件的最新版（或 `plugins.json` 里锁定的版本），下载 `<pack>-<version>.tgz`；
- 校验 sha256，调用 `installBundle`；
- 失败可重试；离线时提示「先联网完成插件安装」，不把 App 卡死。

后续升级：

- `dsh-plugin-updater` 已经在桌面走 GitHub Release tarball；移动端复用同一逻辑；
- 插件升级不触发 APK 重打；
- updater 自己也要先装进 profile（bootstrap 的第一项）。

### 6.3 移动可用性分级

在插件 `package.json` 的 `dsh` 对象里新增：

```json
{
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web" },
    "mobile": {
      "tier": "full",
      "requires": [],
      "notes": "纯 JS + web client，无外部二进制"
    }
  }
}
```

`tier` 只允许 `full` / `partial` / `desktop-only`。**不要用 `dsh.bundle.platforms` 判**：Android 上 `process.platform === "linux"`，那个字段会把 Android 误判成 Linux。

初判（Phase 0/5 用设备实测校正）：

| 插件 | tier | 依赖 / 卡点 | 是否进首次安装 |
| --- | --- | --- | --- |
| `dsh-context-domains` | full | 纯 JS + web client | 是 |
| （外壳：驾驶舱 / 左侧面板 / 设计系统页已并入私有装配包 `dsh-harness`，SH5 删掉旧 `dsh-cockpit` / `@xirizhi/dsh-leftpanel` / `dsh-design-system`，不再单独发版） | — | — | — |
| `@xirizhi/dsh-credentials-vaultwarden` | full | 纯 HTTP，需要网络 | 是 |
| `@xirizhi/dsh-plugin-updater` | full | 需要 pnpm + GitHub 网络；rootfs 已带 pnpm | 是 |
| `dsh-archify-projects` | partial | git / chromium / xdg-open；页面渲染可用，git 探测与 visual-check 受限 | 是（标注 partial） |
| `dsh-horon` | partial | 需要 Python 3.12 + uv；rootfs 预装 Python 后可用，uv 首启可能联网 | 是（标注 partial） |
| `@xirizhi/dsh-mobile-plugin` | desktop-only | Tailscale + Go tailcat 助手 + bridge 路由；本地模式不需要，平台包无 android | 否 |

`desktop-only` 不进本地 profile，但仍在仓库里发版，桌面/远程模式继续用。这样「所有插件」在手机上的准确说法是：**full + partial 全部生效；desktop-only 是桌面宿主专用，不参与本地模式。**

### 6.4 `plugins.json`

```json
{
  "schemaVersion": 1,
  "profile": "web",
  "source": { "kind": "github-release", "repo": "guicaiyue/dsh-plugins" },
  "install": [
    "dsh-context-domains",
    "@xirizhi/dsh-credentials-vaultwarden",
    "@xirizhi/dsh-plugin-updater",
    "dsh-archify-projects",
    "dsh-horon"
  ],
  "exclude": ["@xirizhi/dsh-mobile-plugin"]
}
```

`install` 与各包 `dsh.mobile.tier` 必须一致：`full` / `partial` 全部在 `install`，`desktop-only` 全部在 `exclude`。门禁检查，不靠人记。

## 7. Monorepo 架构改动

### 7.1 新增真源与脚本

| 文件 | 作用 |
| --- | --- |
| `apps/mobile/runtime/engine.json` | 唯一引擎真源：DSH/Node/pnpm/rootfs/proot 版本与哈希、补丁清单 |
| `apps/mobile/runtime/plugins.json` | 移动 profile 的安装策略（不含插件代码） |
| `apps/mobile/runtime/build/build-runtime.sh` | rootfs 构建、tarball、runtime.json |
| `apps/mobile/runtime/verify-runtime.mjs` | 产物校验（哈希、体积、版本、必需文件） |
| `apps/mobile/runtime/build/bootstrap-profile.mjs` | 首次启动插件安装（可选，设备侧调用） |
| `tools/mobile/check-mobile-runtime.mjs` | 快速门禁：真源/分级/边界/一致性 |

`engine.json` 示例（值在 Phase 0 实测后填）：

```json
{
  "schemaVersion": 1,
  "engine": {
    "package": "@deepseek-ai/dsh",
    "version": "0.3.0-rc.1",
    "source": "npm",
    "integrity": "<npm integrity>"
  },
  "node": { "version": "24.22.3", "arch": "arm64", "libc": "glibc" },
  "pnpm": { "version": "12.16.1" },
  "rootfs": {
    "distribution": "ubuntu-24.04",
    "arch": "arm64",
    "sha256": "<构建产物 sha256>",
    "size": 0
  },
  "proot": { "version": "<proot 版本>", "sha256": "<libproot.so sha256>" },
  "patches": []
}
```

### 7.2 Nx 目标

`apps/mobile/project.json` 增加：

```json
{
  "tags": ["type:app", "stack:react-native"],
  "targets": {
    "runtime:build": {
      "executor": "nx:run-commands",
      "options": { "command": "bash runtime/build/build-runtime.sh", "cwd": "{projectRoot}" },
      "inputs": ["{projectRoot}/runtime/**", "{workspaceRoot}/pnpm-lock.yaml"],
      "outputs": ["{projectRoot}/android/app/src/main/assets/runtime"]
    },
    "runtime:verify": {
      "executor": "nx:run-commands",
      "options": { "command": "node runtime/verify-runtime.mjs", "cwd": "{projectRoot}" },
      "inputs": ["{projectRoot}/runtime/**"]
    }
  }
}
```

`workspace-tools` 增加 `mobile-runtime` target：

```json
{
  "mobile-runtime": {
    "executor": "nx:run-commands",
    "options": { "command": "node tools/mobile/check-mobile-runtime.mjs", "cwd": "{workspaceRoot}" },
    "inputs": [
      "{workspaceRoot}/apps/mobile/runtime/**",
      "{workspaceRoot}/apps/mobile/package.json",
      "{workspaceRoot}/packages/*/package.json",
      "{workspaceRoot}/tools/mobile/**"
    ],
    "cache": true
  }
}
```

`nx.json` 的 `targetDefaults.verify.dependsOn` 增加 `workspace-tools:mobile-runtime`；这样 `pnpm run verify:all` 不会漏掉它。

### 7.3 边界

当前缺口：

- `tools/project.json` 的 `boundaries` 是 `eslint packages`，`apps/**` 不被 lint；
- `eslint.boundaries.config.mjs` 的 `files` 只有 `packages/**`；
- 没有 `type:app` 约束。

改为：

```js
files: ['packages/**/*.{js,mjs,cjs,jsx,ts,tsx}', 'apps/**/*.{js,mjs,cjs,jsx,ts,tsx}'],
parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
depConstraints: [
  { sourceTag: 'type:app', onlyDependOnLibsWithTags: ['type:shared'] },
  { sourceTag: 'type:plugin', onlyDependOnLibsWithTags: ['type:shared'] },
  { sourceTag: 'type:shared', onlyDependOnLibsWithTags: ['type:shared'] },
]
```

`tools/project.json` 的 `boundaries.command` 改成 `node tools/check-workspace-protocol.mjs && eslint packages apps`。

`apps/panel` 也打 `type:app`；它现在不 import 任何 workspace 包，加上约束不会误伤。

### 7.4 门禁规则（`check-mobile-runtime.mjs`）

1. `engine.json` 必填字段、semver、sha256 格式；`engine.version` 满足所有将被安装插件的 `engines.dsh`。
2. 每个可发布插件（有 `dsh.bundle`、`private !== true`）必须有 `dsh.mobile.tier`，枚举合法；`full`/`partial` 必须有 `requires` 数组。
3. `plugins.json.install` 与包分级一致：`full`/`partial` 全部在 install；`desktop-only` 全部在 exclude；无重复、无未知包。
4. `apps/mobile/package.json` 不依赖任何插件包；`apps/mobile/src` 不 import 插件包（边界 lint 也会拦）。
5. `engine.json.rootfs.sha256` 与产物（若存在）一致；`runtime:build` 产物含 `runtime.json`、`rootfs.tar.zst`、`libproot.so`。
6. `dsh-plugin-updater` 的 `DEFAULT_MANAGED` 覆盖所有可发布插件（除自身）；SH5 后它仍列着已删的 `dsh-leftpanel` / `dsh-cockpit` / `dsh-design-system`（`packages/dsh-plugin-updater/lib/config.js`，不在 SH5 地界），待 plugin-updater 侧清掉。
7. `release-app.yml` 的 manifest 生成片段必须含 `engine` 字段（静态 grep 或生成脚本测试）。
8. `tools/check-dsh-compat.mjs` 的 `DEFAULT_TARGETS` 与 `engine.json.engine.version` 对齐（现在硬编码 `0.3.0-rc.3/rc.4`；引擎真源建立后，改为读 engine.json 或把引擎版本加进 targets）。

第 6 条是这次「monorepo 工程优化」里最值得先做的一条：它把「新加一个插件，忘记登记」变成 CI 红，而不是用户装不上才发现。

### 7.5 发版与 CI

不新增包级标签，也不改 `release.yml` 的 `<目录>-v<version>` 规则。运行时产物跟 `mobile-app-v*` 走：

```text
release-app.yml
  job runtime:
    - checkout
    - setup qemu (如需 x86 上构建 arm64)
    - pnpm install
    - pnpm nx run dsh-mobile-app:runtime:build
    - pnpm nx run dsh-mobile-app:runtime:verify --strict
    - upload artifact: runtime-<engineVersion>.tar.zst + runtime.json
  job release-app:
    - needs: runtime
    - download runtime artifact 到 apps/mobile/android/app/src/main/assets/runtime/<version>/
    - assembleRelease
    - release-manifest.json 增加：
        engine: { package, version, node, pnpm, rootfsSha256, prootSha256, patches[] }
```

`verify.yml` 增加快速门禁：

```yaml
- name: Mobile runtime manifest
  run: pnpm nx run workspace-tools:mobile-runtime
```

不在每个 PR 上构建 rootfs（太慢）；只有改动 `apps/mobile/runtime/**`、`engine.json`、`tools/mobile/**` 时，才由 `nx affected` 触发一个可选的重构建 job（或手动 `workflow_dispatch`）。

## 8. 分阶段计划

### Phase 0：可行性 spike（2–3 天）

**只做验证，不改仓库结构。**

- 先在本机 x86_64 AVD（`story-34`，x86_64 dev runtime）上，用 Termux/PRoot 或最小 APK，跑通；arm64 真机只做最终验收：
  - `proot -r ubuntu-arm64 ... /usr/bin/node -v`；
  - `dsh --version`；
  - `dsh web --no-open --port 0`，`curl` URL；
  - WebView 加载页面。
- 记录：冷启动、RSS、APK/rootfs 体积、`logcat` 里的 `avc: denied`、Doze 10 分钟表现。
- 产出：`docs/mobile/runtime-spike.md`（命令 + 原始输出 + go/no-go）。
- **门禁**：§3 的 go/no-go 全过才进入 Phase 1；不过则评估 libnode JNI 或调整目标。

### Phase 1：真源与门禁（2 天）

- 新增 `engine.json`、`plugins.json`、`check-mobile-runtime.mjs`；
- 给 9 个插件加 `dsh.mobile.tier`；
- 修 `DEFAULT_MANAGED` 覆盖 design-system；
- 修 `type:app` 边界与 `eslint packages apps`；
- 加 Nx targets。

验收：

```bash
pnpm nx run workspace-tools:mobile-runtime
pnpm run lint:boundaries
pnpm run check:dsh-compat
pnpm run verify:all
```

### Phase 2：可复现 rootfs（3–5 天）

- `build-runtime.sh` 在 CI 产出 `rootfs.tar.zst` + `runtime.json`；
- `verify-runtime.mjs` 校验哈希、体积、`dsh --version`、`node-pty`/`koffi` 文件存在；
- 在 arm64 环境跑 `proot` + `dsh --version` + `dsh web`。

验收：

```bash
bash apps/mobile/runtime/build/build-runtime.sh --out /tmp/runtime
node apps/mobile/runtime/verify-runtime.mjs --strict --dir /tmp/runtime
```

### Phase 3：Android runtime（3–5 天）

- `DshRuntimeModule` / `DshRuntimeService` / `RuntimeInstaller`；
- 解压、校验、启动、解析 URL、健康检查、停止、日志；
- 前台服务与 wake lock；
- 在本机 AVD（优先）或真机上用 `adb shell am startservice` 或测试 App 触发。

验收：

- `adb shell` 里 `curl` 到 URL 返回 200；
- 停服务后没有孤儿 `node`/`proot`；
- `logcat` 不含 token；
- 第二次启动不再解压。

### Phase 4：App local 模式（3–4 天）

- `ConnectScreen` 两个入口；
- `LocalWebScreen`（WebView + 文件选择 + 下载 + 外链策略）；
- 进度/错误/重试/日志；
- remote 模式回归。

验收：

- `pnpm --filter dsh-mobile-app typecheck && pnpm --filter dsh-mobile-app test && pnpm --filter dsh-mobile-app test:parity`；
- AVD 手工：本机模式启动 → DSH 首页 → 驾驶舱插件页；
- remote 模式原有 Jest/parity 全绿。

### Phase 5：插件安装与移动分级（3–4 天）

- `bootstrap-profile.mjs`（或原生调用 manager）；
- pnpm 路径、`DSH_HOME`、`profiles/web`；
- 首次安装 full/partial；desktop-only 排除；
- updater 在移动端升级一个插件，APK 不变。

验收：

- `profiles/web` 里有 8 个包（不含 mobile-plugin）；
- 驾驶舱/左栏/上下文域/设计系统页面可见；
- 升级 `dsh-cockpit` 后版本变化，APK `sha256` 不变；
- archify/horon 标注 partial，不因缺少 chromium/uv 导致引擎启动失败。

### Phase 6：发版与文档（2–3 天）

- `release-app.yml` 的 runtime job；
- manifest `engine` 字段；
- `verify.yml` 快速门禁；
- `app-scope.md` 口径修正：**渲染本机引擎 UI ≠ 恢复扩展桥**；
- `AGENTS.md` 增加移动 runtime 规则。

验收：

```bash
act -j release-app   # 或 GitHub workflow_dispatch dry_run
```

- manifest 含 `engine.version/rootfsSha256/prootSha256`；
- APK 内 `assets/runtime/<version>/runtime.json` 存在；
- CI `verify` 绿。

### Phase 7：硬化（持续）

- Doze/后台策略、电量、存储清理；
- rootfs 回滚、健康检查、崩溃恢复；
- 插件安装失败的错误分类；
- 补丁政策（若必须 patch DSH，登记 `patches[]` 与 commit）；
- iOS 另立方案（本轮不做）。

## 9. 验收矩阵

| # | 命令 / 动作 | 期望 |
| --- | --- | --- |
| A1 | `pnpm nx run workspace-tools:mobile-runtime` | exit 0；9 个插件都有合法 tier |
| A2 | `pnpm run lint:boundaries` | `eslint packages apps` 0 error；`type:app` 不依赖插件 |
| A3 | `pnpm run check:dsh-compat` | 13 packages 接受目标 DSH；0 unguarded API |
| A4 | `pnpm run verify:all` | 14 projects verify + 9 pack-check，0 失败 |
| B1 | `bash apps/mobile/runtime/build/build-runtime.sh` | 产出 rootfs.tar.zst + runtime.json |
| B2 | `node apps/mobile/runtime/verify-runtime.mjs --strict` | 哈希/体积/版本/必需文件全过 |
| B3 | 设备内 `proot ... node -v` | `v24.22.3` |
| B4 | 设备内 `proot ... dsh --version` | `0.3.0-rc.1` |
| B5 | 设备内 `dsh web --no-open --port 0` | 打印 `dsh web: http://127.0.0.1:<port>/?token=...` |
| C1 | App local 模式 | WebView 打开 DSH 首页，插件页可见 |
| C2 | 停服务 | 无孤儿进程；再次启动成功 |
| C3 | 升级一个插件 | 插件版本变化；APK sha256 不变 |
| D1 | remote 模式回归 | 现有 Jest/parity 全绿；Tailscale 连接不变 |
| E1 | `release-manifest.json` | 含 engine 字段与 APK 哈希/证书指纹 |

## 10. 风险与待拍板

| # | 事项 | 现状 / 建议 | 需要谁定 |
| --- | --- | --- | --- |
| D1 | 运行时路线 | 建议 PRoot；Phase 0 失败再评估 libnode JNI | 你 |
| D2 | 插件是否随 APK 预装 | 建议**不预装代码**，首次联网从 GitHub Release 安装；离线种子作为后续可选 | 你 |
| D3 | local 模式 UI | 建议 WebView 承载 DSH 自带 web UI；不恢复扩展桥 | 你 |
| D4 | `app-scope.md` 口径 | 改成「不恢复扩展桥；本机引擎 UI 不在禁止范围」 | 你 |
| D5 | iOS | 本轮只做 Android；iOS 另立方案 | 你 |
| R1 | PRoot 在 Android 14/15 的 ptrace/SELinux | Phase 0 实测；不通过则路线重选 | 实测 |
| R2 | rootfs/APK 体积 | 可能超 300MB；用 asset pack/按需下载兜底 | 实测 |
| R3 | 设备上的 pnpm/网络 | rootfs 自带 pnpm；GitHub 限流/离线要错误分类 | 实现 |
| R4 | `node-pty`/`koffi` | PRoot 下用 linux-arm64 prebuild；libnode 路线才需要 bionic 构建 | 实测 |
| R5 | 插件原生依赖 | archify 要 git/chromium；horon 要 Python/uv；tier 标注，不让引擎启动失败 | 实现 |
| R6 | 安全 | 只绑 127.0.0.1；token 不落盘；WebView 白名单；rootfs 只读/可替换 | 实现 |
| R7 | 0.3 API 欠账 | 仓库树仍按 `cordis 4.0.4` / `dsh-tools 0.1.1-rc.2` 验证；内嵌 0.3.0-rc.1 后要单独跑 `check:dsh-compat` 与插件端到端，不把 API 适配混进 Phase 0 | 单开一轮 |

## 11. 明确不做

- **不**把插件源码/插件 tarball/插件 `node_modules` 塞进 APK；**不**建立 `apps/mobile → 每个插件` 的构建边。
- **不**用 `dsh.bundle.platforms` 判断 Android 可用性（Android 上 `process.platform === "linux"`）。
- **不**恢复已砍的扩展桥/插件市场/WebView 桥；本机引擎 UI 是另一件事。
- **不**在运行时使用 `workspace:*`；插件共享代码只能发布成独立 npm 包或构建时内联。
- **不**手改 rootfs 里的 DSH 源码；必须 patch 时登记 `engine.json.patches[]` 与上游 commit。
- **不**新增 `v*` 包标签；runtime 产物跟 `mobile-app-v*` 走，包发版仍用 `<目录>-v<version>`。
- **不**在本轮做 iOS 内置引擎。

## 12. 下一步

Phase 1 的架构骨架已经落地（见 §13）。下一步按 Phase 0 做 spike：

1. 先在本机 x86_64 AVD（`story-34`）上准备 PRoot + Ubuntu x86_64 + Node 24 + DSH（dev runtime）；arm64 真机可选；
2. 跑 `dsh --version`、`dsh web --no-open --port 0`、WebView 加载；
3. 把命令、输出、体积、启动时间、`logcat` 写进 `docs/mobile/runtime-spike.md`；
4. 通过后再开 Phase 2 的 rootfs 构建。

Phase 0 不通过时，先不要进入 Phase 2 的 rootfs/Android 原生实现——路线没定，运行时代码改了也要回滚。Phase 1 的真源与门禁可以先保留，它们本身不依赖 PRoot。

## 13. Phase 1 实施状态（2026-12-21）

已落地（工作区，未提交）：

- `apps/mobile/runtime/engine.json`（`status=planned`，DSH `0.3.0-rc.1` / Node `24.22.3` / pnpm `12.16.1` / Ubuntu 24.04 arm64 / proot `5.4.0`）、`plugins.json`、`verify-runtime.mjs`、`build/build-runtime.sh` 骨架、`README.md`。
- `tools/mobile/check-mobile-runtime.mjs` + 12 条测试；`tools/project.json` 的 `mobile-runtime` target；`nx.json` 让 `verify` 依赖它；`tools/check-dsh-compat.mjs` 加入 `0.3.0-rc.1`。
- 9 个可发布插件的 `dsh.mobile.tier`；updater `DEFAULT_MANAGED` 增补 `dsh-design-system`（8 条）；updater 测试 14/14。
- `type:app` 边界约束 + `eslint packages apps`；`apps/mobile/__tests__` 的测试夹具 import 改包名、删 `eslint-env`、注册 `eslint-plugin-react-hooks`（仅解析 disable 注释）。
- `release-app.yml` 的 manifest 增加 `engine` 字段（`embedded: false`，因为 runtime 资产尚未打进 APK）。
- 根 `AGENTS.md` 的「移动 runtime」小节；`packages/dsh-mobile-plugin/docs/app-scope.md` 的口径澄清。

验证（2026-12-21 实测）：

- `pnpm install --frozen-lockfile`：exit 0。
- `pnpm run lint:boundaries`：0 errors / 10 warnings。
- `pnpm nx run workspace-tools:mobile-runtime`：exit 0（`publishable=9 install=8 exclude=1 managed=8`）。
- `node --test tools/mobile/test/check-mobile-runtime.test.mjs`：12/12 pass。
- `pnpm run check:dsh-compat`：13 packages accept 0.3.0-rc.1/rc.3/rc.4，557 files scanned，0 unguarded。
- `pnpm run verify:all`：14 projects / 33 tasks，0 failed。
- `pnpm run verify`：含 design lint/baseline/tokens，通过。
- `node apps/mobile/runtime/verify-runtime.mjs`：exit 0；`--strict`：exit 1（`planned`，符合预期）。

仍未做（按顺序）：

- Phase 0：本机 x86_64 AVD 优先（x86_64 dev runtime）跑 PRoot + `dsh --version` / `dsh web` / WebView spike；arm64 真机只做最终验收；产出 `docs/mobile/runtime-spike.md`。
- Phase 2：rootfs 构建（`status=built`、哈希、体积）。
- Phase 3–5：Android native runtime、local WebView UI、插件 bootstrap/updater。
- Phase 6：runtime 资产进 APK、`embedded: true`、release job。

## 14. Phase 0–4 实施状态（2026-12-21 续）

Phase 0 spike 与 Phase 2–4 已在本机 x86_64 AVD（`story-34`，Android 14）上跑通；
Phase 5（插件 bootstrap）与 arm64 runtime 也已落地，并已在 Redmi K30 Pro 真机上通过 local DSH 首轮验收。

### 已落地

- **Phase 0 / 2**：`build-runtime.sh` 真实构建 `android-x86_64-dev`（Ubuntu 24.04 amd64 + Node 24.22.3 x64 + pnpm 12.16.1 + DSH 0.3.0-rc.1，rootfs 约 246MB 压缩 / 1.19GB 解压）。`engine.json` 升到 schema v2 多 target；`android-arm64` 仍是 `planned`（本机 Docker 无 arm64 qemu，proot-me 也没有 arm64 静态包）。
- **Android seccomp 约束（关键）**：静态 glibc / musl 的 proot、zstd 在 **app 进程**里会被 Android seccomp 以 SIGSYS 杀掉（exit 159）；`adb shell` 不受这条策略影响，所以 shell 探测会误导。最终方案：
  - zstd 用 Android NDK r28c 编译成 **bionic static** `libzstd.so`；
  - proot 用 Termux `proot` 5.1.107.105（bionic PIE）+ `libtalloc` + `libandroid-shmem` + `libproot-loader.so`，`patchelf` 改 `RUNPATH=$ORIGIN` 和 `libtalloc.so` 依赖，全部放 `jniLibs/<abi>/`；
  - **不能设置 `PROOT_NO_SECCOMP`**：设了会禁用 PRoot 的 seccomp 改写，App 里 `fs.rename` 返回 ENOSYS（`PRoot` 需要自己的 seccomp 把被 app 策略拦掉的 `rename` 改成 `renameat`）。
- **Phase 3**：`DshRuntime` 原生模块（`apps/mobile/android/app/src/main/java/com/dsh/mobile/runtime/`，12 个 Kotlin 文件）+ `DshRuntimeService`（specialUse 前台服务）+ 纯 Kotlin tar 解包 + sha256 校验 + PRoot 启动/URL 解析/健康检查/进程树清理；`MainApplication` 已注册 package。
- **Phase 4**：`LocalRuntimeContext`、Connect 页「本机运行」入口、`LocalWebScreen` WebView、`LocalWebScreen` 的 WebView 兼容 polyfill（`Promise.withResolvers`、`AbortSignal.any`、`URL.canParse`，用于 AOSP WebView 113）、导航与中英文案。
- **Phase 5（已接入）**：`ProfileBootstrap.kt` 从 APK 的 `assets/runtime/plugins.json` 逐包安装 GitHub Release tarball；`installed` 终态、`skipped`/`failed` 带指数退避可重试；marker 在 `files/dsh-home/.dsh-mobile/plugins-bootstrap.json`。缺 Release 的 `dsh-cockpit`、`dsh-design-system`、`@xirizhi/dsh-credentials-vaultwarden` 只标记 `skipped/release-missing`，不阻塞 `dsh web`。
- **arm64 runtime（已构建）**：`android-arm64`（Ubuntu 24.04 arm64 + Node 24.22.3/arm64 + DSH 0.3.0-rc.1 + Termux aarch64 bionic proot + NDK aarch64 zstd）已构建并 strict 校验；rootfs 251,663,461 B / 解压约 1.19GB，`engine.json` 两个 target 均 `built`。本机 x86_64 官方 emulator 无法启 arm64 AVD（`QEMU2 ... not supported on x86_64 host`），arm64 应用只能真机/arm64 主机验证。

### 本机 emulator 证据（2026-12-21，token 已隐去）

- 设备：`emulator-5554`，AOSP API 34，x86_64。
- `proot -0 -r <rootfs> ... /usr/local/bin/node -v` → `v24.22.3`。
- `proot ... /usr/local/bin/dsh --version` → `0.3.0-rc.1`；`pnpm --version` → `12.16.1`。
- `dsh web --no-open --host 127.0.0.1 --port 0` → `dsh web: http://127.0.0.1:<port>/?token=<token>`；无 token 401，带 token 303。
- App 内：Connect →「启动本机引擎」→ 解包 rootfs → 前台服务 → `libproot.so` + `node` 实际运行 → `LocalWebScreen` 加载 DSH 页面（首次出现 Preview Notice，Continue 后进入主界面）。停止引擎后 `libproot.so` / `node` 均退出，App 回到 Connect。
- 说明：模拟器自带 WebView 为 113，DSH web 客户端用到的 `Promise.withResolvers` / `AbortSignal.any` 需上述 polyfill；真机/更新过 WebView 的设备应原生支持。
- 安装链路还修了三处设备侧问题：`TarExtractor` 对硬链接（Android SELinux 拒绝 `link`）退化为复制时必须还原 tar mode（否则 `pnpm` 是 0600 无法执行）；重装 rootfs 前先删旧 rootfs（避免小分区峰值空间不足）；用系统 `ConnectivityManager` 的 DNS 写 `resolv.conf` 并以 `-b` 挂入 guest（Docker export 的 `/etc/resolv.conf` 是空的，否则 pnpm/DSH 全部 DNS 失败）。

### 真机 local DSH 证据（2026-12-21，Redmi K30 Pro）

- 设备：`78ee193c`，`lineage_lmi` / POCO F2 Pro，Android 16（SDK 36），`arm64-v8a`（`abilist` = `arm64-v8a,armeabi-v7a,armeabi`）。
- APK：`assembleDebug` 默认 `arm64-v8a`，包含 `assets/runtime/android-arm64/rootfs.tar.zst` 与 `jniLibs/arm64-v8a`；debug APK 约 **517MB**（同时带了两套 rootfs assets，故偏大）。`adb install -r` Success。
- 首次 local 启动：解包 `files/runtime/android-arm64` 后约 **1.4GB**；bootstrap marker `runs=1`，`attempted=5 installed=5 skipped=3 failed=0 durationMs=153024`；5 个已装：leftpanel 0.1.5、context-domains 0.4.6、plugin-updater 0.1.2、archify 0.2.3、horon 1.6.7；3 个缺失 Release 只跳过。
- `DshRuntimeService` 前台服务 + `libproot.so` + `node` 实际运行；LocalWebScreen 打开 `http://127.0.0.1:40695`，WebView 显示中文 Preview Notice，点「继续」进入「探索未至之境」主界面。
- 停止引擎后 `libproot.so`/`node` 均退出；重新启动 `runs=2`、`lastRun.attempted=0`、`durationMs=6`，端口 `127.0.0.1:39035`，DSH 主界面正常 —— 证明未重复解包、未重复安装插件。
- 未验：文件选择/上传、下载、外链、返回多级历史、横屏/小屏；这些仍列入真机验收清单。
- remote DSH：K30 Pro 上 Tailscale 已安装但未登录（`tailscale0` 未起），尚未取得可用宿主入口；remote 验收待 Tailscale 登录/宿主地址。

### 仍待

- **Phase 6**：把 arm64 runtime 资产纳入 release APK、`engine.embedded=true`，并让 remote 仍可独立工作；当前 release workflow 仍 `embedded:false`。debug APK 同时带两套 rootfs，release 应只带目标 ABI 的 runtime。
- **remote DSH 真机验收**：需要 K30 Pro 登录 Tailscale（或提供宿主入口地址）后，从 Connect 连接真实宿主并完成 `/status`、会话、消息路径。
- **WebView/体验**：下载、文件选择、外链、Android 返回多级历史、横屏/小屏适配仍需真机验收。
- **arm64 AVD**：本机 x86_64 官方 emulator 拒绝 arm64 system image；若要在无手机时预验收，需要 arm64 主机/云真机，不能把 x86_64 emulator 当 arm64 验收。
