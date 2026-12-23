# K2 · RESULT

## 一句话

加了 `modules/*`、`libs/*` 两个工作区与目录说明；重写边界规则（范围含 modules/libs、`**/lib/**`
收窄到 archify 构建产物、新增 `type:module` 约束、`type:app`/`type:plugin`/`type:shared` 保持），
并在临时副本里证明它会拦；删掉 `apps/mobile/runtime/plugins.json` 与所有代码/校验引用
（含整条 `ProfileBootstrap` 插件引导与「清单缺失」降级分支）。八包 verify **902/0/0** 与基线一致，
mobile 测试 34 → **32/0/0**（删掉的 2 条都是清单用例），selftest 5/5。

## 验收逐项

### 1. boundaries + 八包 verify

```
$ cd /home/xirizhi/work/worktrees/dsh-plugins/k2
$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
> node tools/check-workspace-protocol.mjs && eslint --no-error-on-unmatched-pattern packages apps modules libs
workspace protocol check ok: 13 packages
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
exit=0
```

```
$ pnpm -s nx run-many -t verify \
    -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects \
    --outputStyle=static
...
      Tests  217 passed (217)          # dsh-archify-projects
ℹ tests 83                           # dsh-context-domains
ℹ tests 360                          # dsh-horon
behaviour tests ok: tests 360, fail 0, skipped 0
ℹ tests 34                           # dsh-plugin-updater
ℹ tests 14                           # dsh-design-system
ℹ tests 69                           # dsh-leftpanel
ℹ tests 15                           # dsh-cockpit
ℹ tests 110                          # dsh-credentials-vaultwarden
 NX   Successfully ran target verify for 8 projects and 11 tasks they depend on
exit=0
```

合计 **902 通过 / 0 失败 / 0 跳过**（217+360+110+83+69+34+15+14），与开工基线一致。

### 2. 边界真会拦：modules 跨模块 import（临时副本红→绿）

副本：`/home/xirizhi/work/tmp/2026-12-23/k2-reverse`（tar 复制工作树，`node_modules` 软链回工作树，
`NX_DAEMON=false`）。命令均为 `NX_DAEMON=false pnpm -s nx run workspace-tools:boundaries --skip-nx-cache`。

红（`modules/control/index.js` 里 `import '../memory/index.js'`；两个目录各放
`project.json` 标 `tags: ["type:module"]`，因为 Nx 只有项目才参与边界判定）：

```
modules/control/index.js
  1:1  error  Projects cannot be imported by a relative or absolute path, and must begin with a npm scope  @nx/enforce-module-boundaries
✖ 12 problems (1 error, 11 warnings)
Warning: command "node tools/check-workspace-protocol.mjs && eslint ..." exited with non-zero status code
Failed tasks:
- workspace-tools:boundaries
exit=1
```

同一条约束的包名形态（`modules/memory/package.json` name `@dsh-harness/mod-memory`，
control 改为 `import '@dsh-harness/mod-memory'`）：

```
modules/control/index.js
  1:1  error  A project tagged with "type:module" can only depend on libs tagged with "type:shared"  @nx/enforce-module-boundaries
✖ 12 problems (1 error, 11 warnings)
exit=1
```

`packages/dsh-harness`（`type:app`）import 同一个模块：

```
packages/dsh-harness/index.js
  1:1  error  A project tagged with "type:app" can only depend on libs tagged with "type:shared"  @nx/enforce-module-boundaries
✖ 12 problems (1 error, 11 warnings)
exit=1
```

绿（删掉 `modules/control`、`modules/memory`、`packages/dsh-harness`）：

```
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
exit=0
```

### 3. 旧宿主代码进了检查：leftpanel/lib 跨包 import（临时副本红→绿）

红（新建 `packages/dsh-leftpanel/lib/bad-cross.js`，写 `import '../../dsh-cockpit/index.js'`）：

```
packages/dsh-leftpanel/lib/bad-cross.js
  1:1  error  Projects cannot be imported by a relative or absolute path, and must begin with a npm scope  @nx/enforce-module-boundaries
✖ 12 problems (1 error, 11 warnings)
Warning: command "node tools/check-workspace-protocol.mjs && eslint ..." exited with non-zero status code
exit=1
```

（改动前该文件被 `**/lib/**` ignore，eslint 输出「File ignored because of a matching ignore pattern」，
不会报边界错。）删掉该文件后：

```
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
exit=0
```

### 4. `plugins.json` 清理

