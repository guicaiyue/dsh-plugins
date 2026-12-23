# K8 结果：生成器与规矩（加模块、加页面）

- 工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k8`，分支 `wp/k8`（基于 `refactor/harness` `32d1e44`）
- 实现提交：`aa91571`（`feat(K8): 加模块/加页面的 Nx 本地生成器 + harness skill`）
- 结果提交：本文件所在提交（`git log --oneline -2` 可见；含 drill 的红行打印）
- 只改了允许的路径：`tools/generators/**`（新增）、`skills/harness/**`（新增）、
  `pnpm-workspace.yaml`（加一行 `- tools/generators`）、`docs/plan/worklog/k8/**`。
  `modules/probe/` 只在演练时临时生成，**已删除**；`packages/dsh-harness` 的三份装配产物在删除后回到原样
  （`git status` 里没有它们）。没启动 DSH、没碰 `~/.dsh`、没动 `tools/baseline/`、`libs/`、根 `package.json`、
  `pnpm-lock.yaml`、`nx.json`。

## 交付了什么

| 文件 | 作用 |
| --- | --- |
| `tools/generators/package.json` | `name: "tools"`（集合名）+ `generators: "./generators.json"` + `main`（Nx 靠入口表找到这个本地插件） |
| `tools/generators/project.json` | Nx 项目 `tools`：`test`（22 条自测）、`verify`（包一层）、`drill`（演练） |
| `tools/generators/generators.json` | 三个生成器：`add-module` / `add-page` / `remove-module` |
| `tools/generators/add-module/{index.mjs,schema.json}` | 建 `modules/<id>/`（清单、宿主入口、页面、两个测试、README、AGENTS.md），落盘后重生成装配产物 |
| `tools/generators/add-page/{index.mjs,schema.json}` | 给已有模块加页面（组件 `<PageId>Panel`、`module.json` 登记、页面测试） |
| `tools/generators/remove-module/{index.mjs,schema.json}` | 删模块 + 复原装配产物（验收 4/5 需要；`shell`/`memory` 要 `--force`） |
| `tools/generators/lib/{naming,repo,templates,tree,harness}.mjs` | 命名/查重/模板/tree 助手/清单生成器接线 |
| `tools/generators/test/*.test.mjs` | 22 条自测：命名、模板、仓库查重、三个生成器在内存 tree 上的完整走位（不碰工作树） |
| `tools/generators/drill.mjs` | 演练：生成 → 四道门禁 → 加页面 → 再来 → 删除 → `agent:verify`；`--reverse` 做基线棘轮的红→绿 |
| `tools/generators/README.md` | 生成器怎么被 Nx 解析、产出什么、不代写什么、怎么改 |
| `skills/harness/SKILL.md` | 项目级 skill：这个仓库怎么加模块、加页面、怎么验（只写验证过的命令） |
| `pnpm-workspace.yaml` | `- tools/generators`（本地生成器必须是 workspace 包；零依赖 → `pnpm-lock.yaml` 零改动） |

生成器的形状与已有示例模块对齐：`module.json` / `project.json` / `tsconfig.json` / `src/host/index.ts` /
`src/client/*.tsx` / `README.md` 与 `modules/shell`、`modules/memory` 同形，另加 `AGENTS.md` 与 `node --test` 测试。

## 验收 1：`--dry-run` 列文件，不带它真建 `modules/probe/`

```
$ pnpm -s nx g tools:add-module probe --dry-run
 NX  Generating tools:add-module

[生成器] pnpm-workspace.yaml 已包含 `- modules/*`，无需改动

[生成器] 模块 probe 的对外标识：
  行 id      harness-probe        （module.json hostRows[0].id，用户按它单行开关）
  行名       dsh-harness/probe
  页面 key   harness-probe        （cockpit.page 插槽 key）
  信息路由   /api/harness/probe/info
  Nx 项目    mod-probe
  数据目录   $DSH_HOME/dsh-harness/modules/probe/（用 @dsh-harness/kernel 的 resolveModuleDataDir('probe')）

[生成器] 落盘后会重写这三份装配产物（dry-run 下不执行）：
  - packages/dsh-harness/cordis.patch.yml
  - packages/dsh-harness/package.json（exports + files）
  - packages/dsh-harness/src/generated/modules.ts
CREATE modules/probe/module.json
CREATE modules/probe/project.json
CREATE modules/probe/tsconfig.json
CREATE modules/probe/src/host/index.ts
CREATE modules/probe/src/client/ProbePage.tsx
CREATE modules/probe/test/probe.module.test.mjs
CREATE modules/probe/test/probe.host.test.mjs
CREATE modules/probe/README.md
CREATE modules/probe/AGENTS.md

NOTE: The "dryRun" flag means no changes were made.
# exit=0
$ test -d modules/probe && echo EXISTS || echo 'modules/probe 未被创建（dry-run 没落盘）'
modules/probe 未被创建（dry-run 没落盘）
```

原始输出：`evidence/dry-run.txt`。

```
$ pnpm -s nx g tools:add-module probe
…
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
  - packages/dsh-harness/cordis.patch.yml
  - packages/dsh-harness/package.json
  - packages/dsh-harness/src/generated/modules.ts
[生成器] probe 就绪。接着跑：
  pnpm -s nx run dsh-harness:manifest:check
  pnpm -s nx run mod-probe:verify
  pnpm -s nx run dsh-harness:build
  pnpm agent:verify
# exit=0
```

## 验收 2：生成 `modules/probe` 后 `pnpm agent:verify` 退出码 0；`dsh-harness:build` 退出码 0

```
$ pnpm agent:verify
$ node tools/agent/cli.mjs verify
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）

  gate         agent:selftest  — exit=0 · tests=26 fail=0 skipped=0 · 0.4s
  gate         workspace-tools:boundaries  — exit=0 · 12.3s
  gate         workspace-tools:dsh-compat  — exit=0 · 0.5s
  gate         workspace-tools:selftest  — exit=0 · 0.3s
  gate         workspace-tools:mobile-runtime  — exit=0 · 0.4s
  gate         contract-guard:verify  — exit=0 · 0.8s
  gate         nx-verify  — exit=0 · 8 个包 · 902 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 27.5s
  package      dsh-archify-projects  — tests=217 · 基线 217
  package      dsh-cockpit  — tests=15 · 基线 15
  package      dsh-context-domains  — tests=83 · 基线 83
  package      dsh-credentials-vaultwarden  — tests=110 · 基线 110
  package      dsh-design-system  — tests=14 · 基线 14
  package      dsh-horon  — tests=360 · 基线 360
  package      dsh-leftpanel  — tests=69 · 基线 69
  package      dsh-plugin-updater  — tests=34 · 基线 34
  baseline     tools/baseline/verify-baseline.json  — 每个包的测试数都与基线一致（录制于 2026-12-23T07:00:20.016Z）
EXIT=0
```

（`workspace-tools:boundaries` 12.3s、`nx-verify` 27.5s 是**真跑**的：加了 `modules/probe` 之后
这两个 target 的输入变了，Nx 缓存未命中。）

```
$ pnpm -s nx run dsh-harness:manifest:check
> node tools/harness-manifest/generate.mjs --check
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）
 NX   Successfully ran target manifest:check for project dsh-harness
# exit=0

$ pnpm -s nx run dsh-harness:build --outputStyle=static
…
harness build ok: lib/index.js + 3 个模块行入口；dist 入口 client.js + 块 client.MemoryPage.js, client.ProbePage.js, client.ShellPage.js；页面 3 个，require.async 3 处
 NX   Successfully ran target build for project dsh-harness and 1 task it depends on
# exit=0
$ ls packages/dsh-harness/dist | grep -v map
client.js  client.MemoryPage.js  client.ProbePage.js  client.ShellPage.js
```

模块自己的闸：

```
$ pnpm -s nx run mod-probe:verify --outputStyle=static
✔ module.json 与目录名一致，宿主行与页面都指向真实文件 (0.658442ms)
✔ 装配产物里有这个模块的行与页面（清单改了要重生成） (0.245192ms)
ℹ tests 4
ℹ pass 4
ℹ fail 0
> nx run mod-probe:typecheck
> tsc -p modules/probe/tsconfig.json
 NX   Successfully ran target verify for project mod-probe and 2 tasks it depends on
# exit=0
```

## 验收 3：再 `add-page probe probe-page`，`pnpm agent:verify` 仍 0

```
$ pnpm -s nx g tools:add-page probe probe-page
[生成器] 模块 probe 加了页面：
  页面 key   harness-probe-page        （cockpit.page 插槽 key）
  组件       modules/probe/src/client/ProbePagePanel.tsx（导出 ProbePagePanel）
  标签       Probe Page（order 93）
  测试       modules/probe/test/probe-page.page.test.mjs
CREATE modules/probe/src/client/ProbePagePanel.tsx
CREATE modules/probe/test/probe-page.page.test.mjs
UPDATE modules/probe/module.json
harness-manifest: 已重写 1 个文件
  - packages/dsh-harness/src/generated/modules.ts
# exit=0

$ pnpm -s nx run mod-probe:verify --outputStyle=static
ℹ tests 6
ℹ pass 6
ℹ fail 0
 NX   Successfully ran target verify for project mod-probe and 2 tasks it depends on
# exit=0

$ pnpm -s nx run dsh-harness:build --outputStyle=static
harness build ok: lib/index.js + 3 个模块行入口；dist 入口 client.js + 块 client.MemoryPage.js, client.ProbePage.js, client.ProbePagePanel.js, client.ShellPage.js；页面 4 个，require.async 4 处
# exit=0

$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）
…（八包计数同验收 2）
EXIT=0
```

## 验收 4：删掉 `modules/probe` 后 `pnpm agent:verify` 仍 0，仓库回到干净状态

```
$ pnpm -s nx g tools:remove-module probe
[生成器] 删除 modules/probe（含 module.json / 宿主行 / 页面 / 测试 / AGENTS.md）
DELETE modules/probe
harness-manifest: 已重写 3 个文件
  - packages/dsh-harness/cordis.patch.yml
  - packages/dsh-harness/package.json
  - packages/dsh-harness/src/generated/modules.ts
# exit=0

$ pnpm -s nx run dsh-harness:manifest:check
harness-manifest:check ok（… 均与模块清单一致）
# exit=0

$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）
  gate         workspace-tools:boundaries  — exit=0 · 11.7s
  gate         workspace-tools:selftest  — exit=0 · 3.2s
  gate         nx-verify  — exit=0 · 8 个包 · 902 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 30.6s
  baseline     tools/baseline/verify-baseline.json  — 每个包的测试数都与基线一致（录制于 2026-12-23T07:00:20.016Z）
EXIT=0
```

（上面这次是 `pnpm -s nx reset` 之后的**冷跑**：boundaries 11.7s、selftest 3.2s、nx-verify 30.6s。）

`git status` 只剩生成器与文档：

```
$ git status --porcelain
 M tools/generators/drill.mjs          # 本提交里的「红行打印」小改
?? docs/plan/worklog/k8/
$ git status --porcelain | wc -l
2
```

演练脚本（`evidence/drill.txt`，`--dry-run` 不落盘 → 生成 → 四道门禁 → 加页面 → 再来 → 删除 → `agent:verify`）：

```
$ node tools/generators/drill.mjs
✔ add-module --dry-run — exit=0（期望 0）
✔ dry-run 不落盘 — modules/probe 仍不存在
✔ add-module — exit=0（期望 0）
✔ manifest:check — exit=0（期望 0）
✔ mod-probe:verify — exit=0（期望 0）
✔ dsh-harness:build — exit=0（期望 0）
✔ agent:verify（模块后） — exit=0（期望 0）
✔ add-page probe-page — exit=0（期望 0）
✔ manifest:check（加页面后） — exit=0（期望 0）
✔ dsh-harness:build（加页面后） — exit=0（期望 0）
✔ agent:verify（加页面后） — exit=0（期望 0）
✔ remove-module — exit=0（期望 0）
✔ manifest:check（删除后） — exit=0（期望 0）
✔ agent:verify（删除后） — exit=0（期望 0）
✔ 演练后仓库回到干净状态 — modules/probe 已删除，装配产物已恢复
[drill] 开工前 git status：?? docs/plan/worklog/k8/
[drill] 现在 git status：?? docs/plan/worklog/k8/
[drill] 用时 40.0s
[drill] 结论：全部通过
# exit=0
```

## 验收 5：反向验证（删掉生成的测试 → `agent:verify` 必红）

**先说清楚口径**：默认范围下**不会**红 —— `agent:verify` 的测试数棘轮只覆盖
`tools/baseline/verify-baseline.json` 里登记的八个旧包，新模块 `mod-probe` 不在其中。
实测（probe 在，删掉 `modules/probe/test/probe.host.test.mjs` 的 2 条用例）：

```
$ rm modules/probe/test/probe.host.test.mjs
$ pnpm -s nx run mod-probe:verify --outputStyle=static
ℹ tests 2
ℹ pass 2
ℹ fail 0
# exit=0
$ pnpm agent:verify
…
  package      dsh-plugin-updater  — tests=34 · 基线 34
  baseline     tools/baseline/verify-baseline.json  — 每个包的测试数都与基线一致（录制于 2026-12-23T07:00:20.016Z）
# exit=0
```

所以红→绿在**副本**里演示：把 `mod-probe` 补进副本的基线（模拟基线主人重录之后的状态；
工作树的 `tools/baseline/verify-baseline.json` 一个字节没动），再删同一个测试：

```
$ node tools/generators/drill.mjs --reverse
[drill] 临时副本：/tmp/k8-reverse-2026-12-23T08-31-27-621Z
✔ 导出工作树到副本 — …（已跟踪 + 未跟踪，不含 node_modules/.git）
✔ 副本 pnpm install — exit=0（期望 0）
✔ 副本 add-module probe — exit=0（期望 0）
✔ 数生成模块的测试 — 4 条
✔ 副本里把 mod-probe 补进基线 — expectedPerPackage['mod-probe']=4，合计期望 906
✔ agent:verify（生成测试还在 → 绿） — exit=0（期望 0）

[drill] 已删掉 modules/probe/test/probe.host.test.mjs（2 条用例）
✔ agent:verify（删掉生成的测试 → 必须红） — exit=1（期望 1）
    摘要: 6/7 道门禁通过；9 个包 904 个测试（fail=0, skipped=0）；未通过：nx-verify
    - [baseline-regression] (nx-verify) mod-probe: 测试数 2 < 基线期望 4（少了 2 个）
✔ 红的原因对得上（baseline-regression / verify-empty） — 输出里有基线回归

[drill] 已还原 modules/probe/test/probe.host.test.mjs
✔ agent:verify（还原后 → 绿） — exit=0（期望 0）
[drill] 已删除副本 /tmp/k8-reverse-2026-12-23T08-31-27-621Z
[drill] 用时 70.2s
[drill] 结论：全部通过
# exit=0
```

**红 → 绿两段都在上面**：绿（生成测试在，exit 0）→ 红（`baseline-regression`，
`mod-probe: 测试数 2 < 基线期望 4`，exit 1）→ 绿（还原，exit 0）。
要让这棵树里也咬得住，需要基线主人把 `mod-*` 加进 `tools/baseline/record.mjs` 的 `PACKAGES` 并重录
——见 `BLOCKED.md` §1（K8 不越界改基线）。

## 验收 6：现有八个包 verify 退出码 0（≥ 902）

```
$ pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static
ℹ tests 15   (dsh-cockpit)
ℹ tests 69   (dsh-leftpanel)
ℹ tests 14   (dsh-design-system)
ℹ tests 83   (dsh-context-domains)
ℹ tests 360  (dsh-horon)
ℹ tests 34   (dsh-plugin-updater)
ℹ tests 110  (dsh-credentials-vaultwarden)
Tests  217 passed (217)   (dsh-archify-projects)
 NX   Successfully ran target verify for 8 projects and 12 tasks they depend on
# exit=0
```

合计 15+69+14+83+360+34+110+217 = **902**（与开工基线一致，只增不减；开工时也是 902）。

## 生成器自测（`pnpm -s nx run tools:verify`）

```
$ pnpm -s nx run tools:verify --outputStyle=static
> node --test tools/generators/test
ℹ tests 22
ℹ pass 22
ℹ fail 0
ℹ skipped 0
 NX   Successfully ran target verify for project tools and 1 task it depends on
# exit=0
```

自测用内存 tree（`tools/generators/test/fake-tree.mjs`）驱动三个生成器：断言会建哪些文件、内容对不对、
撞车会不会被拦住（`shell` 的行 id/页面 key/组件基名、非法 id、重复页面、受保护模块）；**不碰真实工作树**。

## 接口清单（`dsh-api:inventory:check`）—— 演练期间红，删掉后恢复

```
$ pnpm -s nx g tools:add-module probe && node libs/dsh-api/scripts/inventory.mjs --check
…
    - 期望:     "total": 123,
    + 实际:     "total": 122,
    源码变了就重跑 `node libs/dsh-api/scripts/inventory.mjs --write`。
inventory:check FAILED
# exit=1        （inject 使用处 36 → 37：模板里的 `export const inject = ['webServer']`）

$ pnpm -s nx g tools:remove-module probe && node libs/dsh-api/scripts/inventory.mjs --check
dsh-api inventory: 122 uses / 51 names (uses: service 27, inject 36, event 13, slot 36, page 10; …); roots=packages,modules,libs
inventory:check ok
# exit=0
```

这是接口清单的口径（新增了一条 `inject: webServer` 使用记录），不是 bug；K8 不代跑 `--write`
（会写 `libs/dsh-api/`，不在 K8 地界）。详见 `BLOCKED.md` §2。

## 边界 / 进程 / 环境

- 没启动 DSH、没连 127.0.0.1:13080 / :3080、没读写 `~/.dsh`、没碰 `dsh-dev`、没 `git push`、没全局安装。
- `drill.mjs --reverse` 只在 `/tmp/k8-reverse-*` 里跑 `pnpm install --offline`（显式指回本机 store、
  `package-import-method=copy`，不写 store）与 `node tools/agent/cli.mjs verify`；跑完 `rm -rf` 副本
  （上面输出里可见「已删除副本」），副本的 `NX_DAEMON=false`。
- 收尾核对：`pgrep -af "dsh web|tools/generators/drill|node --test"` → 无；`ss -ltn` 无 13187/13189；
  `/tmp/k8-*` 无残留（只剩我自己写的日志也删了）。
- `pnpm-workspace.yaml` 那一行不改锁文件：`pnpm install --frozen-lockfile` 通过、
  `pnpm install --lockfile-only` 报 `Already up to date`、`git diff pnpm-lock.yaml` 为空（实测）。

## 给接手的人

- 加模块 / 加页面：读 `skills/harness/SKILL.md`，跑 `pnpm nx g tools:add-module <id>` /
  `pnpm nx g tools:add-page <module> <page-id>`；改完按「验：改完模块要跑的四条」走。
- 生成器本身怎么改：`tools/generators/README.md`；改模板后跑 `pnpm -s nx run tools:verify` 与
  `node tools/generators/drill.mjs`。
- 待主会话决定：基线范围要不要纳入 `mod-*`（BLOCKED §1）；`skills/harness/SKILL.md` 要不要也放进
  `packages/dsh-harness/.dsh/skills/harness/` 才能被 `agent:context` 扫到（BLOCKED §5）；
  `tools/README.md` 补「例外」一句（BLOCKED §3）。
- `pnpm -s agent:context skills/harness/SKILL.md` 实测：`0 个 skill`（skill 发现只进 Nx 项目根，
  见 BLOCKED §5）；`tools/generators/README.md` 与 `modules/*/AGENTS.md` 模板里都指到了这份 skill。

---

# 第二轮（回应 K8 检查 `docs/plan/checks/k8/CHECK.md`）

- 先 `git merge refactor/harness`（`45ee13c`；基线已扩到 **10 包 1021** = 八旧包 902 + `kernel` 104 + `dsh-harness` 15，
  `.npmrc` 与 `tools/generators` 的 lockfile importer 都在了）
- 实现提交：`5654cfd`（`fix(K8): 合入集成分支后加模块不再让门禁红（kernel 期望/接口清单/bundle 断言/skill 口径）`）
- 结果提交：本文件所在提交
- 地界：按主会话第二轮的点名，改了 `packages/dsh-harness/test/kernel.test.mjs`、
  `tools/harness-manifest/test/bundle.test.mjs`；生成器现在会写 `libs/dsh-api/api-inventory.json` + `dsh-api.md`。
  其余 `tools/baseline/`、`tools/agent/`、`libs/dsh-api/scripts/`、根配置、锁文件一个字节没动（详见 BLOCKED §6）。

## 改了什么（逐条对检查意见）

| # | 检查意见 | 改法 |
| --- | --- | --- |
| 1 | `add-module` 后 `dsh-harness:test` 红（`kernel.test.mjs:97`/`:142` 写死 `ROOT`/`SHELL`/`MEMORY`） | `kernel.test.mjs` 的期望一律从 `src/generated/modules.ts` 的 `HOST_ROWS`/`MODULES`/`ROOT_ROW` 推导；夹具由生成表拼（`ALL_ROWS`）；`missingRowNames` 用「生成表里没给的那几行」算；新增一条「生成表里每一行都进 activeRowNames（加一行模块后自动覆盖，不写死清单）」+ 反向（漏一行必须点名）。6 → 7 条 |
| 2 | `add-module` 后 `dsh-api:inventory:check` 红（inject 36→37） | `tools/generators/lib/harness.mjs` 新增 `writeInventory()`：`node libs/dsh-api/scripts/inventory.mjs --write`。`add-module` / `add-page` / `remove-module` 的 callback 在 `generate.mjs` 之后都跑它；`--dry-run` 不跑（Nx 不执行 callback）。README / SKILL 写明 |
| 3 | `bundle.test.mjs` 只认 `require("react")` | 放宽成 `require("react")` **或** `require("react/jsx-runtime")` 任一（注释写明：用 hook 的块取前者，纯 JSX 的块取后者，都是宿主模块表给的） |
| 4 | SKILL 三处不准 | ① 基线：8 包 902 → **10 包 1021**（八旧包 902 + kernel 104 + dsh-harness 15），并说明 `dsh-harness`/`kernel` 在棘轮里、`mod-*` 不在；② 页面基线：改成「K13 只装八个旧包（`start-dsh.mjs` 的 `PACKAGES`）+ `page-catalog.mjs` 要手写条目 → 生成的新页面**不在**那套基线里，`K13_UPDATE_BASELINE=1` 也录不到，等 M2」；③ 门禁名：`tools:selftest` → `workspace-tools:selftest`，7 道门禁写全名 |
| 5 | 另两处小口径（CHECK §8） | `data-harness-page` 的注释改成「模块自己的测试按它找根元素；K13 的 Playwright 不看这个属性；shell/memory 单页用模块 id」；`add-page` 收尾提示改成「mod-`<id>` 不在 10 包基线里，测试数不变；新页面不在 K13 页面基线里」 |
| 6 | drill 补闸 + 还原比对 + TMPDIR | 演练补 `dsh-harness:test`、`dsh-api:verify`（加模块后/加页面后/删除后各一遍）；收尾比对 5 个生成物 sha256（三份装配产物 + 接口清单两份）；`--reverse` 副本强制落 `/tmp`（`$HOME` 下会被 dsh-horon 隔离测试假红） |

## 验收：集成分支上 `add-module probe` → 五道闸全绿

```
$ pnpm -s nx g tools:add-module probe
CREATE modules/probe/{module.json,project.json,tsconfig.json,README.md,AGENTS.md}
CREATE modules/probe/src/host/index.ts, modules/probe/src/client/ProbePage.tsx
CREATE modules/probe/test/probe.{module,host}.test.mjs
harness-manifest: 已重写 3 个文件
  - packages/dsh-harness/cordis.patch.yml
  - packages/dsh-harness/package.json
  - packages/dsh-harness/src/generated/modules.ts
