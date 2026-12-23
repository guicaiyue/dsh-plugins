结论：要加限定条件

检查对象：`/home/xirizhi/work/worktrees/dsh-plugins/k2`（分支 `wp/k2`，K2 提交 `b97dfd6`，基线 `3803a3f`）。本检查子代理没有参与 K2 开发；以下命令与输出都是本次实际运行（完整复现见 `check/run-check.sh`，最后一次运行输出见 `check/last-run.txt`）。

复现：`bash docs/plan/checks/k2/check/run-check.sh`（脚本会先删掉自己的临时目录 `/home/xirizhi/work/tmp/2026-12-23/chk-k2` 再重建；只读被检查工作树，写操作全在临时目录与 node_modules 里的临时软链，`trap` 清理）。脚本运行时 `git status --porcelain` 行数是 1，因为本检查的 `docs/plan/checks/k2/` 尚未提交；提交后为 0。

主验收（`workspace-tools:boundaries` 退出 0、八包 verify 902/0/0、`mobile-runtime` 退出 0、mobile 测试 32/0/0、`plugins.json` 已删且代码里 0 残留）都能独立复现，**没有发现假通过或伪造输出**。要加限定条件的是下面四条：

1. **`workspace-tools:boundaries` 的 Nx inputs 不含 `modules/*/project.json` 与 `libs/*/project.json`**——而新加的 `type:module` 约束就写在这些 `project.json` 的 tags 里。实测只改 `libs/b/project.json` 的 tag，Nx **命中旧缓存**返回了「0 errors」；同一棵树加 `--skip-nx-cache` 立刻报 1 个 error。
2. **按包名 import 八个旧插件包，`depConstraints` 不触发**（`dsh-cockpit` / `dsh-horon` / `@xirizhi/dsh-mobile-plugin` 三例都是 exit 0）。这是 **K2 之前就存在**的行为（旧的 `type:plugin` 约束同样拦不住 plugin→plugin 的包名 import），K2 新增的 `type:module` 约束继承了同一限制：边界规则目前只能保证「相对/绝对路径跨项目 import」和「能被 Nx 解析到工作区项目的包名 import」会红，**不能**单独当作「模块不许依赖旧插件包」的保证。
3. **文档仍描述已删清单**：`apps/mobile/runtime/README.md` 4 处（第 65/67/543/565 行）、根 `AGENTS.md:24`、`docs/mobile/local-dsh-plan.md:731`（还提到 `ProfileBootstrap.kt`）。代码与校验已 0 残留。开发已在 `BLOCKED.md` §4 申报并留给 R2，我核对属实。
4. **反向验证会在工作树 `node_modules` 里留下悬空软链**：`node_modules/dsh-harness`（12:34）、`node_modules/@dsh-harness/mod-memory`（12:24），两个目标目录都已不存在。根因不是手工建链，而是 **Nx 会为它发现的工作区项目在 `node_modules` 里建链接**，夹具删掉后链接就悬空；我用同样的手法复现了这个副作用（见 3.7）。gitignored、不在提交里，`pnpm install --frozen-lockfile` 也不会清掉；无害但会误导后来的人。

## 一、每个包都要做的三件事

### 1. 读脚本找假检查

