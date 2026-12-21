# 独立评审：当前 monorepo 架构是否以「未来 APK 内置官方 DSH」为目标组织

评审对象：lead 的 A1–A7 / B1–B2 / C1–C2 / D1 断言。
评审方式：只读代码 + 只读已安装的 DSH 0.3.0-rc.1 + 记忆节点 337/282/525。
评审时间：2026-12-20（仓库 HEAD `197b38d`；另一会话正在改若干 `client.js`，本评审未触碰任何代码文件，只新增本文件）。
实验全部为只读命令；未复制到 `/tmp` 的任何东西也未落回仓库。

## 结论

**部分对。** 事实层（A1–A7、B1 前半、D1 的 grep 量级）基本站得住，方向判断也对；但有两处结构性错误：

1. **B1 只在「有 DSH 引擎 + 有 pnpm」的宿主上成立**，而「引擎能装进 Android」这个前提在仓库里没有任何证据支撑；真正前置的约束不是「钉 DSH 版本」，是 **Android 上没有可用的 Node 运行时 + DSH 的两个原生依赖（koffi / node-pty）没有 android 构建**（见下文「漏掉的关键约束 #1」）。
2. **C1 把 dsh-Go 的「App 只画插件声明的 JSON 视图」当成可迁移结论，这是错的**：当前 9 个插件的 UI 全部是 **web client bundle**（`dsh.client.platform: "web"`，浏览器里由 `window.__ModuleLoader__.load()` 加载），DSH 的插件模型里没有「JSON 视图」这一层；dsh-Go 的 JSON 视图是它自己的 `sdk/plugin-kit`，不是 DSH 的。由此 C2 的缺口 ② 要改写。

错/需修正的条数：**B2 一条判错（那个建议确实是错的，但也确实有一条真残留）、C1 一条判错（JSON 视图不可迁移）、D1 一条计数错（archify 是 11 个文件不是 10，且分类混了产品代码与 skill 脚本）**，另有 A1 / A7 / C2③ 三条「成立但要收窄表述」。漏掉的关键约束 **8 条**，其中 1 条（Node 运行时）比 lead 的三条缺口都更前置。

---

## A 组：仓库现状

### A1 部分成立（计数过期、且「没有结构落点」这个说法要收窄）

实测形状：

```
$ ls packages/
devtools  dsh-archify-projects  dsh-cockpit  dsh-context-domains
dsh-credentials-vaultwarden  dsh-design-system  dsh-horon  dsh-leftpanel
dsh-mobile-plugin  dsh-plugin-updater  protocol  remote-engine  test-fixtures
$ ls apps/  → mobile  panel
$ ls .            → tailcat-host（Go 模块）, tools
```

- **不是 8 个，是 9 个可发布插件包**（带 `dsh.bundle` 且 `private !== true`）：archify / cockpit / context-domains / credentials-vaultwarden / design-system / horon / leftpanel / mobile-plugin / plugin-updater。
  - 「8」的口径来源是 updater 的管理名单：`packages/dsh-plugin-updater/lib/config.js` 的 `DEFAULT_MANAGED` 有 7 项（leftpanel / context-domains / archify / horon / cockpit / credentials-vaultwarden / mobile-plugin），加 updater 自己 = 8；**design-system 是 `git status` 里的未跟踪新包（`?? packages/dsh-design-system/`），还没进名单**。
- 「1 个远程客户端」也少描述了一块：`apps/mobile`（RN，private）之外还有 `apps/panel`（Vite，产物进插件包）、`tailcat-host/`（Go）、以及 4 个共享包 `packages/{protocol,remote-engine,devtools,test-fixtures}`。其中 **`dsh-remote-engine` 是第二个「客户端侧运行时」，不是插件**（`engines.dsh` 有、`dsh.bundle` 无）。
- 「目标在仓库里没有结构落点」：**方向对，但仓库里有一处明确的文档落点声明**：`docs/plan/merge-mobile-plugin.md` §7.1「这次整合为它留的三个落点」= ① `apps/mobile` 进同一个 `nx affected` 图；② `packages/protocol` 是唯一契约层；③ App 与插件不在同一依赖方向。§7.2 又明确否掉了「插件向 App 注册移动端页面」（`mobile.page` 登记 + `/api/mobile/v1/pages` + App 通用页面容器），并自认 `type:app` 边界「尚未机器化」。

