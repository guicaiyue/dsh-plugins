# E3 RESULT（本地完成部分）

## 1. 命令与数字（本工作树，node v26.15.1，`pnpm install --frozen-lockfile --offline` 已完成）

| 命令 | 结果 |
| --- | --- |
| `pnpm -s nx run kernel:verify --skip-nx-cache` | tsc 绿；`tests 114 / pass 114 / fail 0`（改前 109） |
| `pnpm -s nx run dsh-harness:verify --skip-nx-cache` | typecheck 绿；`tests 43 / pass 43 / fail 0`（改前 42） |
| `pnpm -s nx run mod-shell:verify --skip-nx-cache` | typecheck 绿；`tests 94 / pass 94 / fail 0`（改前 93） |
| `pnpm -s nx run dsh-harness:build` | `lib/index.js + 7 模块行入口；dist client.js + 12 块；模块资产 114 文件` |

反向（红→绿）：
- 根行内核改回旧判定（`entry?.disabled === true` + 非数字状态→`NO_FIBER`）→ `dsh-harness:test` `fail 1`（新用例「行状态判定与 libs/kernel 唯一实现一致」红），还原后 43/43。
- `mergePageSources` 改回「同 key 也保留槽页」→ `mod-shell:test` 红（新用例「注册表是唯一真源…」+ 构建产物用例），还原并 rebuild 后 94/94。

## 2. 交付内容

- 新增 `libs/kernel/src/loader-state.ts`（唯一实现）+ `libs/kernel/test/loader-state.test.ts`；`registry.ts` 导出面不变（原样转出）。
- `packages/dsh-harness/src/kernel.ts` 复用同一套函数。
- `modules/shell/src/client/cockpit/{pages,registry,install}.ts`：`mergePageSources`（注册表优先、`declaredPageKeys`、冲突分类）、残留页 warn。
- 授权地界外：`packages/dsh-harness/src/client/{entry/apply.ts,entry/types.ts}`（同 key 不跳过 + `PAGE_REPLACES_SLOT_PRIORITY = -1` + 含 key 的 warn）、`packages/dsh-harness/test/entry.test.mjs`（旧期望「槽/旧插件优先、跳过模块页」→ 新期望「注册表优先、槽页被遮蔽、渲染仍是模块页、priority<0」，只改这一条语义断言与 mock 的 priority 渲染，其他断言未动）。

## 3. 每条验收的现状

1. kernel/dsh-harness/mod-shell 三条 verify 全绿（数字见上），新增测试覆盖第 1、2 条，反向已验证红→绿。**完成**。
2. 隔离 DSH（link/tarball）12 页顺序、禁用模块、同 key 槽页 warn：**未做**（无隔离进程、无合成扩展插件实测）。静态与单测层面已覆盖；真浏览器实测待接续。
3. 门禁全套 + `agent:verify` + `contract-guard:verify` 41/0 + 页面基线：**未做**。
4. 模块共享件事实清单：见第 4 节。**完成**（只列事实）。

## 4. 模块共享件事实清单（实测 `grep`，未改宿主代码）

| 模块 | 用到的 kernel 导出 | 手写重复 / 绕开共享件 | `any` 计数 |
| --- | --- | --- | --- |
| archify | `kernel/host`：`readJsonFile/writeJsonFile/JsonFileError`（`host/store.ts` 已原子写）、`kernel`：自检 | `host/archify-skill.ts:98-99` 手读 `process.env.DSH_PROFILE_DIR/DSH_HOME`（未走 `resolveDshHome`） | 0 |
| context-domains | `resolveDshHome`（`host/paths.ts`）、原子写 `readJsonFile/writeJsonFile`（`host/store.ts`）、http/auth/自检 | `host/compaction.ts:32` 手写 `FIBER_ACTIVE = 2` 与 `impl.ctx.fiber.state !== 2`（未用 `isFiberStateActive`）；`host/skills.ts` 十余处 `process.env` 默认值 | 1 |
| credentials（只读，E2 改） | 自检 `failItem/okItem/skipItem/selfCheckOf`、http/types | `host/harness-self-check.ts:52-58` 自写 `FIBER_STATE_LABELS` + 数字-only `fiberStateLabel`（返回「无 fiber」中文）；`:120-136` 自写 `disabled !== true && state === 2` 判定（未用 `isRowDisabled/isRowActive`）；`dispatcher` 原型拼装 | 432 |
| distribution（只读，E2 改） | 自检、http/types | 未发现 Active 判定重复；多包遍历待 E2 收敛 | 0 |
| memory | `kernel`：自检（`host/self-check.ts`、`host/index.ts`） | `host/local-uv.ts` / `local-exec.ts` 大量手写 env 读写与 PATH 处理；`host/config.ts` 手读 `~/.horon/env` 文件；`host/local-uv.ts` 自拼临时目录 | 41 |
| shell | `kernel/browser`：`createTranslator/KERNEL_MESSAGES`（驾驶舱/leftpanel 文案）；`kernel`：自检、http | `cockpit/registry.ts` 与 `packages/dsh-harness/src/client/entry/pages.ts` 各写一份 `readActiveModules/readRootActive`（同一载荷解析两份实现；entry 侧在 E3 地界外，未收敛到 `libs/kernel/browser`） | 1 |

结论：**已共用**的部分是原子 JSON 读写（archify/context-domains）、`resolveDshHome`（context-domains）、自检与 http/auth；**确定冗余但改不到的**遗留：
- credentials 的 `fiberStateLabel` / 行活跃判定（E2 地界，已建议下一步统一到 `@dsh-harness/kernel` 的 `isRowDisabled/isRowActive/normalizeFiberState`）；
- context-domains `compaction.ts` 的 `FIBER_ACTIVE = 2`（模块宿主代码，本轮地界只有 shell；`isFiberStateActive` 已导出可直接换）；
- archify-skill / memory local-uv 的 env 读取（同上，模块宿主代码，非低风险改动，不为改写而改写）；
- shell ↔ entry 的注册表载荷解析双份（entry 侧地界外；建议后续把 `readActiveModules/readRootActive` 提到 `libs/kernel/browser`）。

## 5. 下一步（接续者按此跑）

1. `pnpm -s nx run dsh-harness:build`（已产出），然后用 `packages/dsh-harness/tests/pages/start-dsh.mjs` 的形状在 `K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-e3/k13 K13_PORT=13318` 起隔离 DSH（不许碰 13080/真实 `~/.dsh`），跑 `pnpm --filter dsh-harness exec playwright test`（17 条：12 页顺序/标签 vs baseline）。
2. 合成一个只有 client 的扩展插件（`dsh.client` + `slots.inject` → `register({name:'cockpit.page', key:'design-system', ...})` 与另一个 `ext-only` key），`dsh plugin --profile web add <dir>` link 装进隔离 profile：
   - 断言标签栏 design-system 仍来自注册表（moduleId shell 的页、标签/顺序不变），控制台 1 条「按注册表优先覆盖（key=design-system）」；
   - 点击 design-system 渲染 `.dsg-root`（不是扩展组件）；`ext-only` 页照常出现并可点开；
   - 在用户层补丁里 `disabled: true` 掉 `harness-shell` 行重启：design-system 消失、`ext-only` 仍在、无残留；
   - 再 `release:pack` 出 tarball 重复一遍（link + tarball 两种形态）。
3. 门禁：`manifest:check/build`、`inventory:check`、`contract-guard:verify`（应 41/0）、`eslint libs modules packages/dsh-harness`、`deps`、设计三件、`agent:verify`；`git status --porcelain | wc -l` 应为 0；`ss -ltnp | grep 13318` 空。
