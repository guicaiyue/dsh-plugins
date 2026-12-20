# 把 `dsh-mobile-plugin` 融合进 `dsh-plugins` monorepo —— 整合方案（第 2 版）

> 轮次：重构评估（只出方案，不改代码）。产出物只有本文件；两个仓库其余部分只读。
> 取数时间：2026-12-20（第 2 版含评审复核后的重测）。基线：`dsh-plugins` @ `8d960a4`、`dsh-mobile-plugin` @ `07a7b3fe`。
> 第 2 版变更：逐条处置评审 `merge-mobile-plugin.review.md` 的 D1–D7 与 S1–S15（处置表见 §13）；按用户拍板收口 D3（换包名 `@xirizhi/dsh-mobile-plugin`）、授权阶段 0 提交（不 push）、`P2` 不迁移不删除。
> 判定：**超大**。理由见 §0.3（触碰发版链路与包名，需人工点头 ≥2 次，跨多个提交/多天窗口）。

---

## 0. 先说要下决定的人关心的事

### 0.0 用户目标 vs 本轮交付（先声明范围，别按「目标已达成」验收）

**用户要的是**：把移动插件融合进 monorepo，并且**未来的 APK 是所有插件的 APK**（手机 App 成为所有 DSH 插件的统一客户端）。

**本轮交付到哪一步**：

| 目标 | 本轮 | 说明 |
| --- | --- | --- |
| 一个仓库、一份锁、一条发版线 | ✅ 交付 | 宿主进 `packages/dsh-mobile-plugin/`，4 个共享包进 `packages/`，`apps/*` 进 workspace |
| App 与插件同一个 `nx affected` 图 | ✅ 交付 | 改插件能看到 App 是否受影响（阶段 5） |
| 「插件 → App 注册移动端页面」的能力 | ❌ **不交付** | 这正是「APK 承载所有插件」的核心能力，但它第一步就要复活 `docs/app-scope.md` 明确砍掉的扩展/WebView 桥，并且要先改协议字段（红线 R6）。见 §7.2 |
| 给上面这件事留的位置与边界 | ✅ 交付（只有位置，没有实现） | 三个落点见 §7.1 |

**所以：本轮买的是「位置与边界」，不是「能力」。** 如果验收口径是「APK 已经能承载所有插件」，本轮**不满足**，且不满足的原因是范围决策而不是实现缺陷（`docs/app-scope.md` 2026-12-19 收敛明写「插件市场、扩展目录、WebView 桥…以上砍掉项不恢复」）。

### 0.1 做完之后，下一件具体的事会变快在哪

| 现在要付的代价（已实测） | 整合后 |
| --- | --- |
| 改一条移动路由要改四处（宿主路由表、协议路由表、App `client.ts`、契约文档），四处分散在两个仓库；跨仓对账在单独检出里会自己跳过 —— `test/mobile-routes.test.cjs:36` 写着「没有 apps/mobile/ 时 skip」 | 一次 PR 改完一个仓库，`nx affected` 自动带上宿主+协议+App+面板；对账脚本不再有「对面不在场」这条退路 |
| 手机 App 要接一个新插件的能力，得先改宿主、发插件、再发 APK，两个仓库的发版窗口要对齐 | 插件包与 App 在同一个 `nx affected` 图里；「所有插件的 APK」第一次有了落点位置（§7.1，**只有位置**） |
| 移动仓库自建 9 条 workflow（`quality` 15KB / `nightly` 8.6KB / `release-app` 12KB / `publish` 9KB / `release-packages` 7.8KB / `ci` / `model-meta-sync` / `extension-registry-scan` / `extension-registry-label`），与 monorepo 的 2 条是两套心智模型 | 一套 `verify.yml` + 一套 `release.yml`，包级标签统一 `<目录>-v<版本>` |
| 宿主包「仓库根就是包根」，`scripts/`+`test/`+`lib/` 全在仓库根，兄弟包只能靠 `../../` 爬出去（实测 **27** 个测试文件、**12** 个脚本如此） | 宿主成为 `packages/dsh-mobile-plugin/`，兄弟包靠 `repoPaths()` 的两个根；跨包相对路径这条债一次清掉（§3.10） |

### 0.2 不做会怎样

- **两个仓库会继续各自演进同一个契约。** 不是假设：`docs/monorepo-maintenance-plan.md` §1 已经记录过一次漂移（`remote-engine` 的 `route-order.cjs` 缺 `verifiedWriteRoutes`、`paths.cjs` 缺 `relayStateFile`），并为此写了 `sync-protocol-e2ee.mjs --check --strict` 这类守卫。守卫越多，越说明靠人同步不可行。
- **「APK 是所有插件的 APK」永远没有落点**：App 只能看见宿主自己实现的路由，每加一个插件的能力都要走「改宿主 → 发插件 → 发 APK」三步。
- 代价是**继续付**：每次跨仓对账在 CI 上是静默 skip（27 个测试文件、12 个脚本受影响，见 §3.10）。skip 的绿灯比红灯更贵。

### 0.3 代价（给数字）

| 项 | 量 |
| --- | --- |
| 阶段数 | 8（阶段 0–7），每阶段独立可回滚 |
| 代码改动量（不含纯移动） | **12 个脚本**的根解析（其中 4 行是模块相对路径、2 个文件要换根发现方式、5 个脚本要拆双根、1 个要拆 `apps/panel` 根）+ **27 个测试文件**的根解析 + 4 个 `engines.dsh` + 4 个共享包的 `verify` 脚本 + **11 条 docs 跨包链接** + 改名影响面（§3.11，约 7 处）+ 1 行 `release.yml` 守卫；总行数估计 **320–480 行** |
| 纯移动量 | **1433 个 tracked 文件**（移动仓库）+ 134 个 untracked 需先决定归属；`.git` 72MB 不进新仓库；`apps/mobile/android` 的 3.2G 构建产物**不搬**（S9） |
| 时间窗口 | 阶段 0–2 约 1 天（纯仓内重构，风险低）；阶段 3（单一锁 + hoisted 全仓生效）**风险最高**，预留 0.5–1 天并全量 verify；阶段 4–5 约 1 天；阶段 6–7 要等一次真实发版，日历跨 2 天 |
| 需要人工点头的点 | **2 处红线**：① `release.yml` 加标签守卫 + 删两条发版线；② 在 `dsh-plugins` 仓库 Settings 新建 7 个 secret。阶段 0 提交**已获授权**（不 push）；`P2` 处置**已拍板**（不迁移、不删除） |
| 风险落点 | 全部集中在**阶段 3**（`nodeLinker: hoisted` 对现有 7 个包一次性生效）与**阶段 7**（改名 + 发版链路，错了要 bump 下一版而不是重打标签） |

### 0.4 可以永远不碰的部分

- `reverse/`（984MB 逆向产物）、`.pnpm-store/`（8KB）、`build/`（24MB）、`apps/mobile/android` 的 3.2G 构建产物、两个 `node_modules/`：不迁移、不清理源仓库、不写进新仓库。
- `P2`（228KB，无扩展名）：**不迁移、不删除**（用户拍板；§8.2 给了判定过程）。源仓库磁盘上原样留着，新仓库里不出现。
- `apps/mobile/docs/screenshots/`（25MB）：按移动仓库 `AGENTS.md`「保留」，原样带过来。
- `apps/mobile/src/**` 与 `packages/dsh-mobile-plugin/lib/**` 的**代码形状**：本轮所有步骤都是「位置」，没有一步是「怎么算」。`ChatScreen`/`client.js` 再厚也不碰。
- 协议字段、错误码、路由语义、`package.json` 的 `exports` 映射：一个都不动。
- 面板 UI、App 屏幕：不动。`docs/app-scope.md` 已砍的范围不复活。
- `dsh-mobile-plugin` 旧仓库本身与其 npm 包 `dsh-mobile-plugin`：按 `dsh-plugins/AGENTS.md` 规则 6「旧仓库保留作历史与旧 Release 资产」，不删、不归档、不撤包。

---

## 1. 取数与排假信号

### 1.1 基线

```
$ cd dsh-plugins && git log -1 --format='%H %ci %s'
8d960a42077b1434de24d29556137e7656fc59dc 2026-12-18 20:13:32 +0800 feat: add Vaultwarden credentials provider plugin
$ git ls-files | wc -l   →  484
$ du -sh .git            →  18M
$ pnpm nx show projects  →  8 个（7 个插件包 + workspace-tools）
$ pnpm nx show projects --with-target verify     →  7 个（7 个插件包；workspace-tools 无 verify）
$ pnpm nx show projects --with-target pack-check →  7 个

$ cd dsh-mobile-plugin && git log -1 --format='%H %ci %s'
07a7b3fef6df0beef2f9802230f0397c253bdb01 2026-12-19 12:05:25 +0800 chore(app): 接入仓库跟踪并补齐客户端基线
$ git ls-files | wc -l   →  1433
$ du -sh .git            →  72M
$ git remote -v          →  origin guicaiyue/dsh-mobile-plugin · upstream WNLUO/dsh-mobile-plugin
```

`07a7b3fe` 正是移动仓库 `docs/monorepo-maintenance-plan.md` §12 写的「基线 commit」：**该仓库 §12–§14 记录的三阶段工作（protocol 抽包、目录归位、CI/发版治理、App PR1–PR7、Changesets、release-app/release-packages）几乎全部还在工作树里，没进任何提交。**

### 1.2 工作树状态（两边都脏，方案不能假设干净）

```
$ cd dsh-mobile-plugin && git status --porcelain | awk '{print $1}' | sort | uniq -c
    134 ??      2 A      2 AM    195 D    221 M    283 R     39 RD     95 RM
$ git diff --cached --shortstat   →  460 files changed, 1189 insertions(+), 23198 deletions(-)
$ git diff --shortstat            →  513 files changed, 22714 insertions(+), 85918 deletions(-)
$ git stash list                  →  (空)

$ cd dsh-plugins && git status --porcelain | awk '{print $1}' | sort | uniq -c
     16 ??      18 D      61 M
$ git diff --shortstat            →  79 files changed, 8357 insertions(+), 6699 deletions(-)
```

`dsh-plugins` 侧关键事实：**`packages/dsh-cockpit/` 整个是 untracked**（`?? packages/dsh-cockpit/`），`dsh-horon` 有 18 个删除与 60+ 修改未提交。所以「在干净的 monorepo 上做合并」不存在，阶段 0 必须先让两个仓库各自干净。

### 1.3 体积与文件数（按目录分别数；tracked 与磁盘两列分开）

```
$ cd dsh-mobile-plugin
$ for d in apps/mobile apps/panel test docs scripts lib packages tailcat-host config extensions extension-registry locale assets skills; do
    printf "%-22s tracked=%-4s disk=%s\n" "$d" "$(git ls-files "$d" | wc -l)" "$(find "$d" -type f -not -path '*/node_modules/*' 2>/dev/null | wc -l)"; done
apps/mobile            tracked=308   disk=3614
apps/panel             tracked=90    disk=81
test                   tracked=419   disk=362     （其中 test/*.test.cjs = 357）
docs                   tracked=17    disk=24      （ls docs = 22 项）
scripts                tracked=30    disk=38
lib                    tracked=389   disk=323
packages               tracked=47    disk=96
tailcat-host           tracked=52    disk=54
config                 tracked=27    disk=—
extensions             tracked=2     disk=—
extension-registry     tracked=9     disk=—
locale                 tracked=2     disk=—
assets                 tracked=13    disk=—
skills                 tracked=5     disk=0      （staged 删除，已清空）
```

tracked 与 disk 不一致的原因是工作树里的 195 个 staged 删除（磁盘上已经没了，索引里还在）。**引用这些数字时必须写清是哪一列**：`test/` 的 tracked 419 ≠ 磁盘 362；`apps/mobile` 的 tracked 308 ≠ 磁盘 3614（后者含 3.2G 的 android 构建产物）。

```
$ du -sh P2 reverse .pnpm-store build assets apps/mobile/docs/screenshots
228K  P2        984M  reverse     8.0K  .pnpm-store
24M   build     1.6M  assets      25M   apps/mobile/docs/screenshots
$ du -sh apps/mobile/android        →  3.2G（app/build 2.1G、app/.cxx 1.1G、.gradle 34M）
$ ls -lh apps/mobile/android/app/build/outputs/apk/*/app-*.apk → 71M debug / 27M release
```

| 排掉的类别 | 量 | 为什么不算信号 |
| --- | --- | --- |
| `reverse/` | 984MB | 本地逆向产物，`.gitignore` 已排除（`/reverse/`） |
| `build/` | 24MB | Go/Gradle 中间产物，`.gitignore` 已排除 |
| `apps/mobile/android` 构建产物 | 3.2G | `apps/mobile/.gitignore` 已挡（`git status --ignored` 里是 `!!`） |
| `node_modules/`（两仓） | 未计 | 依赖树 |
| `.pnpm-store/` | 8KB | 空壳 |
| `P2` | 228KB | 无扩展名、无引用（§8.2 判定为垃圾） |
| `apps/mobile/docs/screenshots/` | 25MB | 文档截图，资产不是代码 |

排掉之后剩下的真信号：**1433 个 tracked 文件 + 357 个 `test/*.test.cjs` + 315 个 `lib/**` 源文件**。文档类与测试类按 skill 的分类都是「变强是好事」，不计入腐化。所以本轮**没有**「行数在涨」这类假信号——它是结构工程，不是腐化治理。

### 1.4 定性：这是**边界**，不是形状

1. **形状还是边界？** 边界。判据是硬的那条：这次改动要不要动**部署单元**（npm 包根、`npm pack` 产物、APK 产物）、**契约归属**（协议单一真源在哪个仓库）、**所有权**（谁发版、谁的 CI）？三个都要动。小步重构改不了这三样。
2. **热点还是长尾？** 热点。`apps/mobile` 与宿主 `lib/` 都是高频改动区（移动仓库 §12–§14 记录了 3 轮连续改动），且体积大（宿主 `lib/` 323 文件、App `src` 67 文件 / 49k 行）。
3. **四类节奏？** **边界迁移**。要里程碑、要双跑期、要回滚方案。

---

## 2. 目标目录树

```
dsh-plugins/
├── AGENTS.md                      # 改：包清单 +1，新增 apps/ 与 tailcat-host/ 说明
├── README.md                      # 改：包表 +1 行
├── package.json                   # 改：+mobile 根脚本；packageManager 仍 pnpm@12.16.1
├── pnpm-workspace.yaml            # 改：+apps/*；nodeLinker: hoisted；allowBuilds 扩容（§3.2）
├── pnpm-lock.yaml                 # 唯一锁（阶段 3 重解析一次；importers 7 → 15）
├── nx.json                        # 改：workspaceBoundaries 加 apps/**（见 §3.4 注）
├── eslint.config.mjs              # 不变（转发 tools/）
├── tsconfig.base.json             # 不变
├── .gitattributes                 # 不变（* text=auto eol=lf；实测源仓库仅 1 个 CRLF 文件）
├── .gitignore                     # 改：合入源仓库根 6 条（§3.8）
├── docs/
│   ├── dsh-0.3-compat.md          # 改：+1 行（dsh-mobile-plugin 的 engines.dsh 与 0.3 适配）
│   └── plan/merge-mobile-plugin.md  # 本文件
├── tools/                         # 现有 5 个共享脚本，**不动**（§3.4 选②）
├── apps/                          # 新
│   ├── mobile/                    # RN App（private dsh-mobile-app），308 tracked 文件
│   └── panel/                     # Vite 面板（private dsh-mobile-plugin-panel），90 tracked 文件
├── packages/                      # 现在 7 个 → 整合后 12 个 Nx 项目
│   ├── dsh-leftpanel/  dsh-context-domains/  dsh-archify-projects/
│   ├── dsh-horon/  dsh-cockpit/  dsh-credentials-vaultwarden/  dsh-plugin-updater/
│   ├── dsh-mobile-plugin/         # 新：宿主包根（= 移动仓库今天的内容，去掉 apps/ 与兄弟包）
│   │   ├── package.json  project.json  host.js  cordis.patch.yml  cordis.mobile-host.yml
│   │   ├── lib/                   # 323 个文件进包（含 lib/panel/index.html 提交物）
│   │   ├── test/                  # 357 个 node:test 文件
│   │   ├── scripts/               # 38 个文件（30 tracked）
│   │   ├── docs/                  # 24 个文件全部随包（含 monorepo-maintenance-plan.md，见 §3.10-F/D2）
│   │   ├── config/ locale/ extensions/ extension-registry/ assets/ icon.png
│   │   └── dsh-mobile-credentials/  # 继续内嵌（2 个文件进包），不是独立 Nx 项目
│   ├── protocol/                  # @dsh-mobile/protocol（private, type:shared）
│   ├── remote-engine/             # dsh-remote-engine（可发布, type:shared）
│   ├── test-fixtures/             # @dsh-mobile/test-fixtures（private, type:shared）
│   └── devtools/                  # @dsh-mobile/devtools（private, type:shared）
├── tailcat-host/                  # 新：Go 模块，留在仓库根（理由见 §2.1）
└── .github/workflows/
    ├── verify.yml                 # 改：纳入移动侧门禁（+3 step）
    ├── release.yml                # 改：+1 行标签守卫（红线）
    ├── release-app.yml            # 新：搬入，tag 改 mobile-app-v*，pnpm 12.16.1
    ├── model-meta-sync.yml        # 新：搬入，路径前缀改 packages/dsh-mobile-plugin/
    ├── extension-registry-scan.yml# 新：搬入，路径前缀改 packages/dsh-mobile-plugin/extension-registry/
    └── extension-registry-label.yml # 新：搬入，workflows: ['verify']（见 §3.6 D5）
```

**没有 `docs/mobile/`**：仓库级文档（`monorepo-maintenance-plan.md`、`app-scope.md` 等）**留在宿主包的 `docs/` 里**——实测把它们移出去会打断 `README.md`/`EN-README.md`/`CONTRIBUTING.md` 的相对链接（§3.10-F、§4 阶段 4 的实测记录）。

### 2.1 为什么 `tailcat-host/` 留在仓库根

由**已发布的运行时代码**决定，不是美观问题。实测：

```
lib/remote/tunnel-helper.cjs:28   const root = options.root || path.resolve(__dirname, '../../..')
lib/remote/tunnel-helper.cjs:29   if (exists(path.join(root, 'tailcat-host', 'runtime-version.json'))) {
lib/remote/tunnel-helper.cjs:31     const development = path.join(root, 'build', 'tailcat-runtime', platform, name)
scripts/lib/native-drift.mjs:53   const sourceDir = path.join(workspace, 'tailcat-host')
scripts/reload-dev.mjs:139        if (fs.existsSync(path.join(workspace, 'tailcat-host', 'runtime-version.json')))
```

`__dirname` 是 `<包根>/lib/remote`，所以 `../../..` = **包根的上一层**。今天包根 = 仓库根 ⇒ 正常；搬到 `packages/dsh-mobile-plugin/` 后 `../../..` = `packages/` ⇒ 找不到 `packages/tailcat-host/`。

**两个候选，选 B：**

- **A（被否）**：`tailcat-host/` 留仓库根，同时改 `tunnel-helper.cjs` 让回退按 `packageRoot` 找同级。问题：这是**改已发布的运行时代码**，属于行为变更，与「纯移动」冲突（红线 R7）。
- **B（采用，零运行时改动）**：`tailcat-host/` 留仓库根，**接受 `tunnel-helper.cjs` 的开发期回退失效**。依据：该回退只服务「本机直跑宿主 + 本机编过助手」这条开发路径；失效后 `resolveRemoteBinary` 落 `options.fallback || resolveBinary()`（走 `optionalDependencies` 里的 `dsh-mobile-tailcat-*`），失败模式是「本地没编助手时用 npm 助手」，不是崩溃。实测顺序（评审复核一致）：先查 `packageRoot/native/<platform>/<name>`（`packageRoot = __dirname/../..`，搬后仍对），再查 `root/tailcat-host/...`（搬后失效），最后 `resolveBinary()`。

**修正上一版的错误**：「热重载链路完全不受影响」**不成立**。`scripts/reload-dev.mjs` 的 `PLUGIN_ROOT = dirname(dirname(script))` = 包根，而 `PANEL_SOURCES`（第 480-487 行，8 条 `apps/panel/...`）与 `buildPanel()`（第 513、518 行）都拼在 `PLUGIN_ROOT` 上；搬后包根下没有 `apps/panel`，`execFileSync(..., { cwd: path.join(PLUGIN_ROOT,'apps','panel') })` 会以不存在的 cwd 启动而抛。实测：

```
$ node -e "…path arithmetic…"      # 在 /tmp 合并布局副本里
PLUGIN_ROOT/apps/panel   false
repoPaths().panelRoot    true
```