**正确说法**：形状是「9 个可发布插件 + 1 个 RN 远程客户端 + 1 个面板 + 1 个 Go 宿主助手 + 4 个共享包」；目标在文档里有一处「位置声明」（`merge-mobile-plugin.md §7.1`），**没有任何机制落点**（无 `mobile.page` 契约、无 `type:app` 门禁、无引擎版本/补丁目录、无包管理器假设）。

### A2 成立

```
$ python3 -c "...json apps/mobile/package.json..."
dependencies: {'@dsh-mobile/protocol': 'workspace:*', 'react': '19.3.0', 'react-native': '0.89.1', ...}
$ grep -rn "@xirizhi/|dsh-cockpit|dsh-leftpanel|dsh-horon" apps/mobile/src   → 0 命中
```

唯一的 workspace 依赖是 `@dsh-mobile/protocol`（`workspace:*`），与 9 个插件包没有任何依赖边、也没有任何 import。**成立。**

（补充：`merge-plan §7.1③` 说这条边界「今天靠约定」，`type:app` 约束没做——不是依赖错了，是没人守。）

### A3 成立（路由条数以实测为准 = 215）

```
$ grep -c '"path"' packages/protocol/src/routes.js        → 215
$ head -6 packages/protocol/src/routes.js
// 移动端路由表（由宿主 lib/routes/mobile-api.js 生成，勿手改）。
// 生成器：scripts/sync-route-table.mjs；宿主路由变更后运行 `node scripts/sync-route-table.mjs` 更新。
$ ls packages/dsh-mobile-plugin/scripts/sync-route-table.mjs   → 存在（注意：路径带 packages/ 前缀）
$ wc -l packages/dsh-mobile-plugin/lib/routes/mobile-api.js    → 935 行；route( 出现 212 次，另加 registerUpgradeRoute/registerRoute
```

生成器在**插件包内**（`packages/dsh-mobile-plugin/scripts/sync-route-table.mjs`），源是插件包里的 `lib/routes/mobile-api.js`，产物落在共享包 `packages/protocol/src/routes.js`；生成器自带 `--check/--strict` 门禁，「只解析出 <50 条」即失败。

**「依赖方向是 App ← bridge」成立**（契约源自 bridge），但要补一句更要紧的话：**App 的整个 API 面就是这台桌面桥的 215 条路由**，`apps/mobile` 有 33 个 `*Screen` 手写屏对着它。目标形态下手机里的引擎不需要「桥」，需要的是一层「本地引擎 HTTP/WS」抽象——现在没有这层，所以方向本身不是病，**契约归属**才是病。

### A4 成立

```
$ find . -name "*lock*.json" -o -name "pins.json" -o -name ".nvmrc"   （排除 node_modules）
./packages/dsh-horon/horon.lock.json
./.nvmrc                 → 24
./packages/dsh-mobile-plugin/.nvmrc → 24
$ grep -rn "deepseek-ai/dsh\b" --include=package.json .   → 只有 dsh.client.inject 里的 peer 名
$ cat packages/dsh-horon/horon.lock.json   → {"horon":{"repo":"https://github.com/Dataojitori/horon.git","branch":"master","commit":"99ae275e…"}}
```

- 每个插件包的 `engines.dsh` 都是**区间**（如 `^0.2.2-rc.1 || ^0.3.0-rc.1`），`dsh.client.inject` 列的是**宿主客户端包名**，两者都不构成版本锁定。
- 唯一的「版本真相源」是仓库自己的门禁 `tools/check-dsh-compat.mjs`：`DEFAULT_TARGETS = ['0.3.0-rc.3','0.3.0-rc.4']`——**这是「兼容区间校验」，不是「要嵌进 APK 的那个 DSH 是哪个」**。`.nvmrc` 锁的是 Node 24，不是 DSH。
- 对照 `horon.lock.json`：它锁上游 commit；DSH 本身**没有等价物**（无 `dsh.lock.json`、无 `pins.json`、无 git submodule/子树）。

**成立。** 正确说法还可以更狠一点：不仅没钉版本，**连「要钉的这份 DSH 从哪来」都没写**（是 npm 上的 `@deepseek-ai/dsh@x.y.z`、还是打补丁后的 git 树、还是自建 tarball，仓库里零处提及）。

### A5 成立

