# K9 结果（wp/k9）

任务：DSH 兼容检查改 ast-grep；dependency-cruiser 规则扩到全仓。
基线 `4482d4e`，分支 `wp/k9`，工作树 `/home/xirizhi/work/worktrees/dsh-plugins/k9`。

## 改了什么

| 路径 | 改动 |
| --- | --- |
| `tools/rules/sgconfig.yml` | ast-grep 根配置（`ruleDirs: [dsh-compat]`） |
| `tools/rules/dsh-compat/*.yml` | 4 条旧 API 规则 × TS/JS/TSX（12 个 error 规则）+ 2 条守卫 × 3 语言（6 个 info 规则） |
| `tools/check-dsh-compat.mjs` | engines 检查不变；旧 API 部分改调 ast-grep（`--json=compact --include-metadata`），守卫按「文件 + 守卫种类」放行 |
| `tools/depcruise.config.mjs` | 新增：archify 五条规则全仓化 + `modules/*` 互不依赖（按仓库根现读模块目录） |
| `packages/dsh-archify-projects/.dependency-cruiser.mjs` | 改为转出公共配置，包内 `deps:check` 走公共规则 |
| `tools/project.json` | 新增 `deps` 目标；`dsh-compat` / `selftest` inputs 补规则文件 |
| `nx.json` | verify.dependsOn 加 `workspace-tools:deps` |
| `tools/selftest/run.mjs` + `fixtures/dsh-compat/` + `README.md` | 第 3 组改成测真实规则（坏样例命中、注释/字符串 0 命中、守卫规则命中） |
| `docs/plan/worklog/k9/*` | PROGRESS / BLOCKED / RESULT |

未改：根 `package.json`、`pnpm-lock.yaml`、`eslint.config.mjs`、`tools/eslint.boundaries.config.mjs`
（不需要加 ignore）、任何业务包源码、任何测试。

## 验收

### 1. `workspace-tools:dsh-compat` 退出码 0（ast-grep 规则对现有包全跑）

```console
$ cd /home/xirizhi/work/worktrees/dsh-plugins/k9
$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache
> node tools/check-dsh-compat.mjs

DSH compatibility check ok: 13 packages accept 0.3.0-rc.1, 0.3.0-rc.3, 0.3.0-rc.4; 566 source files scanned by ast-grep, 0 unguarded removed-API calls

 NX   Successfully ran target dsh-compat for project workspace-tools
  Run duration:      265ms
EXIT=0
```

- 13 个包（旧八包 + devtools / protocol / remote-engine / mobile-plugin / test-fixtures）全过。
- 真实守卫调用（3 处）确实在扫：`packages/dsh-context-domains/lib/http.js:508`、
  `packages/dsh-horon/index.js:1147`、`packages/dsh-archify-projects/src/host/http.ts:149`；
  对应的守卫规则各命中 1 条 info（505/1146/148 行），所以 0 error。若守卫失效，verify 会红。
- 文件数 566 = 构建后的 archify `lib/` 也进了扫描（旧脚本 `SKIP_DIRS` 本就不含 `lib`，行为未变）；
  干净未构建时是 548。
- 直接跑 `pnpm exec ast-grep scan -c tools/rules/sgconfig.yml packages` 会看到 3 条 error（都是
  被守卫的调用）+ 3 条 info 守卫——守卫是文件级 feature-detect，ast-grep 规则表达不了，
  由 `check-dsh-compat.mjs` 放行；这是有意的两层（详见 `tools/rules/README.md`）。验证入口是
  `workspace-tools:dsh-compat`。

### 2. 误报修掉了（副本 `/tmp/k9-copy`，从工作树复制后验证）

副本里写 `packages/k9-probe/sample.ts`，先只放注释 + 字符串（四个旧 API 名），再放真实调用：

```console
# A) 注释 + 字符串：扫描不报
$ ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml --json=compact --include-metadata packages/k9-probe
[]
EXIT=0

$ node tools/check-dsh-compat.mjs
DSH compatibility check ok: 13 packages accept ...; 549 source files scanned by ast-grep, 0 unguarded removed-API calls
EXIT=0
```

