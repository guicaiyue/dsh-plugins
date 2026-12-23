# K8 检查结论：**要加限定条件**

生成器、演练脚本、skill 的本体都真能跑：dry-run 不落盘、真生成 9 个文件、加页面、删模块逐字节还原、撞车拒绝、反向验证红→绿都复现了。**但「生成出来就通过全部门禁」这句话在合入集成分支后不成立**：`add-module <id>` 会让 `packages/dsh-harness` 的 2 条 kernel 测试失败，`pnpm agent:verify` 变成 6/7（集成分支基线已把 `dsh-harness` 纳入范围，K8 工作树里它不在范围，所以 K8 自己的验收没看见）。另有 3 条文档口径不准（页面基线、基线包数、`data-harness-page` 说法）。

必须加的条件（按重要性）：

1. **先修 `packages/dsh-harness/test/kernel.test.mjs` 再让人加模块**：它硬编码「只有 shell/memory 两行」，而 `src/kernel.ts` 从生成的 `HOST_ROWS` 算 `missingRowNames`，任何新模块都会让它红（见 §7）。不修，M2 第一次 `add-module` 就会把 `pnpm agent:verify` 打红。
2. **`mod-*` 不在测试数棘轮里**（K8 的 BLOCKED §1，集成分支仍未处理）：删掉生成的测试，`mod-probe:verify` 和 `pnpm agent:verify` 都还是绿。验收 5 的「证明生成的测试在基线里」在仓库里不成立，只在副本里模拟得出红。
3. **`add-module` 后根 `pnpm verify` 会红**（K8 的 BLOCKED §2，集成分支仍未处理）：接口清单 `inject` 36→37；`dsh-api:verify` exit 1。`agent:verify` 不含这道 check，所以 K8 验收看不到。
4. **`skills/harness/SKILL.md` 有三处与现状不符**：基线写「八个旧包 902」而集成分支已是 10 包 1021；页面基线那段对生成页面是错的；门禁名写成 `tools:selftest`（现在是 Nx 项目 `tools` 的名字，真正的门禁叫 `workspace-tools:selftest`）。

检查对象：工作树 `/home/xirizhi/work/worktrees/dsh-plugins/k8`（`wp/k8`，HEAD `b6ce75c`；开发提交 `aa91571`、`a1ed8c2`、`b6ce75c`），集成分支 `refactor/harness`（HEAD `ffd30f1`）。
检查方法：所有会落盘的探测都在 `/home/xirizhi/work/tmp/2026-12-23/chk-k8/` 下的副本里做（`git ls-files` 导出 + `pnpm install --offline --frozen-lockfile`）；工作树里只跑只读命令（`git`、`agent:context`）。**没启动 DSH、没开端口、没读写 `~/.dsh`、没改开发文件、没 push**。复跑脚本：`check/run-check.sh`（最后一次运行 0 失败，见文末）。

---

## 1. 探测 1：真生成 → 门禁（副本）

```
$ pnpm -s nx g tools:add-module probe --dry-run
CREATE modules/probe/module.json
...（共 9 个 CREATE）
NOTE: The "dryRun" flag means no changes were made.
EXIT=0   # modules/probe 不存在；三份装配产物 sha256 与生成前相同

$ pnpm -s nx g tools:add-module probe
CREATE modules/probe/module.json
CREATE modules/probe/project.json
CREATE modules/probe/tsconfig.json
CREATE modules/probe/src/host/index.ts
CREATE modules/probe/src/client/ProbePage.tsx
CREATE modules/probe/test/probe.module.test.mjs
CREATE modules/probe/test/probe.host.test.mjs
CREATE modules/probe/README.md
CREATE modules/probe/AGENTS.md
harness-manifest: 已重写 3 个文件
EXIT=0
```