```
$ ls .github/workflows/ → release.yml  release-app.yml  verify.yml  extension-registry-*.yml  model-meta-sync.yml
$ release.yml: on.push.tags ['*-v*']；job 里按 tag 解析包目录 → pnpm pack → 资产 <pack>-<version>.tgz + <pack>.tgz + SHA256SUMS.txt
$ release-app.yml: tag 'mobile-app-v*'；产物 release-manifest.json = {product, version, buildNumber, tag, commit, apk, sha256, certificateSha256, generatedAt}
```

- 两条流水线**互不引用**，也都没有「这版 APK 含哪些插件的哪个版本」的字段；`release-manifest.json` 只有 App 自身坐标 + APK 哈希 + 证书指纹。
- 佐证「捆包」概念不存在：`docs/plan/merge-mobile-plugin.md` 记过一条被否方案「让 updater 管 App APK（`installBundle` 不认 apk）」，说明两侧本来就被当成两种产物。

**成立。**

### A6 成立

```
$ ls apps/mobile/android/app/src/main/   → AndroidManifest.xml  java  res      （无 assets/）
$ grep -nE "assets|jniLibs|node|runtime|plugin" apps/mobile/android/app/build.gradle
  → 只有 react-native 的 reactNativeDir/codegenDir/cliFile 注释与 pnpm hoisted 路径说明
$ ls /home/xirizhi/work/upstream/dsh/node_modules/node-pty/prebuilds
  → darwin-arm64 darwin-x64 linux-arm64 linux-x64 win32-arm64 win32-x64
```

没有 `assets/` 目录，Gradle 里没有 runtime / libnode / 插件目录任何引用；APK 只承载 Hermes JS（RN 侧）。**成立**，且证据可以加强：DSH 的两个原生依赖在已安装树里存在（`node_modules/{koffi,node-pty}`），`node-pty` 的 prebuilds **只有 6 个桌面平台**——这正是 A6 空位背后真正要填的东西。

### A7 成立（但「与目标冲突」要收窄口径）

```
$ ls packages/dsh-mobile-plugin/docs/ → app-scope.md compatibility-matrix.md mobile-api-contract.md …
$ sed -n 1,60p packages/dsh-mobile-plugin/docs/app-scope.md
  「已从 App 范围砍掉」表：插件/技能 → 「插件市场、扩展目录、WebView 桥」/「按同一原则也移除扩展开发包（/extension/dev/*）」
  「非 App 范围」：「扩展窗口：不恢复已砍的扩展/插件市场域与扩展桥」
  「暂缓项」：「本机 Agent …用户 2026-12-20 明确『手机也用 DeepSeek Harness』，但当前先不做」
$ ls docs/plan/ → merge-mobile-plugin.md  merge-mobile-plugin.review.md
```

文档位置成立（产品级范围文档住在插件包里，`docs/` 只有 `dsh-0.3-compat.md` 与 `plan/`）。

**「与目标冲突」成立但要收窄**：`app-scope.md` 砍的是「**扩展桥 / 插件市场 / 扩展窗口**」（让手机会话把桌面插件的页面拉过来、或装市场插件），它**没有**禁止「手机上跑 DSH 本机引擎」——后者只被列为「暂缓项」，且原话引用了用户 2026-12-20 的「手机也用 DeepSeek Harness」。真正与目标冲突的是那句话的**外延被读者扩大成「一切 WebView 面都不做」**：内置引擎的 UI 恰恰是 DSH 自带 web 前端，渲染它 ≠ 恢复扩展桥。这条口径不定清，后面做 C2② 会被文档自己挡住。

---

## B 组

### B1 成立（在有引擎、有包管理器的宿主上），手机端前提未成立

机制侧证据（插件被引擎装进 profile，与 APK 无关）：

```
$ packages/dsh-plugin-updater/lib/updater.js:371
  const result = await manager.installBundle(pkg.latest.assetUrl, { enabled: …, expected: {name, version} })
$ packages/dsh-plugin-updater/lib/releases.js  → 从 GitHub Releases 读 <dir>-v<version> / <dir>-latest 的 *.tgz
$ release.yml:资产名 <pack>-<version>.tgz（版本化）+ <pack>.tgz（稳定别名）
$ /home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-plugin-manager/lib/index.js
  installBundle = Remote 服务方法；安装走 profile 的包管理器：
  const result = await execa(options.command ?? "pnpm", [...args] …)   # 行 959/998/3471
  pnpmCommand: z.string().default("pnpm")；profile.packageManager 可覆盖 command/env
$ dsh-app-boot: PROFILES_DIR = "profiles"；dsh 版本 0.3.0-rc.1（本机 `dsh --version`）
```