```console
# B) 真实调用：扫描必须报
$ ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml --json=compact --include-metadata packages/k9-probe
[{"text":"connection.requestRejection(req)","range":{"start":{"line":3,...}},...,"ruleId":"dsh-compat/request-rejection-ts","severity":"error",...,"metadata":{"api":"request-rejection","guard":"request-rejection"}}]
EXIT=1

$ node tools/check-dsh-compat.mjs
DSH compatibility check failed:
  - packages/k9-probe/sample.ts:4: DSH 0.3 removed connection.requestRejection; feature-detect it and fail closed when neither it nor peer exists
EXIT=1
```

```console
# C) 带 feature-detect 守卫：脚本放行（守卫规则本身仍命中 1 条 info）
$ node tools/check-dsh-compat.mjs
DSH compatibility check ok: ...; 549 source files scanned by ast-grep, 0 unguarded removed-API calls
EXIT=0

$ ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml --json=compact --include-metadata packages/k9-probe
info dsh-compat/guard-request-rejection-ts line 3
error dsh-compat/request-rejection-ts line 4
```

注：A 的 `sample.ts` 内容含 `connection.requestRejection(req)` / `tools.definitions()` /
`ReactDOM.render(root)` / `findDOMNode(node)` 的注释、单引号字符串与模板字符串；B 的真实调用
是 `return connection.requestRejection(req)`。旧正则脚本在 A 会误报（`.requestRejection(` 出现在
注释/字符串里）。

提交后在干净 `git clone` 里复跑同样三例，结果一致：A 原始扫描 `[]` / 脚本 exit 0；
B 原始扫描 1 条 `dsh-compat/request-rejection-ts` error / 脚本 exit 1（`packages/k9-probe/sample.ts:3`）。

### 3. 边界规则覆盖新目录（副本 `/tmp/k9-copy` 里造越界）

```console
$ cd /tmp/k9-copy
$ ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs packages apps modules libs
  error module-no-cross-import-k9-probe-a: modules/k9-probe-a/index.js → modules/k9-probe-b/index.js
  error client-not-to-host: modules/k9-probe-a/src/client/page.js → modules/k9-probe-a/src/host/core.js
  error client-no-node-builtin: libs/k9-probe-browser/client/page.js → fs

x 3 dependency violations (3 errors, 0 warnings). 1448 modules, 5909 dependencies cruised.
EXIT=3
```

造的样例：
- `modules/k9-probe-a/index.js` → `../k9-probe-b/index.js`（跨模块 import；同时 import 了同模块的
  `./self.js`，**没有**被报，说明同模块内 import 放行）
- `modules/k9-probe-a/src/client/page.js` → `../host/core.js`（浏览器层引宿主层）
- `libs/k9-probe-browser/client/page.js` → `node:fs`（浏览器层引 node 内置）

提交后在干净 `git clone` 里复跑同样样例：3 errors、exit 3（`1450 modules, 5912 dependencies`）。

绿色基线（工作树，无这些样例）：

```console
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
✔ no dependency violations found (1441 modules, 5905 dependencies cruised)
EXIT=0
```

### 4. 八个包 verify 退出码 0（≥ 902 测试）；selftest 5/5

```console
$ pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache
 NX   Successfully ran target verify for 8 projects and 12 tasks they depend on
  Run duration:      39.0s
  Cache:             Skipped (--skip-nx-cache)
EXIT=0
```

测试计数（全部 0 fail / 0 skip / 0 todo）：

| 包 | 测试 |
| --- | --- |
| dsh-cockpit | 15 |
| dsh-leftpanel | 69 |
| dsh-design-system | 14 |
| dsh-context-domains | 34 |
| dsh-horon | 83 |
| dsh-plugin-updater | 360 |
| dsh-credentials-vaultwarden | 110 |
| dsh-archify-projects | 217（vitest：`Tests 217 passed (217)`） |
| 合计 | **902** |