| 门禁（副本，带 probe） | 结果 |
| --- | --- |
| `pnpm -s nx run dsh-harness:manifest:check` | exit 0 · `harness-manifest:check ok` |
| `pnpm -s nx run mod-probe:verify` | exit 0 · `ℹ tests 4 / pass 4 / fail 0`（typecheck + 2 个测试文件） |
| `pnpm -s nx run dsh-harness:build` | exit 0 · `lib/index.js + 3 个模块行入口；dist 入口 client.js + 块 client.MemoryPage.js, client.ProbePage.js, client.ShellPage.js；页面 3 个，require.async 3 处` |
| `pnpm agent:verify` | exit 0 · `7/7 道门禁通过；8 个包 902 个测试` |
| `pnpm exec eslint modules` | exit 0（无输出） |
| `pnpm -s nx run workspace-tools:deps --skip-nx-cache` | exit 0 · `no dependency violations found (1488 modules, 6013 dependencies cruised)` |
| `pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache` | exit 0 · `14 packages accept 0.3.0-rc.1, 0.3.0-rc.3, 0.3.0-rc.4; 577 source files scanned` |
| `node libs/dsh-api/scripts/inventory.mjs --check` | **exit 1**：`"total": 123` vs `122`，`inject 37` vs `36`（见 §2） |
| `pnpm -s nx run dsh-api:verify --skip-nx-cache` | **exit 1**：`inventory:check FAILED` |

要点：

- **`agent:verify` 的 `nx-verify` 范围是基线里的包，`mod-probe` 不在其中**：输出明写 `nx-verify — exit=0 · 8 个包 · 902 tests`，生成的 4 条测试没进汇总。所以「生成后 agent:verify 退出码 0」在 `wp/k8` 上是**空过**（不跑模块的测试也能 0）。K8 的 RESULT 已如实写了这点（BLOCKED §1）。
- 生成器写的宿主入口是 `export const inject = ['webServer']` + `ctx.webServer.register(...)`，没有 `ctx.get(...)`；清单漂移的是 `inject` 那一条（`inject 36 → 37`），与 K8 的 BLOCKED §2 描述一致。
- 生成的 `module.json` 字段、`project.json` 的 tag（`type:module` / `stack:typescript`）、`tsconfig.json`（继承 `tsconfig.harness.json`、`jsx: react-jsx`、`types: []`、`lib: ES2022/DOM/DOM.Iterable`）、宿主入口导出（`name` / `inject` / `INFO_PATH` / `apply`）与 `modules/shell`、`modules/memory` 同形；`project.json` 多了 `test` / `verify` 两个 target（示例模块只有 `typecheck`），是加法。生成的 `AGENTS.md` / `README.md` 里的路径与命令都对得上仓库。
- 产物里 `require.async` 的代码引用 = 页面数（3/4/2 处，与 build 检查一致）。直接 `grep -o 'require\.async' dist/client.js` 会数到 5（多的一处在文件头注释里），不是计数错。

## 2. 探测 7 附带：接口清单（生成模块 → 根 `verify` 红）

```
$ node libs/dsh-api/scripts/inventory.mjs --check
inventory:check: libs/dsh-api/api-inventory.json: 与源码生成结果不一致，第 34 行
    - 期望:     "total": 123,
    + 实际:     "total": 122,
inventory:check: libs/dsh-api/dsh-api.md: 与源码生成结果不一致，第 12 行
    - 期望: - 使用处总数：**123**（service 27 · inject 37 · event 13 · slot 36 · page 10）
    + 实际: - 使用处总数：**122**（service 27 · inject 36 · event 13 · slot 36 · page 10）
inventory:check FAILED
EXIT=1
$ pnpm -s nx g tools:remove-module probe
$ node libs/dsh-api/scripts/inventory.mjs --check
dsh-api inventory: 122 uses / 51 names (uses: service 27, inject 36, event 13, slot 36, page 10; ...); roots=packages,modules,libs
inventory:check ok
EXIT=0
```

`dsh-api:verify` = `inventory.mjs --check && tsc ...`，所以**加模块期间根 `pnpm verify`（`nx run-many -t verify`）会红**，删掉模块后恢复。K8 的 BLOCKED §2 已写；这是口径问题不是生成器 bug，但主会话需要定：生成器收尾提示已有 `--write` 指引，但「生成完就全绿」不成立。

## 3. 探测 2：加页面

