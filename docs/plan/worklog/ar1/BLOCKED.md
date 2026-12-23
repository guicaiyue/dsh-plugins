# AR1 · BLOCKED / 需要主会话处理

无「挡住验收」的阻塞；以下是地界外或留给主会话收口的事项。

1. **`packages/dsh-harness/test/entry.test.mjs:460`（已按 lead 授权改）**
   - 用例「关掉模块行：它的页面不被登记…」原来写 `pagesOf(ALL_MODULES.find((id) => id !== 'shell'))`。
     `.find` 只返回第一个非 shell 模块；以前非 shell 只有 memory，碰巧绿；新增 archify（字母序在 memory 前）后
     `activeModules` = archify + memory，实际多出 `harness-memory` 页 → 断言必红。
   - 改动（lead 授权）：`.find(...)` → `.filter((id) => id !== 'shell').flatMap((id) => pagesOf(id))`；
     **期望的页面集不变**，只修 find 误用，不是放宽。CT1 会改同文件相邻几行（`:454`、`:572`），冲突由主会话处理。
2. **旧包 `packages/dsh-archify-projects/package.json` 里两个没用到的 devDependencies 未删**（地界：旧包只读）
   - 两项（grep 引用为零，且不在任何 tsconfig/eslint/vitest 配置里）：`@testing-library/dom`、`@types/react-dom`
     （二者只是 `@testing-library/react` 的 peer，代码里没有任何直接 import；其余 devDeps 均被配置/脚本/测试引用）。
   - 新模块 `modules/archify/package.json` **不带任何 dependencies/devDependencies**（零依赖），即这两项没有搬进模块；
     旧包那两行的删除留给「收尾删旧包」时一并完成。若主会话希望现在就删旧包 package.json 的两行，请放开只读地界。
3. **模块自带 `skills/` 未进 `packages/dsh-harness` 的发布 `files`**（与 `sh1` BLOCKED 同一缺口）
   - 隔离实测的 stage 里有 `modules/archify/skills`，`resolveBundledSkillRoot()` 按「源码树 → 构建产物上五级找
     `modules/archify/skills`」能解析到（`/health` 的 `archifySkillPath` 已证）。
   - 从 npm 安装 `dsh-harness` 时包内没有 `modules/` 源树，preset 的 `bundledSkillDir` 会找不到；
     需要主会话在 `tools/harness-manifest`/`files` 层把 `modules/*/skills` 随包发布（或复制进 `lib/`）。
4. **K13 baseline / contract-guard 的 archify 来源仍指旧包**（只读件，本轮不改）
   - `packages/dsh-harness/tests/pages/baseline.json` 与 `page-catalog.mjs` 里 archify 页的 `plugin` 仍是
     `dsh-archify-projects`、`source` 仍指旧包；混合装配时旧插件先占 `cockpit.page` 同 key，harness 入口按设计跳过
     模块页（旧插件优先），所以 K13 仍能过。收尾删旧包时需主会话把 `plugin` 改成 `dsh-harness`、`source` 指
     `modules/archify/module.json`、`selector` 仍 `.dap-page`。
   - `tools/contract-guard/identifiers.json` 里 archify 的 8 条 `source.file:line` 仍指旧包（值未变、守卫 41 条绿）；
     收尾删旧包时需把 source 改到 `modules/archify/**`（**只改 source**）。
5. **大文件未拆分**（不挡验收，留后续）
   - `runner.ts` 1313 行、`page.tsx` 1246 行、`routes.ts` 933 行、`components.tsx` 521 行仍是旧包原样；
     本轮只拆了文案字典（`messages-zh/en.ts`）并新增 `presets.ts` / `install.ts` / `i18n.ts`。
     217 条冻结测试要逐条跟，强行拆文件风险高，建议后续工作包用 `runner-helpers` / `page-parts` 两类纯搬移拆分。