⇒ **热重载的原生漂移检查（`native-drift.mjs`）不受影响（`workspace` 由调用方传入 = 仓库根）；面板重建分支必须改读 `repoPaths().panelRoot`**，已并入 §3.10-B 的 12 脚本清单（B-2 组）。

---

## 3. 逐条决策

每条给：**结论 / 依据（可复跑的命令）/ 被否方案**。

### 3.1 决策 1：宿主包落点 = `packages/dsh-mobile-plugin/`

**结论**：是。目录名 `dsh-mobile-plugin`，Nx 项目名 `dsh-mobile-plugin`，市场条目 `guicaiyue__dsh-plugins--packages-dsh-mobile-plugin.yml`，标签 `dsh-mobile-plugin-v<version>`，Release 资产 `dsh-mobile-plugin-<version>.tgz` + 稳定别名 `dsh-mobile-plugin.tgz` + 稳定别名 Release 标签 `dsh-mobile-plugin-latest`。**npm 包名改 `@xirizhi/dsh-mobile-plugin`**（§3.11，用户拍板）。

**依据**：

1. `packages/<目录>` 在本仓库**就是包根**，`files` 白名单相对它解析（实测样板 `packages/dsh-cockpit`）。
2. 移动包的 `files` 白名单 17 条**没有一条是仓库根才有的路径**，全部相对包根；`bin`（`host.js`、`lib/cli/pair.cjs`）、`main`（`lib/index.js`）、`exports` 5 条、`dsh.bundle.patch`（`./cordis.patch.yml`）全部包根相对 ⇒ 搬家后语义不变。
3. `dsh-mobile-credentials/` 是宿主目录的**子目录**，`files` 里写的是相对路径 `dsh-mobile-credentials` ⇒ 跟着搬。
4. **`npm pack` 今天与搬家后的真产物**（在 `/tmp` 合并布局副本里实测）：
   ```
   $ cd dsh-mobile-plugin && npm pack --dry-run --json
   files: 371   unpacked: 6041672   packed: 2035575
     lib/ 323 · config/ 26 · (root) 8 · docs/ 7 · dsh-mobile-credentials/ 2 · extensions/ 2 · locale/ 2 · extension-registry/ 1
   进包的 7 个 docs：chat-embed.md · extension-authoring.md · extension-balance-cutover.md
                     extension-distribution.md · extension-sample/{index.html,manifest.json,README.md}
   host.js OK / lib/panel/index.html OK / dsh-mobile-credentials/lib/credentials.js OK / cordis.patch.yml OK / icon.png OK

   $ （按 §4 阶段 4 的 rsync 参数复制到 /tmp/mg/packages/dsh-mobile-plugin 后重跑同一条命令）
   files 371 371 identical? true   only-before []   only-after []   unpacked 6041672 6041672
   ```
   ⇒ 搬家后 `files` 集合**逐字节相同**，且 `docs/monorepo-maintenance-plan.md` 在不在包里都**不影响** pack 清单（它不在 `files` 白名单里）。

**为什么 `docs/monorepo-maintenance-plan.md` §0.3「不要把宿主搬进 packages/」在这里不适用**：

旧结论成立的前提是**移动仓库的 `packages/` 是宿主包自己的子目录**：

```
移动仓库今天（宿主包根 = 仓库根）
  dsh-mobile-plugin/            ← 包根
  dsh-mobile-plugin/packages/   ← 兄弟包住在这里（protocol / remote-engine / …）
  ⇒ 把宿主搬进 packages/ 会变成 packages/host/packages/protocol 的嵌套
```

`dsh-plugins` 里**约束变了**：`packages/` 是**工作区命名空间**，不是任何一个包的内脏。

```
dsh-plugins（包根 = packages/<目录>）
  packages/<目录>/package.json  ← 每个包自己的根
  ⇒ 宿主进 packages/dsh-mobile-plugin/ 后它仍然是自己的包根，
    白名单 / bin / main / exports / 内嵌凭据相对路径全部原样成立，
    而 sibling 包在 packages/ 这一层平级，不嵌套
```

一句话：**旧结论的约束是「包根不能变成别人的子目录」，`packages/<dir>` 恰好满足它。**

**逐项核对（搬家后是否成立）**：

| 项 | 搬家后 | 成立？ |
| --- | --- | --- |
| `files` 白名单 17 条 / `bin` 2 条 / `main` / `exports` 5 条 / `dsh.bundle.patch` | 相对包根，包根换了位置，相对关系不变 | ✅ |
| 内嵌 `dsh-mobile-credentials/` | 仍是宿主包根子目录（2 文件进包） | ✅ |
| `lib/panel/index.html` | 仍在包内；**但 `apps/panel` 的 `outDir` 要改** | ⚠️ 改 2 处（§3.10-E） |
| `engines.dsh` | 今天 `>=0.2.0-0 \|\| ^0.3.0-0` 接受 0.4.0 | ❌ **必须改**（§3.9） |
| 12 个脚本 + 27 个测试 + 11 条 docs 链接的根假设 | 包根 ≠ 仓库根 | ❌ **改**（§3.10） |
| npm 包名 | 换 `@xirizhi/dsh-mobile-plugin` | ❌ **改**（§3.11） |

**被否方案**：放仓库根（根会同时是 monorepo 根与一个可发布包的包根，撞现有 7 个包的每一个假设）；放 `apps/mobile-host/`（`release-meta.mjs` 只认 `packages/<dir>`，等于重写发版链路，红线）；保持两个仓库用 submodule（不能共享一份锁，`nx affected` 看不见跨仓改动）。

### 3.2 决策 2：`pnpm-workspace.yaml` 怎么扩 / 锁怎么合 / pnpm 12 行为

**结论**：

```yaml
packages:
  - packages/*
  - apps/*
allowBuilds:
  nx: true
  # 阶段 3 实测被拦的再加，见下
autoInstallPeers: false
nodeLinker: hoisted
```

1. **加 `apps/*`**。不加就没法一份锁、没法 `pnpm --filter dsh-mobile-app`，CI 里 `quality.yml` 的全部 `--filter` 调用都要改写。
2. **`nodeLinker: hoisted` 必须全仓生效，没有局部方案。** 依据是 pnpm 官方文档（[Settings](https://pnpm.io/settings)、[node_modules settings](https://pnpm.io/settings/node-modules)）+ 本机 `/tmp` 实验，**未在两仓实跑**（评审已注明这一点）：`nodeLinker`/`hoistPattern`/`publicHoistPattern`/`shamefullyHoist` 这类「决定 `node_modules` 形状」的设置**只能在 `pnpm-workspace.yaml` 里配**；按项目生效的 `packageConfigs` 只在 `sharedWorkspaceLockfile: false` 时对布局类设置生效——与硬约束 3（全仓一份锁）直接冲突 ⇒ 只能全仓 hoisted。
   - 对现有 7 个包的影响：`node_modules` 从 isolated 变 npm 式扁平。它们的 `verify` 都是 `node --test` / `vitest` / `node scripts/*.mjs`，不依赖符号链接语义；真实风险是**重复副本导致的版本错配**（§3.4 react）。
   - 验收：搬家前后各跑一次 `pnpm run verify:all`，同一组包全绿；再逐包 `npm pack --dry-run --json` 对比文件数。
3. **`.npmrc` 里的 `node-linker=hoisted` 在 pnpm 12 已不被读。** 依据：`pnpm config get node-linker` 在移动仓库回 `hoisted`（读 `pnpm-workspace.yaml`）、在 monorepo 回 `undefined`；pnpm 12 文档明确只有 auth/registry/TLS/proxy/`local-address` 从 `.npmrc` 读。⇒ 移动仓库的 `.npmrc` **不迁移**，迁移后不要再建。
4. **`allowBuilds` 要按实测补。** 现在 `allowBuilds: { nx: true }`，是 **allow-list** 语义。移动仓库今天**没有** `allowBuilds`（等于全拒）且能装能构建 ⇒ RN/面板链上的 install 脚本目前不需要跑。合并后一旦 `pnpm install` 报 `Ignored build scripts: …` 且其中有 `esbuild` / `@tailwindcss/oxide` / `hermes-compiler` 之类，必须显式加进去——**阶段 3 的退出条件之一**：
   ```sh
   pnpm install 2>&1 | grep -i "ignored build\|allowBuilds"   # 必须为空
   ```
5. **`autoInstallPeers` 冲突**：monorepo 写 `false`，移动仓库的锁里写着 `settings.autoInstallPeers: true`。合并后取 `false`（保留现状），因为 `apps/mobile` 把 `react`/`@types/react` 都显式写进 devDependencies。**待验证**：`pnpm why react-native` 不含 peer 警告。

**锁文件 importer 计数（评审 S3 修正）**：

```
$ awk '/^importers:/{f=1;next} /^packages:/{f=0} f && /^  [^ ]/{print}' pnpm-lock.yaml | sort -u | wc -l
dsh-plugins          7   （根 + 6 个已装包；dsh-cockpit 尚未入库/未安装）
dsh-mobile-plugin    8   （根 + apps/mobile + apps/panel + dsh-mobile-credentials + 4 个共享包）
合并后               15  （根 + 现有 7 包 + 4 共享包 + 宿主 + apps/mobile + apps/panel）
                          —— dsh-mobile-credentials 内嵌后不再被 glob 命中，不再是 importer
```
（`.` 会因 pnpm 12 的 `configDependencies`/`packageManagerDependencies` 段出现两次，`sort -u` 去重。）

**lock 合并策略**：先备份、单独 commit、失败整块回退。
```sh
cp pnpm-workspace.yaml /tmp/ws.bak && cp pnpm-lock.yaml /tmp/lock.bak
# 合并后
cp /tmp/ws.bak pnpm-workspace.yaml && cp /tmp/lock.bak pnpm-lock.yaml
```
**不要**手工拼两个锁。做法：workspace globs + 各包 `package.json` 就位 → `pnpm install`（不加 `--frozen-lockfile`）重解析一次 → `git diff pnpm-lock.yaml` 审 importers 从 7 到 15 → `pnpm install --frozen-lockfile` 确认幂等。**单独一个 commit，只含两个文件。**

**pnpm 11.22.0 → 12.16.1 的影响与验收**：

| 面 | 影响 | 验收 |
| --- | --- | --- |
| 锁格式 | 两边都是 `lockfileVersion: '9.0'`，pnpm 12 读得懂 | `pnpm install --frozen-lockfile` 成功 |
| `packageManager` | 合并后只在 monorepo 根保留 `pnpm@12.16.1` | `grep -rn "11\.22" .github/workflows/` 只允许出现在**未搬入**的 workflow 里；**已搬入的 4 条必须改成 12.16.1**（实测 `release-app.yml:102` 钉着 `11.22.0`，这条要搬） |
| 未识别设置 | pnpm 12 对 `pnpm-workspace.yaml` 里不认识的设置变**错误** `ERR_PNPM_UNRECOGNIZED_WORKSPACE_SETTINGS` | 阶段 3 的 `pnpm install` 无该错误 |
| RN autolinking / Metro / Gradle | hoisted 是 RN 推荐形态；真实风险在「同一份依赖出现两个版本」 | `react-native config`；`./gradlew assembleDebug`；`pnpm --filter dsh-mobile-app exec jest` |
| Jest | `jest.config.js` 的 `transformIgnorePatterns` 与 linker 无关 | 同上 |
| 失败回退 | ① `isolated` + `publicHoistPattern` 放开；② 让 `apps/mobile` 保持独立 `node_modules`（牺牲一条锁，**要人批**） | 回退点 = 阶段 3 前的 ws+lock 备份 |

**被否方案**：`publicHoistPattern` 局部化 eslint（实测不需要，§11）；`apps/mobile` 不进 workspace 自带锁（违反硬约束 3）；`isolated` + RN patch（把已验收的形态换掉）。

### 3.3 决策 3：共享包怎么落

**结论**：

| 今天的目录 | 迁移后目录 | Nx 项目名 | npm 包名 | `private` | tag | 新增 |
| --- | --- | --- | --- | --- | --- | --- |
| `packages/protocol` | `packages/protocol` **（不改名）** | `protocol` | `@dsh-mobile/protocol` | `true` | `type:shared` | `verify` + `engines.dsh` |
| `packages/remote-engine` | `packages/remote-engine` | `remote-engine` | `dsh-remote-engine` | 否（可发布） | `type:shared` | `verify` + `engines.dsh` |
| `packages/test-fixtures` | `packages/test-fixtures` | `test-fixtures` | `@dsh-mobile/test-fixtures` | `true` | `type:shared` | `verify` + `engines.dsh` |
| `packages/devtools` | `packages/devtools` | `devtools` | `@dsh-mobile/devtools` | `true` | `type:shared` | `verify` + `engines.dsh` |
| `dsh-mobile-credentials/`（宿主子目录） | **不动，继续内嵌** | 无（不是 Nx 项目） | `dsh-mobile-credentials` | `true` | 无 | 无 |

**依据**：

1. **目录名不改**：改名会牵动 30+ 处跨包相对路径（`scripts/*.mjs` 10 处 `path.join(root,'packages','protocol'|'remote-engine',…)`；`apps/mobile/__tests__/*` 20+ 处 `require('../../../packages/test-fixtures/…')`；`apps/mobile/package.json` 的 `"mock-host"`），全部保留原名 ⇒ 一处都不用动。Nx 项目名 `protocol`/`devtools`/`test-fixtures`/`remote-engine` 在 15 个项目里不重名。想改名单开一个后续提交。
2. **`type:shared` 是必须的**，否则 `depConstraints` 让宿主（`type:plugin`）依赖不到它们。
3. **运行时依赖不需要 registry 版本，也不需要用 `workspace:` —— 宿主在运行时根本不 import 这几个包。** 实测：
   ```
   $ grep -rn "dsh-mobile/devtools|@dsh-mobile/protocol|repo-root|version-bump" lib/ --include=*.js --include=*.cjs
   lib/shared/e2ee.js:61 / :319   （只有注释，没有 import/require）
   $ grep -rl "@dsh-mobile/protocol" test/ | wc -l   →  0
   ```
   协议不是被 `require` 的依赖，而是**生成关系**：`sync-protocol-e2ee.mjs` 把 `packages/protocol/src/{runtime,bytes,e2ee}.js` 拼成自包含 CJS 写进 `lib/shared/e2ee.js` 与 `packages/remote-engine/shared/e2ee.cjs`。⇒ **`files` 内联与编译进 `lib/` 都是现状**，运行时 `workspace:` 一次都不会出现，`check-workspace-protocol.mjs` 原样通过。实测 4 个共享包的 `package.json` 里**没有一个 `workspace:`**（`@noble/*` 是 registry 版本）。
4. **`apps/mobile` 的 `"@dsh-mobile/protocol": "workspace:*"` 保留**。它在 `check-workspace-protocol.mjs` 的射程外——该脚本 `fs.readdirSync(PACKAGES)` 只扫 `packages/*` 一层、非递归、只查 `dependencies`/`peerDependencies`/`optionalDependencies` 三个字段。`apps/*` 不发布、`workspace:*` 由 Metro/pnpm 在开发期解析。
5. **4 个共享包必须补 `engines.dsh`**（否则 `check-dsh-compat.mjs` 红；实测今天 4 个包的 `engines` 只有 `node: >=18` / `>=20.19`，`engines.node` 已能过 24.22.3/26.13.1，**只缺 `engines.dsh`**）。补成 `^0.2.2-rc.1 || ^0.3.0-rc.1`（实测接受 rc.3/rc.4、拒绝 0.4.0）。语义略勉强，但这是守卫唯一口径；另一条路是改 `check-dsh-compat.mjs` 的判据（改门禁行为，要人批，本轮不做）。
6. **4 个共享包还要补 `verify` 脚本**（评审 S5）。实测今天：
   ```
   protocol       scripts=["test","typecheck"]
   remote-engine  scripts=["test"]
   test-fixtures  scripts=["mock-host"]
   devtools       scripts=["test"]
   ```
   `nx run-many -t verify` 对没有该 target 的项目**静默跳过**，所以「12 个包全成功」既跑不出来也证明不了什么。补法（阶段 5.1）：`verify` = 各自的 `test`（+ `typecheck`，protocol 有）。`test-fixtures` 没有 test 脚本 → `verify` = `node --check mock-host.cjs`（不发明新测试）。
7. **`dsh-mobile-credentials` 继续内嵌。** 依据：`npm pack` 实测它进包 2 文件；宿主按相对路径加载；独立成包后宿主对它的运行时引用要么 `workspace:`（守卫拒绝）、要么 `bundledDependencies`/prepack 拷贝，都比现状复杂。对 `npm pack` 与 market 安装**零影响**。**盲区兜底**（评审 §4 第 12 条）：在宿主 `pack-check` 里加一条断言，检查它的 `package.json` 形状（`name`/`files`/`engines`），否则内嵌包清单坏了没人守。

**被否方案**：改名共享包（30+ 处路径）；标 `type:plugin`（共享包互相依赖会违反 `type:plugin` 只能依赖 `type:shared`）；发布 `@dsh-mobile/protocol`（`private: true`，只有 3 个消费者，多一条版本线）。

### 3.4 决策 4：`apps/*` 怎么和 Nx 共存

**结论**：

| 项目 | 进 Nx 的 target | 明确**不**进 Nx |
| --- | --- | --- |
| `apps/mobile`（`dsh-mobile-app`） | `typecheck`（`tsc --noEmit`）、`test`（jest）、`lint`（eslint）、`parity`（`node scripts/check-parity.cjs`）、`verify`（前四者串行） | Gradle（`./gradlew assembleDebug/assembleRelease`）、xcodebuild、`react-native start` |
| `apps/panel`（`dsh-mobile-panel`） | `typecheck`（`tsc -b`） | **`build`**：产物写进别的包，由宿主项目独占（见下） |
| `packages/dsh-mobile-plugin` | `verify`（宿主 `node --test` + 契约/质量脚本）、`build:panel`（cwd=`apps/panel`，产物落本包 `lib/panel`）、`pack-check` | Go 构建（`tailcat-host/`，CI 单独一步） |

**`apps/panel` 的 `outDir` 跨包写进 `packages/dsh-mobile-plugin/lib/panel` 怎么处理**：

- **由宿主项目独占这条产物路径**：`build:panel` 定义在 `packages/dsh-mobile-plugin/project.json` 上，`options: { command: "pnpm --filter dsh-mobile-plugin-panel build", cwd: "{workspaceRoot}/apps/panel" }`，`outputs: ["{projectRoot}/lib/panel"]`。`apps/panel` 自己**不声明 build target**，只声明 `typecheck`。
- Nx 里**只有一个项目**声称拥有 `packages/dsh-mobile-plugin/lib/panel`，不存在两个项目抢同一份 `outputs` 的缓存覆盖问题。
- 边界 lint：`tools/eslint.boundaries.config.mjs` 的 `files: ['packages/**/*.{js,mjs,cjs,jsx,ts,tsx}']` + `ignores` 里有 `'**/lib/**'` ⇒ `lib/panel` 不进边界检查；面板源码在 `apps/` 下，不在 `files` glob 内。
- 缓存污染的真实风险在 **`namedInputs`**：`nx.json` 的 `default` = `["{projectRoot}/**/*","sharedGlobals"]`，`{projectRoot}` 现在包含 `lib/panel`（提交物）。`build:panel` 重写它 ⇒ 下次 `verify` 的输入变了 ⇒ 缓存反复失效。修法：在宿主 `project.json` 里覆盖 `namedInputs`，把 `lib/panel/**` 从 `default` 去掉，并给 `build:panel` 写 `inputs: ["{workspaceRoot}/apps/panel/**"]`。
- 面板产物一致性门禁（现 `quality.yml:206-208`）保留，落成宿主的 `panel-artifact` 检查：`pnpm --filter dsh-mobile-plugin-panel build && git diff --exit-code -- packages/dsh-mobile-plugin/lib/panel/index.html`。

```jsonc
// packages/dsh-mobile-plugin/project.json
{
  "name": "dsh-mobile-plugin",
  "tags": ["type:plugin", "stack:javascript", "stack:react-native"],
  "namedInputs": {
    "default": ["{projectRoot}/**/*", "!{projectRoot}/lib/panel/**"],
    "panel": ["{workspaceRoot}/apps/panel/**"]
  },
  "targets": {
    "build:panel": {
      "executor": "nx:run-commands",
      "options": { "command": "pnpm --filter dsh-mobile-plugin-panel build", "cwd": "{workspaceRoot}/apps/panel" },
      "inputs": ["panel", "sharedGlobals"],
      "outputs": ["{projectRoot}/lib/panel"],
      "cache": true
    },
    "pack-check": { "executor": "nx:run-commands", "options": { "command": "npm pack --dry-run", "cwd": "{projectRoot}" }, "dependsOn": ["verify"], "cache": false }
  }
}
```
（`namedInputs` 是合法的 project 级字段，评审已用 `project-schema.json` 核实。）

**跨包读的 target 必须显式声明 inputs，否则 `nx affected` 给假绿**：宿主的 `verify` 会读 `packages/protocol/**`（`check-vectors`、`sync-route-table`）与 `apps/mobile/src/api/client.ts`（`check-api-contract`）。`targetDefaults.verify.inputs` 是 `["default","^default"]`，**不含**这些外部路径。修法：给宿主 `verify` 写显式 `inputs`（阶段 5.3）：
```jsonc
"verify": { "inputs": ["default", "^{projectRoot}", { "externalDependencies": [] },
  "{workspaceRoot}/packages/protocol/**", "{workspaceRoot}/apps/mobile/src/**/*.ts" ] }
```

**`type:app` 的处置（评审 S7 要求二选一）—— 选 ②「只加 tags，不动 `tools/`」，不声明 `type:app` 约束。**

依据（实测）：
```
$ grep -n "command" tools/project.json
10:        "command": "node tools/check-workspace-protocol.mjs && eslint packages",   ← 位置参数，只 lint packages
$ grep -n "files:" tools/eslint.boundaries.config.mjs
  files: ['packages/**/*.{js,mjs,cjs,jsx,ts,tsx}'],
$ node -e "…nx.json namedInputs.workspaceBoundaries…"
  → 只有 packages/*，没有 apps/**
```
即：即便扩了 glob，`pnpm run lint:boundaries` 仍然只 `eslint packages`，`apps/**` 一次都不会被 lint；那时约束依然是死的，等于「声明了但连声明都没人读」。所以：
- `apps/mobile`、`apps/panel` 的 `project.json` **只写 `tags: ["stack:react-native"]` / `["stack:vite"]`**（不写 `type:*`），`tools/eslint.boundaries.config.mjs` **一行不改**。
- 现有 `depConstraints` 仍然天然挡住「插件 → App」（插件只能依赖 `type:shared`，apps 无 `type:shared` tag）。
- 上一版 §3.4/Y2/Y7 的「声明了未生效」**删除**。
- 想要真正约束 App 的依赖方向，是后续独立一轮的事（要同时改 `tools/project.json` 的命令与 glob，并承担把 RN lint 拉进边界检查的代价）——记入 §10。

**另**：`nx.json` 的 `namedInputs.workspaceBoundaries` 不含 `apps/**`，而它被 `workspace-tools:boundaries` 与 `dsh-compat` 当 `inputs` 用（`tools/project.json:19,24`）。加 `apps/*` 后改 `apps/**` 不会让这两条门禁的缓存失效。**处置**：不动它（两条门禁根本不读 apps/，输入不含 apps 是**正确**的）；在 §10 记一笔，防止后人误以为漏了。

**被否方案**：`apps/panel` 自己声明 build + `outputs: ["{workspaceRoot}/packages/dsh-mobile-plugin/lib/panel"]`（让 A 项目写 B 项目产物，`nx affected` 因果链绕一圈）；Gradle 进 Nx（另一套 project 图，移动仓库文档已判「Nx 不采用：复杂度在 Android/Gradle」）；面板产物改成构建期生成（要改发版链路，红线）。

### 3.5 决策 5：`tailcat-host`（Go）放哪、怎么构建

**结论**：`tailcat-host/` 放**新仓库根**（与 `apps/`、`packages/`、`tools/` 平级），不进 `packages/`；不是 Nx 项目；CI 独立 step；**不与发布链路挂钩**。

**依据**：见 §2.1 的三处实测；另：`files` 里的 `native/**` 在今天的 `npm pack` 里贡献 **0 个文件**（`native/` 目录不存在），平台助手来自 `optionalDependencies` 的 `dsh-mobile-shell-*` / `dsh-mobile-tailcat-*`，所以 Go 模块产物**不是发布物的前置条件**；CI 已有口径（移动仓库 `nightly.yml:172-189`：`actions/setup-go` + `go-version-file: tailcat-host/go.mod` + `govulncheck`），留在仓库根后 `go-version-file` 的相对路径不变；`go.mod` module 是 `dshmobile.local/tailcat-host`（本地域）。

**构建方式（阶段 6）**：
```yaml
- uses: actions/setup-go@<sha>
  with: { go-version-file: tailcat-host/go.mod, cache-dependency-path: tailcat-host/go.sum }
- run: go vet ./... && go test ./...
  working-directory: tailcat-host
```
产物 `build/tailcat-runtime/<platform>/dsh-tailcat-host`（`/build/` 在 `.gitignore`，随 §3.8 合入根）。

**被否方案**：`packages/tailcat-host`（两个守卫都会因无 `package.json` 静默跳过，但会让「`packages/` 下每个目录都是一个包」出现例外；它的唯一优势是让 `tunnel-helper.cjs` 的 `path.join(root,'tailcat-host')` 成立——若后续决定修那段回退，就该同时挪过去）；挂在宿主包下面（`tunnel-helper` 与 `reload-dev` 两条路径同时失效，改动面最大）。

### 3.6 决策 6：发版与 CI 拓扑（含第 9 条 workflow）

**核心结论：`release.yml` 的 `on.push.tags: ['*-v*']` 是贪婪命名空间。** 实测（评审独立复跑，我复核）：
```
$ node tools/release-meta.mjs app-v0.5.178          → packages/app 不存在
$ node tools/release-meta.mjs protocol-v0.1.0       → packages/protocol 不存在
$ node tools/release-meta.mjs remote-engine-v0.1.0  → 同
$ node tools/release-meta.mjs mobile-app-v0.5.178   → 同
$ node tools/release-meta.mjs v0.5.197              → 不是 <package-dir>-v<version> 形式
$ node tools/release-meta.mjs dsh-plugin-updater-v0.1.2 → 正常
```

| 移动侧标签 | 会被根 `release.yml` 抓？ | 结果 |
| --- | --- | --- |
| `v0.5.197` | 不会（无 `-v`） | 迁移后作废（改推 `dsh-mobile-plugin-v*`） |
| `app-v0.5.178` | **会** | `packages/app` 不存在 ⇒ release job 红 |
| `protocol-v0.1.0` | **会** | `packages/protocol` 存在但无 `dsh.bundle.patch` ⇒ 红 |
| `remote-engine-v0.1.0` | **会** | 同上 ⇒ 红 |

**映射结论**：

| 发布物 | 标签 | 由谁发 | 处置 |
| --- | --- | --- | --- |
| 宿主插件（npm + GitHub Release） | `dsh-mobile-plugin-v<version>` | 根 `release.yml`（现成） | ✅ 零改动即可用（§3.11 已实测 scoped 名下的输出） |
| App APK | `mobile-app-v<version>` | 新 `release-app.yml`（搬入，tag 过滤改名） | ⚠️ 仍撞 `*-v*`，需在根 `release.yml` 的 **job** 上加守卫（红线 R2） |
| `@dsh-mobile/protocol` / `dsh-remote-engine` | 无 | 不发 | 删 `release-packages.yml` 与其两条标签线（红线 R2） |

守卫写法（job 级，最小改动）：
```yaml
jobs:
  release:
    if: ${{ !startsWith(github.ref_name, 'mobile-app-') }}
```
**已知代价（评审要求写成可断言的形式）**：每次 APK 发版都会在 Actions 里多一条 `0 job / skipped` 的 release run。处置：a) PR 描述里写明这条噪音；b) 阶段 6 验收加一条「推 `mobile-app-v*` 后，`release` workflow 的结论是 **skipped** 而不是 failed」；c) 注释里写清 `mobile-app-` 前缀与 `<目录>-v*` 命名空间的冲突——将来若有目录名以 `mobile-app-` 开头会被守卫误伤。