所以「**APK 只带引擎；插件装在 profile、可独立装/升；只有引擎版本变才重打 APK**」这条模型，机制上是真的（`installBundle` 拿 URL 装进 profile，资产命名由 `release.yml` 保证，插件升级不写 APK）。

手机端的障碍（都是实测/可查的，不是推测）：

1. **App 里没有引擎**（A6），`installBundle` 现在由桌面 dsh 的 `pluginManager` 服务执行。
2. **运行时要有包管理器**：安装是 `execa("pnpm", …)`，设备上要存在 pnpm（或改 `profile.packageManager.command` 成设备上有的东西），且要能访问 npm registry / GitHub Release。
3. **插件里带原生二进制的那部分装不上**：`packages/dsh-mobile-plugin/package.json` 的 `optionalDependencies` 有 11 个平台包（`dsh-mobile-shell-*` 5 个 + `dsh-mobile-tailcat-*` 6 个），**全是 darwin/linux/win32，没有 android**；`lib/tailcat/host-process.cjs` 的 `platformId()` 白名单也只有这 6 个 id。
4. 磁盘/profile 布局假设 `DSH_HOME/profiles`，Android 上只能落在 app 私有目录（可写，但要自己设 `DSH_HOME` 并处理 pnpm store 体积）。

**结论**：B1 的模型对「插件 vs APK 的发版耦合」判断是**正确**的，我先前把它说成「改插件要重打 APK」确实错。但把这条模型搬到手机上还差三件事：**引擎怎么进 APK、设备上谁来做包管理器、原生二进制怎么办**。

### B2 判「多余/错误」成立

- `apps/mobile` 对插件零依赖（A2），插件 UI 全在浏览器侧（见下），所以「为每个插件声明构建期依赖 → 改插件就要重打 APK」确实是**错的**：
  - 9 个包全部 `"client": {"platform": "web"}`（`grep -rn '"platform"' packages/*/package.json` → 9 处 `"web"`，无第二值）；
  - 客户端产物是浏览器脚本：`packages/dsh-leftpanel/client/client.js` 文件头原文「browser half (DSH web client) … Loaded as a classic script through `window.__ModuleLoader__.load()`」；
  - App 侧没有任何 RN 原生模块对应插件的 UI（无 `@xirizhi/*` import）。
- **但有两条真残留，别一起否掉**：
  1. App 需要**一次性**具备一个通用 web 渲染面（WebView + 回环 + token 刷新）。这是全仓库一次性成本，不是 per-plugin。
  2. 若将来真有插件要 RN 原生 UI（今天 0 个），那才会重新出现 per-plugin 构建期依赖。

---

## C 组

### C1 部分成立（形可迁移，实现细节与「JSON 视图」不可迁移）

读到的记忆（`horon read_concept 337 282 525`）：

- **337**：dsh-Go = Flutter App + 纯 Dart 客户端 + **打过补丁的 DSH 引擎跑在 PRoot Ubuntu 里**（官方 `dsh web`）+ `runtime/bridge/dsh-go-bridge` 的 `/dsh-go/v1/*` + `runtime/patches/` 与 `pins.json` 锁版本；构建走 `tooling/build-apk.sh`，引擎测试要 `DSH_PREFIX`（本机构建产物是 `runtime/.work/x86_64/dsh-prefix`）；**只发 Android**；2026-12-17 连本地与 fork 一起删除。
- **282**：连接层是编译期 `enum HostKind {local, ssh, relay}`（22 文件 73 处），插件顶不到这一层；原文「插件代码在引擎里跑、App 只画声明和 JSON 视图」，「装卸插件、切换主机、改会话语义」列在**不能做**。
- **525**：本轮结论节点（APK 内置 DSH 引擎 / 插件留 profile / App 只渲染插件声明视图），并已自认「App 与插件零依赖边、文档住在插件包、三样要补」。