dsh-api inventory: 123 uses / 51 names (uses: service 27, inject 37, event 13, slot 36, page 10; …)
inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md
# exit=0

$ pnpm -s nx run dsh-harness:manifest:check
harness-manifest:check ok（… 均与模块清单一致）                                   # exit=0

$ pnpm -s nx run mod-probe:verify --outputStyle=static
ℹ tests 4   ℹ pass 4   ℹ fail 0                                                  # exit=0

$ pnpm -s nx run dsh-harness:build --outputStyle=static
harness build ok: lib/index.js + 3 个模块行入口；dist 入口 client.js + 块 client.MemoryPage.js,
client.ProbePage.js, client.ShellPage.js；页面 3 个，require.async 3 处                 # exit=0

$ pnpm -s nx run dsh-harness:test --outputStyle=static
ℹ tests 16   ℹ pass 16   ℹ fail 0        # 7 条 kernel（含新覆盖）+ 9 条浏览器产物/清单检查  # exit=0

$ pnpm -s nx run dsh-api:verify --outputStyle=static
inventory:check ok                                                               # exit=0

$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；10 个包 1022 个测试（fail=0, skipped=0）
  gate         nx-verify  — exit=0 · 10 个包 · 1022 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 28.1s
  package      dsh-harness  — tests=16 · 基线 15，+1（基线可更新）
  package      kernel  — tests=104 · 基线 104
  baseline     [info] tools/baseline/verify-baseline.json  — 当前实际合计 1022 · 基线文件记的是 1021 ·
               1 个包实际数大于基线（dsh-harness 15→16） · 数字只许长不许退：比基线多即通过，基线 JSON 可另行重录