**9 条移动侧 workflow 逐条处置（补上上一版漏掉的 `extension-registry-scan.yml`）**：

| # | 移动侧 workflow | 处置 | 依据（实测） |
| --- | --- | --- | --- |
| 1 | `ci.yml`（1KB，只在 `extension-registry/**` 改动时跑） | **并进根 `verify.yml`** 的一个 step：`node --test packages/dsh-mobile-plugin/extension-registry/scripts/test-registry.mjs` + `node packages/dsh-mobile-plugin/extension-registry/scripts/build.mjs --check` | 纯 Node 无依赖 |
| 2 | `extension-registry-scan.yml`（cron `17 3 * * *`，`node extension-registry/scripts/scan.mjs --json > scan-result.json`，cwd = 仓库根，写仓库根 `scan-result.json`） | **搬进根 `.github/workflows/extension-registry-scan.yml`**：路径前缀改 `packages/dsh-mobile-plugin/extension-registry/`，**`scan-result.json` 改写到 `$RUNNER_TEMP/scan-result.json`**（它今天写仓库根、没被 gitignore，是个会污染工作树的坑） | 它是唯一每日做「投稿条目失效扫描」的东西；不搬 = 失去每日失效扫描 |
| 3 | `extension-registry-label.yml`（`on.workflow_run.workflows: ['CI']`） | **搬进根，且 `workflows: ['verify']`**（按**工作流 name** 匹配，不是按文件；根 `verify.yml` 的 `name: verify`）。**若保留 `['CI']` 则永不触发** | 见下 |
| 4 | `quality.yml`（15KB，8 job） | **拆解并入根 `verify.yml`**：`plugin-tests`/`contracts` → 宿主 `verify` 与 `nx run-many`；`panel-build` → 宿主 `panel-artifact`；`app-quality`/`remote-engine`/`package-tests` → 各自 Nx `verify`；140 行的 `changes` 范围计算**丢弃**，改用 `nx affected` | 与 `nx affected` 重复 |
| 5 | `nightly.yml`（8.6KB） | **先不搬**（后续项） | 它通过 `workflow_call` 复用了 `quality.yml`，搬家后调用图会断；Go `govulncheck` 的 `go-version-file: tailcat-host/go.mod` 在阶段 6 先并入 `verify.yml` 的独立 step |
| 6 | `release-app.yml`（12KB） | **搬进根 `.github/workflows/release-app.yml`**，tag 过滤改 `mobile-app-v*`，**`pnpm/action-setup` 的 `version: 11.22.0` 改 `12.16.1`**（实测第 102 行），secrets 名称不变 | 独立产物线（APK），与根 `release.yml` 的「npm pack + Release」语义不同 |
| 7 | `release-packages.yml`（7.8KB） | **删除**（不搬） | 两个目标包都不发 npm；`protocol` 是 `private: true`；`remote-engine` 仓内无消费者 |
| 8 | `publish.yml`（9KB，OIDC） | **删除**（不搬）；改走根 `release.yml` 的 NPM_TOKEN + `--provenance` | §3.11/§7.5 |
| 9 | `model-meta-sync.yml`（3KB，每日抓 models.dev + LiteLLM，提交回仓库 + 传国内固定地址） | **搬进根 `.github/workflows/model-meta-sync.yml`**，路径前缀改 `packages/dsh-mobile-plugin/`，**需要 2 个新 secret**（§7.5）。**并加一条改动**：`git add` 限定在 `packages/dsh-mobile-plugin/` 下（否则每日自动提交会移动 `nx affected` 的基线） | 数据同步不是构建门禁；但每日自动提交在 monorepo 里会漂移 `defaultBase: main` |

**`extension-registry-label.yml` 的 `workflow_run` 名字绑定（D5 实测）**：
```
$ sed -n '20,26p' .github/workflows/extension-registry-label.yml
on:
  workflow_run:
    workflows: ['CI']        ← 按工作流 name 绑定，不是按文件
    types: [completed]
```
`workflow_run` 按 `name:` 匹配。根 `verify.yml` 的 `name: verify`，把 `ci.yml` 内容并进 `verify.yml` 后，`workflows: ['CI']` 指向一个不存在的工作流名 —— GitHub 不报错，**只是永不触发**。
**处置**：阶段 6.4 写成「`workflows: ['verify']`」，并给一条**可验证的验收**：开一个只改 `packages/dsh-mobile-plugin/extension-registry/**` 的 PR，确认打标 workflow 真的跑了（`gh run list --workflow=extension-registry-label.yml` 有记录且 conclusion=success）。
另外 `scripts/label-registry-pr.mjs` 对 `workflow_run` 上下文的假设要重新对齐（`verify.yml` 是 push+PR 都跑，需要在 label 脚本里按 `event == 'pull_request'` 过滤——今天 label.yml 的 job `if:` 已有这层过滤，保留即可）。

**`dsh-plugin-updater` 要不要纳入 `dsh-mobile-plugin`**：**要，排在阶段 7（一次真实发版之后）。**

依据（实测 `lib/config.js` 与 `lib/releases.js`）：
- `DEFAULT_MANAGED` 是 6 条 `{dir,name,pack}`；`latestFromRelease()` 依次判 `` `${dir}-v<version>` `` → 精确 `` `${pack}-${version}.tgz` `` → 回退 `` `${pack}.tgz` `` → 别名 `` `${dir}-latest` `` 再用 `` `${pack}-` `` 前缀解析版本。
- 根 `release.yml` 的输出与这套期待**完全对齐**：`release-meta.mjs` 输出 `dir`（目录名）与 `pack`（= `pkg.name.split('/').pop()`）；资产准备步骤 `cp "$BUILT" "$OUT/${PACK}-${VERSION}.tgz"` + `cp "$TARGET" "$OUT/${PACK}.tgz"`；稳定别名 Release 标签 `"${DIR}-latest"`。
- **scoped 包名下 `pack` 怎么取（实测）**：
  ```
  $ node tools/release-meta.mjs dsh-mobile-plugin-v0.5.208   # /tmp 里放了 name=@xirizhi/dsh-mobile-plugin
  dir=dsh-mobile-plugin
  version=0.5.208
  name=@xirizhi/dsh-mobile-plugin
  pack=dsh-mobile-plugin
  tag=dsh-mobile-plugin-v0.5.208
  ```
  ⇒ `pack` 自动去掉 scope；资产名 `dsh-mobile-plugin-0.5.208.tgz` + `dsh-mobile-plugin.tgz`；别名 Release `dsh-mobile-plugin-latest`。所以 `DEFAULT_MANAGED` 的新条目是
  ```js
  Object.freeze({ dir: 'dsh-mobile-plugin', name: '@xirizhi/dsh-mobile-plugin', pack: 'dsh-mobile-plugin' })
  ```
  已有先例：`dsh-leftpanel` 就是 `{ dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' }`（`node tools/release-meta.mjs dsh-leftpanel-v0.1.5` 实测一致）。
- **纳入时要同步的地方（评审 S15）**：`lib/config.js:9-12` 的注释「only touches the other six rows」改成「seven」；`lib/config.js:13-32` 的 `DEFAULT_MANAGED` 6 → 7 条；`test/` 里若有按 6 条断言的用例一起改（执行时 `pnpm nx run dsh-plugin-updater:verify` 会指出）。
- **纳入前要核的三件事**：a) pack 371 文件含 `host.js`/`lib/panel/index.html`/`dsh-mobile-credentials/lib/credentials.js`（已实测 ✅）；b) 宿主有 12 个 `optionalDependencies`（`dsh-mobile-shell-*`/`dsh-mobile-tailcat-*`）与 4 个 `peerDependencies`（`@deepseek-ai/*`）——updater 走 `pluginManager.installBundle` 装 tarball，peer 由宿主解析，但 optionalDependencies 会从 npm 拉平台包 ⇒ 目标 profile 需能访问 npm；c) updater 按 `<pack>-` 前缀解析版本，`dsh-mobile-plugin` 不会与 `dsh-mobile-plugin-panel`（不在 `DEFAULT_MANAGED`）混淆。

**被否方案**：让 updater 管 App APK（`installBundle` 不认 apk）；保留 `publish.yml` 的 OIDC 路线（见 §3.11）。

### 3.7 决策 7：Git 历史 —— subtree 还是快照

**结论：快照拷贝（snapshot），不做 `git subtree add`；旧仓库保留为历史归档，不建 `upstream` 同步通道。**

**实测部分**：
- 移动仓库有 460 staged + 513 unstaged + 134 untracked 的未提交量（§1.2），**「历史」本身还没被写下**；subtree 的前提是先有一次干净提交。
- 本次迁移要把一个仓库的**多个顶层目录分发到多个不同前缀**：`apps/` → `apps/`；`packages/{protocol,remote-engine,test-fixtures,devtools}` → 同名；`tailcat-host/` → `tailcat-host/`；其余全部 → `packages/dsh-mobile-plugin/`。

**推理部分（未经命令验证，属 Git 语义推理）**：
- `git subtree add --prefix=X` 只能把一棵树整体放进一个前缀，做不到按文件分发历史；
- `git merge --allow-unrelated-histories` 再 `git mv` 只能保住仓库级历史，`git log --follow` 在每个文件上仍会断（整棵树移动被记为「删除 + 新增」）；
- `git subtree split --prefix=<subdir>` 只对**已经存在的子目录**有历史意义，而移动仓库的 `apps/`、`packages/*` 是同一根下的平级目录，拆不开。

**代价对比**：

| 方案 | 命令 | 代价 | 买到什么 |
| --- | --- | --- | --- |
| **A 快照（采用）** | `rsync` + 手工 `git add` + 一次 commit | 新仓库里没有移动仓库历史；靠 `docs/` 里一行「源自 `<sha>`」追溯 | 最少不可逆操作；布局自由；旧仓库完整保留（`dsh-plugins/AGENTS.md` 规则 6） |
| B merge unrelated | `git remote add mobile … && git merge --allow-unrelated-histories -s ours mobile/main` | 一次 1433 文件合并提交；之后 3000+ 次 `git mv`；两套 `.github/`、两个 `AGENTS.md` 共存 | 仓库级历史 |
| C 多次 subtree | `git subtree add --prefix=packages/dsh-mobile-plugin <repo> main` | 只能保住宿主那一坨 | 宿主包的文件级历史（可选加分项） |

**判决：A。** 这次要买的是「一个仓库、一份锁、一条发版线」，不是「能 `blame` 到 2026-11」。历史在旧仓库里、旧仓库不删。

**若选 C，后续 `git subtree pull` 的注意点**：`upstream`（WNLUO）的改动只会覆盖宿主那一坨，`apps/`、`packages/protocol` 等永远收不到；`--squash` 后 `git subtree push` 不可用；旧仓库的 `.github/`、`pnpm-lock.yaml`、`package.json` 会一起进前缀，每次 pull 都要手工 revert。

### 3.8 决策 8：迁移不搬的东西

| 不搬 | 实测 | 依据 |
| --- | --- | --- |
| `P2` | 228K，无扩展名，untracked | **判定：垃圾文件**（§8.2）。**用户拍板：不迁移、不删除**——源仓库磁盘上原样留着，新仓库里不出现，不 `rm` |
| `reverse/` | 984M | `.gitignore` 已排除，`rg` 无引用 |
| `.pnpm-store/` | 8K | 空壳 |
| `node_modules/`（两仓） | — | — |
| `build/` | 24M | Go/Gradle 中间产物，`.gitignore` 已排除 |
| `apps/mobile/android` 构建产物 | 3.2G（`app/build` 2.1G、`app/.cxx` 1.1G、`.gradle` 34M）+ 71M/27M APK | `apps/mobile/.gitignore` 已挡；rsync 必须显式排除（S9） |
| `.nx/`、`.open-design/` | — | Nx 本地缓存 / OpenDesign 产物，monorepo `.gitignore` 已有 |
| 真实 keystore | — | 只保留模板 `apps/mobile/android/app/debug.keystore`；release 走 `keystore.properties`（已 gitignore）或 `DSH_RELEASE_*` |
| `.changeset/` | 3 文件 | **不迁移**，理由见下 |
| `.npmrc` | 3 行 | **不迁移**：只有 `node-linker=hoisted`，pnpm 12 不读（§3.2），且 `npm pack` 会告警 |
| `.nvmrc` | 3 字节 | 搬（与 monorepo 内联的 Node 24 一致，无害） |
| `skills/`（根） | tracked 5 / disk 0（staged 删除） | 不搬；内容已在 `config/agent-presets/standard/skills/` |
| `EN-README.md`/`README.ru.md`/`PRIVACY.md`/`SECURITY.md`/`SUPPORT.md`/`CONTRIBUTING.md`/`screenshots.json` | — | **搬进 `packages/dsh-mobile-plugin/`**（`check-docs.mjs` 会校验它们的相对链接） |
| `apps/mobile/docs/screenshots/` | 25M | **搬**（移动仓库 `AGENTS.md`：「保留」） |