```
$ pnpm -s nx g tools:add-page probe probe-page
[生成器] 模块 probe 加了页面：
  页面 key   harness-probe-page
  组件       modules/probe/src/client/ProbePagePanel.tsx（导出 ProbePagePanel）
  标签       Probe Page（order 93）
  测试       modules/probe/test/probe-page.page.test.mjs
CREATE modules/probe/src/client/ProbePagePanel.tsx
CREATE modules/probe/test/probe-page.page.test.mjs
UPDATE modules/probe/module.json
harness-manifest: 已重写 1 个文件   # src/generated/modules.ts
EXIT=0
```

- `module.json` 的 `pages` 从 1 条变 2 条（`harness-probe` order 92 / `harness-probe-page` order 93，order 是 number）。
- `manifest:check` exit 0；`mod-probe:verify` `tests 6 / pass 6 / fail 0`；`agent:verify` 7/7。
- `dsh-harness:build`：`页面 4 个，require.async 4 处`；`dist/` 多了 `client.ProbePagePanel.js`（块名 = 组件文件名）。
- schema 参数名：`module`（argv 0）、`pageId`（argv 1）、`label`、`order`；`pnpm nx g tools:add-page probe probe-page` 位置参数可用。
- `--order 77` 实测被 Nx 按 schema 转成 number（`typeof order === 'number'`），页面测试的 `typeof page.order === 'number'` 通过。
- `--dry-run`（add-module / add-page）都不落盘：目录/文件不建，三份产物与 `module.json` 哈希不变。

## 4. 探测 3：删除与逐字节还原

```
$ pnpm -s nx g tools:remove-module probe
DELETE modules/probe
harness-manifest: 已重写 3 个文件
EXIT=0

$ sha256sum 三份装配产物（生成前 → 删除后）
26958312d7af93ae79fbe63bb8d42a847d5fd08b4d9de5976f554a4e303ffb27  packages/dsh-harness/cordis.patch.yml
e682e875d5b9be34ddf087a2f1518a468a5e3b91aec62649e829691db996627d  packages/dsh-harness/package.json
cc74ad40acfe3b80ef41cf5ef5752ccf3c358314ed98414dd789e88433227f10  packages/dsh-harness/src/generated/modules.ts
（生成前与删除后完全相同）
```

- `modules/probe` 不存在，`modules/` 只剩 `memory`、`shell`（+ `README.md`）。
- `manifest:check` exit 0；`dsh-harness:build` `2 个模块行入口；页面 2 个，require.async 2 处`；`agent:verify` 7/7 902；`inventory:check ok`。
- `remove-module shell --dry-run` → exit 1 `shell 是 M1 的示例模块，默认不删`；`memory` 同样；两个目录都还在。`remove-module` 对不存在模块也拒绝（`modules/<id>/module.json 不存在`，自测覆盖）。

## 5. 探测 4：反向验证（自己重做，红 → 绿）

**(a) 改坏生成的宿主行**（副本里 `auth: 'anonymous'` → `'required'`）：

```
$ pnpm -s nx run mod-probe:verify --skip-nx-cache --outputStyle=static
✖ apply 注册一条匿名只读路由，并通过 ctx.effect 可清理
ℹ tests 6 / pass 5 / fail 1
EXIT=1
# 还原后：ℹ tests 6 / pass 6 / fail 0，EXIT=0
```

**(b) 改坏生成器模板**（副本里 `templates.mjs` 的 `export const name = '${row}'` → `'${id}'`）：

```
$ pnpm -s nx run tools:test --skip-nx-cache --outputStyle=static
✖ add-module 建出清单/入口/页面/测试/README/AGENTS，并留 callback 重生成装配产物
✖ 宿主入口模板：行名、inject、匿名信息路由、apply 里注册
ℹ tests 22 / pass 20 / fail 2
EXIT=1
# 还原后：ℹ tests 22 / pass 22 / fail 0，EXIT=0
```

**(c) 删掉生成的测试**（副本里 `rm modules/probe/test/probe.host.test.mjs`）：

```
$ pnpm -s nx run mod-probe:verify --skip-nx-cache --outputStyle=static
ℹ tests 4 / pass 4 / fail 0        EXIT=0
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）
EXIT=0
```