```
$ test ! -e apps/mobile/runtime/plugins.json && echo "absent"
absent

$ grep -rn "plugins.json" --include=*.js --include=*.mjs --include=*.cjs --include=*.kt \
    --include=*.gradle --include=*.kts --include=*.json . --exclude-dir=node_modules --exclude-dir=.nx \
    --exclude-dir=docs --exclude-dir=.git
./packages/dsh-mobile-plugin/lib/mobile/plugin-catalog.js:32:    url: 'https://awesome-dsh-plugin.com/plugins.json',
./packages/dsh-mobile-plugin/lib/mobile/plugin-catalog.js:58:  // ... 跟社区 plugins.json 同源同解析。
./packages/dsh-mobile-plugin/test/plugin-catalog.test.cjs:9: ... 社区主源（plugins.json）...
./packages/dsh-mobile-plugin/test/plugin-catalog.test.cjs:38:const AWESOME_URL = 'https://awesome-dsh-plugin.com/plugins.json';
./packages/dsh-mobile-plugin/test/plugin-catalog.test.cjs:199:// 源 1（plugins.json）
```

剩余命中全部是**外部社区目录** `awesome-dsh-plugin.com/plugins.json`（手机插件市场「发现」源），
不是被删的 `apps/mobile/runtime/plugins.json`，删了会坏功能，保留（见 `BLOCKED.md` §3）。
另外 `grep -rln "runtime/plugins.json" .`（排除 node_modules/.nx/.git）只剩
`AGENTS.md`、`docs/mobile/local-dsh-plan.md`、`docs/plan/briefs/K2.md`（文档，见 BLOCKED §4）。
代码/校验里的引用已清干净：`tools/mobile/check-mobile-runtime.mjs`、
`tools/mobile/test/check-mobile-runtime.test.mjs`、`apps/mobile/runtime/verify-runtime.mjs`、
`apps/mobile/android/app/build.gradle`、`DshRuntimeManager.kt`、`ProfileBootstrap.kt`（已删）。

### 5. mobile-runtime 与 `verify-runtime --help`

```
$ pnpm -s nx run workspace-tools:mobile-runtime --skip-nx-cache
> node tools/mobile/check-mobile-runtime.mjs
mobile-runtime ok: engine=0.3.0-rc.1 (status=built) targets=[android-x86_64-dev:built, android-arm64:built] publishable=9 tiers=full:6,partial:2,desktop-only:1 managed=8 compatTargets=3 errors=0 warnings=0
 NX   Successfully ran target mobile-runtime for project workspace-tools
exit=0
```

（`install=8 exclude=1` 随清单删除消失，其余检查不变。）

```
$ node apps/mobile/runtime/verify-runtime.mjs --help
Usage: node runtime/verify-runtime.mjs [--strict] [--target <id>]... [--all-targets]
                                        [--dir <dir>] [--jni-libs <dir>] [--index <file>]
                                        [--engine <path>]
  ...
  --engine <path> engine.json to validate (default: next to this script)
exit=0
```

不再提 `--plugins`。默认运行（无 `--strict`）也通过：
`runtime: built; manifest is valid (run with --strict to verify artifacts).` exit=0。

### 6. mobile 测试

```
$ node tools/mobile/test/check-mobile-runtime.test.mjs
ℹ tests 32
ℹ pass 32
ℹ fail 0
ℹ skipped 0
exit=0
```

删掉的 2 条用例（都直接验证 `checkPluginsManifest` 对已删清单的校验）：

1. `install/exclude must split the publishable set exactly` —— 断言
   `install contains "dsh-cockpit" twice` / `install lists "dsh-ghost"...` /
   `"dsh-horon" is in neither install nor exclude` 等清单错误。清单和 `checkPluginsManifest`
   都删了，没有可验证的错误面。
2. `a desktop-only plugin in the install list is an error` —— 断言
   `"@xirizhi/dsh-mobile-plugin" is in both install and exclude`。同上。

其余 32 条（engine 校验、ABI/arch、Termux 包、zstd、status 聚合、tier、apps 依赖、
DEFAULT_MANAGED、DEFAULT_TARGETS、verify-runtime 严格模式 12 条）全部保留并通过。
同时删掉的还有：happy path 里 `summary.install`/`summary.exclude` 两条断言、fixture 里写
`plugins.json`、verify-runtime 调用参数里的 `--plugins`（这些不是用例，只是随功能删除的夹具）。

## 其他验收

- `pnpm -s nx run workspace-tools:selftest --skip-nx-cache`：`selftest 全部通过：5/5 组`，exit 0
  （确认 K1 的根配置 selftest 没被 `tools/eslint.types.config.mjs` 的 ignores 收窄弄坏）。
- 反向验证夹具都在临时副本里，工作树里没有任何坏 import：`git status` 见交付消息。

## 地界外改动（lead 已在会话确认）

1. `tools/project.json` 的 `boundaries` command / inputs（否则验收 2 永远绿）。
2. `tools/eslint.types.config.mjs` 的全局 ignore 收窄（否则验收 3 永远绿）。
3. `tools/eslint.boundaries.config.mjs` 的 `allow` 精确放行两条预存相对导入
   （`packages/dsh-mobile-plugin/scripts/lib/{repo-root,version-bump}.mjs` → `devtools`；
   M4 改包名导入后应删掉这两条，见 BLOCKED §2）。

详见 `BLOCKED.md`。

---

# 第二轮（K2 独立检查两个真缺口修复）

