# K9 进度（wp/k9）

任务书：`docs/plan/briefs/K9.md`（规矩见 `docs/plan/briefs/M1-RULES.md`）。
工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k9`，分支 `wp/k9`，基线 `4482d4e`。
工作记录：本文件与同目录 `BLOCKED.md`、`RESULT.md`。

## 步骤

- [x] 1. 读完旧 `tools/check-dsh-compat.mjs`，抄清 4 条旧 API 规则与 2 条 guarded() 判定
- [x] 2. 生成 `tools/rules/dsh-compat/*.yml`（4 API × TS/JS/TSX = 12 条 error 规则 + 2 守卫 × 3 语言 = 6 条 info 规则）+ `tools/rules/sgconfig.yml`
- [x] 3. 改 `tools/check-dsh-compat.mjs`：engines 检查保留，旧 API 部分改调 ast-grep（`--json=compact --include-metadata`），守卫按文件 + 守卫种类放行
- [x] 4. 写 `tools/depcruise.config.mjs`：archify 五条规则全仓化 + modules 互不依赖（按仓库根现读模块目录）
- [x] 5. `packages/dsh-archify-projects/.dependency-cruiser.mjs` 改为转出公共配置（包内 `deps:check` 走公共规则）
- [x] 6. `tools/project.json` 加 `workspace-tools:deps`、补 dsh-compat / selftest inputs；`nx.json` 的 verify.dependsOn 加 `workspace-tools:deps`
- [x] 7. `tools/selftest/` 第 3 组改成测真实规则（4 条坏样例命中、注释/字符串 0 命中、守卫规则命中），更新 README
- [x] 8. 副本红/绿验证：注释/字符串不报、真实调用报、守卫放行；modules 跨模块 / client→host / 浏览器引 node 内置 depcruise 报错
- [x] 9. 八个包 verify（902 测试）、selftest 5/5、boundaries、dsh-compat、deps 全绿

## 记录

### 1. 旧规则清单（从旧脚本抄的）

| 旧 id | 旧正则 | guarded()（按文件） | 新规则 |
| --- | --- | --- | --- |
| `connection.requestRejection` | `/\.requestRejection\s*(?:\?\.)?\s*\(/g` | `typeof ... requestRejection === 'function'` | `dsh-compat/request-rejection-{ts,js,tsx}` |
| `tools.definitions` | `/\.definitions\s*\(/g` | `tools.getAll` 或 `typeof ... getAll === 'function'` | `dsh-compat/tools-definitions-{ts,js,tsx}` |
| `ReactDOM.render` | `/\bReactDOM\.render\s*\(/g` | 无 | `dsh-compat/react-dom-render-{ts,js,tsx}` |
| `findDOMNode` | `/\bfindDOMNode\s*\(/g` | 无 | `dsh-compat/find-dom-node-{ts,js,tsx}` |

- ast-grep 的 `language` 决定扩展名：`TypeScript` = `.ts/.mts/.cts`，`JavaScript` = `.js/.mjs/.cjs/.jsx`，
  `Tsx` = `.tsx`；所以每条 API 规则按三种语言各写一份。
- 守卫规则用 `severity: info` + `metadata.kind=guard`，与违规规则同一套目录/一次扫描；
  `check-dsh-compat.mjs` 收集守卫命中，按「文件 + 守卫种类」放行对应 error，语义与旧
  `guarded(text)` 一致（文件级）。
- ast-grep 不归一化引号：`'function'` 与 `"function"` 各写一条 pattern；可选链
  `typeof ctx.connection?.requestRejection` 另写一条。
- 规则文件带 `ignores`（node_modules / dist / build / coverage / test / tests / docs / mock /
  skills / locale 等，与旧 `SKIP_DIRS` 对齐），脚本同时只把 walker 过滤后的 548 个源文件传给
  ast-grep，两边一致。

### 2. dependency-cruiser

- 规则：`no-circular`、`host-not-to-client`、`client-not-to-host`、`shared-stays-pure`、
  `client-no-node-builtin`，外加按 `modules/` 现读目录生成的 `module-no-cross-import-<name>`
  （模块之间不许互相 import；同模块内相对 import 放行）。
- 层路径用 `(^|/)` 前缀，全仓（`packages/.../src/host`）与 archify 包内（`src/host`）两套路径都能命中。
- 排除构建产物：`node_modules|dist|build|coverage|.nx|.git`、`^lib/`（archify 包内跑法）、
  `^packages/dsh-archify-projects/lib/`（全仓跑法，其它包的 `lib/` 是手写宿主源码）、
  `^apps/mobile/(android|ios)/`。
- `no-circular` 有一条存量豁免（mobile-plugin 的 `lib/shell/device-ota.js ↔ manager.js`），
  见 `BLOCKED.md`；除此之外循环仍报错。

### 3. 副本验证的坑

在 `/tmp/k9-copy` 里 `pnpm exec ...` 会触发 pnpm 重新 install，并顺着 `node_modules` 软链改动
原工作树的 `node_modules`。副本验证一律用 `./node_modules/.bin/ast-grep` / `depcruise` 或
`node tools/...`，不要用 `pnpm exec`。已用 `pnpm install --frozen-lockfile --offline` 还原工作树
并重跑 selftest 确认无影响。

## 第二轮（lead 退回 F1–F7，全部修复）

- [x] F1 可选链：4 条 API 规则补 `$OBJ?.method(...)` / `$OBJ?.method?.(...)` /
  `method?.(...)` 形态；`tools/selftest/fixtures/dsh-compat/optional-chain.ts` 守 6 条命中。
- [x] F2 node 内置子路径：`client-no-node-builtin` 改为
  `^(node:)?(fs|path|os|child_process|crypto|url)(/|$)`（保留 `dependencyTypes: ['core']`）；
  selftest 第 3 组加 depcruise fixture，断言 `fs/promises`、`path/posix` 都被报。
- [x] F3 缓存 inputs：`tools/project.json` 的 `deps.inputs` 补 `modules/**`、`libs/**`
  （各带 node_modules/dist/coverage 排除）；`dsh-compat.inputs` 补 archify `lib/**`。
- [x] F4 archify verify：`packages/dsh-archify-projects/project.json` 的 `verify.dependsOn`
  加 `workspace-tools:deps`（lead 明确授权的地界外改动）；`nx show project` 已含该项。
- [x] F5 循环豁免收窄：`no-circular` 的 `from.pathNot` 改为
  `^packages/dsh-mobile-plugin/lib/shell/(device-ota|manager)\.js$`；selftest 同时守
  「别的路径同名文件必须报」与「mobile-plugin 存量环仍豁免」。
- [x] F6 规则清单自检：selftest 断言 `tools/rules/dsh-compat` 恰好 18 个 `.yml`（4 API ×
  3 语言 + 2 守卫 × 3 语言）；另加 `bad.js` / `bad.tsx` / `guarded-tools.ts` fixture。
  落地细节：`tools/selftest/tsconfig.json` 加 `jsx: preserve`，并用 `files` 显式列入
  `fixtures/dsh-compat/bad.tsx`（实测 TS 6 在 `include` 同时写 `**/*.ts` 与 `**/*.tsx` 时
  `.tsx` 不进项目，ESLint projectService 会报找不到文件；`files` 方式正常）。
- [x] F7 扩展名：`check-dsh-compat.mjs` 的 `SOURCE_EXTENSIONS` 补 `.mts`、`.cts`。
- [x] 重跑：`dsh-compat`（13 包/566 文件/0 命中）、`deps`（1441 modules/5905 deps）、
  `selftest` 5/5、`boundaries` 0 error、八包 verify 902/0/0；副本红/绿与 Nx 缓存失效验证见 RESULT。

说明：合并 `refactor/harness` 后 K13 的 `packages/dsh-harness` 空壳 `package.json` 没有
`engines.dsh/node`，`dsh-compat` 会按设计报它；该文件属 K13/K6，不在本轮 K9 改动里。
因此本轮提交仍基于 `wp/k9` 的 `becf505`（`0b678ed` + 检查报告），不把 K13 的裸壳并进来。