即：**删生成的测试在仓库里不会红**（`mod-*` 不在基线范围）。K8 的 drill 用「副本 + 手改基线」模拟基线主人重录后的状态，我独立复跑过（默认 `TMPDIR=/tmp`）：

```
$ node tools/generators/drill.mjs --reverse
✔ 副本里把 mod-probe 补进基线 — expectedPerPackage['mod-probe']=4，合计期望 906
✔ agent:verify（生成测试还在 → 绿） — exit=0
[drill] 已删掉 modules/probe/test/probe.host.test.mjs（2 条用例）
✔ agent:verify（删掉生成的测试 → 必须红） — exit=1
    - [baseline-regression] (nx-verify) mod-probe: 测试数 2 < 基线期望 4（少了 2 个）
✔ 红的原因对得上（baseline-regression / verify-empty）
✔ agent:verify（还原后 → 绿） — exit=0
[drill] 结论：全部通过（用时 71.2s）
```

注意一个**环境坑**（不是 K8 的缺陷，但会让 drill 假红）：`drill --reverse` 继承 `TMPDIR`；若 `TMPDIR` 落在 `$HOME` 下，副本里 `dsh-horon` 的隔离测试 `packages/dsh-horon/tests/isolation.test.mjs:69`（"the database path is not under the real HOME"）会失败，drill 第一步 `agent:verify（生成测试还在 → 绿）` 就 exit 1。我先后用 `TMPDIR=/home/.../chk-k8/drilltmp` 复现了假红、用默认 `/tmp` 复现了全绿（上面的输出）。CI 里跑 drill 要让 `TMPDIR` 在 `/tmp` 下。

## 6. 探测 5：不覆盖已有 / 撞车拒绝

| 命令（副本） | 结果 |
| --- | --- |
| `add-module probe`（已存在） | exit 1 · `modules/probe 已存在（有目录就算撞车，避免覆盖别人的模块）` |
| `add-module shell` | exit 1 · `modules/shell 已存在…` |
| `add-page probe probe-page`（重复） | exit 1 · `名字撞车：页面 key harness-probe-page 已被占用；页面组件基名 ProbePagePanel 已被占用…；组件文件 … 已存在` |
| `add-page nope x` | exit 1 · `模块 nope 不存在（找不到 modules/nope/module.json）` |
| `add-page probe Zzprobe` / 非法 id | 自测覆盖：`kebab-case` 拒绝；`add-module Zzprobe` 同样拒绝 |
| `remove-module shell` / `memory`（无 `--force`） | exit 1 · 拒绝，目录未动 |

全部是**抛错退出 1**，没有静默覆盖或静默跳过；拒绝后模块文件 md5 未变。

## 7. 探测 7：集成分支（`refactor/harness`）上 `add-module` 之后的 `agent:verify` —— **本次最重要的发现**

K8 的 RESULT 与 BLOCKED 都没写这条。主会话把 `kernel`、`dsh-harness` 纳入 `tools/baseline/verify-baseline.json` 后（集成分支现在是 **10 个包 / 1021 个测试**），`agent:verify` 会真跑 `dsh-harness:verify`，而 `dsh-harness:verify` 包含 `dsh-harness:test`。在集成分支导出的副本里生成模块：

```
$ pnpm -s nx g tools:add-module probe          # exit=0
$ pnpm -s nx run dsh-harness:test --skip-nx-cache --outputStyle=static
✖ 行状态：全部活跃 → 三个行都在、两个模块都活跃；路由响应是 no-store JSON
✖ 行缺失 / 服务缺失 / 非 ACTIVE 状态：adopt 正确的判定
ℹ tests 15 / pass 13 / fail 2
EXIT=1
test at packages/dsh-harness/test/kernel.test.mjs:84:1
  AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
  + actual
  + [ 'dsh-harness/probe' ]
  - []
      at .../packages/dsh-harness/test/kernel.test.mjs:97:10
test at packages/dsh-harness/test/kernel.test.mjs:134:1
  （第 142 行 missingRowNames 期望 ['dsh-harness/memory']，实际多出 'dsh-harness/probe'）

$ pnpm agent:verify
agent:verify → FAIL
摘要: 6/7 道门禁通过；10 个包 1021 个测试（fail=2, skipped=0）；未通过：nx-verify
  gate         [fail] nx-verify  — exit=1 · 10 个包 · 1021 tests / 2 fail / 0 skip ...
  package      [fail] dsh-harness  — tests=15 · 基线 15 · fail=2
错误:
  - [tests-failed] (nx-verify) dsh-harness: 2 个测试失败（tests=15）
EXIT=1
```