**可迁移的（4 条）**：① 引擎进 APK、插件留 profile 的分工；② 用一份 `pins.json` 式文件锁引擎版本，且**补丁与 pin 必须同表登记**（337 原文：新补丁要登记进 `pins.json` 的 `targetSets.android` 与 `series`，否则构建拒绝）；③ 「插件不能拥有连接/传输层」这条硬边界，以及鸡生蛋（插件要靠连接才被拉下来）；④ 只有 Android 一条线。

**不可迁移 / 需重判的（3 条）**：
1. **PRoot 不是「APK 内置 DSH」的唯一实现，且它的代价被低估**：PRoot 是 ptrace 拦截的 Linux 用户态，配 glibc 的 aarch64 用户空间；与「JNI 里塞 libnode」「nodejs-mobile」是三条不同路线，三条代价完全不同（337 里补丁、9.7G dirty、x86_64 构建产物这些痕迹说明它是一套自成体系的构建）。
2. **「App 只画插件声明的 JSON 视图」不可迁移**：那是 dsh-Go 自己的 `sdk/plugin-kit` 模型；**当前 DSH 的插件 UI 是浏览器 bundle**（A2/B2 的证据）。DSH 世界里与之对应的渲染面是 **DSH 自己的 web 前端**（已安装树里有 `@deepseek-ai/dsh-web-frontend` 的 `dist/assets/index-*.js`，插件 client bundle 由 `window.__ModuleLoader__` 在同一个页面里加载）。所以手机上正确的一步是「WebView 指向本机引擎的 web UI」，不是「自研 JSON 视图渲染器」。
   - 且这一步仓库里已经有半套底座：`apps/mobile/src/native/browser/types.ts` 里已有「原生模块 `DshBrowser` 在 127.0.0.1 临时端口监听，每条本地 TCP 连接对应一条到宿主的连接」「401 触发 host-web 令牌刷新」——把宿主地址从 `100.x` 换成 `127.0.0.1:<port>` 正是内嵌引擎要的形状。
3. **`HostKind` 编译期枚举这条**只是 Flutter 客户端的传输层教训，对 RN 客户端只是类比，别当成本仓库的结构缺陷。

### C2 三条缺口：进 ①、改 ②、进 ③，需要再加 8 条

- **① 钉内嵌引擎版本：成立，但要升级成三件事**——版本 pin **+ 补丁系列**（dsh-Go 有 `runtime/patches` 的教训；本仓库 `grep` 不到任何 patch 机制）+ **兼容门禁对齐**（`tools/check-dsh-compat.mjs` 现在只校验 `engines.dsh` 区间，targets 是 `0.3.0-rc.3/rc.4`，与「要嵌的那一个」不是一回事）。
- **② App 要有「插件声明 → 视图」的通用渲染面：方向成立，形态判错**。应改成「App 用 WebView 承载**引擎自带 web UI**（插件 client bundle 由引擎前端加载），App 只保留壳/原生能力（文件、通知、分享、OTA）」。依据：9/9 `platform:"web"`、leftpanel client.js 头注、`dsh-web-frontend` 存在、`apps/mobile/src/native/browser` 已有回环桥。
- **③ 插件移动可用性分级：成立**，且**不能用 `dsh.bundle.platforms` 来做**：DSH 的这道门禁是 `assertBundlePlatform(bundle.platforms, process.platform)`（`dsh-app-boot` 行 9617），而 Android 的 `process.platform === 'linux'`，会把「Android 可用」误判成「Linux 可用」。分级必须是新元数据（如 `dsh.mobile.tier: full|partial|desktop-only`）+ 独立字段（外部二进制、原生依赖、网络首启要求）。

---

## D 组：插件能否在手机上跑（复核 lead 的初判）

精确口径：`grep -rl "child_process" --include=*.{js,mjs,cjs,ts,tsx} --exclude-dir=node_modules`（只算 `child_process` 字面量，比 lead 的 `child_process|spawn(` 更严）。