EXIT=0
```

**数字口径**：`mod-probe` 的 4 条测试**不在** `agent:verify` 的棘轮范围里（`mod-*` 还没进基线），
所以 `agent:verify` 看到的是 10 包 **1022** = 1021 + 新增的 1 条 kernel 用例，**不是 1025**。
`dsh-harness` 16 > 基线 15 → 通过并提示「基线可更新」（主会话重录即可，K8 不动 `tools/baseline/`）。

## 验收：`add-page probe probe-page` → 仍全绿

```
$ pnpm -s nx g tools:add-page probe probe-page
CREATE modules/probe/src/client/ProbePagePanel.tsx
CREATE modules/probe/test/probe-page.page.test.mjs
UPDATE modules/probe/module.json
harness-manifest: 已重写 1 个文件  - packages/dsh-harness/src/generated/modules.ts
inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md
# exit=0

$ pnpm -s nx run mod-probe:verify --outputStyle=static      → ℹ tests 6 / pass 6 / fail 0        # exit=0
$ pnpm -s nx run dsh-harness:build --outputStyle=static     → 4 个页面块（+ client.ProbePagePanel.js），require.async 4 处 # exit=0
$ pnpm -s nx run dsh-harness:test --outputStyle=static      → ℹ tests 16 / pass 16 / fail 0      # exit=0
$ pnpm -s nx run dsh-api:verify --outputStyle=static        → inventory:check ok                 # exit=0
$ pnpm agent:verify                                          → 7/7 · 10 包 1022                    # exit=0
```

## 验收：`remove-module probe` → 恢复，五个生成物逐字节回到 HEAD

```
$ pnpm -s nx g tools:remove-module probe
DELETE modules/probe
harness-manifest: 已重写 3 个文件 …
dsh-api inventory: 122 uses / 51 names (uses: service 27, inject 36, …)
inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md
# exit=0

