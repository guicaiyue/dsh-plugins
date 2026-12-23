# K1 · RESULT（第二轮：独立检查 5 个缺口修复）

## 一句话

独立检查复现了主验收并报出 5 个缺口（F1–F5）；本轮全部修掉：archify `verify` 接线补上
`workspace-tools:selftest` / `workspace-tools:mobile-runtime`，selftest 第 2 组改走根
`eslint.config.mjs` 并可被「删根配置 types 组合」反向打红，`newProjectId` 预存 flake 用单独提交
`87edfff` 修掉（archify 216 → 217），`record.mjs` 检查 `nx reset` 退出码与缓存回放，selftest 第 1 组
补 `TS1205`（isolatedModules/verbatimModuleSyntax）与 `noEmit` 断言。八包基线由 438/0/0 变为
**439/0/0**（新增 1 条回归测试），其余数字不变。

## 5 个缺口逐条

### F1（中高）`dsh-archify-projects:verify` 不依赖 selftest / mobile-runtime

`packages/dsh-archify-projects/project.json` 的项目级 `verify.dependsOn` 覆盖了 `targetDefaults`。
已补 `"workspace-tools:mobile-runtime"` 与 `"workspace-tools:selftest"`。

```
$ pnpm -s nx show project dsh-archify-projects | jq '.targets.verify.dependsOn'
[
  "build", "artifact:check", "typecheck", "lint", "format:check", "deps:check", "test",
  "workspace-tools:boundaries", "workspace-tools:dsh-compat",
  "workspace-tools:mobile-runtime", "workspace-tools:selftest"
]

$ pnpm -s nx run dsh-archify-projects:verify --skip-nx-cache --outputStyle=static
> nx run workspace-tools:selftest
[PASS] 1..5 ... selftest 全部通过：5/5 组
...
      Tests  217 passed (217)
> nx run workspace-tools:boundaries
 NX   Successfully ran target verify for project dsh-archify-projects and 11 tasks it depends on
  Cache:             Skipped (--skip-nx-cache)
archify verify exit=0
```

（未加 `--outputStyle=static` 时，日志末尾同样列出 `✔ nx run workspace-tools:selftest` 等 4 个成功任务，
说明 selftest 确实在依赖里跑过。）

### F2（中）selftest 第 2 组不经过根 `eslint.config.mjs`

改动：
- `tools/selftest/run.mjs` 第 2 组：去掉 `--config tools/eslint.types.config.mjs` 与 `--no-ignore`，
  直接 `eslint tools/selftest/fixtures/eslint/clean.ts` / `.../floating.ts`（走根配置）。
- 新增 `tools/selftest/fixtures/eslint/tsconfig.json`（供 projectService 找 tsconfig）。
- `tools/eslint.types.config.mjs` 去掉对 `tools/selftest/fixtures/**` 的 ignore。
- `tools/project.json` 的 selftest inputs 增加 `{workspaceRoot}/eslint.config.mjs`
  （改根配置会让 Nx 缓存失效）。

反向验证（删掉根配置里的 types 组合，只留 boundaries）：

```
===== 反向验证 F2（红）：根配置删掉 types 组合 =====
> nx run workspace-tools:selftest
> node tools/selftest/run.mjs
[PASS] 1. tsconfig 预设（tsconfig.harness.json） (286ms)
[FAIL] 2. 类型感知 ESLint（经根 eslint.config.mjs 接线） (715ms)
       坏样例应当报错，实际通过
[PASS] 3. ast-grep ... [PASS] 4. Playwright ... [PASS] 5. ts-morph ...
selftest 失败 1/5 组：2. 类型感知 ESLint（经根 eslint.config.mjs 接线）
red exit=1

===== 反向验证 F2（绿）：还原根配置 types 组合 =====
> nx run workspace-tools:selftest
[PASS] 1..5 ...
selftest 全部通过：5/5 组
green exit=0
```

### F3（中，预存 flake）`newProjectId` 偶发撞 id

- 原因：`prj_ + 毫秒时间戳base36 + 4 位随机 base36`（36^4=1,679,616）；同一毫秒循环 200 个约 1% 撞。
- 修法（单独提交 `87edfff`）：`packages/dsh-archify-projects/src/host/routes.ts` 增加进程内单调序号
  （4 位 base36，按 36^4 循环）拼进 id，随机尾巴保留 4 位并 padEnd 定长；同一毫秒连续调用由序号保证
  唯一，跨进程/跨毫秒由时间戳与随机尾巴区分。
- 测试：`tests/unit/routes.test.ts` 新增「同一毫秒内连续生成也不撞」——固定同一个 Date，连续生成
  500 个 id 并断言全部唯一（旧实现遇随机尾巴相撞会稳定红）。
- 结果：archify `Tests 217 passed (217)`（原 216，+1 条回归）；八包总计 **439/0/0**。