检查报告：`docs/plan/checks/k2/CHECK.md`。主验收全部可复现；本轮只修两条必修缺口，另两条
（文档漂移、`allow` 按 import 串放行）按 lead 要求留给 R2 / M4，已在 `BLOCKED.md` 写清。

## 缺口 1：boundaries 的 Nx inputs 不含 modules/libs 的 project.json

**改动**：`tools/project.json` 的 `boundaries.inputs` 补
`{workspaceRoot}/modules/*/project.json`、`{workspaceRoot}/modules/*/package.json`、
`{workspaceRoot}/libs/*/project.json`、`{workspaceRoot}/libs/*/package.json`
（`packages/*/project.json` 已在 `nx.json` 的 `workspaceBoundaries` 里）。

**反向验证**（临时副本 `/home/xirizhi/work/tmp/2026-12-23/k2-fix-check`，`NX_DAEMON=false`，
**不加 `--skip-nx-cache`**）：

夹具：`libs/a`（`type:shared`）import `@dsh-harness/lib-b`（`libs/b`，`type:shared`）。

```
# 8.1 首次跑（写入缓存）
$ NX_DAEMON=false pnpm -s nx run workspace-tools:boundaries
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
  Cache:             0/1 hit (0%)                    exit=0

# 8.2 再跑（命中缓存）
$ NX_DAEMON=false pnpm -s nx run workspace-tools:boundaries
 NX   Successfully ran target boundaries for project workspace-tools
Nx read the output from the cache instead of running the command for 1 out of 1 tasks.
  Cache:             1/1 hit (100%)                  exit=0

# 8.3 只把 libs/b/project.json 的 tags 改成 ["type:plugin"]，同命令不 skip
$ NX_DAEMON=false pnpm -s nx run workspace-tools:boundaries
libs/a/index.js
  1:1  error  A project tagged with "type:shared" can only depend on libs tagged with "type:shared"  @nx/enforce-module-boundaries
✖ 12 problems (1 error, 11 warnings)
 NX   Running target boundaries for project workspace-tools failed
Failed tasks:
- workspace-tools:boundaries
                                                       exit=1

# 8.4 把 tag 改回 type:shared，同命令不 skip
  Cache:             1/1 hit (100%)                    exit=0
```

8.3 没有「read the output from the cache」，实际重跑了命令（耗时 11.9s）并报红；修复前同样操作
会回放 8.1/8.2 的旧绿缓存（检查报告 3.1 已复现）。

## 缺口 2：模块按包名 import 旧插件不触发 depConstraints

**改动**：`tools/eslint.boundaries.config.mjs` 对 `modules/**` 增加 `no-restricted-imports`：

- `paths`：9 个旧插件包名（8 个旧插件 + `@xirizhi/dsh-mobile-plugin`）；
- `patterns`：这些包名的 `/**` 子路径，以及 `**/packages/dsh-*`、`**/packages/dsh-*/**`
  （相对/绝对路径指向旧插件包也禁）；
- 共享件（`@dsh-harness/*`、`@dsh-mobile/devtools`、`libs/*`）不在禁列。

**反向验证**（同一副本，均不 skip）：

```
# modules/x/index.js: import 'dsh-horon'
modules/x/index.js
  1:1  error  'dsh-horon' import is restricted from being used. modules 不能依赖旧插件包（type:plugin）；模块只许依赖 type:shared 的共享件（libs/* 或 @dsh-harness/*）。  no-restricted-imports
✖ 12 problems (1 error, 11 warnings)                  exit=1

# import '@xirizhi/dsh-mobile-plugin'
  1:1  error  '@xirizhi/dsh-mobile-plugin' import is restricted from being used. ...  no-restricted-imports
exit=1

# import '../../packages/dsh-horon/index.js'
  1:1  error  Projects cannot be imported by a relative or absolute path, and must begin with a npm scope  @nx/enforce-module-boundaries
  1:1  error  '../../packages/dsh-horon/index.js' import is restricted from being used by a pattern. ...  no-restricted-imports
✖ 13 problems (2 errors, 11 warnings)                  exit=1

# 改回共享库：import '@dsh-harness/lib-b'（libs/b）
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools   exit=0
```

删掉 `modules/x`、`libs/a`、`libs/b` 后副本回到 baseline：exit 0（0 errors / 11 warnings）。

## 第二轮最终数字（工作树）

```
$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools   exit=0

$ pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static
Tests 217 passed (217) | ℹ tests 110 | ℹ tests 360 | ℹ tests 83 | ℹ tests 34 | ℹ tests 14 | ℹ tests 69 | ℹ tests 15
behaviour tests ok: tests 360, fail 0, skipped 0
 NX   Successfully ran target verify for 8 projects and 11 tasks they depend on   exit=0
```

合计仍 **902 通过 / 0 失败 / 0 跳过**；`mobile-runtime`、mobile 测试 32/0/0、selftest 5/5
在 verify 依赖链里照常通过。悬空软链已清（`node_modules` 当前 0 条）。