```console
$ pnpm -s nx run workspace-tools:selftest --skip-nx-cache
[PASS] 1. tsconfig 预设（tsconfig.harness.json）
[PASS] 2. 类型感知 ESLint（经根 eslint.config.mjs 接线）
[PASS] 3. ast-grep（真实 DSH 兼容规则，tools/rules/） (34ms)
       坏样例命中 4 条 error 规则；注释/字符串 0 命中；守卫样例命中 1 条 info 守卫 + 1 条调用
[PASS] 4. Playwright（无头 Chrome 打开本地 file:// 页面）
[PASS] 5. ts-morph（读取仓库真实源文件的函数符号）

selftest 全部通过：5/5 组
EXIT=0

$ pnpm -s nx run workspace-tools:boundaries
workspace protocol check ok: 13 packages
✖ 11 problems (0 errors, 11 warnings)   # 存量 warning，0 error
 NX   Successfully ran target boundaries for project workspace-tools
EXIT=0
```

反向验证（selftest 第 3 组，红 → 绿）：往 `fixtures/dsh-compat/comment-string.ts` 临时加一个真实
`connection.requestRejection('req')` 调用：

```console
$ node tools/selftest/run.mjs
[FAIL] 3. ast-grep（真实 DSH 兼容规则，tools/rules/） (22ms)
       注释/字符串样例不应命中，实际 1 处：["dsh-compat/request-rejection-ts"]
selftest 失败 1/5 组：3. ast-grep（真实 DSH 兼容规则，tools/rules/）
EXIT=1

# 还原 fixture 后
selftest 全部通过：5/5 组
EXIT=0
```

### 5. `workspace-tools:deps` 输出与耗时

```console
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
> dirs=''; for d in packages apps modules libs; do [ -d "$d" ] && dirs="$dirs $d"; done; pnpm exec depcruise -C --config tools/depcruise.config.mjs $dirs

✔ no dependency violations found (1441 modules, 5905 dependencies cruised)

 NX   Successfully ran target deps for project workspace-tools
  Run duration:      2.0s
  Cache:             Skipped (--skip-nx-cache)

real 0m2.287s
EXIT=0
```

`depcruise` 本体约 2.0s；`nx` 缓存命中时 < 0.1s。已挂进 `nx.json` 的
`verify.dependsOn`，八个包 verify 都会跑它。

## 说明 / 取舍

1. **守卫语义**：旧脚本按文件判断 feature-detect（`typeof ... requestRejection === 'function'` /
   `tools.getAll`）；新实现保留同样粒度，守卫规则是同一套 ast-grep 规则里的 `info` 级命中，
   由 `check-dsh-compat.mjs` 按「文件 + 守卫种类」放行对应 error。不是白名单、不是正则扫注释。
2. **archify 那份配置**：选择「指向公共配置」（`export { default } from '../../tools/depcruise.config.mjs'`），
   不删——因为 `package.json` 的 `deps:check` 还引用它，而 `package.json` 不在 K9 地界。
   包内跑法（cwd=包根，`lib src`）与全仓跑法（cwd=仓库根，`packages apps modules libs`）共用一份规则。
