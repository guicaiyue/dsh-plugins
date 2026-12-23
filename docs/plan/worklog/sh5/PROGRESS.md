# SH5 · 外壳 · 收尾 —— 进度

工作树 `~/work/worktrees/dsh-plugins/sh5`，分支 `wp/sh5`（基于 `refactor/harness` `30565fd`）。
要起 DSH 一律 `K13_PORT=13201`、`K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-sh5`（隔离目录
`/home/xirizhi/work/tmp/2026-12-23/iso-sh5/home`，`start-dsh.mjs` 开头 `assertIsolatedHome()` 钉死并核对
`/proc/<pid>/environ`）。

## 清单

- [x] A. 页面测试（K13）改到现役装配：`start-dsh.mjs` 的 `PACKAGES` = `dsh-harness` + 五个旧包；
      `buildHarnessStage()` 在 `iso-sh5/stage/harness-root/` 里构建 harness 副本（不写工作树）；
      `baseline.json` / `page-catalog.mjs` 的 `design-system` 页 `plugin`→`dsh-harness`、
      `source`→`modules/shell/module.json:22`；`pages.spec.mjs` 兜底侧栏选择器 `data-plugin=dsh-harness`。
      整跑 **13 passed, exit 0**。
- [x] B. 删除三个旧包：`packages/dsh-cockpit`、`packages/dsh-leftpanel`、`packages/dsh-design-system`。
      `ls packages/` 只剩五个旧包 + `dsh-harness` + mobile 相关（mobile-plugin / protocol / remote-engine /
      test-fixtures / devtools）。`pnpm install --frozen-lockfile --offline` 仍 up to date（锁文件不用改）。
- [x] C. 门禁/基线/文档改到新家：
      `tools/contract-guard/identifiers.json` 17 条 source 改新位置（值不变）→ `contract-guard:verify` 41 OK；
      重生成 `docs/contracts/external-identifiers.md`；`modules/shell/test` 的「旧包仍在」断言改成
      「旧包已删 + K10 声明行指新家」；`tools/baseline/record.mjs` 列表删 3 项、EXPECTED 1133→1035
      （`verify-baseline.json` 没动，留主会话重录）；`tools/agent/README.md`、`tools/generators/README.md`、
      `skills/harness/SKILL.md` 旧包/旧数字改现口径；`libs/dsh-api` inventory 重生成（106 uses）。
- [x] D. 设计工具链改 `libs/ui`：`tokens.mjs` / `cli.mjs` 的 `DESIGN_SYSTEM_DIR` → `libs/ui`；
      搬 `scripts/{cli,spec,kit-types,syntax-check}.mjs`、`design/{tokens.css,tokens.dtcg.json,model.json,kit.d.ts,ui-spec.md}`、
      `spec/{presets,starter}` 到 `libs/ui`；`lib/contracts.mjs`（`GENERATED_PATHS`、`EXCLUDED_PROJECTS=[]`）、
      `lib/model.mjs` 默认目录、`docs/{CI,RULES}.md`、`tools/design/README.md`、visual/second-opinion 文档、
      `install-targets.mjs` 对齐。设计三件 + `tools/design/test`（104）+ `ui:verify` + `mod-shell:verify` 全过。
- [x] E. 文档：根 `AGENTS.md`、`README.md`、`apps/mobile/runtime/README.md`、`docs/mobile/local-dsh-plan.md`
      对齐「装配包 + 模块 + 五个旧插件包」现状。
- [x] F. 反向验证两段：改坏 `libs/ui/design/designs/stone.json` 对比度 → `tokens audit` 红（exit 1，3 条
      contrast-failure）→ 还原 66/66 绿；`baseline.json` 把 `design-system` 页 key 改名 → 页面测试红
      （4 failed / 9 passed, exit 1）→ 还原 13 passed 绿。
- [x] G. 收尾：全套验收输出见 `RESULT.md`；端口 13201 释放、无残留进程；`git status --porcelain` 干净。

## 关键决定（写清理由）

1. **memory 空壳页不在 K13 基线里**：装上 `dsh-harness` 后 `modules/memory` 会把 `harness-memory`
   （order 91，标签「Memory」）登记进驾驶舱，实际标签变成 11 个（多出「Memory」），而 M2-RULES 冻结
   `baseline.json` 的 10 页 key/顺序/标签、SH5 只允许改 `design-system` 页的 plugin/source。
   处理：`start-dsh.mjs` 的 `writeProfileConfig()` 在隔离 profile 的**用户层** `cordis.patch.yml` 里写
   `- id: harness-memory` / `disabled: true`（与 SH4 的 `harness-shell: disabled` 同法，不改代码与
   模块清单）。等记忆模块真迁入、主会话重录页面基线时再去掉这一条。首次未关时实测：`12 passed / 1 failed`，
   失败项点名「多出标签：Memory」。
2. **置信守卫 3 条 `package.*`（mutable）与 2 条 legacy settings 项**：旧包已删，值按规矩不变，只把
   `source` 指到新家；mutable 组报告「来源已移动」是允许的（不参与失败判定）。
3. **`tools/design/test/extract.test.mjs` 的发现清单**：SH2–SH4 之后早就过期（缺 modules/shell 与
   harness entry 文件），按实测 60 个文件对齐；`array`-joined CSS 的样例从已删的 `dsh-leftpanel` 换成
   `modules/shell/src/client/leftpanel/styles.ts`（78 个 array 块）。
4. **`cli.mjs model --check` 既有 bug**：`const { model } = buildModel(...)` 解构错（`buildModel` 返回
   Model 本身），以前永远报「已过期」；改成 `const model = buildModel(...)`。
5. **`libs/ui/tsconfig.json`**：把 `design/kit.d.ts` 加进 `include`，否则根 eslint 的类型感知配置
   （`libs/**/*.{ts,tsx}` + projectService）会报「not found by the project service」。
6. **`libs/dsh-api`（地界外）做了最小改动**：验收第 3 条要求 `inventory.mjs --write && --check` 通过，
   而 inventory 的排除表里还写着已删的 `packages/dsh-design-system/client`；删掉这一条并重生成清单。

## 交接

- 提交：`fcf424a`（A）→ `1e992b0`（B）→ `40d2e4b`（C）→ `7c55a74`（D）→ `8e6174c`（E）；
  工作记录随后一个 docs(plan) 提交。
- `BLOCKED.md`：只读文件里仍指旧包的清单 + `verify-baseline.json` 留给主会话重录。