删掉 probe 后恢复：

```
$ pnpm -s nx g tools:remove-module probe
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；10 个包 1021 个测试（fail=0, skipped=0）
EXIT=0
```

根因（file:line）：

- `packages/dsh-harness/src/kernel.ts:101` 用生成的 `HOST_ROWS` 拼 rows，`:136` 用 `rows.filter((row) => !row.present)` 算 `missingRowNames`；`MODULES` 同样来自 `src/generated/modules`。
- `packages/dsh-harness/test/kernel.test.mjs:14-15` 的假 loader 行只有 `ROOT`、`SHELL`、`MEMORY` 三行；`:97` 断言 `missingRowNames` 为 `[]`，`:142` 断言为 `['dsh-harness/memory']`。新模块的 `harness-probe` 行不在夹具里 → 被算成「缺失行」。
- K8 工作树当时基线是 8 包 902，`dsh-harness:verify` 不在 `agent:verify` 范围里，所以 K8 的验收 2/3 都看不到这个问题（我在 `wp/k8` 副本复跑也是 7/7 902，与开发贴的一致）。

结论：**这是「生成器产物 + 合入后的基线范围」之间的真实冲突**，不是 K8 生成器写错文件，但 K8 的「生成出来就通过全部门禁」在合入后为假。修法二选一（都不在 K8 地界）：让 `kernel.test.mjs` 的期望从 `HOST_ROWS`/`MODULES` 推（或夹具带上全部行），或者 `add-module` 顺带更新那两条断言——后者等于让生成器改 K6 的测试，不建议。

## 8. 探测 6：`skills/harness/SKILL.md` 逐条核对

**核对通过（命令/路径都真实存在且跑过）**：`pnpm nx g tools:add-module <id> [--dry-run]`、`tools:add-page <module> <page-id>`、`tools:remove-module <id>`、`pnpm agent:verify`、`pnpm -s nx run dsh-harness:manifest:write` / `:check`、`pnpm -s nx run mod-<id>:verify`、`pnpm -s nx run dsh-harness:build`、`pnpm -s nx run workspace-tools:boundaries`、`node libs/dsh-api/scripts/inventory.mjs --check`、`node tools/generators/drill.mjs --reverse`、`pnpm -s nx run tools:test`、`node --test modules/<id>/test`、`tools/harness-manifest/module.schema.json`、`libs/kernel/src/data-dir.ts`（`resolveModuleDataDir('probe')` → `$DSH_HOME/dsh-harness/modules/probe/`，包名 `@dsh-harness/kernel`）、`tools/baseline/record.mjs`（存在，未运行：会改基线，属 K1/主会话）、`packages/dsh-harness/tests/pages/`（Playwright，存在；未运行：要起隔离 DSH + 13187 端口）、`modules/README.md`、`../../AGENTS.md`。`tsconfig.harness.json` 的 strict 来自 `tsconfig.base.json:7`。

**三处与现状不符（真实文档问题）**：