| 脚本/配置 | 实际做法 | 判断 |
| --- | --- | --- |
| `tools/eslint.boundaries.config.mjs` | 真跑 `@nx/enforce-module-boundaries`：`depConstraints` 四条（app/plugin/module/shared 各自只许依赖 `type:shared`），`allow` 两条正则。 | 不是文本 grep。规则真的会红：本次在副本里造了 8 个违例形态，**6 个红、1 个正确放行、1 个不报**（见 3.2 的表）。不报的那个是限制，不是假检查。 |
| `tools/project.json` 的 `boundaries` target | `node tools/check-workspace-protocol.mjs && eslint --no-error-on-unmatched-pattern packages apps modules libs`；`inputs` = `workspaceBoundaries` + `modules/**/*.{js,…}` + `libs/**/*.{js,…}`。 | 命令本身是真检查；`--no-error-on-unmatched-pattern` 只影响「目录里没有匹配文件」这条报错（当前 modules/libs 只有 README），不会跳过真实文件——实测往 `modules/` 放 `.js` 后规则照常生效。**缺口：inputs 没带 `modules/*/project.json`、`libs/*/project.json`（也不带这两处的 `package.json`）**，见第三节 3.1。 |
| `tools/eslint.types.config.mjs` | 只改 `ignores`（`**/lib/**` → `packages/dsh-archify-projects/lib/**`），`files`/rules 未动。 | 收窄是必要的：flat config 的全局 ignore 会盖住 boundaries 配置（开发在 `BLOCKED.md` §1 说明了，实测确认）。K1 的 selftest 仍 5/5。 |
| `tools/mobile/check-mobile-runtime.mjs` | 真读 `packages/*/package.json`、`engine.json`、`apps/mobile/package.json`、updater 的 ESM 导出、`check-dsh-compat.mjs` 的 `DEFAULT_TARGETS`，逐项校验；删掉 `checkPluginsManifest` 后没有 `\|\| true`、没有把期望写死。 | 真检查。删完后 `isStringArray`、`INSTALL_TIERS`、`isObject`、`isNonEmptyString`、`readJson` 都还有别的调用点（逐个 grep 过），没有留下死函数。 |
| `apps/mobile/runtime/verify-runtime.mjs` | 真读 engine.json 与产物、算 sha256；删掉 `DEFAULT_PLUGINS_PATH`、`--plugins`、`validatePlugins`、清单读取与输出行。 | 删得干净；`isPlainArray`/`isNonEmptyString`/`isObject`/`readJson` 仍有调用点，没有死函数。`--help` 不再提 `--plugins`。 |
| `tools/mobile/test/check-mobile-runtime.test.mjs` | 34 → 32：删的正好是 2 个 `test(` 块（清单两条），其余 32 条断言一条没松（逐 hunk 看过 diff：11 个 hunk 全是删除清单夹具/断言，没有把 `assert.equal` 改成 `assert.ok` 之类）。 | 不是假检查。 |

逐条判断：

- **没有 `\|\| true`、没有只看退出码、没有把期望值写成永远成立**。反向验证我在副本里重做了一遍（见 3.2），真能红。
- 唯一「看起来像放水」的是 `allow` 两条正则。我做了两侧验证：清空 `allow` → 恰好 2 个 error（就是那两个文件），说明它最小且必要；但它是按 **import 串**放行的，不是按文件——新文件 `scripts/lib/extra.mjs` 写同一串也被放行（实测 exit 0），写另一个 devtools 文件则红（exit 1）。这是 `BLOCKED.md` §2 已经申报、留给 M4 的债，可以接受，但要知道它不限定文件。
- `--no-error-on-unmatched-pattern` 只对「空目录」生效，不会造成「扫不到文件也绿」：把 `modules/**` 从命令里去掉会让验收 2 永远绿，但命令里确实带着 `modules libs`，且 `inputs` 里也带了它们的 glob。

### 2. 对照 `K2.md` 验收