**`.gitignore` 合并（评审 S8）**：源仓库根 `.gitignore` 有 12 条（`/native/`、`/.dsh/`、`node_modules/`、`dist/`、`*.tgz`、`/build/`、`*.tsbuildinfo`、`.build/`、`/reverse/`、`*.apk`、`*.aab`、`.DS_Store`），monorepo 根只有 `node_modules/`、`*.log`、`.DS_Store`、`Thumbs.db`、`.market/`、`.verify/`、`.research/`、`.tmp/`、`.open-design/`、`*.artifact.json`、`.od-frames/`、`.od-skills/`、`preview.html`、`.nx/`。**宿主包根没有 `.gitignore`**（源仓库的 `.gitignore` 在根上，rsync 时被 `--exclude .gitignore` 排掉了），`/native/` 这条没人接——本机编过原生助手后再 `git add -A` 会把二进制带进库。**处置**：阶段 4 加一步「把源仓库根 `.gitignore` 里 monorepo 根没有的 6 条合进根 `.gitignore`」：

```
/native/        （宿主包根目录，合并后需写成 /packages/dsh-mobile-plugin/native/）
/build/         （→ /build/，tailcat-host 产物在仓库根 build/）
*.tgz
*.tsbuildinfo
.build/
/.dsh/
```
（`/reverse/` 不合并——新仓库不搬 reverse；`*.apk`/`*.aab` 已在 `apps/mobile/.gitignore` 里；`node_modules/`/`dist/`/`.DS_Store` 根已有。）
**例外**：`apps/mobile/.gitignore` 随 rsync 一起进来（覆盖 `build/ .gradle .cxx/ *.apk *.aab keystore.properties`），这是「不搬 `.gitignore`」策略的唯一例外。

**`.changeset/` 与现有发版规则是否冲突 —— 结论：冲突，本轮不引入。**

依据（实测 `.changeset/config.json`）：`ignore` 列表把除 `@dsh-mobile/protocol`、`dsh-remote-engine` 之外的全部包排除；这两个包本轮**都不发 npm**（§3.6 第 7 条）⇒ Changesets 的产出全是空转。它打的标签形状 `<name>@<version>` **不匹配** `*-v*` ⇒ 不会误触根 `release.yml`，但也**不会**走任何发版线；同时它改包版本号，与「版本以 `package.json` 为准 + `<目录>-v<版本>` 标签」形成**第二个版本真源**。移动仓库 `AGENTS.md` 自己写着「共享包版本走 Changesets，插件与 App 版本仍只用 `scripts/bump-version.mjs` 写回」——已承认存在两个版本写手。
要引入也只有一种不破标签线的做法：`ignore` 保留全部 12 个包、只生成 `CHANGELOG.md`，`version`/`publish` 都禁用——收益极低。**本轮不引入。**

### 3.9 决策：`engines.dsh` 必须收紧（阶段 3 的硬门禁）

**结论**：宿主 `engines.dsh` 从 `>=0.2.0-0 || ^0.3.0-0` 改成 `^0.2.2-rc.1 || ^0.3.0-rc.1`；`engines.node` 从 `>=24` 改成 `^24.22.3 || >=26.13.1`。

**依据（用仓库自带的 semver 实测）**：
```
$ node -e "…semver.satisfies(…,{includePrerelease:true})…"
ranges '>=0.2.0-0 || ^0.3.0-0'        0.3.0-rc.3 true · 0.3.0-rc.4 true · 0.4.0 true   ← 第三个就是失败点
ranges '^0.2.2-rc.1 || ^0.3.0-rc.1'   0.3.0-rc.3 true · 0.3.0-rc.4 true · 0.4.0 false
engines.node '>=24' vs 24.22.3 / 26.13.1 → true / true   （这一条今天就能过）
```
`tools/check-dsh-compat.mjs` 的判据：`if (semver.satisfies('0.4.0', dshRange, …)) errors.push('… unbounded into 0.4.0; pin a tested upper bound')` ⇒ 今天把移动包放进 `packages/`，`nx run workspace-tools:dsh-compat` **立刻红**。

**这是一次改变「谁能安装这个插件」的清单变更**，写进 PR 描述；不是公开 API/协议变更，不需改代码。

### 3.10 决策：跨包路径与「包根 = 仓库根」假设清单（第 2 版重写）

> 评审 D1 判定上一版清单不全（3 行 + 7 脚本 → 实际 4 行 + 12 脚本，且还有一类 docs 链接没列）。本节是重写后的全表；每条都有 §6.2 的实测记录。

**先回答「两种拼法哪种成立」**（在 `/tmp/mg` 合并布局副本里实测，宿主包在 `packages/dsh-mobile-plugin/`，兄弟包在 `packages/`）：

```
$ cd /tmp/mg/packages/dsh-mobile-plugin && node -e "
    const fs=require('fs'),path=require('path');
    const P=process.cwd();                       // = 包根（脚本的 path.resolve(dirname,'..')）
    console.log('包根/packages/protocol      ', fs.existsSync(path.join(P,'packages','protocol')));
    console.log('包根/../protocol            ', fs.existsSync(path.join(P,'..','protocol')));
    console.log('repoPaths().root + /packages/protocol', fs.existsSync(path.join(repoRoot,'packages','protocol')));"
包根/packages/protocol       false
包根/../protocol             true
repoPaths().root/packages/protocol  true
```

**结论**：搬家后，**从宿主包内的脚本出发，兄弟包只有两种成立写法**：`path.join(pluginRoot, '..', '<pkg>')` 或 `path.join(repoPaths().root, 'packages', '<pkg>')`；**`path.join(pluginRoot, 'packages', '<pkg>')` 永远不成立**。同理 `path.join(pluginRoot,'apps','<app>')` 不成立，必须 `repoPaths().appRoot` / `repoPaths().panelRoot`。

#### A 组 · 模块相对路径（4 行，其中 2 个文件要换根发现方式）

| 文件:行 | 今天 | 搬家后需要 |
| --- | --- | --- |
| `scripts/lib/repo-root.mjs:5` | `from '../../packages/devtools/src/repo-root.mjs'` | **`'../../../devtools/src/repo-root.mjs'`**（不是 `../../../packages/...`：退三级已经站在 `packages/` 里，再拼一段就是 `packages/packages/`，实测 `ERR_MODULE_NOT_FOUND`） |
| `scripts/lib/version-bump.mjs:6` | `from '../../packages/devtools/src/version-bump.mjs'` | 同上：**`'../../../devtools/src/version-bump.mjs'`** |
| `scripts/gen-e2ee-vectors.cjs:19` | `require('../packages/protocol/src/e2ee.js')` | **换根发现**（见 A′） |
| `scripts/gen-e2ee-vectors.cjs:91` | `path.join(__dirname,'..','packages','protocol','vectors','e2ee-vectors.json')` | **换根发现**（见 A′） |

**A′（`gen-e2ee-vectors.cjs` 的特殊处置，实测得出）**：它被 `check-vectors.mjs` **拷进临时目录**再运行（`tmp/scripts/gen-e2ee-vectors.cjs`，`tmp/packages/protocol/src` 是临时搭的），所以 `__dirname/..` 在两种调用下含义不同：在仓库里 = 包根（错），在 tmp 里 = 合成根（对）。**不能简单改成 `../../`**（会破坏 tmp 那条路）。修法（在副本里实测通过）：

```js
function findVectorsRoot(start) {
  let dir = start;
  for (;;) {
    if (fs.existsSync(path.join(dir, 'packages', 'protocol', 'src', 'e2ee.js'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return path.resolve(start, '..');
    dir = up;
  }
}
const REPO_ROOT = process.env.DSH_REPO_ROOT || findVectorsRoot(__dirname);
```
实测：仓库内 standalone 运行 → `wrote /tmp/mg/packages/protocol/vectors/e2ee-vectors.json`，且字节与提交的 2465 字节一致；`check-vectors.mjs` 的 tmp 路径仍然绿。

#### B 组 · 12 个脚本把「包根」与「仓库根」混用（分两组，方向相反）

**B-1（7 个）：用 `repoPaths().root`（= 仓库根）去拼包内路径**（`lib/`、`docs/`、`package.json`）——搬家后 `pluginRoot` 解析错会让这些全部指空。

| 文件 | 拼了什么 | 搬家后 | 修法 |
| --- | --- | --- | --- |
| `scripts/sync-protocol-e2ee.mjs:27` | `root/lib/shared/e2ee.js` | 指空（实测红） | 改用 `PATHS.pluginRoot` |
| `scripts/sync-route-policy.mjs:47,59` | `root/lib/shared/route-{order,channels}.cjs` | 指空 | 改用 `pluginRoot` |
| `scripts/preflight-release.mjs:56-60` | `PLUGIN = PATHS.pluginRoot` | 解析错（回退到仓库根） | 修 `pluginRoot` 候选（C 组） |
| `scripts/preflight-standalone.mjs:142` | `lib/panel/index.html` | 指空 | 改用 `pluginRoot` |
| `scripts/sync-author-docs.mjs:27-29` | `PLUGIN = PATHS.pluginRoot`、`DEST_DOCS = PLUGIN/docs` | 解析错 | C 组 |
| `scripts/bump-version.mjs`（经 devtools） | `PLUGIN_DIR`、`APP_GRADLE_FILE`、`APP_IOS_PBXPROJ_FILE` | 版本坐标写错位置 | C 组 + 阶段 1 |
| `scripts/plugin-release-notes.mjs` | 经 `repoPaths()` | 同 | C 组 |

**B-2（5 个，上一版漏项）：用模块相对的 `ROOT`（= 包根）去拼仓库路径**（`packages/`、`apps/`）。

| 文件:行 | 今天 | 搬家后 | 修法 |
| --- | --- | --- | --- |
| `scripts/check-vectors.mjs:17,19,21` | `ROOT = resolve(dirname,'..')`；`PROTOCOL_SRC = ROOT/packages/protocol/src`；`VECTORS = ROOT/packages/protocol/vectors/...` | **红**（实测：`✘ 向量校验失败：缺少协议 E2EE 真源：packages/protocol/src/{runtime,bytes,e2ee}.js`） | `PLUGIN` 用于 `GENERATOR`（`scripts/gen-e2ee-vectors.cjs`），`ROOT = repoPaths().root` 用于协议路径与 `node_modules` |
| `scripts/sync-route-table.mjs:21-23` | `HOST_TABLE = ROOT/lib/routes/mobile-api.js`（包内）；`TARGET = ROOT/packages/protocol/src/routes.js`（仓库） | **红**（实测：`✘ 缺少协议路由表：packages/protocol/src/routes.js`） | `HOST_TABLE` 用 `PLUGIN`，`TARGET` 用 `ROOT` |
| `scripts/check-api-contract.mjs:26-28` | `HOST_TABLE`/`DOC`（包内）+ `PROTOCOL_TABLE`/`CLIENT`（仓库） | **红**，且**静默降级**（实测输出 `App client.ts 路径：未检查（app 缺失）`，而 `apps/mobile` 其实在） | 拆 `PLUGIN`/`ROOT` |
| `scripts/check-docs.mjs:81,104,146,177,189` | 五处都要动：`:81` `checkFileLinks` 的 `baseDir`、`:104` 的 `path.relative(ROOT, abs)`、`:146` `apps/mobile`、`:177` `apps/mobile/README.md`、`:189` 逐文件 `path.join(ROOT, file)`。只改 `:146,177` 会得到**假绿**（见下） | **红**（实测：`README.md: 相对链接目标不存在 → docs/monorepo-maintenance-plan.md`；`parity 证据：skipped`） | 包内文档路径用 `PLUGIN`、`apps/mobile` 用 `ROOT`，并**把 base 透传进 `checkFileLinks`**：`const rootForFile = (f) => f.startsWith('apps/') ? ROOT : PLUGIN`，逐文件循环用 `rootForFile(file)` 取 `abs` 并作为第三个参数传给 `checkFileLinks`。**只换常量不透传 base = 只校验 1 个文档还 exit 0**（实测：`核心 Markdown：1 个 / 相对链接：13 条 / ✔ 通过`） |
| `scripts/reload-dev.mjs:480-487,513,518` | `PLUGIN_ROOT/apps/panel/**`、`cwd: PLUGIN_ROOT/apps/panel` | `execFileSync` 以不存在的 cwd 抛错 | 面板源与 cwd 改读 `repoPaths().panelRoot`（`PLUGIN_ROOT` 保留给 `files` 白名单与 `npm pack`） |

**B-1 与 B-2 是两个方向，修法也不同**：B-1 的根是 `repoPaths()` 给的（`root` = 仓库根）——它本身没错，错在**`pluginRoot` 解析不出来**（C 组）以及个别拼 `lib/` 的地方该用 `pluginRoot`；B-2 的根是脚本自己 `path.resolve(dirname,'..')` 算的——它算的是**包根**，却拿去拼仓库路径。

#### C 组 · `packages/devtools/src/repo-root.mjs` 的 `pluginRoot` 解析（实测：`root === pluginRoot`）

```
$ cd /tmp/mg/packages/dsh-mobile-plugin && node -e "import('/tmp/mg/packages/devtools/src/repo-root.mjs').then(m=>{const p=m.repoPaths();console.log(p.root,p.pluginRoot,'differ?',p.root!==p.pluginRoot)})"
/tmp/mg /tmp/mg differ? false
```
原因：`repoPaths()` 从 **devtools 模块位置**向上找（`MODULE_DIR`），命中 `/tmp/mg/pnpm-workspace.yaml` ⇒ `root = /tmp/mg`；然后 `isPluginPackage(root)` 为假、`isDir(root/dsh-mobile-plugin)` 为假 ⇒ `pluginRoot` **回退成 `root`**。
修法（副本里实测 `differ? true`）：`pluginRoot` 候选加 `path.join(root,'packages','dsh-mobile-plugin')`。

**另**：`findRepoRoot()` 的 `isRepoRoot()` 三个判据是 OR（`pnpm-workspace.yaml` / `docs/monorepo-maintenance-plan.md` / `isPluginPackage`），**本来就是三条**——上一版说「去掉对 `monorepo-maintenance-plan.md` 的唯一依赖」是错的（评审 S10），**这条判据不动**。真实结论是：把该文档留在包内**不会**让 `findRepoRoot()` 提前停在包根，因为循环里 `isPluginPackage(dir)` 的分支排在前面（包根的 `package.json` name 就是 `dsh-mobile-plugin`），且 `looksLikeParentRepoRoot(packages/)` 为假 ⇒ 返回 `pluginRoot`。**所以该文档留在包里是安全的，不需要挪出去**（与 D2 的处置一致，见下）。

#### D 组 · 27 个测试把包根当仓库根（评审 S1 修正：8 + 19，不是 6 + 20）

```
$ cd dsh-mobile-plugin && node -e "…按 ROOT / 内联 __dirname 两种模式分类 test/*.cjs…"
A（经 ROOT 拼 apps|packages|.github|docs）: 8
  e2ee-protocol-sync · feedback · lockfile-sync · mobile-routes ·
  panel-feedback · panel-network-page · panel-skip · panel-update-version
B（内联 __dirname,'..' 拼同一批目录）: 19
  client-factory · config-ip-version · control-plane-routes · demo-panel · device-headers ·
  panel-address-ux · panel-devices · panel-download-channels · panel-error-i18n · panel-i18n ·
  panel-loading · panel-remote-computers · panel-rendering · panel-selfcheck-rows ·
  panel-window-actions · relay-admission · remote-route-policy · session-local-image · stream-liveness
并集 = 27
```
（评审给的是 8 + 18 = 26，**少了一个 `remote-route-policy.test.cjs`**——它确实命中 B 组模式；这一条是我复核后补的。）

**「27 个文件」不等于「27 处替换」**（阶段 2 执行时实测）：分类是按「首段是 `apps|packages`」找的，但同一个文件里常常还混着包内路径。有 2 处**只在 `root !== pluginRoot` 的合并布局里才会暴露**，在当前布局跑一遍完全看不出来：

| 位置 | 迁移前的写法 | 为什么当时看不出来 | 迁移后症状 |
| --- | --- | --- | --- |
| `test/panel-loading.test.cjs:134` | `path.join(root, '..', '..', 'lib', 'panel', 'index.html')`，`root = <root>/apps/panel` | 两根相等时 `root/../../lib` 恰好等于包根 `lib/`；根一分开就变成**仓库根的上一层** | `ENOENT: /…/lib/panel/index.html`（副本里实测红） |
| `test/panel-network-page.test.cjs:119` | `path.join(ROOT, 'lib', 'relay', 'pairing-payload.cjs')` 配 `existsSync(...) === false` | 断言「文件不存在」，指向哪都不存在 ⇒ **恒真** | 假绿（永远不会红） |

⇒ 验收不能只看「27 个文件都改了」，必须在**合并布局副本**里真跑一遍这批测试（§6.2 B13）。

**最危险的不是它们会红，而是会静默 skip**（实测两处）：
```
test/lockfile-sync.test.cjs:35   const MONOREPO = fs.existsSync(path.join(ROOT, 'apps', 'mobile', 'package.json'));
test/mobile-routes.test.cjs:36   那条流水线跑的是「发出去的包」，没有 apps/mobile/；整仓检出里它必须存在
test/device-headers.test.cjs:131 const SKIP_NO_APP = NO_APP && `${APP_ENVELOPE} 不存在…，跳过跨仓对账`
```
搬家后 `ROOT/apps/mobile/package.json` 不存在 ⇒ `MONOREPO=false` ⇒ 对账**静默变 skip，测试仍然绿**。验收必须显式断言「skip 数不增加」（§6.2 B1）。

#### D′ 组 · 阶段 4 执行时新挖出的三类（原清单没有）

| 类 | 现象 | 例 | 修法 |
| --- | --- | --- | --- |
| **D′-1 · `apps/` 经由别名/`read()` 辅助函数拼** | 分类正则只找 `path.join(__dirname,'..','apps')` 字面量，漏掉 `read('apps',...)`、`PLUGIN_DIR/apps`、`PKG_DIR/apps` 这类 | `panel-tcp-config` / `panel-network-panel` / `panel-penetration` / `port-settings` / `panel-connection-rows` / `panel-artifact` / `sidecar-restart`（新增 8 个文件，实测） | 与 `panel-network-page` 同款：`read` 按首段选根；别名换成 `repoPaths().root` |
| **D′-2 · 测试从「包根」找 `node_modules`** | hoisted 之后依赖装在工作区根，包根下没有 | `ask-user-tool.test.cjs:76,117` `path.join(PACKAGE_DIR,'node_modules',…)` | 改 `repoPaths().root` |
| **D′-3 · scoped 安装路径需要嵌套父目录** | `node_modules/@scope/` 那层没人建 | 产品：`lib/shell/manager.js:312` `symlinkSync` 前没 `mkdirSync(dirname(at))` —— scoped 包名后会**静默丢掉依赖链接**（只记一行警告）；测试：`generation-shell` 的同款 fixture | 建父目录；`generation-shell` 还要整体改成 scoped store 布局 |

#### E 组 · 面板产物路径（2 处）

| 位置 | 今天 | 搬家后 |
| --- | --- | --- |
| `apps/panel/vite.config.ts:28` | `outDir: '../../lib/panel'` | `'../../packages/dsh-mobile-plugin/lib/panel'` |
| `apps/panel/scripts/inline.mjs:6` | `join(dirname,'..','..','..','lib','panel')` | 同上 +1 级 |

#### F 组 · docs 跨包相对链接（**上一版完全没列的一类**，实测得出）

`check-docs.mjs` 会校验 `docs/*.md` 与 `apps/mobile/README.md` 的相对链接，搬家后有两类会断：

| 位置 | 今天 | 搬家后 | 条数 |
| --- | --- | --- | --- |
| `packages/dsh-mobile-plugin/docs/app-scope.md:4` | `(../apps/mobile/docs/feature-parity/parity.md)` | `(../../../apps/mobile/docs/feature-parity/parity.md)` | 1 |
| `apps/mobile/README.md` | `](../../docs/<file>.md)`（7 个目标） | `](../../packages/dsh-mobile-plugin/docs/<file>.md)` | 10 处 |

**关键取舍（D2）**：上一版同时写了「rsync 把 docs/ 整棵搬进包」与「`monorepo-maintenance-plan.md` 留在 `docs/mobile/`」——自相矛盾。实测证明**必须留在包内**：
```
$ （把 monorepo-maintenance-plan.md 排除出宿主 docs 后）node scripts/check-docs.mjs
文档校验失败（2 项）：
  - README.md: 相对链接目标不存在 → docs/monorepo-maintenance-plan.md
  - docs/app-scope.md: 相对链接目标不存在 → ../apps/mobile/docs/feature-parity/parity.md
```
真正链到它的是 `README.md:210` 与 `CONTRIBUTING.md:3`（`README.md:26` 与 `EN-README.md:28` 链的是 `docs/app-scope.md`，那份随包搬走、不破）。**所以：`docs/` 整棵随宿主包搬，不建 `docs/mobile/`，不改 `README` 的链接。** 唯一要改的是 `docs/app-scope.md` 那一条（F 组第一行）。

