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
      test-fixtures / devtools）。
      （**更正**：第一轮写的「锁文件不用改」不成立——`pnpm-lock.yaml` 还留着三个已删包的 importer、缺
      `libs/ui` importer；`pnpm install --frozen-lockfile --offline` 当时没报是因为 pnpm 只在需要时重写。
      检查方发现后由主会话以 `fb293da` 同步：`libs/ui: {}` 在，三个死 importer 已无。）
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

## 第二轮（检查退回，6 条要求）

检查报告：`docs/plan/checks/sh5/CHECK.md`（49 PASS / 4 FAIL / 13 GAP；4 FAIL 同根因 = 锁文件，主会话已修）。
本轮把检查点名的 6 条做完（都在 `wp/sh5`，先 `git merge lead/refactor/harness` 拿到 9 包 1035 基线与锁文件修正）：

- [x] 1. 根 `package.json`：`model:design` 改成 `--out libs/ui/design/model.json`；`description` 改成现口径
      （检查实测旧值会 exit 0 并重建 `packages/dsh-design-system/design/model.json`，不是我第一轮写的「会报错」；
      第一轮 BLOCKED 这条判错，已更正）。实测：`pnpm -s model:design` exit 0，旧目录没出现，`model.json` 无 diff。
- [x] 2. `nx.json` 的 `lint:design.inputs`：`packages/dsh-design-system/design/**` +
      `packages/dsh-design-system/spec/kit.css` → `libs/ui/design/**` + `libs/ui/spec/kit.css`。
      实测：冷跑一次 `mod-shell:lint:design` → 再跑 `[existing outputs match the cache]`（1/1 hit）→
      改坏 `libs/ui/design/designs/stone.json` 的 `palette.light.text` → **重跑（Cache 0/1 hit，命令真的执行）**
      → 还原 → 又回缓存命中。
- [x] 3. `tools/harness-manifest/check-isolated.mjs` 改到现役装配并跑通：
      只装 `packages/dsh-harness` 一个包；预检先跑 `tools/harness-manifest/build.mjs` 现构建 `lib/`+`dist/`
      （checkout 里没有这两份，旧脚本跑到第 1 步就挂）；`--dump-config` 断言 4 行
      （`dsh-harness` / `/memory` / `/shell` / `/leftpanel`）；注册表 4 行 ACTIVE、`activeModules=[memory,shell]`、
      shell/memory 信息路由 200、`/api/left-panel/state` 匿名 401；驾驶舱用现役选择器（左侧面板「集合」行
      `[data-dsh-leftpanel-collection]` → `.lp-fly-item[data-id="cockpit"]`，打不开退回
      `[data-plugin="dsh-harness"][data-slot-item]`），开屏弹窗按 K13 的 `dismissStartupDialogs` 同法关
      （用 exact 名关不掉，遮罩会挡住 hover——第一遍就是这么失败的）；两页变「设计系统」「Memory」，
      断言 `.dsg-root[data-dsh-design-system]`、`颜色角色`、Memory 计数 0→1、两个按需块
      `client.DesignSystemPage.js` / `client.MemoryPage.js`、无 console error；反向验证关 `harness-shell` 行
      → `activeModules=[memory]`、标签只剩 Memory、设计系统块不再请求、Memory 照常。
      端口/隔离根改成可用环境变量覆盖（`HARNESS_CHECK_PORT` / `HARNESS_CHECK_ISO_ROOT`，默认仍 13189/iso-k6，
      隔离根必须在 `/home/xirizhi/work/tmp/` 下）；本轮按 SH5 规矩用 13201 + iso-sh5 跑 →
      **36 PASS / 0 FAIL，exit 0**。`packages/dsh-harness/README.md`、`tools/harness-manifest/README.md` 同步。
- [x] 4. `tools/baseline/README.md` 改成 9 项 1035（五旧包 804 + kernel 104 + dsh-harness 30 + ui 13 +
      mod-shell 84），命令示例、字段说明、计数口径（horon 现在计 360）、规矩一并对齐。
- [x] 5. `.github/CODEOWNERS` 的 `/packages/dsh-design-system/design/` → `/libs/ui/design/`（并加
      `/libs/ui/spec/`）；`docs/dsh-0.3-compat.md` 的三旧包行合成一行 `dsh-harness`（说明承接三旧包能力与
      四个宿主行、壳在哪），开头「七个插件」改口径，凭证行里的 `dsh-cockpit` 改「驾驶舱（现 `modules/shell`）」。
- [x] 6. 搬来的三条检查挂进门禁：`libs/ui/project.json` 新增 `spec:validate`、`kit-types:check`、
      `syntax:check`，并加 `model:check`（`tools/design/cli.mjs model --check`，kit-types 的输入新鲜度，旧包
      verify 没查过它），四条都进 `verify.dependsOn` → `ui:verify` 现在跑 7 个任务；`libs/ui/README.md` 同步
      （硬约束 1 写明改设计源要重跑 build/model/kit-types）。实测 `pnpm -s nx run ui:verify` exit 0：
      `kit-types: design/kit.d.ts 是最新的（183 个类）`、`spec:validate ok:true errors:[]`、
      `语法检查通过：5 个文件`、`model:check ✔`、`test 13 pass`、`styles:check`、`typecheck`。

本轮复核（合并后）：`pnpm -s agent:verify` → **exit 0, 7/7 门禁 ok, 9 包 1035、逐包对上基线**；
`dsh-harness:verify` 30、`mod-shell:verify` 84、`ui:verify` 13、`tools:test` 22、`tools/design/test` 104、
`contract-guard:verify` 41 OK、`eslint modules libs packages/dsh-harness` 0、K13 Playwright 13 passed；
13201 空闲、无残留进程（只剩用户自己的 13080）。