| 包 | 命中文件 | 分类 | 判定 |
| --- | --- | --- | --- |
| cockpit | 1 | `scripts/syntax-check.mjs`（dev 脚本，`execFileSync(node --check)`） | 运行时零 spawn → **纯 JS 可用** ✅ |
| context-domains | 1 | 同上 | **纯 JS 可用** ✅ |
| design-system | 2 | `scripts/syntax-check.mjs` + `test/spec.mjs` | **纯 JS 可用** ✅ |
| leftpanel | 3 | `scripts/{syntax-check,mock-shots,shot}.mjs` | **纯 JS 可用** ✅ |
| plugin-updater | 2 | `scripts/syntax-check.mjs` + `test/pack.test.mjs` | **运行时零 spawn**；但「半可用」的真实原因是它要 `pluginManager` + `pnpm` + GitHub 网络，不是 spawn |
| credentials-vaultwarden | 4 | 3 个 test + `scripts/syntax-check.mjs` | **纯 HTTP 可用** ✅（依赖只有 `yaml`） |
| archify | **11**（lead 说 10） | 产品代码 2 文件（`src/host/git.ts` + `lib/host/git.js`，同一模块的 TS 与产物）；`skills/archify/bin/*` 6 个；`renderers/shared/repository-evidence.mjs`；`.dependency-cruiser.mjs`（配置）；`scripts/render-examples.mjs` | 外部二进制：**git**（`execFile('git',…)`）、**chromium**（`visual-check.mjs:1333` 找 `chrome/chromium`）、**xdg-open**（`open-artifact.mjs:12`）、node 自身；页面渲染可以，**git 探测/同步与视觉校验在 Android 上没有 git/chromium** → 分级为 partial |
| dsh-horon | 7 | 运行时 `local.js` / `harness.js` / `kb.js` + `horon-src/`（上游源码，含 harness 插件）+ test/verify | **需要 uv + Python 3.12 + 网络首启**：`local.js` 头注「首次运行把 horon-src 复制到 `<dataDir>/runtime/local/src`，下载 uv 0.13.8 + Python 3.12 进 venv，再 `uv pip sync requirements.lock.txt`」；不在支持范围时直接报 `no uv build for ${process.platform}/${process.arch}; set python …`；`requirements.lock.txt` 是 FastAPI/pydantic 栈 |
| dsh-mobile-plugin | 43（lead 只说 tailcat） | 运行时 spawn 站点至少 9 处：`lib/git/exec.js`(git)、`lib/remote/shell.cjs`、`lib/tailcat/host-process.cjs`(Go 助手)、`lib/quic/dialer.js`、`lib/relay/firewall-probe.js`、`lib/relay/port-owner.cjs`、`lib/jdxb/provision.cjs`、`lib/update-install.cjs`(taskkill)、`lib/sidecar-facade.cjs`(fork) | **不是「半可用」，而是「桌面宿主专用」**：Go 助手的平台包只有 6 个桌面 id；它在手机上作为桥没有意义（App 现在用的 215 条路由就是它） |

**D1 总判定：部分成立 + 需修正。** 纯 JS 四件套的判断对；`plugin-updater` 的「半可用」对但归因错；`archify` 是 11 不是 10、且 5 个类别要分开（产品代码 / skill 脚本 / 配置 / 示例脚本）；`dsh-horon` 的「需要 Python+uv」成立但要补「uv 下载 + 首启网络」；`dsh-mobile-plugin` 的性质是「桌面宿主专用」，不是「半可用」。

---

## 我漏掉的关键约束（按对目标的影响排序）

1. **Android 上没有可用的 Node 运行时，且 DSH 有两个原生依赖没有 android 构建**（最前置，比「钉版本」更前置）
   - DSH 的 `engines.node = ^24.22.3 || >=26.13.1`（每个包 + 根 `package.json`），`.nvmrc = 24`；
   - 已安装树里 `node_modules/{koffi,node-pty}` 存在，`dsh-subprocess-local` 直接依赖 `koffi 3.1.1` + `node-pty 1.2.0-beta.15`；`node-pty/prebuilds` 只有 darwin/linux(glibc)/win32 六个；
   - 所以「APK 内置 DSH」必须先选路线：**PRoot/glibc 用户态**（dsh-Go 走通的）、**nodejs-mobile/libnode JNI**（要自己编 koffi/node-pty for bionic，仓库里无任何痕迹）、或**继续远程**。这条没定，后面全是空谈。