| K2 验收 | 开发贴的证据 | 我核到的 |
| --- | --- | --- |
| 1. `boundaries` 退出 0；八包 verify 退出 0、测试数 ≥ 901 | `11 problems (0 errors, 11 warnings)`；八包合计 902 | 独立重跑一致：boundaries `✖ 11 problems (0 errors, 11 warnings)` exit 0；八包 `217+83+360+34+14+15+69+110 = 902`，`Successfully ran target verify for 8 projects`，exit 0，无 fail/skip。 |
| 2. 边界真会拦：`modules/control` import `../memory/index.js` 必须失败 | 红：`Projects cannot be imported by a relative or absolute path…` exit 1 | 副本复现一致（红 exit 1，删掉转绿 exit 0）。另外我自己补了 7 种形态，见 3.2。 |
| 3. 旧宿主代码进检查：`packages/dsh-leftpanel/lib/` 跨包 import 必须失败 | 红 exit 1 | 复现一致：副本里新建 `packages/dsh-leftpanel/lib/bad-cross.js` 写 `import '../../dsh-cockpit/index.js'` → 规则红 exit 1。**注意两点**：(a) 该包原本没有 `lib/` 目录（`ls packages/dsh-leftpanel` 只有 `client/`、`scripts/` 等），夹具要新建目录，这仍能证明 `**/lib/**` 的收窄（改动前该路径会被 ignore）；(b) **必须用相对路径**——写成 `import 'dsh-cockpit'`（包名）不报错（见 3.2 的 6.6），所以验收 3 的证据只对相对路径成立。 |
| 4. `plugins.json` 在 node_modules/.nx/docs 之外无结果；`apps/mobile/runtime/plugins.json` 不存在 | 只剩社区目录 URL；文件 absent | 一致：`plugins.json` 在代码/配置里只剩 `packages/dsh-mobile-plugin/lib/mobile/plugin-catalog.js:32,58` 与它的测试，全部是外部社区目录 `awesome-dsh-plugin.com/plugins.json`。`runtime/plugins.json` 只剩文档（AGENTS.md、docs、worklog）。 |
| 5. `mobile-runtime` 退出 0；`verify-runtime --help` 不提 `--plugins` | `mobile-runtime ok: … publishable=9 tiers=… managed=8 compatTargets=3 errors=0 warnings=0`；help 无 `--plugins` | 一致：`mobile-runtime ok: engine=0.3.0-rc.1 (status=built) targets=[android-x86_64-dev:built, android-arm64:built] publishable=9 tiers=full:6,partial:2,desktop-only:1 managed=8 compatTargets=3 errors=0 warnings=0`；`--help` 里 `--plugins` 命中数 0。 |
| 6. `node tools/mobile/test/check-mobile-runtime.test.mjs` 退出 0、无清单用例 | `tests 32 / pass 32 / fail 0 / skipped 0` | 一致：`ℹ tests 32 / ℹ pass 32 / ℹ fail 0 / ℹ skipped 0`，exit 0。`test(` 个数 3803a3f=34 → 现在=32，删掉的两条标题正是 `install/exclude must split the publishable set exactly` 与 `a desktop-only plugin in the install list is an error`。 |

**验收 2/3 的边界外改动**（`tools/project.json`、`tools/eslint.types.config.mjs`、`allow` 两条）开发写在 `BLOCKED.md` 并注明 lead 已确认。我核对：这三处确实都是「不改就做不到验收」——`tools/project.json` 原命令是 `eslint packages apps`，永远扫不到 `modules/`/`libs/`；`eslint.types.config.mjs` 的全局 `**/lib/**` 会盖住 boundaries 的收窄。改动范围克制（只加目录、只收窄 ignore、只加两条 allow），没有把新目录排除掉，也没有动 `engine.json`。

### 3. 本次检查的分包探测

#### 3.1 nx 缓存：只改 `project.json` 的 tag 不会让 boundaries 失效（**新发现**）

`tools/project.json` 的 `boundaries.inputs` 是 `workspaceBoundaries` + `modules/**/*.{js,mjs,cjs,jsx,ts,tsx}` + `libs/**/*.{js,mjs,cjs,jsx,ts,tsx}`；`nx.json` 的 `workspaceBoundaries` 里带的是 `packages/*/project.json`、`packages/**/*.{js,…}`、`apps/*/project.json`——**没有** `modules/*/project.json`、`libs/*/project.json`，也没有这两处的 `package.json`。

副本实测（`libs/a` 依赖 `@dsh-harness/lib-b`，两边 `type:shared`）：