### F4（低）`record.mjs` 不检查 `nx reset` 退出码

`tools/baseline/record.mjs`：
- reset 非 0 → 写 `verify-run.log`、打印明确错误、退出 1；不运行 verify、不更新 `verify-baseline.json`。
- 基线 JSON 增加 `resetExitCode`。
- verify 输出若出现 `existing outputs match the cache` 或 `Cache: N/M hit` 的 N ≠ 0，计入
  `mismatches` 并退出 1（防止缓存回放假过）。
- `EXPECTED` 更新为 `dsh-archify-projects: 217`、总计 439；README 同步并写明原因。

reset 失败路径实测（PATH 前置一个只让 `nx reset` 退出 3 的假 pnpm 包装）：

```
$ PATH=/tmp/k1-fakebin:$PATH node tools/baseline/record.mjs
$ pnpm -s nx reset
fake pnpm: forcing nx reset failure

nx reset 失败（退出码 3），缓存未清干净，中止基线录制：未运行 verify，未更新 verify-baseline.json。
reset-fail record exit=1
（verify-baseline.json 仍为上一次成功的 439/0/0，未被覆盖）
```

正常录制（见下）`resetExitCode=0`、`verifyExitCode=0`、`Cache: 0/19 hit (0%)`、`matchesBaseline=true`。

### F5（低）selftest 第 1 组没断言 isolatedModules / noEmit

- 新增 `tools/selftest/fixtures/tsconfig-bad/reexport.ts`：`export { Payload } from './types'`，
  在 `tsconfig.harness.json` 下报 `TS1205`（isolatedModules + verbatimModuleSyntax）。
  `tsconfig-bad/tsconfig.json` 的 include 加入该文件。
- 第 1 组断言增为 `TS1484 / TS2322 / TS2375 / TS1205`；编译好样例与坏样例后检查
  `tsconfig-good/`、`tsconfig-bad/` 两个目录都不出现 `.js/.mjs/.cjs/.jsx/.d.ts/.map` 产物（noEmit）。
- 输出：`好样例 exit=0；坏样例 exit=2 且报出 TS1484 / TS2322 / TS2375 / TS1205；两个目录均无编译产物（noEmit 生效）`。

## 最终数字与验收

- `workspace-tools:selftest`（`--skip-nx-cache`）：5/5 组 PASS，退出 0（第 1 组多出 TS1205/noEmit，
  第 2 组为经根配置触发）。
- `node tools/baseline/record.mjs`：`总计: tests=439 passed=439 failed=0 skipped=0`，`基线一致。`
  exit 0；`verify-baseline.json`：`resetExitCode=0`、`verifyExitCode=0`、`matchesBaseline=true`、
  `mismatches=[]`；`verify-run.log` 有 `Cache: 0/19 hit (0%)`、`workspace-tools:selftest` 5/5 PASS。
- 八包计数：cockpit 4、leftpanel 49、design-system 6、context-domains 39、horon 0、updater 14、
  vaultwarden 110、archify 217 → 439；失败 0、跳过 0。
- `pnpm exec vitest run --project dsh-archify-projects` → `Test Files 16 passed (16)`、
  `Tests 217 passed (217)`。
- GitNexus：提交后 `gitnexus analyze . --index-only` 重索引，`gitnexus status` 显示索引提交 = 当前提交、
  状态「已是最新」。

## 提交

- `87edfff`：`fix(dsh-archify-projects): newProjectId 同一毫秒内不再撞 id（修预存 flaky）`（单独提交，
  只含 `routes.ts` + `tests/unit/routes.test.ts`）。
- 本轮 K1 修复（F1/F2/F4/F5 + 记录）：在 `wp/k1` 顶部，含
  `packages/dsh-archify-projects/project.json`、`tools/selftest/**`、`tools/eslint.types.config.mjs`、
  `eslint.config.mjs`、`tools/project.json`、`tools/baseline/**`、`docs/plan/worklog/k1/**`。

## 范围与保留

- 未改 `tsconfig.base.json`、archify 其它配置；未改依赖版本（ts-morph 28.0.0 自带 TS 6.0.2、
  不消费根 6.0.3，两条线都工作；`@ast-grep/cli` 的 allowBuilds 行必需，已由 lead 确认保留）。
- CHECK F2 的额外建议「把 `libs`/`modules` 接进 lint 目标」不在本轮退回清单里，未改动；
  已记入 `BLOCKED.md`（将来这两个目录有源码时需各自带 tsconfig，并接入 lint 入口）。
- 未启动 DSH、未用端口、未读 `~/.dsh`、未碰 `dsh-dev`、未访问 13080/3080；未 push/打标签/全局安装；
  主工作区未写。工作记录已迁到 `docs/plan/worklog/k1/`（工作树根不再放 PROGRESS/BLOCKED）。