#### G 组 · 不用动（实测确认）

- `scripts/run-tests.mjs:29` `PLUGIN = path.resolve(HERE,'..')` + `test/` 在包内 ⇒ 搬家后仍成立 ✅
- `apps/mobile/scripts/check-parity.cjs:19` `ROOT = resolve(__dirname,'..')` 且只读 `apps/mobile/` 内的 `src/`、`docs/feature-parity/` ⇒ 成立 ✅
- `apps/mobile/__tests__/*` 的 `../../../packages/test-fixtures/…` ⇒ 深度不变 ✅
- `apps/mobile/package.json` 的 `"mock-host": "node ../../packages/test-fixtures/mock-host.cjs"` ⇒ 深度不变 ✅

### 3.11 决策：npm 包名换成 `@xirizhi/dsh-mobile-plugin`（用户拍板，D3-B）

**结论**：拿不到 `dsh-mobile-plugin` 的发布权（maintainer 是 `wnluo`），**换包名发到用户自己的 scope**：`@xirizhi/dsh-mobile-plugin`（与 `@xirizhi/dsh-leftpanel`、`@xirizhi/dsh-credentials-vaultwarden` 同款先例）。版本保持连续，**演练标签 `dsh-mobile-plugin-v0.5.208`**（新包名无线上版本下限）。

**依据（实测）**：
```
$ npm view dsh-mobile-plugin version maintainers repository.url --json
[ { "version": "0.5.207",
    "maintainers": [ "wnluo <wnluo2@gmail.com>" ],
    "repository.url": "git+https://github.com/WNLUO/dsh-mobile-plugin.git" } ]
$ node -e "console.log(require('./package.json').version)"   → 0.5.197
$ npm view @xirizhi/dsh-mobile-plugin version               → E404（名字空闲）
```
换仓库、换 token 不转移 npm 包所有权；新 token 不属于被授权账号时 `npm publish` 会 403。本地 0.5.197 还低于线上 0.5.207，即使有权发布也会被拒。

**必须改全的地方（逐条 + 行号 + 分类）**：

| # | 位置 | 今天 | 改成 | 为什么 |
| --- | --- | --- | --- | --- |
| 1 | `package.json` 的 `name` | `dsh-mobile-plugin` | `@xirizhi/dsh-mobile-plugin` | npm 包名 |
| 2 | `package.json` 的 `publishConfig` | `{registry, access: public}` | 保留，且 `release.yml` 的 `npm publish … --access public` 对 scoped 包**必需**（scoped 默认 restricted） | npm |
| 3 | `package.json` 的 `repository.url` / `repository.directory` / `homepage` / `bugs` | 指 `WNLUO/dsh-mobile-plugin` | `guicaiyue/dsh-plugins` + `packages/dsh-mobile-plugin` | `--provenance` 与 npm 身份校验；**与 D7 同一步（阶段 7）** |
| 4 | `cordis.patch.yml` 的 `insert[0].name` | `'dsh-mobile-plugin'` | `'@xirizhi/dsh-mobile-plugin'` | **loader 按包名解析**这行；先例 `dsh-leftpanel/cordis.patch.yml:8` 写的就是 `"@xirizhi/dsh-leftpanel"` |
| 5 | `lib/index.js:42` `export const name` | `'dsh-mobile-plugin'` | `'@xirizhi/dsh-mobile-plugin'` | Cordis 插件名；先例 `dsh-leftpanel/index.js:30` 写的就是 `'@xirizhi/dsh-leftpanel'` |
| 6 | `host.js:56` `BIN_NAME` → 拆成两个常量 | `'dsh-mobile-plugin'` | `PKG_NAME='@xirizhi/dsh-mobile-plugin'`（用于 `dropBareNameSelfMounts(selfPatches, PKG_NAME)`，必须与 #4 的值相同）；`BIN_NAME='dsh-mobile-plugin'`（仅用于日志/标签） | `lib/host-patches.cjs` 的 `dropBareNameSelfMounts` 是拿 `row.name === binName` 比；传旧值会摘不掉那行，无头宿主按裸名解析失败 ⇒ **整棵插件树加载失败** |
| 7 | `host.js:100` `installedDir` | `join(profileDir,'node_modules', BIN_NAME)` | `join(profileDir,'node_modules','@xirizhi','dsh-mobile-plugin')` | **真实功能断裂**：scoped 包装在 `node_modules/@xirizhi/` 下，`existsSync(installedDir/package.json)` 会假 ⇒ `selfInstalled=false` ⇒ 桌面端挂 `lib/impl.js`（源码树直挂）而不是已装的稳定外壳 ⇒ **面板的「检查/立即更新」自更新能力失效** |
| 8 | `host.js:87` 的注释 | 写死 `<profile>/node_modules/dsh-mobile-plugin/lib/index.js` | 改注释 | 文档 |
| 8b | **`host.js:81` `loadProfile(BIN_NAME, …)` 与 `:102/:247` `loadOverlayPatches(BIN_NAME, …)` 的首参语义未定** | 传 `BIN_NAME = 'dsh-mobile-plugin'` | **先定性再决定**（见下「阶段 7.0 前置定性」），可能改也可能不改 | 这两个函数来自 `@deepseek-ai/dsh-app-boot`；本机未安装（`ls node_modules/@deepseek-ai/dsh-app-boot` → 不存在），**无法从本仓判定首参是「展示名/profile 名」还是「包身份」** |
| 9 | `dsh-plugin-updater/lib/config.js:13-32` | 6 条 `{dir,name,pack}` | 加 `{dir:'dsh-mobile-plugin', name:'@xirizhi/dsh-mobile-plugin', pack:'dsh-mobile-plugin'}` | `pack` 由 `release-meta.mjs` 的 `name.split('/').pop()` 给出（实测 `pack=dsh-mobile-plugin`）；先例 `dsh-leftpanel` 同款 |
| 10 | `dsh-plugin-updater/lib/config.js:9-12` 注释 | 「only touches the other six rows」 | 改 seven | S15 |
| 11 | `docs/` 里对安装命令的描述 | `dsh plugin … add dsh-mobile-plugin@…` / `npm i dsh-mobile-plugin` | 改 `@xirizhi/dsh-mobile-plugin` | 安装命令 |
| 12 | 市场条目 `docs/market/guicaiyue__dsh-plugins--packages-dsh-mobile-plugin.yml` | — | `name: guicaiyue/dsh-plugins#dsh-mobile-plugin`（条目 name 用**目录名**，不用 npm 名，先例 `guicaiyue/dsh-plugins#dsh-cockpit`）；**不手写 `npm:` 字段** | 市场条目 |
| 13 | `.github/workflows/*` 里 `dsh-mobile-plugin` 的引用 | 只有 `publish.yml`（删）与 `nightly.yml:181` 的 `--filter dsh-mobile-plugin-panel`（panel 包名，**不改**） | 删 publish 后无残留 | — |
| 14 | `extension-registry/entries/*.json` 与 `extension-registry/scripts/*.mjs` | 条目里是**第三方仓库**的包名，不是本包名 | **不改** | 它们是投稿清单 |
| 15 | `apps/mobile` 220 处 `dsh-mobile-plugin` | 多为 OTA/组件 id 与测试夹具 | **不改**（见下） | 状态/遥测标识 |

**明确不该跟着改的（区分「插件名/服务名/路由前缀」与「npm 包名」）**：
- `lib/client.js` 的 `STYLE_ID = 'dsh-mobile-plugin/footer-icon.css'`（:39）、`dsh-mobile-plugin.feedback.deviceId`（:187）、`dsh-mobile-plugin:panel-visibility|panel-state|panel-action`（:823-826）、`component_id: 'dsh-mobile-plugin'`（:221-251）——**localStorage 键与遥测归因**，改了会让用户状态丢失/归因错位。
- `lib/mobile/feedback.js:31` `COMPONENT_ID='dsh-mobile-plugin'`、`:26` `GITHUB_REPO='https://github.com/WNLUO/dsh-mobile-plugin'`（**反馈投递目标**，改它等于把用户反馈发到另一个仓库——**需人决策**，记入 §10，本轮不改）。
- `lib/host-guard.cjs:76,89,170`、`lib/index.js:122-243` 的日志前缀；`lib/git/pr.js:133`、`lib/git/read.js:406` 的 User-Agent；`lib/mobile/inbox-clean.js:281` 的 `Symbol.for('dsh-mobile-plugin.inbox-cleared-once')`。
- `package.json` 的 `bin` 名（`dsh-mobile-plugin`、`dsh-mobile-plugin-pair`）：可执行文件名，不是包名；文档已教用户这两个名字。
- `apps/mobile` 的 220 处：OTA 组件 id、测试夹具里的 workspace 名（如 `apps/mobile/__tests__/mock-host.integration.test.js:1030` 断言 `profile.workspaces` 含 `'dsh-mobile-plugin'`）、文档措辞。
- `lib/mobile/*`、`lib/shell/*` 里形如 `dsh-mobile-shell-*`/`dsh-mobile-tailcat-*` 的**其它包名**（平台助手，不属本次改名）。

**`tools/release-meta.mjs` 对 scoped 包名/标签的解析（实测，见 §3.6 的 `/tmp/rm` 实验）**：标签**必须**是 `<目录名>-v<版本>`（`dsh-mobile-plugin-v0.5.208`）；写成 `@xirizhi/dsh-mobile-plugin-v0.5.208` 会报「标签指向的 `packages/@xirizhi/dsh-mobile-plugin` 不存在」。`pack` = `name.split('/').pop()` = `dsh-mobile-plugin` ⇒ Release 资产名不带 scope。

**`release.yml` 的 `npm publish` 步骤**：`npm publish "$TGZ" --access public --registry … --provenance` —— `--access public` 对 scoped 包是**必需**（否则默认 restricted，会 402/403）。这一步现有脚本已经写了，不用改；只需确认 `NPM_TOKEN` 属于能写 `@xirizhi` scope 的账号（用户自己的 scope）。

**被否方案**：A 支（申请 `dsh-mobile-plugin` 所有权 / `npm owner add`）——用户已确认拿不到，且新包名无历史包袱；只发 GitHub Release tarball 不发 npm——市场条目的 `tarball` 已指 Release 别名，但 `AGENTS.md` 规则 6 与本仓库其它包都发 npm，保留 npm 线更一致。

---

## 4. 分阶段迁移步骤

> 每一步只做一件事。**不允许在同一步里既改位置又改行为**（红线）。
> 每步格式：改什么文件 → 跑什么命令 → 期望什么输出 → 失败怎么退。

### 阶段 0：冻结与提交（**用户已授权：按主题拆提交、不 push；提交前先产出 diff 摘要**）

0.1 **先出 diff 摘要**（两个仓库各一份，给人看）
```sh
cd /home/xirizhi/Projects/dsh-plugins && git status --porcelain > /tmp/plugins-status.txt && git diff --shortstat
cd /home/xirizhi/Projects/dsh-mobile-plugin && git status --porcelain > /tmp/mobile-status.txt \
  && git diff --cached --shortstat && git diff --shortstat
```

0.2 **`dsh-plugins` 侧：4 个提交**（无代码改动，只提交既有工作）
```sh
git add packages/dsh-cockpit && git commit -m "feat(cockpit): add unified cockpit plugin"
git add packages/dsh-horon && git commit -m "refactor(horon): drop docker/artifact paths"
git add packages/dsh-credentials-vaultwarden docs && git commit -m "docs(credentials): requirements + screenshots"
git add .github package.json AGENTS.md README.md docs && git commit -m "chore: release workflow + docs"
```
- 期望：`git status --porcelain` 为空；`git stash list` 为空；`pnpm run verify:all` 全绿（**对照基线**）

0.3 **`dsh-mobile-plugin` 侧：3 个提交**（移动/删除/新增分开）
```sh
git diff --cached --stat > /tmp/mobile-staged.txt   # 460 文件，+1189/−23198（大头是 R/D）
git diff --stat        > /tmp/mobile-unstaged.txt   # 513 文件，+22714/−85918
git status --porcelain | grep '^??' > /tmp/mobile-untracked.txt   # 134 项
# ① 纯改名/移动（apps/mobile、apps/panel、packages/* 归位）  ② 删除（zeronews 等）与内容改动  ③ 新增（AGENTS/CONTRIBUTING/CI/changeset/…）
```
- 期望：`git status --porcelain` 为空；`pnpm run quality` 通过；`node scripts/run-tests.mjs` **记录当前真实基线**（文档里有 `3849/3844/0/5`、`3891/3886/0/5`、`4224/4208` 三组互不相同的数字，**必须以这次实测为准**，写进 commit message）
- **`P2` 的处置（已拍板）**：不 `git add`、不 `rm`。加进 `.gitignore` 的时机留给阶段 4（§3.8 的 6 条里不含 `P2`——它不迁移，新仓库里不会出现；源仓库保持 untracked 状态即可）。

**失败怎么退**：`git reset --soft HEAD~N`（未 push 时）；工作树内容本来就在盘上，不丢。

### 阶段 1：让 `repoPaths()` 同时暴露两个根，并修 **12** 个消费者（在**旧布局**里做，行为保持）

1.1 改 `packages/devtools/src/repo-root.mjs`
- 改什么：`pluginRoot` 候选加 `path.join(root,'packages','dsh-mobile-plugin')`（C 组）；**`isRepoRoot()` 的三条判据不动**（S10）
- 跑：`node -e "import('./packages/devtools/src/repo-root.mjs').then(m=>console.log(m.repoPaths()))"`
- 期望（旧布局下不变）：`root === pluginRoot === /…/dsh-mobile-plugin`，`appRoot=/…/apps/mobile`，`panelRoot=/…/apps/panel`
- 失败怎么退：`git checkout -- packages/devtools/src/repo-root.mjs`

1.2 逐个改 12 个消费者，改一个验一个（**每个都给一条可跑的 `--check`**）
- B-1 顺序：`preflight-standalone.mjs` → `sync-protocol-e2ee.mjs` → `sync-route-policy.mjs` → `sync-author-docs.mjs` → `plugin-release-notes.mjs` → `preflight-release.mjs` → `bump-version.mjs`（经 devtools）
- B-2 顺序：`sync-route-table.mjs` → `check-vectors.mjs`（含 `gen-e2ee-vectors.cjs` 的 A′）→ `check-api-contract.mjs` → `check-docs.mjs` → `reload-dev.mjs`
- 改法：包内路径拼 `PLUGIN`（`repoPaths().pluginRoot`），仓库路径拼 `REPO`（`repoPaths().root`）；B-2 的 4 个 ESM 脚本加 `import { repoPaths } from '@dsh-mobile/devtools/repo-root'`
- 跑（每个一条）：
  ```sh
  node scripts/sync-protocol-e2ee.mjs --check --strict
  node scripts/sync-route-policy.mjs --check --strict
  node scripts/sync-route-table.mjs --check --strict
  node scripts/check-vectors.mjs
  node scripts/check-api-contract.mjs --strict-docs
  node scripts/check-docs.mjs
  node scripts/preflight-standalone.mjs
  node scripts/reload-dev.mjs --dry-run     # 只到它本机的运行时 pnpm 检查为止（见 §6.4 说明）
  ```
- 期望：改动前后**逐字相同**（先存 `/tmp/before-*.txt`，改完 diff）
- 失败怎么退：单文件 `git checkout -- <file>`

1.3 补 A 组 4 行里的 2 行（`scripts/lib/repo-root.mjs:5`、`scripts/lib/version-bump.mjs:6`）——**先不加级**，只加注释「搬家后这里要多一级」；`gen-e2ee-vectors.cjs` 的 A′ 改造放在 1.2 的 B-2 那一步一起做（它要换根发现，不是单纯加级）。

**阶段 1 门禁**：
```sh
node scripts/run-tests.mjs --shard 1/2 && node scripts/run-tests.mjs --shard 2/2
pnpm run quality
```
期望：与阶段 0 记录的基线**逐项相同**（通过数/失败数/跳过数三项都不变）。

### 阶段 2：把 **27** 个测试的仓库根引用改成 `repoPaths()`（旧布局，行为保持）

2.1 A 组 **8** 个（`ROOT` 拆成 `PLUGIN` 与 `REPO`）
2.2 B 组 **19** 个（内联 `__dirname,'..'` → `repoPaths().root`）
2.3 **不要**改任何断言的**语义**（比如把 skip 改成 fail）
- 跑：`node scripts/run-tests.mjs`；**显式核对 skip 数**
  ```sh
  node scripts/run-tests.mjs 2>&1 | tail -20 | grep -E "tests|pass|fail|skipped"
  ```
- 期望：pass/fail/skipped 三个数与阶段 0 基线相同（旧布局下这些路径本来就指对）
- 失败怎么退：`git checkout -- test/`

**阶段 2 门禁**：同 1.3。

> 阶段 1+2 合计约 **220–300 行、13–39 个文件**，全部在移动仓库里、全部行为保持。做完这两步，阶段 4 的「纯移动」才成立。

### 阶段 3：workspace 契约与单一锁

3.1 在 `dsh-plugins` 里先改 `pnpm-workspace.yaml`
- 改什么：加 `apps/*`；加 `nodeLinker: hoisted`
- 跑：`pnpm install --frozen-lockfile`（此时 `apps/*` 还没有成员，pnpm 不报错）
- 跑：`pnpm run verify:all` —— 期望与阶段 0 的 `verify:all` 同结果（**先确认 hoisted 对现有 7 个包的破坏面为 0**）
- 失败怎么退：`cp /tmp/ws.bak pnpm-workspace.yaml && pnpm install --frozen-lockfile`

3.2 在移动仓库里收编清单变更（**只动 3 项，`repository.url` 留到阶段 7 —— 评审 D7**）
- 改什么：宿主 `engines.dsh` → `^0.2.2-rc.1 || ^0.3.0-rc.1`；`engines.node` → `^24.22.3 || >=26.13.1`；**删掉 `packageManager`**（由根提供）。4 个共享包各加 `engines.dsh`。
- **不要**在这一步改 `repository.url`：旧仓库 `publish.yml` 的头注释把「`package.json` 的 `repository.url` 指向本仓库」写成 OIDC 发布的前置条件 #3（`publish.yml:17-22`），改了会让旧仓库的下一次发版过不了身份校验，**在还没建好新通道前就关掉回滚通道**。它跟着阶段 7 的凭据切换一起做。
- 跑：semver 检查（§3.9 的命令）；移动仓库 `pnpm run quality`
- 失败怎么退：`git checkout -- <pkg>/package.json`

**阶段 3 门禁**：`pnpm install --frozen-lockfile` 幂等 + `pnpm run verify:all` 绿 + 移动仓库 `pnpm run quality` 绿。

### 阶段 4：搬目录（**纯移动** + §3.10 的路径修正）

4.1 物理落地（**rsync 参数是本方案最终版**）
```sh
cd /home/xirizhi/Projects
# ① 宿主包：除 apps/ packages/ tailcat-host/ 与产物之外的一切
rsync -a \
  --exclude node_modules --exclude .git \
  --exclude apps --exclude packages --exclude tailcat-host \
  --exclude reverse --exclude build --exclude .pnpm-store --exclude .nx --exclude .open-design \
  --exclude P2 --exclude .changeset --exclude .npmrc \
  --exclude .gitignore --exclude pnpm-lock.yaml --exclude pnpm-workspace.yaml \
  dsh-mobile-plugin/ dsh-plugins/packages/dsh-mobile-plugin/
# ② 共享包（同名目录）
rsync -a --exclude node_modules dsh-mobile-plugin/packages/ dsh-plugins/packages/
# ③ apps/（排除 android 构建产物 —— 评审 S9）
rsync -a --exclude node_modules --exclude 'android/**/build' --exclude 'android/.gradle' --exclude 'android/.cxx' \
  --exclude '*.apk' --exclude '*.aab' --exclude ios/Pods dsh-mobile-plugin/apps/ dsh-plugins/apps/
# ④ Go 模块
rsync -a dsh-mobile-plugin/tailcat-host/ dsh-plugins/tailcat-host/
```
**`docs/` 不再单列一条 rsync**（上一版第 ⑤ 条与「排除 docs/monorepo-maintenance-plan.md」都删掉）：`docs/` 整棵随 ① 进包，见 §3.10-F/D2。
- **不要 `git mv`**（源在另一个仓库）；落地后 `git add -A` 让 git 识别为新增
- 期望：`git status --porcelain | wc -l` 与预期文件数吻合；`du -sh dsh-plugins/apps` ≈ 0.6G（不含 3.2G android 产物）

4.2 合 `.gitignore`（评审 S8）：把 §3.8 的 6 条加进根 `.gitignore`（`/packages/dsh-mobile-plugin/native/`、`/build/`、`*.tgz`、`*.tsbuildinfo`、`.build/`、`/.dsh/`）