```
--- 8.1 shared->shared（应绿，写入缓存） ---
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
--- 8.2 再跑一次（应命中缓存） ---
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
--- 8.3 只把 libs/b 的 tag 改成 type:plugin（应红，但看是否命中旧缓存） ---
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
Nx read the output from the cache instead of running the command for 1 out of 1 tasks.
--- 8.4 同一棵树 --skip-nx-cache（真实结果） ---
  1:1  error  A project tagged with "type:shared" can only depend on libs tagged with "type:shared"  @nx/enforce-module-boundaries
✖ 12 problems (1 error, 11 warnings)
```

结论：**新约束的标签写在 `modules/*/project.json` / `libs/*/project.json` 里，而这两个文件不在 inputs 里**。M2 起搬模块进来时，如果有人改了 tag 又跑的是带缓存的 `boundaries`，会拿到旧的绿灯。CI 冷缓存不受影响；本地增量会。修法很便宜：把 `{workspaceRoot}/modules/*/project.json`、`{workspaceRoot}/libs/*/project.json`（和 `package.json`）加进 `boundaries.inputs` 或 `workspaceBoundaries`。

（同类的预存缺口：`apps/*/package.json` 也不在 `workspaceBoundaries` 里。不是 K2 引入的。）

#### 3.2 边界规则：四条约束逐条造违例（副本）

下表编号就是 `check/run-check.sh` 第 6 节的步骤号，命令都是 `pnpm -s nx run workspace-tools:boundaries --skip-nx-cache`，在副本里跑。

| # | 形态 | 结果 | 判断 |
| --- | --- | --- | --- |
| 6.1 | `type:module` 项目 `import '../memory/index.js'`（跨模块相对路径） | exit 1：`Projects cannot be imported by a relative or absolute path…` | 红 ✓（K2 验收 2） |
| 6.2 | `type:module` `import '@dsh-harness/mod-memory'`（包名，两边 module） | exit 1：`A project tagged with "type:module" can only depend on libs tagged with "type:shared"` | 红 ✓ |
| 6.3 | `type:shared` → `type:module`（包名） | exit 1 | 红 ✓ |
| 6.4 | `type:app`（`packages/dsh-harness`）→ `type:module`（包名） | exit 1：`A project tagged with "type:app" can only depend on libs tagged with "type:shared"` | 红 ✓ |
| 6.5 | `type:module` → `@dsh-mobile/devtools`（`type:shared`） | exit 0 | 正确放行 ✓ |
| 6.6 | `type:module` → `dsh-cockpit`（旧插件包，`type:plugin`，包名） | **exit 0** | **不报**（见下） |
| 6.7 | `type:module` → `../../packages/dsh-cockpit/index.js`（相对路径） | exit 1 | 红 ✓ |
| 6.8 | `packages/dsh-leftpanel/lib/bad-cross.js` → `import '../../dsh-cockpit/index.js'` | exit 1 | 红 ✓（证明 `**/lib/**` 收窄；**必须用相对路径**，包名形态不报错，见 6.6） |

**6.6 的根因与影响**（同一现象在 `dsh-horon`、`@xirizhi/dsh-mobile-plugin` 上复现，都是 exit 0）：`@nx/enforce-module-boundaries` 只有先把 import 解析成「工作区项目」才走 `depConstraints`。本仓库没有 tsconfig paths，旧八个插件包在 `node_modules` 里是工作区软链、又不是任何包的声明依赖，`TargetProjectLocator.findProjectFromImport('dsh-cockpit', …)` 返回 `undefined`，规则就落到「未知外部包」分支静默放过。**K2 之前就是如此**——我另外造了 `packages/dsh-leftpanel/zz-cross.js` 写 `import 'dsh-cockpit'`，改动前/后都是 exit 0，说明旧的 `type:plugin` 约束同样拦不住包名 import。K2 新增的 `type:module` 约束**继承了同一限制**：

- 能拦：跨项目相对/绝对路径 import；`modules/*`、`libs/*` 之间能被 Nx 解析的包名 import（例如模块之间互相 import，实测 6.2 红）。
- 拦不住：模块按包名 import 八个旧插件包（`dsh-cockpit`、`dsh-horon`、`@xirizhi/dsh-mobile-plugin` 等）。**其中 `@xirizhi/dsh-leftpanel` 例外**：把该包写进源 `package.json` 的 `dependencies`（哪怕写 `workspace:*`）后再跑，规则会红（实测 `A project tagged with "type:module" can only depend on libs tagged with "type:shared"`）。也就是说，「声明成依赖」才解析得到。