1. **基线包数过时**：SKILL 第 100 行「现在还是八个旧包（…合计 902）」；集成分支 `tools/baseline/verify-baseline.json` 已是 **10 个包**（8 旧包 + `kernel` 104 + `dsh-harness` 15 = **1021**），SKILL 在集成分支上与 `wp/k8` 逐字节相同（`git diff refactor/harness wp/k8 -- skills/harness` 为空）。第 95、131 行的「基线八包」同样过时。这条直接影响读者判断「agent:verify 会不会跑我新模块相关的 harness 检查」——会跑 `dsh-harness:verify`（于是 §7 的 2 条红）。
2. **页面基线那段对生成页面是错的**：SKILL 第 111-115 行（以及 `templates.mjs:265-266` 的 AGENTS.md 模板、`add-page/index.mjs:102-105` 的收尾提示）说「加页面后重录 `packages/dsh-harness/tests/pages/baseline.json`（`K13_UPDATE_BASELINE=1 pnpm exec playwright test`），或至少知道它会因为页面清单变了而红」。实际：
   - `packages/dsh-harness/tests/pages/start-dsh.mjs:48-57` 的 `PACKAGES` 只装八个旧包，**不含 `dsh-harness`** → 生成模块的页面根本不会出现在那套驾驶舱里，baseline 不会变、也不会红；
   - 就算装了，`pages.spec.mjs:220-231` 的 `discoverBaseline()` 要求每个标签都能匹配 `page-catalog.mjs` 里的选择器，生成器不会往 `page-catalog.mjs` 加条目 → `K13_UPDATE_BASELINE=1` 会抛 `页面发现失败：标签「…」不匹配任何已知页面选择器`。
   这条我没跑 Playwright（要起 DSH + 端口，地界禁止），结论来自源码；SKILL 里「内容必须和生成器一致，不写没验证过的命令」，这条不满足。
3. **门禁名写错**：SKILL 第 88 行写「7 道门禁：selftest / boundaries / dsh-compat / tools:selftest / mobile-runtime / contract-guard / nx-verify」；`tools/agent/lib/verify.mjs:137-141` 与输出里的实际名字是 `agent:selftest`、`workspace-tools:boundaries`、`workspace-tools:dsh-compat`、`workspace-tools:selftest`、`workspace-tools:mobile-runtime`、`contract-guard:verify`、`nx-verify`。现在存在一个 Nx 项目就叫 `tools`（生成器），写 `tools:selftest` 会让人以为跑的是生成器的 selftest（实际是 `tools:test`）。

**另两处小口径**：

- `templates.mjs:108` 的注释说 `data-harness-page` 的值是「模块 id:页面 key」，「页面测试与 Playwright 按它找根元素」：Playwright 实际用 `page-catalog.mjs` 的选择器（如 `.dsg-root`），从不看 `data-harness-page`；且 `modules/shell`、`modules/memory` 用的是 `data-harness-page="shell"` / `"memory"`（没有冒号），生成的 `probe:harness-probe` 与示例模块不同形。不影响门禁（模块自己的测试断言新格式），但「形状对齐 shell/memory」不严格成立。
- `add-page` 收尾说「新页面会让每包测试数变多」：10 包基线里没有 `mod-*`，测试数不变（只有 `mod-<id>` 自己的用例数变）。

**`agent:context` 与 BLOCKED §5**（按主会话要求以集成分支为准）：

```
wp/k8 工作树：      pnpm -s agent:context skills/harness/SKILL.md → 0 篇文档 / 0 个 skill（复现 BLOCKED §5）
refactor/harness：  node tools/agent/cli.mjs context skills/harness/SKILL.md → 0 篇文档 / 1 个 skill
                    skill        skills/harness/SKILL.md  — repo-skill
```

即主会话在集成分支补的 `docs.mjs` repo-skill 发现生效；`wp/k8` 上还是 0 个 skill，我没有改 `tools/agent`。

## 9. 探测 8：`pnpm-workspace.yaml` 加 `- tools/generators`

- `git diff 32d1e44..HEAD -- pnpm-lock.yaml`：**空**；`pnpm-workspace.yaml` 只多 `+  - tools/generators` 一行。
- 副本里 `pnpm install --frozen-lockfile --offline --store-dir ~/.local/share/pnpm/store/v11 --config.package-import-method=copy`：exit 0；装完 `pnpm-lock.yaml` sha256 与工作树一致（`52e9f472…`）；`node_modules/tools -> ../tools/generators` 建出来了；`pnpm -s nx show projects` 里有 `tools`。
- 锁文件里没有 `tools/generators` 的 importer 条目（零依赖），与 `tools/generators/README.md` 的说法一致。

## 10. 探测 9：残留 / 进程 / 工作树状态