4.3 改 §3.10 的路径清单：A 组 2 行 + A′（`gen-e2ee-vectors.cjs` 换根发现）+ B-1 的 2 处（`sync-protocol-e2ee:27`、`sync-route-policy:47,59`）+ E 组 2 处（`apps/panel` 的 `vite.config.ts:28`、`inline.mjs:6`）+ F 组 11 条 docs 链接

4.4 **不要**移动任何 `docs/` 文件（上一版的「4.4 不要放进包内」删除）

- 跑（四条验收）：
  ```sh
  # a) pack 逐字节对比
  cd packages/dsh-mobile-plugin && npm pack --dry-run --json > /tmp/pack-after.json
  # 与阶段 0 存的 /tmp/pack.json 比 files 路径集合 → 必须 371 371 IDENTICAL
  # b) 两个根必须不同（D2 要求的断言）
  node -e "import('./packages/dsh-mobile-plugin/scripts/lib/repo-root.mjs').then(m=>{const p=m.repoPaths();if(p.root===p.pluginRoot)process.exit(1);console.log(p.root,p.pluginRoot)})"
  # c) 六条脚本全绿
  cd packages/dsh-mobile-plugin && node scripts/check-vectors.mjs && node scripts/sync-route-table.mjs --check --strict \
    && node scripts/sync-protocol-e2ee.mjs --check --strict && node scripts/check-api-contract.mjs --strict-docs && node scripts/check-docs.mjs
  # d) 宿主测试
  node scripts/run-tests.mjs
  ```
- 期望：a) `IDENTICAL`；b) 打印两个**不同**路径（例：`/…/dsh-plugins` 与 `/…/dsh-plugins/packages/dsh-mobile-plugin`）；c) 五条 exit 0（实测输出见 §6.2 的 D1 记录表）；d) 通过数 = 阶段 0 基线，**skip 数不增加**
- 失败怎么退：`git clean -fd packages/dsh-mobile-plugin apps tailcat-host && git checkout -- .`（新文件全是 untracked，clean 掉即回滚）

### 阶段 5：Nx 接入（7 个 `project.json` + `nx.json` inputs）

5.1 建 7 个 `project.json`
- 宿主（§3.4 的完整值）、`apps/mobile`（tags `["stack:react-native"]`，**不写 `type:*`**）、`apps/panel`（tags `["stack:vite"]`）、4 个共享包（`name` + `tags:["type:shared","stack:javascript"]`，并补 `verify` 脚本：`protocol` = `test && typecheck`；`remote-engine`/`devtools` = `test`；`test-fixtures` = `node --check mock-host.cjs`）
- 跑：`pnpm nx show projects` → 期望 **15**（整合前 8 = 7 插件包 + `workspace-tools`；加宿主 + 4 共享 + `apps/mobile` + `apps/panel` = 7）；`pnpm nx show projects --with-target verify` → 期望 **13**（12 个包 + `apps/mobile`，因为 4 个共享包在这一步才补上 `verify`）；`--with-target pack-check` → 期望 **8**（7 现有 + 宿主）
- 失败怎么退：删掉新增的 `project.json` 与 4 个 `verify` 脚本

5.2 `nx.json` 不动 `targetDefaults`；覆盖写在宿主 `project.json`（§3.4）

5.3 验证缓存正确性
```sh
pnpm nx run dsh-mobile-plugin:verify && pnpm nx run dsh-mobile-plugin:verify   # 第二次必须 "Nx read the output from the cache"
# 再改 packages/protocol/src/routes.js 一个字节 → 必须不命中缓存
```

5.4 **react 版本对齐后的 jsdom 测试（评审要求补的证据）**：`packages/dsh-archify-projects/tests/component/page.test.tsx` 与 `tests/support/setup.ts` 确实 import react（实测 `grep -rln "react" tests` 命中这两个）。把 archify 的 devDeps `react`/`react-dom` 从 `^19.3.1` 改成 `19.3.0` 之后，**必须补跑一次**：
```sh
pnpm nx run dsh-archify-projects:test     # vitest（含 component/jsdom）
```
把它列为**阶段 5 的退出条件**。

**阶段 5 门禁**：
```sh
pnpm install --frozen-lockfile
pnpm run lint:boundaries          # workspace protocol check ok: 12 packages（7+宿主+4 共享）
pnpm run check:dsh-compat         # DSH compatibility check ok: 12 packages accept …; N source files scanned（N 以实测为准）
pnpm run verify:all               # nx run-many -t verify pack-check
```
注：`verify:all` 会**静默跳过**没有 `verify` target 的项目（`workspace-tools`），所以「全绿」这个说法要配合 §6.1 的列名断言。

### 阶段 6：CI 收编（4 条 workflow 搬入）

6.1 `verify.yml` 加 3 个 step：扩展市场清单守卫（来自 `ci.yml`）、Go vet/test、面板产物一致性（宿主 `verify` 自带）
6.2 搬 `release-app.yml`：tag 过滤 `mobile-app-v*`；`pnpm/action-setup` 的 `version: 11.22.0` → `12.16.1`（第 102 行）
6.3 搬 `model-meta-sync.yml`：路径前缀 `packages/dsh-mobile-plugin/`；`git add` 限定在该目录；需要 `SHIYAN_DEPLOY_KEY` + `SHIYAN_HOST`
6.4 搬 `extension-registry-label.yml`：`workflows: ['verify']`（**不是 `['CI']`**，见 §3.6 D5）
6.5 搬 `extension-registry-scan.yml`：路径前缀 `packages/dsh-mobile-plugin/extension-registry/`；`scan-result.json` 改写到 `$RUNNER_TEMP/`
6.6 **不搬**：`quality.yml` / `nightly.yml` / `release-packages.yml` / `publish.yml`

- 跑：`actionlint .github/workflows/*.yml`（若本机无则 `npx actionlint`）
- 期望：0 error；`grep -rn "11\.22" .github/workflows/` 在**已搬入的 4 条**里为空
- 失败怎么退：`git checkout -- .github/`

**阶段 6 门禁**（需真实 GitHub 环境）：推一个 PR → `verify` 全绿；开一个只改 `packages/dsh-mobile-plugin/extension-registry/**` 的 PR → 打标 workflow **真的跑了**（`gh run list --workflow=extension-registry-label.yml` 有记录）；推 `mobile-app-v*` 演练 → `release` workflow 结论是 **skipped**（不是 failed）。

### 阶段 7：改名 + 发版链路与市场条目（红线，需人点头）

7.0 **前置定性（一次性 grep，必须在动 `name` 之前做完）**：确认 `loadProfile` / `loadOverlayPatches` 的首参语义。

```sh
# ① 本仓侧：这些调用点把包名传给了 boot 层的两个函数
grep -n "BIN_NAME" host.js        # 56 定义 · 81 loadProfile · 100 installedDir · 102/247 loadOverlayPatches · 229 dropBareNameSelfMounts
# ② 实现侧：装上宿主后读签名与用法（本机未装，只能到有 DSH 的环境里看）
node -e "const p=require.resolve('@deepseek-ai/dsh-app-boot/package.json');console.log(p)" \
  && grep -rn "export function loadProfile\|export function loadOverlayPatches" "$(dirname "$(node -p "require.resolve('@deepseek-ai/dsh-app-boot/package.json')")")" | head
```

两种结论与各自的后果：

| 结论 | 后果 | 动作 |
| --- | --- | --- |
| **A. 首参是「展示名 / profile 名」** | 改名后传旧值**不会**破坏解析；只有日志/展示里出现旧名 | 只改 `dropBareNameSelfMounts`（#6）与 `installedDir`（#7），`loadProfile`/`loadOverlayPatches` 保持原值，并加注释说明它只是标签 |
| **B. 首参是「包身份」（会拿它去解析包/路径）** | 改名后传旧值 ⇒ 解析到不存在的包或挂错层，桌面端可能整棵树加载失败 | 两处都要改成 `@xirizhi/dsh-mobile-plugin`，并保留 `BIN_NAME` 作为纯日志标签（与 #6 同一技巧：两个常量） |

定性结论写进 PR 描述；**不许跳过这一步直接改 `name`**——B 支漏改的失败模式是「插件装了但不加载」，而不是报错。

7.1 `release.yml` 加 job 级 `if: ${{ !startsWith(github.ref_name, 'mobile-app-') }}`
7.2 **改名 `@xirizhi/dsh-mobile-plugin`**（§3.11 的 15 条清单）+ **同一步**改 `repository.url`/`repository.directory`/`homepage`/`bugs`（D7：与凭据切换同一步，放在最后一版从旧仓库发完之后）
   - **改名的提交只发生在 `dsh-plugins` 仓库里**（阶段 4 已把文件搬过去）。**不要**在 `dsh-mobile-plugin` 旧仓库里改 `name`：旧仓库的 `publish.yml` 仍会在 `v*` 标签时跑，把 `name` 改成新包名后它会试图发布 `@xirizhi/dsh-mobile-plugin`（该包没登记这个仓库 + `publish.yml`，必然失败），把一个“已归档”的仓库变成会报红的仓库。
   - 旧仓库自本步起**冻结发版**：不再推 `v*` 标签；它的 README 顶部应加一行「已归档，发版请到 guicaiyue/dsh-plugins」（文档改动，随最后一次提交进旧仓库）。
7.3 写市场条目 `packages/dsh-mobile-plugin/docs/market/guicaiyue__dsh-plugins--packages-dsh-mobile-plugin.yml`（**6 个键**，照 `dsh-cockpit` 那份）：`url` / `name: guicaiyue/dsh-plugins#dsh-mobile-plugin` / `category`（**需选一个**：宿主插件不属于 `ui`，建议 `category: host` 或沿用市场现有分类里最接近的一项——执行前先看市场已有哪些 category 值）/ `description{en,zh}` / `tarball: https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-mobile-plugin-latest/dsh-mobile-plugin.tgz` / `icon`；**不手写 `npm:` 字段**
7.4 `dsh-plugin-updater` 的 `DEFAULT_MANAGED` 加一条（§3.6）+ 注释 six→seven + 跑 `pnpm nx run dsh-plugin-updater:verify`
7.5 撤销移动仓库的发版线（旧仓库保留，不再发新版本）

- 跑（演练，不真发）：
  ```sh
  node tools/release-meta.mjs dsh-mobile-plugin-v0.5.208
  ```
- 期望（实测输出）：`dir=dsh-mobile-plugin` / `version=0.5.208` / `name=@xirizhi/dsh-mobile-plugin` / `pack=dsh-mobile-plugin` / `tag=dsh-mobile-plugin-v0.5.208`
- 失败怎么退：`git checkout -- .github/workflows/release.yml packages/dsh-mobile-plugin/package.json`

### 7.5 发版凭据链（红线，单列）

**旧形态（实测 `publish.yml` 头注释）**：OIDC trusted publishing；npm 包设置页登记的是 `WNLUO/dsh-mobile-plugin` + `publish.yml`；**环境里绝不能出现 `NODE_AUTH_TOKEN`/`NPM_TOKEN`**（有就退回令牌认证）；前置条件 #3 是「`package.json` 的 `repository.url` 指向本仓库」。

**结论**：**换名后不再需要 OIDC，也不需要碰 npm 设置页**——`@xirizhi/dsh-mobile-plugin` 是新包名，第一次发布走根 `release.yml` 的 `NPM_TOKEN` + `--access public --provenance`（`NPM_TOKEN` 属于能写 `@xirizhi` scope 的账号）。旧包 `dsh-mobile-plugin`（maintainer `wnluo`）**完全不动**：不撤、不登、不碰它的设置页。旧仓库的 `publish.yml` 随旧仓库归档。

**迁移顺序**：最后一版从旧仓库发完 → 阶段 7 改名 + `repository.url` → 在 `dsh-plugins` 配 `NPM_TOKEN`（人）→ 推 `dsh-mobile-plugin-v0.5.208` 发第一版到新包名。**没有并行期**：新旧包名是两个 npm 包，互不影响；旧包名永久停在 0.5.207。

**7 个 secret（人工前置步骤，agent 不能代办；旧仓库的 secret 不会自动带过来）**：

| secret | 用途 | 备注 |
| --- | --- | --- |
| `NPM_TOKEN` | 根 `release.yml` 发 npm（scoped 包需 `--access public`） | `dsh-plugins/AGENTS.md` 规则 6 已要求 |
| `ANDROID_RELEASE_KEYSTORE_BASE64` | keystore base64 | `release-app.yml` 缺即失败、不回退 debug |
| `ANDROID_RELEASE_STORE_PASSWORD` | store 口令 | 同上 |
| `ANDROID_RELEASE_KEY_ALIAS` | key 别名 | 同上 |
| `ANDROID_RELEASE_KEY_PASSWORD` | key 口令 | 同上 |
| `SHIYAN_DEPLOY_KEY` | `model-meta-sync.yml:57`，scp 到国内官网固定路径 | 缺则定时任务第一次触发就红。**注意：本机只能证明 workflow 引用了它，不能证明旧仓库里真的配了**——搬之前请人到旧仓库 Settings 确认这两个 secret 存在且值可迁移 |
| `SHIYAN_HOST` | `model-meta-sync.yml:58` | 同上 |

（`nightly.yml` 用的 `DSH_RELEASE_KEYSTORE_BASE64` / `DSH_RELEASE_*` 因 nightly 暂不搬，**本轮不计**。）

**APK 签名行为（实测 `release-app.yml`）**：4 个 `ANDROID_RELEASE_*` 任一缺失即失败、**不回退** `debug.keystore`；构建后 `apksigner verify --print-certs`（找不到则 `keytool -printcert -jarfile`）**拒绝 `CN=Android Debug`**；sha256、证书指纹、版本坐标写进 `release-manifest.json`。

**版本坐标四处一致的相对路径核**：

| 坐标 | 谁写 | 搬家后是否失效 |
| --- | --- | --- |
| `apps/mobile/package.json` 的 `version` + `buildNumber` | `devtools/src/version-bump.mjs` | 不失效（`appRoot` 由 `repoPaths()` 解析） |
| `apps/mobile/src/version.ts` | 同上 | 不失效 |
| `apps/mobile/android/app/build.gradle` | 同上，`APP_GRADLE_FILE = \`${APP_REL}/android/app/build.gradle\``，`APP_REL = relative(ROOT, appRoot)` | **依赖 `ROOT`**：阶段 1 之后 `ROOT` = 仓库根 ⇒ `APP_REL = 'apps/mobile'` ✅；若阶段 1 没改，`ROOT` 会等于包根 ⇒ `APP_REL` 变成带 `..` 的串 ⇒ **写错路径** |
| `apps/mobile/ios/DshApp.xcodeproj/project.pbxproj` | 同上 | 同上 |
| `apps/mobile/scripts/check-parity.cjs` | `check-parity` | 不失效（`ROOT = resolve(__dirname,'..')` 指包内） |

⇒ **阶段 1 的 `version-bump` 改造是 APK 发版的前置条件。**

---

## 5. 红线 / 黄线清单

**红线（停下来问人，不是「小心一点」）**

| # | 事项 | 为什么是红线 |
| --- | --- | --- |
| R1 | 两个仓库各自 `git commit` | `AGENTS.md` 明写「未经用户明确要求不 commit/push」。**本项已获授权（阶段 0），不 push** |
| R2 | `release.yml` 加标签守卫 + 删除 `release-packages.yml` / `publish.yml` 两条发版线 | 改发版链路 |
| R3 | **7 个 secret** 在 `dsh-plugins` 仓库 Settings 新建（`NPM_TOKEN`、4 个 `ANDROID_RELEASE_*`、`SHIYAN_DEPLOY_KEY`、`SHIYAN_HOST`） | 凭据。agent 无法代办 |
| R4 | 改 `engines.dsh` 上界（阶段 3.2） | 改变「谁能安装这个插件」 |
| R5 | 改 `package.json` 的 `name` / `exports` / `bin`；**改包名 `@xirizhi/dsh-mobile-plugin`**（阶段 7.2） | 公开 API / 安装路径。已由用户拍板方向，具体改动仍要逐条核（§3.11 的 15 条） |
| R6 | 改协议字段、错误码、路由 path/auth | 数据格式。本轮**完全不做** |
| R7 | 任何一步同时改位置与行为 | 回滚不可能 |
| R8 | 猜文件名/符号名/测试结果 | 本文件所有路径与数字都跑了命令 |
| R9 | 删除 `reverse/` / 旧仓库 / 旧 Release 资产 / **`P2`** | 删数据。`P2` 已拍板：不迁移、不删除 |
| R10 | 把 `apps/mobile` 排除出 workspace（阶段 3 的最后手段） | 破坏硬约束 3，且让 `nx affected` 失明 |
| R11 | 改 `repository.url` 早于阶段 7 | 会先废掉旧仓库的 OIDC 发布身份（D7），关掉回滚通道 |
| R12 | 改 `workflow_run.workflows` 的匹配名 | 名字不匹配时 GitHub 不报错、只是永不触发（D5） |

**黄线（可以往前走，写清即可）**

| # | 事项 | 说明 |
| --- | --- | --- |
| Y1 | `nodeLinker: hoisted` 全仓生效（一次性改变 12 个包的 `node_modules` 形状） | 阶段 3 的门禁是「7 个包搬家前后同结果」；失败回退见 §3.2 |
| Y2 | 4 个共享包补 `engines.dsh`（语义略勉强） | 守卫唯一口径；替代方案要改门禁行为 |
| Y3 | 4 个共享包补 `verify` 脚本 | 让 `nx run-many -t verify` 不再静默跳过它们 |
| Y4 | 单次改动规模：阶段 4 一次落 ~1500 个文件 | 已按目录拆成 4 条 `rsync`，每条独立可核 |
| Y5 | 阶段 1/2 改 12 个脚本 + 27 个测试的根解析 | 拆成两个提交（脚本 / 测试），每个可单独 revert |
| Y6 | `model-meta-sync.yml` 每天 commit 回仓库 | 在 monorepo 里会碰 `nx affected` 基线（§3.6 第 9 条已限定 `git add` 路径） |
| Y7 | `apps/*` 的依赖方向**不声明**约束（`type:app` 不做） | 见 §3.4；`depConstraints` 与 `tools/project.json` 一行不改 |
| Y8 | 改 `dsh-archify-projects` 的 devDeps `react`/`react-dom` → `19.3.0` | 运行时零影响（devDep），但**必须补跑 vitest**（阶段 5.4） |
| Y9 | `release.yml` 的 job 级 `if:` 会留一个 skipped run | 可接受；验收断言见 §3.6 |

---

## 6. 验收（可被下一环逐条重放）

> 只用手上已有的断言，不发明新指标。每条都给命令 + 期望。

### 6.1 全仓库级

**当前基线（实测）**：`pnpm nx show projects` → 8 个（7 插件包 + `workspace-tools`）；`--with-target verify` → 7 个；`--with-target pack-check` → 7 个。

| # | 命令 | 期望 |
| --- | --- | --- |
| A1 | `git -C dsh-plugins status --porcelain` | 空 |
| A2 | `git -C dsh-plugins stash list` | 空 |
| A3 | `pnpm run lint:boundaries` | `workspace protocol check ok: 12 packages` + `eslint packages` 0 error |
| A4 | `pnpm run check:dsh-compat` | `DSH compatibility check ok: 12 packages accept 0.3.0-rc.3, 0.3.0-rc.4; <N> source files scanned, 0 unguarded removed-API calls`。**N 以实测为准**（其中 `lib/**` 贡献 315；`SKIP_DIRS` 不含 `scripts`/`config`/`extensions`/`extension-registry`，所以 N 不止 315）。**不要把 315 抄成 N** |
| A5 | `pnpm run verify:all` 且看**列名**（`nx run-many` 会静默跳过没有 target 的项目） | `verify` 跑的项目数 = `nx show projects --with-target verify` 的数（整合后理论值 **13** = 7 现有 + 宿主 + 4 共享 + `apps/mobile`；以实测为准）；`pack-check` 跑的项目数 = **8**（7 现有 + 宿主）。**断言"没有项目被意外跳过"，不是只看"全成功"** |
| A6 | `pnpm install --frozen-lockfile` 连跑两次 | 第二次无 `lockfile would be modified`；`git diff pnpm-lock.yaml` 为空 |
| A7 | `awk '/^importers:/{f=1;next} /^packages:/{f=0} f && /^  [^ ]/{print}' pnpm-lock.yaml \| sort -u \| wc -l` | **15**（整合前 7） |

### 6.2 宿主包（`packages/dsh-mobile-plugin`）