$ for f in packages/dsh-harness/cordis.patch.yml packages/dsh-harness/package.json \
           packages/dsh-harness/src/generated/modules.ts \
           libs/dsh-api/api-inventory.json libs/dsh-api/dsh-api.md; do
    a=$(git show HEAD:$f | sha256sum | cut -d' ' -f1); b=$(sha256sum $f | cut -d' ' -f1)
    [ "$a" = "$b" ] && echo "同 $f" || echo "差 $f"; done
同 packages/dsh-harness/cordis.patch.yml
同 packages/dsh-harness/package.json
同 packages/dsh-harness/src/generated/modules.ts
同 libs/dsh-api/api-inventory.json
同 libs/dsh-api/dsh-api.md

$ pnpm -s nx run dsh-harness:manifest:check   → harness-manifest:check ok       # exit=0
$ pnpm -s nx run dsh-harness:build            → 2 个模块行入口 / 2 个页面块       # exit=0
$ pnpm -s nx run dsh-harness:test             → ℹ tests 16 / pass 16 / fail 0    # exit=0
$ pnpm -s nx run dsh-api:verify               → inventory:check ok               # exit=0
$ pnpm agent:verify                           → 7/7 · 10 包 1022                 # exit=0
```

## 红 → 绿（第二轮的三个「必须修」）

原始输出在 `evidence/round2-red-green.txt`。

### 1) kernel 期望写死 → 红，改从生成表推导 → 绿

```
# 用 HEAD 版 kernel.test.mjs + 已经生成 probe 的产物
$ node --test packages/dsh-harness/test
✖ 行状态：全部活跃 → 三个行都在、两个模块都活跃；路由响应是 no-store JSON
✖ 行缺失 / 服务缺失 / 非 ACTIVE 状态：adopt 正确的判定
ℹ tests 6   ℹ pass 4   ℹ fail 2
    actual: [ 'dsh-harness/probe' ],                     expected: []
    actual: [ 'dsh-harness/memory', 'dsh-harness/probe' ], expected: [ 'dsh-harness/memory' ]
