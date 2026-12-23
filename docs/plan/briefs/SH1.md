# SH1 · 外壳 · 设计系统

工作树 `~/work/worktrees/dsh-plugins/sh1`，分支 `wp/sh1`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13191**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-sh1/home`，脚本开头无条件 export 并拒绝非隔离。

## 现状（M1 已合入的东西，先读再动手）

- `packages/dsh-design-system/`：旧包还在（`src/client.js`、`scripts/build.mjs`、`design/*.json`、`skills/dsh-design/`、`test/`、`project.json`）。
- `libs/ui/` 还不存在；`libs/*` 已在 pnpm 工作区里（K2），根 `node_modules/@dsh-harness/*` 会自动链上 workspace 里的 `@dsh-harness/*` 包（`pnpm install` 后）。
- `modules/shell/` 已存在，是 K6 的**空壳**：Nx 项目 `mod-shell`（tag `type:module`、`stack:typescript`，`project.json` 里只有 `typecheck` 目标，没有 `verify`）、一行宿主 `src/host/index.ts`（匿名 `/api/harness/shell/info`）、占位页面 `src/client/ShellPage.tsx`（页面 key `harness-shell`、标签 `Shell`、order 90）、`module.json`。**SH1 要把它改成真正的设计系统页**：页面 key 用 `design-system`、标签与顺序照 `packages/dsh-harness/tests/pages/baseline.json` 与 `tools/contract-guard/identifiers.json` 里 `cockpit.page.design-system`；`skills/dsh-design/` 搬进 `modules/shell/skills/`（或 `modules/shell/.dsh/skills/`，按现有 skill 布局惯例，见 `packages/dsh-context-domains/.dsh/skills/*/SKILL.md`），并在 `module.json` 里登记 skill。
- `modules/shell/tsconfig.json` 已 extends `tsconfig.harness.json`，`jsx: react-jsx`、`types: []`、含 `src/**/*.ts(x)`；模块测试用 `node --test`、`.mjs` 文件，放 `modules/shell/test/`（K8 生成器产出的 `*.module.test.mjs`/`*.host.test.mjs` 形状可参考 `tools/generators/lib/templates.mjs`）。
- 装配：`pnpm -s nx run dsh-harness:manifest:write` 重写 `cordis.patch.yml`、`package.json` 的 exports/files、`src/generated/modules.ts`；`manifest:check` 校验；`pnpm -s nx run dsh-harness:build` 用 tsdown 构建 `lib/`（宿主，多入口带 `chunks/` 共享块）与 `dist/`（浏览器 `client.js` + `client.<Page>.js` 懒加载块，React 外置）。**模块不许写 `package.json`**（模块不是 npm 包，导入走根 node_modules 里链好的 `@dsh-harness/*`）。
- `modules/shell` 只有 `typecheck` 目标；K8 生成的模块带 `verify` 目标（`node --test`）——SH1 给 `modules/shell/project.json` 补 `verify`（typecheck + node --test），并把测试数写进 RESULT。
- 加模块/加页面可以用 K8 的生成器（`pnpm -s nx g tools:add-page ...`），先读 `skills/harness/SKILL.md`。

## 做什么（先搬、再改，两次提交）

1. **搬**：`packages/dsh-design-system` 的非 DSH 依赖部分（三套设计 `stone/mist/paper` 的数据、令牌、`.ds-*` 组件样式、构建/校验脚本里可共用的部分）搬进 `libs/ui/`（新 Nx 项目 `ui`，包名 `@dsh-harness/ui`，private，tag `type:shared`，TypeScript，按需拆分）。旧包先保留原样不动到 SH5 才删；**本轮不要删旧包**。
2. **改**：设计门禁（`pnpm -s run lint:design`、`node tools/design/cli.mjs baseline --check`、`node tools/design/tokens.mjs audit`）继续通过且**不放松**；旧包与 `libs/ui` 的边界由 dependency-cruiser / ESLint 类型规则守（`libs/ui` 不能 import 旧插件包，也不该有运行时依赖）。
3. **外壳模块**：把陈列页（驾驶舱「设计系统」页）与 `dsh-design` skill 搬进 `modules/shell`，页面 key `design-system`、标签/顺序按 baseline 与 `identifiers.json`；`modules/shell/project.json` 加 `verify`；测试从旧包 test 跟着搬（先原样过，再按新结构改写，断言强度只能升）。
4. **清单与装配**：`manifest:write` → `manifest:check`、`dsh-harness:build` 过；`dsh-harness:verify` 15 条不掉（K6 的测试对模块列表敏感：改了 shell 的页面/模块数量后，按 K6 检查建议同步 `packages/dsh-harness/test/kernel.test.mjs` 与 `tools/harness-manifest/test/bundle.test.mjs`，在 RESULT 里写清改了什么）。
5. **反向验证**：改坏一个设计令牌或页面登记 → 对应检查/测试必须红；还原绿。

## 地界

只许改：`libs/ui/**`、`modules/shell/**`、`tools/design/**`、`packages/dsh-design-system/**`（只读它搬源码，**不删旧包**；若必须小改旧包写进 BLOCKED）、`packages/dsh-harness/cordis.patch.yml`、`package.json`、`src/generated/modules.ts`（由 `manifest:write` 生成，别手改）、`pnpm-lock.yaml`（只有加 `libs/ui` 依赖时才动；改完要 `pnpm install --frozen-lockfile` 过）、`docs/plan/worklog/sh1/**`。要动 `tools/baseline/**`、`tools/agent/**`、`nx.json`、根 `eslint.config.mjs` 写 BLOCKED。

## 验收

1. 设计门禁：`pnpm -s run lint:design`、`node tools/design/cli.mjs baseline --check`、`node tools/design/tokens.mjs audit` 退出码 0。
2. `pnpm -s nx run ui:verify`（或你起的等价目标）退出码 0，测试数 > 0、0 失败 0 跳过。
3. `pnpm -s nx run mod-shell:verify` 退出码 0（含 `node --test`）。
4. `pnpm -s nx run dsh-harness:verify --skip-nx-cache` 退出码 0（15 条测试不许掉，或按上面说明同步期望）。
5. 八包 verify（八个旧包）仍 902/0/0；`pnpm agent:verify` 退出码 0（7/7，10 包 1021 与基线一致或只多不少）。
6. `pnpm -s nx run dsh-harness:manifest:check` 退出码 0；`pnpm -s nx run dsh-harness:build` 退出码 0；`pnpm exec eslint modules libs/ui` 退出码 0。
7. 反向验证红→绿两段。
8. 结束前 `ss -ltnp | grep 13191` 为空。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/sh1/`。