| # | 命令 | 期望 |
| --- | --- | --- |
| B1 | `cd packages/dsh-mobile-plugin && node scripts/run-tests.mjs` | 通过数 = 阶段 0 记录的基线；失败 0；**跳过数 = 阶段 0 的跳过数**（关键：不许因为「对面不在场」而多 skip） |
| B2 | `node scripts/run-tests.mjs --shard 1/2` + `--shard 2/2` | 两片合计 = 全量 |
| B3 | `npm pack --dry-run --json` | `371` 个文件；必须含 `host.js`、`lib/panel/index.html`、`dsh-mobile-credentials/lib/credentials.js`、`cordis.patch.yml`、`icon.png` |
| B4 | 同上，`files` 路径集合 | 与阶段 0 存下的 `/tmp/pack.json` **逐字节相同** |
| B5 | `node scripts/preflight-standalone.mjs` | exit 0 |
| B6 | `node scripts/check-docs.mjs` | exit 0 **且必须核对条数**：`核心 Markdown：23 个`、`相对链接：检查 57 条`、`parity 证据：功能对比条目 76`。只断言 exit 0 挡不住「base 没透传 → 只校验 1 个文档还通过」这类静默降级（与 B10 防的是同一个毛病）。**前提**：阶段 4 已改 `docs/app-scope.md` 与 `apps/mobile/README.md` 的 11 条链接，并把 `monorepo-maintenance-plan.md` 留在包内 `docs/` |
| B7 | `node scripts/check-vectors.mjs` | `✔ e2ee-vectors.json 与重生成结果逐字节一致（2465 字节）`（**前提**：阶段 1 已把它的 `ROOT` 拆成 `PLUGIN`/`ROOT`） |
| B8 | `node scripts/sync-route-table.mjs --check --strict` | `协议路由表与宿主一致（215 条：guarded 213 / anonymous 2；源：packages/dsh-mobile-plugin/lib/routes/mobile-api.js；目标：packages/protocol/src/routes.js）` |
| B9 | `node scripts/sync-protocol-e2ee.mjs --check --strict` | `E2EE 生成物与协议真源一致（…目标：packages/dsh-mobile-plugin/lib/shared/e2ee.js、packages/remote-engine/shared/e2ee.cjs）` |
| B10 | `node scripts/check-api-contract.mjs --strict-docs` | `✔ 移动 API 契约对账通过（严重项 0）`；**且输出里不能出现 `未检查（app 缺失）`**（那意味着它又在静默降级） |
| B11 | `node -e "…repoPaths()…"` | 打印出**两个不同**路径（`root !== pluginRoot`） |
| B13 | 在合并布局副本里跑这批测试（`/tmp` 里按 §4 阶段 4.1 的 rsync 参数搭：宿主 → `packages/dsh-mobile-plugin/`、兄弟包 → `packages/*`、apps → `apps/*`、`pnpm-workspace.yaml` 在副本根、`node_modules/@dsh-mobile/*` 指向副本内的包），然后 `cd packages/dsh-mobile-plugin && node --test <这批测试文件>` | 通过数与非副本一致，**且 `repoPaths()` 打印出两个不同的根**。这是唯一能证明「拆分方向对」的检查——当前布局下两个根相等，整套门禁对新路径一视同仁。**已知会红的一条**：`lockfile-sync` 报「`packages/dsh-mobile-plugin` 在 `pnpm-workspace.yaml` 里，但 `pnpm-lock.yaml` 缺它的 importer」——那是锁未迁移（阶段 3/4 的正事），**是真阳，不是迁移 bug** |
| B12 | `grep -c "apps/panel" scripts/reload-dev.mjs` 与跑 `--dry-run` | `--dry-run` 到本机运行时 pnpm 检查为止不抛 cwd 错误（本机无该 pnpm 时停在那里，属已知环境项） |

### 6.3 App / 面板 / 共享包

| # | 命令 | 期望 |
| --- | --- | --- |
| C1 | `pnpm --filter dsh-mobile-app typecheck` | exit 0 |
| C2 | `pnpm --filter dsh-mobile-app exec jest --maxWorkers=50% --silent` | 全绿；suites/tests 数写进 PR（文档里有 `49/488`、`50/490`、`64/675`、`40/409` 四个历史值，**必须现测**） |
| C3 | `pnpm --filter dsh-mobile-app exec eslint . --quiet` | 0 error |
| C4 | `pnpm --filter dsh-mobile-app test:parity` | `功能对比条目 76：已实现 57 / 部分 3 / 未实现 16`（实测一致） |
| C5 | `pnpm --filter dsh-mobile-app exec node -p "require('react').version"` | `19.3.0` |
| C6 | `find . -path '*node_modules/react/package.json'` | 恰好 **1** 个 |
| C7 | `pnpm --filter dsh-mobile-app exec eslint --version` | `v8.57.1`（RN lint 链要 8.x，根是 10.x） |
| C8 | `pnpm --filter dsh-mobile-plugin-panel build && git diff --exit-code -- packages/dsh-mobile-plugin/lib/panel/index.html` | 无 diff |
| C9 | `pnpm --filter @dsh-mobile/protocol test` / `--filter dsh-remote-engine test` / `--filter @dsh-mobile/devtools test` | 分别全绿（移动仓库记录过 `15/15`、`25/25`、`3/3`，**现测**） |
| C10 | `pnpm nx run dsh-archify-projects:test` | 全绿（**react 降到 19.3.0 后的 jsdom 组件测试**，阶段 5.4） |

### 6.4 本机环境门禁（无法在 CI 里替代）

| # | 命令 | 期望 |
| --- | --- | --- |
| D1 | `cd apps/mobile && pnpm exec react-native config` | 列出全部原生依赖 |
| D2 | `cd apps/mobile/android && ./gradlew assembleDebug` | BUILD SUCCESSFUL |
| D3 | `cd apps/mobile && pnpm exec react-native bundle --platform android --dev false --entry-file index.js --bundle-output /tmp/main.jsbundle` | 成功（Metro 能解析 hoisted 布局） |
| D4 | `go vet ./... && go test ./...`（在 `tailcat-host/`） | 全绿 |

### 6.5 D1 的实测闭环记录（在 `/tmp/mg` 合并布局副本里逐条跑过）

副本按 §4.4.1 的 rsync 参数搭建（宿主 → `/tmp/mg/packages/dsh-mobile-plugin/`，兄弟包 → `/tmp/mg/packages/{protocol,remote-engine,test-fixtures,devtools}`，apps → `/tmp/mg/apps/{mobile,panel}`，`pnpm-workspace.yaml` 在 `/tmp/mg`，`node_modules/@dsh-mobile/*` 指向副本内的包）。

**修之前（5 条全红，逐条输出）**：

| 脚本 | 输出 | 根因 |
| --- | --- | --- |
| `check-vectors.mjs` | `✘ 向量校验失败：缺少协议 E2EE 真源：packages/protocol/src/{runtime,bytes,e2ee}.js` | B-2 |
| `sync-route-table.mjs --check --strict` | `✘ 缺少协议路由表：packages/protocol/src/routes.js` | B-2 |
| `sync-protocol-e2ee.mjs --check --strict` | `E2EE 生成物与协议真源不一致（lib/shared/e2ee.js）` | B-1（`root` 拼 `lib/`） |
| `check-api-contract.mjs --strict-docs` | `✘ 缺少协议路由表…` + **静默降级** `App client.ts 路径：未检查（app 缺失）` | B-2 |
| `check-docs.mjs` | `文档校验失败（2 项）：README.md → docs/monorepo-maintenance-plan.md；docs/app-scope.md → ../apps/mobile/docs/feature-parity/parity.md`；`parity 证据：skipped` | B-2 + F 组 + **D2 的 docs 归属** |

**修之后（逐条跑出的绿）**：

| 脚本 | 实测输出 | 退出码 |
| --- | --- | --- |
| `check-vectors.mjs` | `✔ e2ee-vectors.json 与重生成结果逐字节一致（2465 字节）` | 0 |
| `sync-route-table.mjs --check --strict` | `协议路由表与宿主一致（215 条：guarded 213 / anonymous 2；源：packages/dsh-mobile-plugin/lib/routes/mobile-api.js；目标：packages/protocol/src/routes.js）` | 0 |
| `sync-protocol-e2ee.mjs --check --strict` | `E2EE 生成物与协议真源一致（源：packages/protocol/src/{runtime.js,bytes.js,e2ee.js}；目标：packages/dsh-mobile-plugin/lib/shared/e2ee.js、packages/remote-engine/shared/e2ee.cjs）` | 0 |
| `check-api-contract.mjs --strict-docs` | `App client.ts 路径：112 条字面量 + 0 条模板`；`✔ 移动 API 契约对账通过（严重项 0）` | 0 |
| `check-docs.mjs` | `核心 Markdown：23 个`；`相对链接：检查 57 条（忽略外链/锚点/代码/生成目录 48 条）`；`parity 证据：功能对比条目 76：已实现 57 / 部分 3 / 未实现 16`；`README/EN-README 标题结构：一致（19 个标题）`；`✔ 文档校验通过` | 0 |
| `gen-e2ee-vectors.cjs`（standalone） | `wrote /tmp/mg/packages/protocol/vectors/e2ee-vectors.json`，字节与提交的 2465 一致 | 0 |
| `reload-dev.mjs` | 走不到面板分支（本机缺运行时 pnpm：`/home/xirizhi/.dsh/dsh-runtimes/.../pnpm.cjs`）；路径算术已验证：`PLUGIN_ROOT/apps/panel=false` / `repoPaths().panelRoot=true` | 已知环境项 |

**修法（副本里实际做的，也就是阶段 1/4 要落地的）**：`repo-root.mjs` 的 `pluginRoot` 候选加 `packages/dsh-mobile-plugin`；4 个 ESM 脚本加 `import { repoPaths }` 并把 `ROOT` 拆成 `PLUGIN`/`ROOT`；`sync-protocol-e2ee.mjs` 的 `lib/` 目标改 `pluginRoot`；`gen-e2ee-vectors.cjs` 换根发现（A′）；`reload-dev.mjs` 的 `PANEL_SOURCES`/`buildPanel` 改 `panelRoot`；`docs/app-scope.md` 的链接改 `../../../apps/…`；`apps/mobile/README.md` 的 10 条链接改 `../../packages/dsh-mobile-plugin/docs/…`。

### 6.6 说清「这条验收要防的是什么」

- **B1 的跳过数**：防 27 个测试静默 skip 变假绿（§3.10-D）。
- **B4**：防搬家顺手改 `files` 白名单 / `lib/panel/index.html` 被 `.gitignore` 吃掉。
- **B11**：防 `root === pluginRoot`（C 组的回退）——这是上一版方案里最隐蔽的错。
- **C6**：防 `react` 出现两份（实测：`19.3.0` 与 `^19.3.1` 并存时 pnpm 嵌第二份，§11）。
- **C7**：防 App lint 拿到根上的 eslint 10。
- **A4**：防 `engines.dsh` 上界漏改（今天必然红，§3.9）。
- **B10**：防 `check-api-contract` 在 app 缺失时静默降级成"跳过"而不是失败。

---

## 7. 未来「APK 承载所有插件」这件事：本轮留了什么、不做什么

### 7.1 这次整合为它留的三个落点

1. **`apps/mobile` 进入同一个 `nx affected` 图**。今天 App 与插件分居两仓，任何「插件新增一个能给手机用的能力」都要手工同步两个发版窗口。合并后「改插件 → 看见 App 是否受影响」是一次 `nx affected` 的事。
2. **`packages/protocol` 是唯一的契约层**（`routes.js` 由 `sync-route-table.mjs` 从宿主路由表生成，实测 215 条 path+auth）。未来「插件登记移动端页面」如果要做，登记**清单**天然属于这一层，不需要新增跨仓契约文件。
3. **App 与插件不在同一个依赖方向里**：`apps/mobile` 只依赖 `@dsh-mobile/protocol`（`workspace:*`），不 import 任何插件包；插件也不 import App。这条边界今天靠**约定**，阶段 5 的 `project.json` 只给 apps 打 `stack:*` tag（不声明 `type:app` 约束，见 §3.4）——**这是本轮的缺口，明确写在这里**：真正机器可查的 `type:app` 约束要等后续一轮（同时改 `tools/project.json` 的 `eslint packages apps` 与 glob）。

### 7.2 本轮**不做**（两条路线的代价差）

| 路线 | 内容 | 代价 | 本轮 |
| --- | --- | --- | --- |
| **路线 1：只做仓库合并（本轮采用）** | 不动 `docs/app-scope.md` 的范围，不复活插件市场/技能/扩展页面 | 0（就是本方案） | ✅ |
| 路线 2：同时留「插件向 App 注册移动端页面」的接口位 | ① 在 `packages/protocol` 定义 `mobile.page` 登记结构；② 宿主侧收集插件登记并投影成 `/api/mobile/v1/pages`；③ App 侧通用远端页面容器（现在已砍的「扩展窗口/WebView 桥」正是这个位置）；④ 改写 `app-scope.md`；⑤ parity 新增条目 | **粗估 +3 到 +5 个工作包、+15 到 +25 个文件、协议新增 1 个字段族**，且直接与 `docs/app-scope.md` 2026-12-19 的收敛决策冲突（该文档明写「插件市场、扩展目录、WebView 桥…以上砍掉项不恢复」） | ❌ |

**判断**：本轮**只做路线 1**。路线 2 的第一步就是「复活 `app-scope.md` 明确砍掉的 WebView/扩展桥」，那是产品决策不是仓库整合；而且它需要先改协议（R6 红线）。把它塞进迁移会让「搬家」和「加功能」两个变量一起动——正是 R7 禁止的事。

**留给下一轮的接口（只写文档、不写代码）**：在 `docs/monorepo-maintenance-plan.md` 的「必须保留的不变量」里加一条「插件 → App 的登记必须经过 `packages/protocol`」；并把「`type:app` 约束尚未机器化」记进 §10。

---

## 8. 两个需要单独交代的判定

### 8.1 `dsh-mobile-plugin` 的工作树 = 它的「已完成工作」

`07a7b3fe` 是移动仓库自己文档里的「阶段 0 基线提交」，而它之后的三轮工作（§12–§14：protocol 抽包、`app/`→`apps/mobile/`、`React/`→`apps/panel/`、CI/发版治理、App PR1–PR7、Changesets、release-app/release-packages）**全部只在工作树里**：

```
staged:    460 文件（+1189 / −23198）  ← 大头是改名与删除
unstaged:  513 文件（+22714 / −85918）
untracked: 134 项（.changeset/ .npmrc .nvmrc AGENTS.md CONTRIBUTING.md nightly/quality/release-app/
                    release-packages.yml apps/mobile/__tests__/* P2 …）
```

**含义**：
- 「合并时要不要带上这些改动」不是可选项——它们是这个仓库的当前真实状态。不带 = 搬一个 12-19 的旧状态（实测 `git ls-files packages` = 47，其中 `packages/devtools` = 0 个 tracked、`packages/protocol` = 1 个 tracked）。
- 所以阶段 0 必须先提交（**已授权**）。提交时**移动与行为要分开**（283 个 `R` + 195 个 `D` 是移动/删除，221 个 `M` 是行为），否则阶段 4 的「纯移动」承诺一开始就被污染。

### 8.2 `P2` 判定：垃圾文件（用户拍板：不迁移、不删除）

| 证据 | 结果 |
| --- | --- |
| `ls -la P2` | `233351` 字节（228K），无扩展名 |
| `git ls-files P2` | 空 ⇒ untracked，从未入库 |
| 引用检查 | `package.json` 的 21 个 script / `files` 白名单均不含 `P2`；代码无引用 |
| 判定 | **垃圾文件**：不迁移进新仓库、**不 `rm`**（源仓库磁盘上原样留着） |

---

## 9. 「没动的东西」

| 项 | 为什么不动 |
| --- | --- |
| `apps/mobile/src/**`（67 文件 / 49k 行）的代码形状 | 本轮只动位置。`ChatScreen`（3,116 行）等 god-file 属「形状」工程，与边界迁移混做会让回滚不可能 |
| `packages/dsh-mobile-plugin/lib/**`（323 文件） | 同上。`lib/client.js` 3,187 行、`control-plane.js` 1,772 行 |
| `apps/mobile/scripts/check-parity.cjs` 的门禁行为 | 移动仓库 `AGENTS.md` 明写「不修改 check-parity 的门禁行为来绕过检查」。搬家后路径仍成立（§3.10-G） |
| `reverse/`（984MB） | 本地产物，不入库、不迁移 |
| `P2`（228K） | §8.2；不迁移、不删除（拍板） |
| `build/`（24MB）、`.pnpm-store/`、两个 `node_modules/`、`apps/mobile/android` 的 3.2G | 构建产物 |
| `dsh-mobile-plugin` 旧仓库本体、旧 npm 包 `dsh-mobile-plugin`（0.5.207）、旧 Release 资产 | `dsh-plugins/AGENTS.md` 规则 6；且改名后旧包永久停在 0.5.207 |
| `upstream`（WNLUO）同步通道 | 本轮不建 subtree 通道（§3.7） |
| `.changeset/` | §3.8：与 `<目录>-v<版本>` 标签线冲突 |
| `lib/remote/tunnel-helper.cjs` 的开发期回退 | §2.1 取舍 B：接受失效 |
| `scripts/reload-dev.mjs` 的面板分支 | **改了**（B-2 组，必须改），不再属于「没动」 |
| `tools/eslint.boundaries.config.mjs`、`tools/project.json` | §3.4 选②：一行不改（`type:app` 不做） |
| `nx.json` 的 `namedInputs.workspaceBoundaries`（不含 apps） | §3.4 注：两条门禁不读 apps/，不含是**正确**的 |
| `nightly.yml` / `quality.yml` 的完整搬入 | §3.6：先并进 `verify.yml` 的核心门禁，nightly 的审计/Android 构建列为后续项 |
| `docs/app-scope.md` 的范围决策 | §7.2 路线 1：不复活任何已砍功能 |
| 面板 UI、App 屏幕、协议字段、错误码 | 一个都不动 |
| `lib/mobile/feedback.js:26` 的 `GITHUB_REPO`（指 WNLUO） | 反馈投递目标，改了会把用户反馈发到另一个仓库——**需人决策**，见 §10 |
| `lib/client.js` 的 localStorage 键/遥测 component_id | 改了会丢用户状态（§3.11 的「不该跟着改」清单） |

---

## 10. 疑似问题（只记不修）