旧 kernel.test 退出码: 1

# 换成修后的（期望从 HOST_ROWS / MODULES 推导）
$ node --test packages/dsh-harness/test
ℹ tests 7   ℹ pass 7   ℹ fail 0
新 kernel.test 退出码: 0
```

### 2) 接口清单没跟着写 → 红，生成器跑 `--write` → 绿

```
# probe 还在，把生成器代写的清单回退到 HEAD
$ node libs/dsh-api/scripts/inventory.mjs --check
    - 期望:     "total": 123,        + 实际:     "total": 122,
    - 期望: - 使用处总数：**123**（… inject 37 …）   + 实际: - 使用处总数：**122**（… inject 36 …）
inventory:check FAILED                       inventory --check 退出码: 1

$ node libs/dsh-api/scripts/inventory.mjs --write      # 生成器 callback 里跑的就是这句
inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md
$ node libs/dsh-api/scripts/inventory.mjs --check
inventory:check ok                           inventory --check 退出码: 0
```

### 3) bundle 的 React 断言 → 旧断言红、放宽后绿（同一份 dist）

```
# 把 probe 的页面临时改成纯 JSX（不 import useState）
$ pnpm -s nx run dsh-harness:build --outputStyle=static
$ grep -ao 'require("react[^"]*")' packages/dsh-harness/dist/client.ProbePagePanel.js | sort -u
require("react/jsx-runtime")