3. **新增的 modules 规则**：除了 archify 的五条，公共配置按 `modules/` 现读目录生成
   `module-no-cross-import-<name>`（模块之间不许互相 import，对应 `modules/README.md` 的约定与
   验收 3 的「modules/* 互相 import」例子）；没有模块目录时规则集为空，不影响当前仓库。
4. **存量循环豁免**：`packages/dsh-mobile-plugin/lib/shell/device-ota.js ↔ manager.js` 是既有循环
   （提交 `fcd2f74`），K9 地界不能改 mobile-plugin 源码；`no-circular` 对这两个文件做了窄豁免，
   详见 `BLOCKED.md` 第 1 条。除此之外循环仍报错。
5. **规则文件按语言拆分**：ast-grep 的 `language` 绑定扩展名（TypeScript=.ts/.mts/.cts，
   JavaScript=.js/.mjs/.cjs/.jsx，Tsx=.tsx），所以 4 条 API × 3 语言 = 12 个规则文件；
   `tools/rules/sgconfig.yml` 的 `ruleDirs` 指向 `tools/rules/dsh-compat`。
6. **进程**：没有起 DSH、没有起常驻服务；Playwright 用无头 Chrome 跑完即关；副本验证在 `/tmp`，
   不写入主工作区。

## 第二轮（检查退回 F1–F7 的修复与证据）

提交基于 `becf505`（`0b678ed` + 检查报告），不含 K13/K3/K7 的合并（原因见 `BLOCKED.md` 第 5 条）。

### F1 可选链漏报（修复）

4 条 API 规则补了 `$OBJ?.method(...)` / `$OBJ?.method?.(...)` / `method?.(...)` 形状
（`find-dom-node` 另含无对象前缀的 `findDOMNode?.(...)`）；`optional-chain.ts` fixture 守
6 条命中（`connection?.requestRejection('req')`、`connection.requestRejection?.('req')`、
`tools?.definitions()`、`tools?.definitions?.()`、`ReactDOM?.render`、`node?.findDOMNode()`）。

副本（`/tmp/k9-final-copy2`，`packages/k9-probe/opt.ts`）：
```
$ node tools/check-dsh-compat.mjs
DSH compatibility check failed:
  - packages/k9-probe/opt.ts:5: DSH 0.3 removed tools.definitions(); use tools.getAll(scope) with a 0.2 fallback
  - packages/k9-probe/opt.ts:4: DSH 0.3 removed connection.requestRejection; feature-detect it and fail closed when neither it nor peer exists
EXIT=1

$ ast-grep scan -c tools/rules/sgconfig.yml --json=compact packages/k9-probe
dsh-compat/request-rejection-ts line 4
dsh-compat/tools-definitions-ts line 5
```

### F2 `client-no-node-builtin` 漏子路径（修复）

规则改为 `^(node:)?(fs|path|os|child_process|crypto|url)(/|$)`（保留 `dependencyTypes: ['core']`；
depcruise 会把 `node:fs/promises` 归一成 `fs/promises`）。selftest 第 3 组加
`fixtures/depcruise/node-builtin/client/page.mjs`，断言 `fs/promises` 与 `path/posix` 都被报。

副本（`libs/k9-probe-browser/client/page.mjs` 引 `node:fs`、`node:fs/promises`、`node:path/posix`）：
```
$ depcruise -C --config tools/depcruise.config.mjs packages apps modules libs
  error no-circular: libs/k9-ota/lib/shell/device-ota.js → 
      libs/k9-ota/lib/shell/manager.js →
      libs/k9-ota/lib/shell/device-ota.js
  error client-no-node-builtin: libs/k9-probe-browser/client/page.mjs → path/posix
  error client-no-node-builtin: libs/k9-probe-browser/client/page.mjs → fs/promises
  error client-no-node-builtin: libs/k9-probe-browser/client/page.mjs → fs
x 4 dependency violations (4 errors, 0 warnings). 1447 modules, 5913 dependencies cruised.
EXIT=4
```

### F3 `deps` 的 Nx 缓存 inputs 缺 `modules/**`、`libs/**`（修复）

`tools/project.json` 的 `deps.inputs` 补 `modules/**`、`libs/**` 的源码 glob（各带
node_modules/dist/coverage 排除）；`dsh-compat.inputs` 补
`packages/dsh-archify-projects/lib/**`。副本里把 deps 命令替换为 `./node_modules/.bin/depcruise`
（避免副本 pnpm 重装），验证 Nx 缓存失效：
```
# 基线 --skip-nx-cache 写入缓存：✔ no dependency violations found (1443 modules, 5908 dependencies)
$ nx run workspace-tools:deps                  # 加 modules/k9c-a → k9c-b 后，不 skip cache
  error module-no-cross-import-k9c-a: modules/k9c-a/index.js → modules/k9c-b/index.js
 NX   Running target deps for project workspace-tools failed
EXIT=1                                          # 不再命中缓存

$ nx run workspace-tools:deps                  # 改为 libs/k9c-lib/client/page.mjs 引 node:fs
  error client-no-node-builtin: libs/k9c-lib/client/page.mjs → fs
EXIT=1
```

### F4 archify verify 不跑 `workspace-tools:deps`（修复）

`packages/dsh-archify-projects/project.json` 的 `verify.dependsOn` 加 `workspace-tools:deps`
（lead 授权的 K9 地界外改动）：
```
$ nx show project dsh-archify-projects --json | .targets.verify.dependsOn
["build","artifact:check","typecheck","lint","format:check","deps:check","test",
 "workspace-tools:boundaries","workspace-tools:dsh-compat","workspace-tools:deps",
 "workspace-tools:mobile-runtime","workspace-tools:selftest"]

$ nx run dsh-archify-projects:verify
NX   Running target verify for project dsh-archify-projects and 12 tasks it depends on:
✔  nx run workspace-tools:selftest
✔  nx run workspace-tools:deps
✔  nx run workspace-tools:dsh-compat
NX   Successfully ran target verify for project dsh-archify-projects and 12 tasks it depends on
```

### F5 循环豁免收窄（修复）

`no-circular` 的 `from.pathNot` 改为
`^packages/dsh-mobile-plugin/lib/shell/(device-ota|manager)\.js$`（锚定根 + 精确两个路径）。
selftest 第 3 组同时跑两个 fixture/正对照：
- `fixtures/depcruise/circular/lib/shell/device-ota.js ↔ manager.js` 必须报 `no-circular`（上面 F2 副本输出可见 `libs/k9-ota` 同名环被报）；
- 真实 `packages/dsh-mobile-plugin/lib/shell` 仍 exit 0（`✔ no dependency violations found (30 modules, 48 dependencies cruised)`）。

### F6 selftest 覆盖不全（修复）

- 规则清单自检：`tools/rules/dsh-compat` 必须恰好有 18 个 `.yml`（4 API × 3 语言 + 2 守卫 × 3 语言）。
- 新增 `bad.js`、`bad.tsx`（分别断言 `-js` / `-tsx` 4 条规则）、`guarded-tools.ts`（断言
  `guard-tools-get-all-ts` info + `tools-definitions-ts` 调用）、`optional-chain.ts`。
- 副本删掉全部 JS/TSX 规则 + `guard-tools-get-all-ts.yml` 后：
```
剩余规则文件：5
[FAIL] 3. 真实规则（ast-grep dsh-compat + depcruise 边界） (1ms)
       规则清单不对：实际 ["find-dom-node-ts.yml",...5 个...]，期望 [...18 个...]
selftest 失败 1/5 组：3. 真实规则（ast-grep dsh-compat + depcruise 边界）
EXIT=1
```

### F7 `.mts/.cts` 门禁不扫（修复）

`check-dsh-compat.mjs` 的 `SOURCE_EXTENSIONS` 加 `.mts`、`.cts`（规则本来就把它们归到 `-ts`）；
`tools/rules/README.md` 写明扫描扩展名。副本里放 `a.mts`/`b.cts` 真实调用：
```
DSH compatibility check failed:
  - packages/k9-probe/a.mts:2: DSH 0.3 removed connection.requestRejection; ...
  - packages/k9-probe/b.cts:2: DSH 0.3 removed tools.definitions(); ...
EXIT=1
```

### 第二轮最终门禁输出

```console
$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache
DSH compatibility check ok: 13 packages accept 0.3.0-rc.1, 0.3.0-rc.3, 0.3.0-rc.4; 566 source files scanned by ast-grep, 0 unguarded removed-API calls
NX Successfully ran target dsh-compat for project workspace-tools   Run duration: 245ms   EXIT=0

$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
✔ no dependency violations found (1441 modules, 5905 dependencies cruised)
NX Successfully ran target deps for project workspace-tools   Run duration: 2.2s   real 2.262s   EXIT=0

$ node tools/selftest/run.mjs
[PASS] 3. 真实规则（ast-grep dsh-compat + depcruise 边界） (1286ms)
       规则清单 18 个 yml 齐；bad.ts/js/tsx 各命中 4 条；可选链 6 条命中；注释/字符串 0 命中；两种守卫均命中；depcruise 报 fs/promises + path/posix，libs 同名循环仍报、mobile-plugin 存量豁免
selftest 全部通过：5/5 组   EXIT=0

$ pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache
NX Successfully ran target verify for 8 projects and 12 tasks they depend on   Run duration: 39.4s   EXIT=0
测试 15/69/14/34/83/360/110/217 = 902，ℹ fail 0 / skipped 0 / todo 0
```
