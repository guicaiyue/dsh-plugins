# K8 阻塞 / 越界事项

## 1. `pnpm agent:verify` 的测试数棘轮不覆盖新模块（验收 5 只能在副本里证明）

- 现状：`tools/agent/lib/verify.mjs` 的 `nx-verify` 范围 = `tools/baseline/verify-baseline.json` 的键，
  现在只有八个旧包（cockpit / leftpanel / design-system / context-domains / horon / updater /
  vaultwarden / archify，合计 902）。新模块是独立 Nx 项目 `mod-<id>`，**不在范围里**，
  所以「每包测试数只许长不许退」对它不生效。
- 实测（本工作树，probe 在）：删掉 `modules/probe/test/probe.host.test.mjs`（2 条用例）后
  `pnpm -s nx run mod-probe:verify` 仍 exit 0（`ℹ tests 2`），`pnpm agent:verify` 仍 exit 0
  （7/7 道门禁，八包 902 不变）。
- K8 的处理：`node tools/generators/drill.mjs --reverse` 在 `/tmp` 副本里把 `mod-probe` 补进副本的基线
  （`expectedPerPackage['mod-probe']=4`、合计 906，模拟「基线主人重录之后」），再删同一个测试：
  `agent:verify` exit 1，`[baseline-regression] mod-probe: 测试数 2 < 基线期望 4（少了 2 个）`；
  还原后 exit 0。**工作树的基线文件一个字节没动**（归 K1）。
- 需要主会话 / K1 决定（K8 不越界改）：
  1. 把 `tools/baseline/record.mjs` 的 `PACKAGES` 扩成「八个旧包 + 所有带 verify 目标的
     `mod-*` / `dsh-harness`」并重录基线；或
  2. 给 `agent:verify` 加一个显式参数（例如 `--include-modules`）把模块项目也纳入棘轮。
  在这之前，新模块的测试只有 `pnpm -s nx run mod-<id>:verify` 的用例数可看，**没有棘轮保护**。

## 2. 生成出来的模块会让 `dsh-api:inventory:check` 红（libs/dsh-api 地界）

- 现象：`pnpm -s nx g tools:add-module probe` 之后
  `node libs/dsh-api/scripts/inventory.mjs --check` → exit 1，差异是 `inject` 使用处 36→37
  （模板的 `export const inject = ['webServer']` 被清单扫到了）；`modules/probe` 删掉后 exit 0
  （`inventory:check ok`，122 uses / 51 names）。
- 影响：`pnpm agent:verify` 不含这道 check（它只跑 7 道门禁），所以验收 2/3/4 不受影响；
  但根 `pnpm verify` / `nx run-many -t verify` 期间会红。
- K8 的处理：不代跑 `inventory.mjs --write`（会写 `libs/dsh-api/api-inventory.json` 与
  `dsh-api.md`，不在 K8 地界），只在 skill 与 README 里写明这条口径与恢复方式。
- 需要主会话决定：要不要让生成器在收尾时**提示**跑 `--write`（已有），或者让接口清单把这些
  「骨架级 inject」排除掉（K3 口径）。

## 3. `tools/README.md` 里「`tools/*` 不进 pnpm-workspace.yaml」多了一个例外

- 事实：Nx 解析 `nx g <collection>:<generator>` 只认「node_modules 里的包」或「pnpm workspace 包 +
  `package.json.generators`」（见 `node_modules/nx/dist/src/command-line/generate/generator-utils.js`
  与 `project-graph/plugins/local-plugin-project.js`）。所以本地生成器不放 workspace 里就没有
  `pnpm nx g tools:add-module ...` 这个入口。
- 已做：`pnpm-workspace.yaml` 加 `- tools/generators`（任务书允许「只在需要时」）。
  该包零依赖，`pnpm install --frozen-lockfile` 通过、`pnpm-lock.yaml` **零改动**（实测）。
- 没做：`tools/README.md` 与 `tools/agent/README.md` 里「`tools/*` 不进 pnpm-workspace.yaml」那句话
  在 `tools/` 根，不在 K8 地界。建议主会话在两处各补一句「例外：`tools/generators`（本地生成器集合）」。

## 4. `@nx/devkit` 只有传递依赖（不是阻塞，记录用）

- 任务书要求先确认 `@nx/devkit` 在不在：**在**（`/home/xirizhi/work/worktrees/dsh-plugins/k8/node_modules/@nx/devkit`，
  nx 24.1.1 的依赖），但根 `package.json` 没声明它（根 package.json 归 K1）。
- 处理：生成器**不 import `@nx/devkit`**，只用 Nx 传进来的 tree（`exists` / `read` / `write` / `delete`）
  和 Node 内置模块——所以不需要 K1 加依赖、也不需要改 `pnpm-lock.yaml`。
- 以后若要用 devkit 的 helper（`generateFiles` / `names` / `formatFiles`），需要 K1 在根
  `devDependencies` 加 `@nx/devkit` 并更新锁文件。