- `git status --porcelain | wc -l` = **0**（提交检查文件后）；`ls modules` = `memory README.md shell`；`find node_modules -maxdepth 3 -xtype l | wc -l` = 0；`node_modules/tools` 目标存在。
- 所有生成/删除/构建都在副本里做，副本已删；`drill --reverse` 的 `/tmp/k8-reverse-*` 副本由脚本自己删掉（我核对过 `/tmp` 无残留）。
- 我起的进程：全是同步的 `pnpm` / `node`，`NX_DAEMON=false`；收尾 `pgrep -af "drill.mjs|k8-reverse|tools/agent/cli.mjs|node --test"` 无匹配（见最后一条消息）。

## 11. K8 任务书验收逐条

| 验收 | 结论 | 证据 |
| --- | --- | --- |
| 1. `--dry-run` 列文件；不带它建出 `modules/probe/` | **过** | 9 个 CREATE；dry-run 不落盘、哈希不变 |
| 2. 生成后 `agent:verify` 0；`dsh-harness:build` 0 | **wp/k8 过；合入后不过** | wp/k8：7/7 902；集成分支：6/7，dsh-harness 2 fail（§7）。build 两边都 0 |
| 3. `add-page` 后 `agent:verify` 0 | **wp/k8 过** | 7/7；页面 4 块 / require.async 4 |
| 4. 删掉 `modules/probe` 后 `agent:verify` 0，仓库干净 | **过** | 三份产物逐字节还原；7/7 902（wp/k8）/ 7/7 1021（集成分支） |
| 5. 删生成的测试后 `agent:verify` 必须红 | **不成立（仓库里不红）** | 删测试后 7/7 902 绿；只在副本补基线后红（drill --reverse） |
| 6. 八包 verify 0（≥ 902） | **过** | 902 = 15+69+14+83+360+34+110+217 |
| 生成器自测 22 条 | **过** | 22/0/0；改坏模板 → 20/2 红 |

## 12. 给主会话的建议（必须遵守的规矩，每条一句）

1. **先修 `kernel.test.mjs` 的两条期望再让人跑 `add-module`**：期望从 `HOST_ROWS`/`MODULES` 推，或夹具带上全部行；否则 M2 第一个模块就会把 `agent:verify` 打红（§7）。
2. **把 `mod-*` 纳入棘轮**：让 `tools/baseline/record.mjs` 动态发现「带 `verify` 的 `mod-*`」，或给 `agent:verify` 加显式开关，否则删掉生成的测试没人拦（§5）。
3. **定接口清单口径**：要么允许生成器收尾跑 `inventory.mjs --write`（改 K3 地界），要么把骨架 `inject` 排除；否则加模块后根 `pnpm verify` 红（§2）。
4. **更新 `skills/harness/SKILL.md` 的过时数字与门禁名**：8 包 902 → 10 包 1021；`tools:selftest` → `workspace-tools:selftest`（§8）。
5. **改写页面基线那段**：K13 页面套件现在只装八个旧包、且 `page-catalog.mjs` 要手工加条目；生成页面的页面测试目前**没有**覆盖它的尺子，别让 SKILL 暗示「重录就完事」（§8）。
6. **统一 `data-harness-page` 的说法**：Playwright 用的是 `page-catalog.mjs` 选择器，不是这个属性；要么改注释，要么让生成页面标记与 shell/memory 同形（§8）。
7. **跑 `drill --reverse` 时让 `TMPDIR` 在 `/tmp` 下**：落在 `$HOME` 下会被 dsh-horon 的隔离测试假红（§5）。
8. **K8 的 BLOCKED 三条仍有效**：`mod-*` 基线、inventory 口径、`tools/README.md` 的「tools/* 不进 workspace」例外，M2 开工前需要落。

---

## 附：复跑

```bash
bash /home/xirizhi/work/worktrees/dsh-plugins/k8/docs/plan/checks/k8/check/run-check.sh
# RUN_INTEGRATION_CHECK=0 跳过 §7 的集成分支交叉验证（省 ~2 分钟）
# KEEP=1 保留副本与日志；默认只留日志（$CHK/rc/logs），副本删掉
```

最后一次运行（2026-12-23 17:46，先删掉旧副本、从零导出重跑）：**全部断言通过**，0 失败；其中 §7 的断言是「带 probe 必须红、删掉后恢复绿」，也是 PASS。完整输出在 `check/run-check.sh` 的运行记录里（本文件引用的数字与它一致）。