给 M2+ 的结论：**不能只靠 boundaries 守「模块不许依赖旧插件」**；搬模块时如果模块 import 旧插件包，要么把依赖声明进 `package.json`（那样 boundaries 会红），要么在评审/迁移检查里另外把关。这一条不是 K2 的错，但 K2 的 RESULT 把它说成「新增 type:module 只能依赖 type:shared」时没有限定这一层。

#### 3.3 `**/lib/**` 收窄有没有误伤旧代码

- 工作树 `boundaries`：**0 error**，只有 11 个 warning。旧包 `packages/*/lib` 里没有任何原本合法、现在报 error 的。
- 11 个 warning 全是 `Unused eslint-disable directive`（预存代码里挂着的多余 disable），不是新代码。**基线是 10 个**（把 `tools/eslint.boundaries.config.mjs`、`tools/eslint.types.config.mjs`、`tools/project.json` 换回 `3803a3f` 的版本在副本里跑，`✖ 10 problems (0 errors, 10 warnings)`）；现在 11 个，新增的那一条是 `packages/dsh-mobile-plugin/lib/mobile/git.js:510 Unused eslint-disable directive (no problems were reported from 'no-await-in-loop')`——**收窄后新进检查的旧文件里预存的**多余 disable，删掉 `**/lib/**` 才暴露出来，不是 K2 写坏的。开发在 `PROGRESS.md` 里记了基线 10 / 现在 11，`RESULT.md` 只贴了 11，没点出这 +1，建议后续顺手清掉或写进已知告警。
- 收窄范围本身只针对 `packages/dsh-archify-projects/lib/**`（tsdown 产物）。我核了全部有 `lib/` 的包：`packages/{dsh-archify-projects,dsh-context-domains,dsh-credentials-vaultwarden,dsh-mobile-plugin,dsh-plugin-updater}/lib`。其中只有 archify 的 `lib/` 是构建产物——被包内 `.gitignore:3` 的 `lib/` 忽略（`git check-ignore -v packages/dsh-archify-projects/lib/index.js` → `packages/dsh-archify-projects/.gitignore:3:lib/`），其余四个包（`catalog.js`/`crypto`/`cli`/`releases.js` 这类）都是入库的手写宿主源码。所以「只排除 archify」是按实际产物挑的，没有误伤手写代码，也没有发现「其实是构建产物却被纳入检查」的目录。`apps/mobile/android/**` 与 `apps/mobile/ios/**` 仍被 ignore（原生工程，无 JS），保留合理。

#### 3.4 手机清单删干净没有