| # | 问题 | 证据 | 为什么不修 |
| --- | --- | --- | --- |
| S1 | **`engines.dsh` 今天就不满足本仓库的门禁** | `>=0.2.0-0 \|\| ^0.3.0-0` 接受 `0.4.0` ⇒ `check-dsh-compat` 红 | 阶段 3.2 修（R4）。但它说明「合并前这个包从没被这条门禁检查过」，可能还有同类偏差 |
| S2 | **移动仓库文档里的测试基线有四个互不相同的数字** | `4224/4208`（§12）、`4229/4213`（§13）、`3849/3844/0/5`（§14）、`3891/3886/0/5`（`app-scope.md`） | 都是不同时点快照。**验收必须以阶段 0 实测为准** |
| S3 | **本机 `node_modules` 状态是混的** | `apps/mobile/node_modules/.package-lock.json`（npm 隐藏锁）+ `apps/panel/node_modules/.pnpm`（isolated 虚拟库）同时存在 | 本方案所有布局结论来自 `/tmp` 隔离实验（§11），不是从这两个目录推断 |
| S4 | **`*-v*` 是贪婪命名空间** | 根 `release.yml:22` `tags: ['*-v*']`；四条旧标签线全命中 | §3.6 给了守卫方案（R2） |
| S5 | **`check-dsh-compat.mjs` 的 `SKIP_DIRS` 不含 `lib`** | 脚本 `SKIP_DIRS` 列表 | 宿主的 `lib/**`（315 个 JS/CJS）**会**被扫；今天 0 命中，但面板构建若往 `lib/` 写含 `findDOMNode` 的 `.js` 就会红 |
| S6 | **`dsh-mobile-credentials/package.json` 对两个守卫都不可见** | 两脚本都 `readdirSync(packages)` 一层、不递归 | 这是它能内嵌的依据，也是盲区；§3.3 第 7 条给了 `pack-check` 兜底 |
| S7 | **`apps/mobile` 的 `workspace:*` 运行时依赖** | `"@dsh-mobile/protocol": "workspace:*"` 在 `dependencies` | 只因守卫不递归 `apps/` 才没红 |
| S8 | **`model-meta-sync.yml` 每天 `git commit` 回仓库** | `permissions: contents: write` + 注释「把新表提交回本仓」 | 在 monorepo 里每日自动提交会漂移 `nx affected` 基线；§3.6 第 9 条已限定 `git add` 路径 |
| S9 | **`apps/mobile` 的 `engines.node` 是 `>= 22.11.0`**，与根 `^24.22.3 \|\| >=26.13.1` 不一致 | 实测 `require('./apps/mobile/package.json').engines.node` | `check-dsh-compat` 只看 `packages/*`，`pnpm` 不会因此报错；记一笔 |
| S10 | **`lib/remote/tunnel-helper.cjs` 的 `root = resolve(__dirname,'../../..')` 是发布物里的路径假设** | `lib/` 进 npm 包（323 文件） | 只影响开发期回退（§2.1） |
| S11 | **`dsh-plugins` 的 `packages/dsh-cockpit` 整个是 untracked** | `?? packages/dsh-cockpit/` | 阶段 0 先提交它 |
| S12 | **移动仓库 `skills/` 在工作树里 staged 删除，但文档说已迁到 `config/agent-presets/standard/skills/`** | `find skills -type f` 空；`git ls-files skills` 5 个 | 阶段 0 提交时清掉；注意 `config/**/skills/**` 在 `files` 白名单里 |
| S13 | **npm 包所有权在 `wnluo`，线上 0.5.207 高于本地 0.5.197** | `npm view dsh-mobile-plugin version maintainers repository.url` | 已由用户拍板：换名 `@xirizhi/dsh-mobile-plugin`（§3.11） |
| S14 | **第 9 条 workflow `extension-registry-scan.yml` 会写仓库根 `scan-result.json`** | `run: node extension-registry/scripts/scan.mjs --json > scan-result.json`；`.gitignore` 里没有它 | 搬入时改写到 `$RUNNER_TEMP/`（§3.6 第 2 条） |
| S15 | **`extension-registry-label.yml` 按工作流名 `CI` 绑定** | `workflows: ['CI']` | 搬入后改 `['verify']`（D5） |
| S16 | **`lib/mobile/feedback.js:26` 的 `GITHUB_REPO` 指 `WNLUO/dsh-mobile-plugin`** | 实测 `const GITHUB_REPO = 'https://github.com/WNLUO/dsh-mobile-plugin'` | 反馈投递目标。改它会把用户反馈发到另一个仓库——**需人决策**，本轮不改 |
| S17 | **`apps/*` 的依赖方向没有机器约束** | `tools/project.json` 只 `eslint packages`；`depConstraints` 无 `type:app` | §3.4 选②；记在这里，等后续一轮同时改命令与 glob |
| S18 | **`host.js:100` 的 `installedDir` 对 scoped 包会算错** | `join(profileDir,'node_modules', BIN_NAME)` | §3.11 第 7 条：改名时必须一起改，否则桌面端自更新外壳失效 |
| S19 | **`scripts/check-api-contract.mjs` 在 app 缺失时静默降级** | 实测输出 `App client.ts 路径：未检查（app 缺失）`（副本里 apps/mobile 其实在） | 验收 B10 加了断言；是否要改成 fail 需另议 |
| S21 | **`host.js` 把包名传给 `@deepseek-ai/dsh-app-boot` 的 `loadProfile`/`loadOverlayPatches`，首参语义未定** | `grep -n "BIN_NAME" host.js` → `:81` `loadProfile(BIN_NAME,…)`、`:102/:247` `loadOverlayPatches(BIN_NAME,…)`；`ls node_modules/@deepseek-ai/dsh-app-boot` → 不存在（本机未装，无法从本仓判定） | 改名（阶段 7）前的一次性定性项，命令与两种结论见 §4 阶段 7.0。**这一条只在阶段 7 生效**，不影响阶段 0–6 |
| S20 | **`nx run-many` 对没有 target 的项目静默跳过** | `nx show projects --with-target verify` → 7（共 8） | §3.3 第 6 条给 4 个共享包补 `verify`；A5 改成列名断言 |

---

## 11. 隔离实验（为什么 eslint / react 的结论可信）

因为**不能**在两个仓库里跑 `pnpm install`，所有 pnpm 12 + `nodeLinker: hoisted` 的行为结论都在 `/tmp` 的隔离 workspace 里实测（pnpm 12.16.1，与两仓库 `packageManager` 一致）。

**实验 1：eslint 8（App）vs eslint 10（根）**
```
/tmp/hoisttest/pnpm-workspace.yaml: packages [apps/*, packages/*], nodeLinker: hoisted,
  publicHoistPattern: ["*","!eslint","!@react-native/eslint-config"]
根 devDeps eslint 10.17.0；apps/mobile devDeps eslint 8.57.1
$ pnpm install --ignore-scripts
$ node -p "require('/tmp/hoisttest/node_modules/eslint/package.json').version"             → 10.17.0
$ node -p "require('/tmp/hoisttest/apps/mobile/node_modules/eslint/package.json').version" → 8.57.1
$ ls /tmp/hoisttest/apps/mobile/node_modules/.bin                                          → eslint
$ pnpm --filter mobile exec eslint --version                                              → v8.57.1
对照实验（去掉 publicHoistPattern 两条否定）后结果相同：根 10.17.0、apps/mobile 8.57.1、--filter 仍 v8.57.1
```
⇒ **eslint 的隔离不是靠 `publicHoistPattern` 否定做到的**，而是靠「两个互不兼容的 range 必然导致 pnpm 分层放置」。所以不需要在 `pnpm-workspace.yaml` 加否定规则；需要的是**验收命令 C7**。

**实验 2：react 版本冲突**
```
/tmp/reacttest: nodeLinker hoisted, autoInstallPeers false
apps/mobile deps react 19.3.0（精确）；packages/x devDeps react ^19.3.1
$ find . -path '*node_modules/react/package.json'
./node_modules/react/package.json            → 19.3.0
./packages/x/node_modules/react/package.json → 19.3.1   ← 两份
```
⇒ range 只要**不相等但重叠**，pnpm 就**不会**统一，而是嵌第二份。**处置：把 range 改成完全相同**（不是只加 `overrides`）：

| 消费者 | 今天 | 改成 | 理由 |
| --- | --- | --- | --- |
| `apps/mobile` | `react: 19.3.0` | 不动 | RN 0.89.1 的 peer 是 `react ^19.3.0`（[RN 0.89 发布说明](https://reactnative.dev/blog/2026/12/09/react-native-0.89)、[兼容矩阵](https://react-native.dev/)），这是被测过的 APK 基线 |
| `apps/panel` | `react: 19.3.0`、`react-dom: 19.3.0` | 不动 | 已一致 |
| `packages/dsh-archify-projects` | `react: ^19.3.1`、`react-dom: ^19.3.1`（devDependencies，只给 vitest + @testing-library/react） | **`19.3.0` / `19.3.0`** | 运行时 React 由 DSH 宿主提供；devDep 只服务 jsdom 组件测试。**改了必须补跑 `pnpm nx run dsh-archify-projects:test`**（§6.3 C10，阶段 5.4 退出条件） |

验收：**C5 + C6**（`require('react').version` = `19.3.0`，全树只有 1 份）。
`pnpm.overrides` **不需要**；若将来又冒出第二份，再考虑 `overrides: { react: '19.3.0' }`（会重解析锁，单独 commit）。

**typescript（顺带核过）**：根 `devDependencies` **没有** `typescript`（只有 `typescript-eslint@^8.76.0`）；archify `^6.0.3`、apps/mobile `^6.0.3`、apps/panel `6.0.3`、宿主 `6.0.3` ⇒ 同一个 6.x 大版本，无需处置。

**`npm pack` 的 scoped 名测试（`/tmp/rm`）**：见 §3.6 与 §3.11。

---

## 12. 一页速查（给执行者）

```
阶段 0  提交两边（已授权，不 push；4+3 个提交）   0 行代码
阶段 1  repoPaths 双根 + 12 个脚本（含 A′ 换根）   ~200 行 / 12 文件 · 旧布局 · 行为保持
阶段 2  27 个测试的根解析（8 + 19）                ~180 行 / 27 文件 · 旧布局 · 行为保持
阶段 3  单一锁 + hoisted + 4 个 engines            ~20 行 / 6 文件 · 风险最高 · 备份 ws+lock
阶段 4  搬目录（纯移动）+ 路径修正（A 4 行/A′/B-1 2 处/E 2 处/F 11 条链接）+ .gitignore 6 条   ~1500 文件
阶段 5  Nx 接入（7 个 project.json + 4 个 verify + inputs） ~120 行 / 9 文件 · 验证缓存失效
阶段 6  CI 收编（verify +3 step、搬 4 条 workflow）  ~250 行 / 6 文件
阶段 7  改名 @xirizhi + 发版链路 + 市场条目 + updater  ~60 行 / 8 文件 · 红线
```

**四条不可协商的次序**：
1. 先提交（阶段 0），再谈历史与合并。
2. 先把「包根 = 仓库根」的假设拆掉（阶段 1、2），再做纯移动（阶段 4）。
3. 先让 `verify:all` 在 hoisted 下绿（阶段 3、5），再碰 CI 与发版（阶段 6、7）。
4. **改名（`@xirizhi/…`）与 `repository.url` 一起放在阶段 7**，不要提前——提前会废掉旧仓库的 OIDC 身份（D7）。

---

## 13. 评审处置表

> 一行一条：`编号 | 处置 | 改在哪节 | 一句依据`。

### 阻断项 D1–D7

| 编号 | 处置 | 改在哪节 | 依据 |
| --- | --- | --- | --- |
| D1 | 改 | §3.10（全表重写）、§4 阶段 1.2/4.3、§6.2 B7/B8/B10、§6.5 | 实测补齐：A 组 3→**4 行**（加 `gen-e2ee-vectors.cjs:91`，并改为 A′ 换根发现）；B 组 7→**12 个脚本**（新增 `check-vectors`/`sync-route-table`/`check-api-contract`/`check-docs`/`reload-dev`）；另发现 **F 组 docs 跨包链接 11 条**（上一版完全没有）。在 `/tmp/mg` 副本里逐条跑到绿，输出见 §6.5 |
| D2 | 改（**方向改为「docs 整棵随包走」**） | §2 目录树（删 `docs/mobile/`）、§3.10-F、§4.4.1/4.4、§6.2 B6 | 实测：把 `monorepo-maintenance-plan.md` 排除出包会让 `check-docs` 红（真正链它的是 `README.md:210` 与 `CONTRIBUTING.md:3`）。rsync 不再 exclude docs、不再有第 ⑤ 条；新增断言「`root !== pluginRoot`」（实测未修前 `root===pluginRoot`，修后 `differ? true`） |
| D3 | 改（**按用户拍板收口 B 支**） | §3.11（新增）、§3.6、§7.5、§4 阶段 7、§10 S13/S18 | `npm view dsh-mobile-plugin` → 0.5.207 / maintainer `wnluo` / repo WNLUO；`npm view @xirizhi/dsh-mobile-plugin` → 404（空闲）。换名 `@xirizhi/dsh-mobile-plugin`，演练标签 `dsh-mobile-plugin-v0.5.208`；`release-meta.mjs` 实测 `pack=dsh-mobile-plugin`（去 scope） |
| D4 | 改 | §2 目录树、§3.6 第 2 条、§4 阶段 6.5、§6.1 | 补第 9 条 workflow：`extension-registry-scan.yml` 搬入，路径前缀改 `packages/dsh-mobile-plugin/extension-registry/`，`scan-result.json` 改写到 `$RUNNER_TEMP/`（它今天写仓库根且未被 gitignore） |
| D5 | 改 | §3.6、§4 阶段 6.4、§5 R12、§10 S15 | `workflow_run.workflows: ['CI']` 按工作流 **name** 绑定；`ci.yml` 并进 `verify.yml` 后改 `['verify']`，并加一条 PR 级验证（`gh run list --workflow=extension-registry-label.yml`） |
| D6 | 改 | §7.5 7 个 secret 表、§5 R3、§3.6 第 9 条 | 补 `SHIYAN_DEPLOY_KEY`、`SHIYAN_HOST`（`model-meta-sync.yml:57,58`）与 `NPM_TOKEN`；R3 从 4 条改 7 条 |
| D7 | 改 | §3.2/§4 阶段 3.2（删 `repository.url`）、§4 阶段 7.2、§5 R11、§7.5 | 旧仓库 `publish.yml:17-22` 把「`repository.url` 指向本仓库」写成 OIDC 前置条件 #3；把 `repository.url`/`directory`/`homepage`/`bugs` 从阶段 3.2 挪到阶段 7（与凭据切换同一步） |

### 应修项 S1–S15

| 编号 | 处置 | 改在哪节 | 依据 |
| --- | --- | --- | --- |
| S1 | 改 | §3.10-D、§4 阶段 2.1/2.2、§0.3 | 重测为 **A 组 8 + B 组 19 = 27**（评审 8+18=26 少一个 `remote-route-policy.test.cjs`，我复核后补上） |
| S2 | 改 | §1.3、§2 目录树、§0.3 | 按目录重测并分列 tracked/disk：apps/mobile 308（不是 398；398 是 mobile 308 + panel 90）、test 362 磁盘 / 419 tracked / 357 `*.test.cjs`、docs 22 项 / 24 文件、scripts 38 文件 / 30 tracked |
| S3 | 改 | §3.2 | importer 实测：dsh-plugins **7**（根+6，cockpit 未入库/未安装）→ 合并后 **15**；给了 `awk … sort -u` 的计数命令 |
| S4 | 改 | §3.2 验收表、§4 阶段 6.2 | `release-app.yml:102` 钉着 `11.22.0` 且要搬；阶段 6.2 明确写「改 `12.16.1`」，grep 验收改成「已搬入的 4 条里为空」 |
| S5 | 改 | §3.3 第 6 条、§4 阶段 5.1、§6.1 A5 | 实测 4 个共享包 `scripts` 里都没有 `verify`；给它们补 `verify`（protocol=`test && typecheck`、remote-engine/devtools=`test`、test-fixtures=`node --check mock-host.cjs`），A5 改成**列名断言**（verify 13 / pack-check 8，以 `nx show projects --with-target` 实测为准） |
| S6 | 改 | §6.1 A4 | 把「315」降级为「其中 `lib/**` 贡献 315」；N 以实测为准（`SKIP_DIRS` 不含 scripts/config/extensions/extension-registry） |
| S7 | 改（**选 ②**） | §3.4、§5 Y7、§9、§10 S17 | `tools/project.json:10` 是位置参数 `eslint packages`；即便扩 glob 也不 lint apps。所以只给 apps 加 `stack:*` tag，**不动 `tools/`**，不声明 `type:app` 约束；Y7 从「声明了未生效」改成「不声明」 |
| S8 | 改 | §3.8、§4 阶段 4.2 | 补 `.gitignore` 合并 6 条（`/packages/dsh-mobile-plugin/native/`、`/build/`、`*.tgz`、`*.tsbuildinfo`、`.build/`、`/.dsh/`）；`apps/mobile/.gitignore` 是「不搬 .gitignore」的唯一例外 |
| S9 | 改 | §4 阶段 4.1 | rsync 加 `--exclude 'android/**/build' --exclude 'android/.gradle' --exclude 'android/.cxx' --exclude '*.apk' --exclude '*.aab' --exclude ios/Pods`；实测源侧 `apps/` 3.4G 中 3.2G 是 android 产物 |
| S10 | 改 | §3.10-C、§4 阶段 1.1 | `isRepoRoot()` 三条判据是 OR，本来就是三条；删掉「去掉唯一依赖」这句，改成「判据不动」，并把「文档留包内安全」的实测理由写清 |
| S11 | 改 | §4 阶段 7.3、§3.11 第 12 条 | 市场条目是 **6 个键**（`url`/`name`/`category`/`description{en,zh}`/`tarball`/`icon`）；`name: guicaiyue/dsh-plugins#dsh-mobile-plugin`；`category` 需选定（建议 `host`，执行前先看市场现有分类） |
| S12 | 改 | 全文 | 4 处交叉引用已改：§0.1 的 APK 方向 → §7；§0.3 的「具体清单」→ §3.10；「见 §3.4」→ §3.10；eslint 实验 → §11 |
| S13 | 改 | **新增 §0.0**、§0.1、§7.2 | 开头就声明「本轮只交付位置与边界，不交付插件向 App 注册能力」；§0.1 的措辞去掉「目标已落地」的读法 |
| S14 | 改 | §2.1、§3.5、§3.10-B2、§6.2 B12 | 「热重载链路完全不受影响」改成实测结论：`native-drift` 不受影响；`reload-dev.mjs:480-487,513,518` 走 `PLUGIN_ROOT/apps/panel` 会抛，已并入 B-2 组 |
| S15 | 改 | §3.6、§4 阶段 7.4、§3.11 第 10 条 | `lib/config.js:9-12` 注释 six→seven；`DEFAULT_MANAGED` 6→7 条；`test/` 里按 6 条断言的用例一起改（跑 `pnpm nx run dsh-plugin-updater:verify` 确认） |

### 第二轮定向复核 N1–N3

| 编号 | 处置 | 改在哪节 | 依据 |
| --- | --- | --- | --- |
| N1 | 改 | §3.10-B2（check-docs 行补到 5 处 + base 透传）、§6.2 B6（加条数断言 23/57） | `check-docs.mjs` 决定「验哪些文件、按哪个根解链接」的是 `:81`（baseDir）、`:104`（relative）、`:146/:177`（apps）、`:189`（逐文件 abs）。只改 `:146,177` 会得到「核心 Markdown：1 个 / 相对链接：13 条 / ✔ 通过」的假绿；把 `rootForFile(file)` 的 base 透传进 `checkFileLinks` 才是 `23 个 / 57 条` |
| N2 | 改 | §6.5（check-docs 行改成 23/57 + 完整五行输出）、§3.10-F、§13-D2 | `22 个` 只出现在「文档被排除出包」那个必红状态；`44` 三种状态都复现不出来。真实值是 `23 个 / 57 条`。真正链 `monorepo-maintenance-plan.md` 的是 `README.md:210` 与 `CONTRIBUTING.md:3`（`README.md:26`/`EN-README.md:28` 链的是 `docs/app-scope.md`） |
| N3 | 改 | §3.11 表新增 8b 行、§4 阶段 7.0、§10 S21 | `host.js` 有 4 处把包名传给 boot 层，只处置了 2 处。`loadProfile`/`loadOverlayPatches` 的实现来自 `@deepseek-ai/dsh-app-boot`，本机 `node_modules` 里没有 ⇒ 无法从本仓判定首参语义，写成阶段 7 前的一次性定性项（命令 + A/B 两种结论各自的后果） |

### 执行轮（阶段 1 / 阶段 2 已落地）

| 项 | 结果 |
| --- | --- |
| 阶段 1 提交 | `2b32c246 refactor(devtools): expose workspaceRoot alongside pluginRoot`（11 文件，+109/−47） |
| 阶段 2 提交 | `6c6c1ba5 test: resolve repo vs plugin root through repoPaths()`（27 文件，含执行期修的 2 处） |
| 门禁（两次提交都跑） | `node scripts/run-tests.mjs --shard 1/2` + `--shard 2/2` ⇒ **pass 3886 / fail 0 / skipped 5**（1944+1942），与阶段 0 基线逐项相同；`pnpm run quality` exit 0（test:scripts 25/25） |
| 行为保持证据 | 7 个脚本的 `--check` 输出与改动前**逐字节相同**（`sync-protocol-e2ee` / `sync-route-policy` / `sync-route-table` / `check-vectors` / `check-api-contract` / `check-docs` / `preflight-standalone`）；`reload-dev --dry-run` 输出相同（它在本机停在「缺运行时 pnpm」这条环境项上） |
| 副本验证（B13 首次执行） | 27 个测试在合并布局副本里：370 项 / 367 通过 / 1 失败 / 2 跳过，唯一失败是上面那条**锁未迁移**的真阳 |
| 方案清单偏差（需记） | §3.10-B1 里 `preflight-standalone` / `preflight-release` / `sync-author-docs` / `bump-version` 四个脚本**已经**用 `PATHS.pluginRoot`/`appRoot`/`panelRoot`，不需要改代码（C 组的 `pluginRoot` 修好后它们自动正确）。真正改了代码的是 7 个脚本 + `devtools`；`plugin-release-notes.mjs` 的 5 处默认根（`= ROOT`）方案里只写了 1 处，实际要一起改成 `PLUGIN_DIR` |

### 评审之外、本轮新增的处置（自查）

| 项 | 处置 | 改在哪节 |
| --- | --- | --- |
| `host.js:100` `installedDir` 对 scoped 包会算错（自更新外壳失效） | 列入改名清单第 7 条（红线 R5 的逐条核） | §3.11、§10 S18 |
| `docs` 跨包链接 11 条（F 组） | 列入阶段 4 路径修正 | §3.10-F、§6.5 |
| `check-api-contract` / `check-docs` 在 app 缺失时静默降级 | 验收加断言（B10）；记入疑似问题 | §6.2、§10 S19 |
| `nx run-many` 静默跳过无 target 项目 | A5 改成列名断言 | §6.1、§10 S20 |
| `lib/mobile/feedback.js:26` 的 `GITHUB_REPO` 指 WNLUO | 需人决策，本轮不改 | §10 S16 |