2. **插件 UI 全是 web，DSH 里没有「JSON 视图」层**（改掉 C2② 的形态判断）：9/9 `platform:"web"`；client bundle 走 `window.__ModuleLoader__.load()`；`dsh-web-frontend/dist` 是唯一装插件 client 代码的地方。
3. **插件安装/升级依赖包管理器**：`installBundle → execa("pnpm")`（`pnpmCommand` 可覆盖），profile 在 `DSH_HOME/profiles`；设备上要么带 pnpm，要么由宿主代装，要么改成「打包时预装 profile」。这条把 B1 从「成立」降到「有条件成立」。
4. **插件里的原生二进制没有 android 版**：`dsh-mobile-*` 平台包 11 个全是桌面；archify 要 git/chromium/xdg-open；horon 要 uv+Python 3.12（首启下载）。分级必须按这三类打表，不能只按「有没有 child_process」。
5. **后台长驻**：`apps/mobile/android/app/src/main/java/com/dsh/mobile/keepalive/KeepAliveService.kt` 存在，但 `app-scope.md` 写「后台保活（前台服务，默认关）」；Node 长驻 + SSE 在 Doze 下会被掐。目标形态要求「引擎 = 前台服务 + 唤醒锁」变成默认配置，不是可选项。
6. **引擎补丁面**：dsh-Go 的经验是补丁必须与 pin 同表（`pins.json` 的 `targetSets.android`+`series`）；当前仓库 `grep` 不到任何补丁机制、也没有「我们改了 DSH 哪个文件」的登记。内嵌引擎一旦要改（如默认绑回环、关遥测、改 profile 路径），这条必须同时建。
7. **契约归属与鉴权**：App 的 API 面 = 桥的 215 条路由（33 个手写屏），token 走宿主 web 令牌（`apps/mobile/src/native/browser/types.ts`：401 触发刷新），而 337 记「token 每进程随机」。内嵌引擎需要「固定回环端口 + 进程内 token 注入 + App 自动取 token」这一整套，现在只有远程版。
8. **iOS 另算**：`release-app.yml` 只构建 Android（tag `mobile-app-v*`），`app-scope.md` 多处写 iOS 降级/仅源码；337 记 dsh-Go「只发 Android」。目标若含 iOS，`dsh web` + WKWebView 是另一套（无 PRoot），别在同一张表里规划。

（另有两条次级约束，影响小但会被忽略：`app-scope.md` 的砍单口径要把「扩展桥」与「渲染本机引擎 UI」分开写；`docs/plan/merge-mobile-plugin.md §7.1③` 的 `type:app` 边界至今未机器化，App 与插件「零依赖」只靠约定。）

---

## 「三条缺口清单」修订版

原三条保留但重排、加一条前置、加一条验收：

0. **（新增，前置）交付单元与运行时路线**：明确「内嵌引擎」是 PRoot 用户态 / libnode JNI / 远程三条中的哪一条；选哪条就写死 Node 版本（`^24.22.3 || >=26.13.1`）、ABI（`apps/mobile/android/gradle.properties:28` 现为 `reactNativeArchitectures=arm64-v8a`，单一 ABI）、以及 koffi/node-pty 的构建方案。验收：APK 里能跑起 `dsh --version` 并打印版本。
1. **引擎 pin + 补丁系列 + 兼容门禁三合一**：新增 `pins` 式清单（DSH 版本/commit、补丁清单、目标平台、构建产物哈希），并与 `tools/check-dsh-compat.mjs` 的 targets 对齐；`release-app.yml` 的 `release-manifest.json` 增加 `engine: {version, commit, patches[]}`。验收：改引擎版本必须同时改清单，CI 拒绝不同步。
2. **渲染面：App 用 WebView 承载引擎自带 web UI（不是自研 JSON 视图）**：把 `apps/mobile/src/native/browser` 的宿主地址从 `100.x` 扩成「远程宿主 / 本机 127.0.0.1」，并明确「渲染本机引擎 UI ≠ 恢复扩展桥」，同步改写 `app-scope.md` 的口径。验收：不装任何插件也能看到 DSH 原生 UI；装了 connected 插件后，插件页面在同一 WebView 里出现。
3. **插件移动可用性分级 + 安装通道**：新增分级元数据（`full` / `partial` / `desktop-only`，字段含外部二进制、原生依赖、首启网络），**不依赖 `dsh.bundle.platforms`**（Android 上 `process.platform === 'linux'`）；同时定「设备上谁装插件」：带 pnpm / 宿主代装 / 预装 profile 三选一。验收：分级表与 D1 的实测分类一致；`desktop-only` 的包在设备上不尝试装原生二进制，失败可解释。

（若把 0 也算一条，这套清单从 3 条变 4 条；原三条里 ② 的形态被改写、① 扩成三件事、③ 换了实现依据。）