- `apps/mobile/runtime/plugins.json`：**不存在**。
- 代码/配置（排除 node_modules/.nx/git/docs）：`plugins.json` 只剩社区目录 `awesome-dsh-plugin.com/plugins.json` 的 URL 与注释（`plugin-catalog.js:32,58`、`plugin-catalog.test.cjs:9,38,199`），与被删清单无关，保留正确。
- 已删符号全仓 0 命中：`ProfileBootstrap`、`runPluginBootstrap`、`bootstrapLog`、`checkPluginsManifest`、`validatePlugins`、`DEFAULT_PLUGINS_PATH`、`REPO_SLUG_RE`、`stageRuntimePluginsAsset`、`generatedRuntimeAssetsDir`、`plugins-bootstrap`（docs 里只在 worklog / brief / `docs/mobile/local-dsh-plan.md:731` 出现）。
- `--plugins` 参数在代码里 0 命中。
- 死代码/死函数：`verify-runtime.mjs` 的 `isPlainArray`/`isNonEmptyString`/`isObject`/`readJson` 与 `check-mobile-runtime.mjs` 的 `isStringArray`/`INSTALL_TIERS` 都还有调用点，没有留下孤儿。
- **Kotlin 静态判断**（`apps/mobile/android` 不在 CI 编译，只能静态看）：`ProfileBootstrap` 是 `com.dsh.mobile.runtime` 包内文件，同包引用不需要 import，删掉整份文件后全仓没有任何 `ProfileBootstrap` 引用（grep 0）；`DshRuntimeManager.runPluginBootstrap` / `bootstrapLog` 删除后，`launch()` 里剩下的局部变量 `rootfs`/`dshHome`/`proot`/`resolvConf` 仍被 `buildProotCommand(...)` 与后面的 `environment[...]` 用到，没有悬空变量；`emitLog` 还有 483 行一个调用点；`DshRuntimeManager` 仍被 `DshRuntimeModule.kt`、`DshRuntimeService.kt`、`RuntimeUrls.kt` 引用（正常调用点，未受影响）。**没有发现编译不过的引用**。唯一一处「看着像残留」的是 `import java.io.InputStreamReader` 只出现在 import 行——但 `3803a3f` 里就已经是这样（预存未用导入），不是 K2 引入的。Gradle 侧删掉的是 Phase 5 整段（`runtimePluginsSource`、`generatedRuntimeAssetsDir`、`stageRuntimePluginsAsset`、`assets.srcDirs +=`、`preBuild`/merge 的 `dependsOn`），删完后 `grep runtimeAssets|assets.srcDirs|preBuild|merge.*Assets` 0 命中，`android { }` 块与后面的 `gradle.taskGraph.whenReady` 结构完整。
- **文档漂移**（已申报，留给 R2）：`apps/mobile/runtime/README.md` 第 65/67/543/565 行仍写 `plugins.json`；根 `AGENTS.md:24` 仍写「插件安装策略是 `apps/mobile/runtime/plugins.json`」；`docs/mobile/local-dsh-plan.md:731` 仍描述 `ProfileBootstrap.kt` 的 Phase 5。注意 README 就在 `apps/mobile/runtime/` 里，与被删文件同目录——「删干净」对代码与校验成立，对文档不成立。

#### 3.5 mobile 测试删对了没有

- `test(` 个数：`3803a3f` = 34，现在 = 32，差 2。
- 删掉的两条（`git diff 3803a3f b97dfd6 -- tools/mobile/test/check-mobile-runtime.test.mjs | grep '^-test('`）：
  - `install/exclude must split the publishable set exactly`
  - `a desktop-only plugin in the install list is an error`
  两条都只断言已删清单的 `install`/`exclude` 错误面，没有别的被测行为。
- 其余改动只有 11 个 hunk：删 fixture 里的 `plugins` 状态与写盘、删 `--plugins` 参数、删 happy path 里的 `summary.install`/`summary.exclude` 两条断言、改注释。**没有把任何断言改松**（没有 `assert.equal` → `assert.ok`，没有加 skip/todo，没有删 `fail` 断言）。
- 实跑：`ℹ tests 32 / ℹ pass 32 / ℹ fail 0 / ℹ skipped 0`，exit 0。

#### 3.6 `libs/README.md`、`modules/README.md`、`pnpm-workspace` 与锁文件

- `pnpm-workspace.yaml` 只加了 `modules/*`、`libs/*` 两行，其余（`allowBuilds`、`autoInstallPeers`、`nodeLinker: hoisted`）未动。
- 两份 README 写清了用途、Nx 标签（`type:module` / `type:shared`）、依赖方向、边界入口，并注明「M1 只立目录，业务在 M2+ 搬入」。内容与 `tools/eslint.boundaries.config.mjs` 的注释一致，没有互相矛盾的承诺（除了 3.2 里「模块不许 import 插件」这条实际拦不住的部分）。
- 锁文件：`git diff --stat 3803a3f b97dfd6 -- pnpm-lock.yaml` 为空（K2 没改锁文件）；`grep -nE "^  (modules|libs)/" pnpm-lock.yaml` 为空（没有新的 importer）。
- `pnpm install --frozen-lockfile --offline --ignore-scripts`：exit 0，输出 `Scope: all 16 workspace projects` / `Lockfile is up to date, resolution step is skipped` / `Done in 55ms`（另几次跑只差耗时，40–67ms）；锁文件 sha256 前后一致（`LOCKFILE UNCHANGED`）；`git status --porcelain` 行数 0（跑脚本时为 1，是我自己未提交的 `docs/plan/checks/k2/`）。**没有隐式装新东西**，`modules/*`、`libs/*` 目前只有 README，不构成 workspace 项目。