# 旧断言（只认 require("react")）：
$ node --test tools/harness-manifest/test
✖ 产物没有打进第二份 React，React 从宿主模块表 require
ℹ tests 9   ℹ pass 8   ℹ fail 1
  AssertionError: client.ProbePagePanel.js 应该从宿主模块表取 React

# 放宽后（react 或 react/jsx-runtime 任一）：
$ node --test tools/harness-manifest/test
ℹ tests 9   ℹ pass 9   ℹ fail 0
```

（生成器模板的页面用 `useState`，所以 `add-module` 出来的块两个 `require` 都有；
这条放宽是为手写的、只用 JSX 的页面兜底。）

## 反向验证（棘轮）重跑

`evidence/reverse-round2.txt`：副本里 `mod-probe` 补进基线（`expectedPerPackage['mod-probe']=4`、合计 **1025**）→
删掉 `probe.host.test.mjs` → `agent:verify` exit 1：
`摘要: 6/7 道门禁通过；11 个包 1024 个测试…；未通过：nx-verify` /
`[baseline-regression] (nx-verify) mod-probe: 测试数 2 < 基线期望 4（少了 2 个）` → 还原 → exit 0。
工作树的基线文件没动（`mod-*` 入棘轮是主会话 M2 的事，BLOCKED §1）。

## 演练脚本重跑

```
$ node tools/generators/drill.mjs
✔ add-module --dry-run / dry-run 不落盘 / add-module
✔ manifest:check / mod-probe:verify / dsh-harness:build / dsh-harness:test / dsh-api:verify / agent:verify（模块后）
✔ add-page probe-page → manifest:check / dsh-harness:build / dsh-harness:test / dsh-api:verify / agent:verify（加页面后）
✔ remove-module → manifest:check / dsh-harness:build / dsh-harness:test / dsh-api:verify / agent:verify（删除后）
✔ 演练后仓库回到干净状态 — modules/probe 已删除
✔ 三份装配产物 + 接口清单逐字节回到原值 — 5 个文件 sha256 与演练前相同
[drill] 用时 60.6s
[drill] 结论：全部通过                                    # exit=0
```

## 收尾核对

- `git status --porcelain | wc -l` = **0**（第二轮提交之后）
- 没启动 DSH、没连 127.0.0.1:13080 / :3080、没读写 `~/.dsh`、没碰 `dsh-dev`、没 `git push`、没全局安装。
- 起的进程全是同步 `pnpm` / `node`；`--reverse` 的 `/tmp/k8-reverse-*` 副本由脚本自己删掉（输出里可见「已删除副本」），
  收尾 `pgrep -af "dsh web|tools/generators/drill|node --test"` 无匹配；`ss -ltn` 无 13187/13189。