#### 3.7 其他观察到的小事

- **反向验证会留下悬空软链，机制已复现**：检查开始时工作树 `node_modules` 里有两个悬空软链——`node_modules/dsh-harness -> ../packages/dsh-harness`（12:34）、`node_modules/@dsh-harness/mod-memory -> ../../modules/memory`（12:24），目标目录都不存在。它们不是手工建的：`check/run-check.sh` 的第 6.4 步（临时造 `packages/dsh-harness` + `@dsh-harness/mod-memory` 两个夹具项目）跑完后，`node_modules/dsh-harness` 又出现了，脚本清掉它时打印了「清掉 Nx 为临时夹具建的悬空软链」——**Nx 会为它发现的工作区项目在 `node_modules` 建链接，夹具删掉后链接就悬空**。`pnpm install --frozen-lockfile` 不会清理它们。我检查结束时把这两个删掉了（悬空垃圾、gitignored、不在提交里），最终 `check/last-run.txt` 第 12 节显示「（无残留）」。
- 我自己探测时也临时建过 `@dsh-harness/{mod-control,lib-shared-x,lib-b}` 之类的软链，已删除；`run-check.sh` 里带 `trap` 清理。
- 本次检查起过的进程：无（全部前台同步命令，没有常驻进程、没有端口）。临时目录 `/home/xirizhi/work/tmp/2026-12-23/chk-k2` 在检查结束时已删除；`check/run-check.sh` 会从零重建它。

## 给主会话的建议

1. 把 `{workspaceRoot}/modules/*/project.json`、`{workspaceRoot}/libs/*/project.json`（以及这两处的 `package.json`）加进 `tools/project.json` 的 `boundaries.inputs`（或 `nx.json` 的 `workspaceBoundaries`），否则改 tag 不失效缓存——这条最好在 M2 开工前补掉。
2. 不要只靠 `boundaries` 守「模块不许依赖旧插件」：包名 import 八个旧插件包不会触发 `depConstraints`（实测 3 例）。要么要求模块把依赖声明进 `package.json`，要么在迁移检查里另加一条。
3. `allow` 的两条正则是按 import 串放行的，不限定文件；M4 改包名导入后必须删掉它们（`BLOCKED.md` §2 已记），删的时候顺便确认没有别的新文件蹭这条放行。
4. 把 `apps/mobile/runtime/README.md`、根 `AGENTS.md`、`docs/mobile/local-dsh-plan.md` 里关于 `plugins.json` 与 `ProfileBootstrap` 的描述列入 R2 的文档清单——它们和被删文件同目录/同主题，最容易漏。
5. 记一下 boundaries 的 warning 从 10 变 11（`packages/dsh-mobile-plugin/lib/mobile/git.js:510`），要么后续顺手清掉那条多余 disable，要么在基线里写明 11，别让下一包误以为是新引入的告警。
6. 反向验证时注意 Nx 会在 `node_modules` 里给「临时夹具项目」建链接，夹具删了链接就悬空（本次已在检查里清掉，机制在 3.7 复现过）。以后做这类验证把 `node_modules` 软链回工作树的写法配上 `trap` 清理，或者干脆不用半隔离副本。
7. 旧 `apps/mobile/runtime/verify-runtime.mjs` 与 `tools/mobile/check-mobile-runtime.mjs` 的 `readJson` 之类公共函数都还在用，删清单没有留下死代码——这一条可以放心，不需要再复核。
