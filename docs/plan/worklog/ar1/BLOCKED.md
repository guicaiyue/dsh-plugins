# AR1 · BLOCKED / 需要主会话处理

本轮（复核 L1–L3）后没有挡住验收的阻塞；以下是**地界外**或留给主会话收口的事项。

1. **`packages/dsh-harness/test/entry.test.mjs` 的模块数写死断言（已由 CT1 版合入覆盖）**
   - AR1 首轮按 lead 授权把 `:460` 的 `.find` 误用改为 `.filter().flatMap()`；合入 CT1 后该文件已改成与模块数无关的版本
     （`git diff 858f5a2..HEAD -- packages/dsh-harness/test/entry.test.mjs` 见 CT1 改动），本分支不再有独立改动。

2. **旧包 `packages/dsh-archify-projects/package.json` 里两个没用到的 devDependencies 尚未删**（地界：旧包只读）
   - 两项（grep 引用为零，且不在任何 tsconfig/eslint/vitest 配置里）：`@testing-library/dom`、`@types/react-dom`
     （只是 `@testing-library/react` 的 peer；pnpm `autoInstallPeers` 会兜底，删行不影响测试）。
   - 新模块 `modules/archify/package.json` **没有**这两个依赖；旧包那两行留到删旧包时一并删除（M4 动作）。
   - 其余旧包 devDeps 均已按需要迁到新位置：测试工具链（`jsdom`、`@testing-library/react`、`@vitest/coverage-v8`、
     `@types/node`、`@types/react`、`react`、`react-dom`）在 `modules/archify/package.json`；`tsdown` 在
     `packages/dsh-harness/package.json`（见下条）。

3. **模块自带 `skills/` 未进 `packages/dsh-harness` 的发布 `files`（与 `sh1` BLOCKED 同一缺口；后果比首轮写的重）**
   - 从 npm 安装 `dsh-harness` 时包内没有 `modules/` 源树：`resolveBundledSkillRoot()` 返回 `null`，
     `registerArchifyPresets()` **整组提前返回**（只记一条 warn）——`archify-projects` 与
     `archify-projects-ask` **两个 preset 全都不注册**，不是「skill 加载不到」而已；页面/路由还能开，
     但出图与提问会话建不起来（`agentPresets.resolve('archify-projects')` 会报 not-found）。
   - 隔离实测的 stage 里有 `modules/archify/skills`，按「源码树 → 构建产物上五级找 `modules/archify/skills`」能解析
     （`/health` 的 `archifySkillPath` 已证）；发布场景需要主会话在 `tools/harness-manifest`/`files` 层把
     `modules/*/skills` 随包发布（或复制进 `lib/`）。

4. **K13 baseline / contract-guard 的 archify 来源仍指旧包**（只读件，本轮不改；**共 10 条**，不是首轮写的 8 条）
   - `packages/dsh-harness/tests/pages/baseline.json` 与 `page-catalog.mjs` 里 archify 页的 `plugin` 仍是
     `dsh-archify-projects`、`source` 仍指旧包 `entry.tsx:50`；混合装配时旧插件先占 `cockpit.page` 同 key，
     harness 入口按设计跳过模块页（旧插件优先），所以 K13 仍能过。收尾删旧包时需主会话把 `plugin` 改成
     `dsh-harness`、`source` 指 `modules/archify/module.json`、`selector` 仍 `.dap-page`。
   - `tools/contract-guard/identifiers.json` 的 `immutable` 里 `source.file` 指向旧包的共 **10 条**（`value` 一个字都不改），
     M4 删旧包后 `contract-guard:verify` 会 10 条 FAIL（声明源码文件不存在）。模块侧对应行：

     | id | 旧 source（现指旧包） | 迁移到模块侧 |
     | --- | --- | --- |
     | `route.archify.prefix` | `packages/dsh-archify-projects/src/shared/protocol.ts:19` | `modules/archify/src/shared/protocol.ts:19` |
     | `data.archify.dir` | `packages/dsh-archify-projects/src/host/config.ts:61` | `modules/archify/src/host/config.ts:64` |
     | `storage.archify.theme` | `.../skills/archify/assets/template.html:26` | `modules/archify/skills/archify/assets/template.html:26` |
     | `storage.archify.motion` | `.../skills/archify/assets/template.html:7136` | `modules/archify/skills/archify/assets/template.html:7136` |
     | `storage.archify.rail-collapsed` | `.../skills/archify/assets/template.html:9386` | `modules/archify/skills/archify/assets/template.html:9386` |
     | `storage.archify.rail-placement` | `.../skills/archify/assets/template.html:9387` | `modules/archify/skills/archify/assets/template.html:9387` |
     | `cockpit.page.archify-projects` | `packages/dsh-archify-projects/src/client/entry.tsx:17`（模块里该文件已不存在） | `modules/archify/module.json:16` |
     | `skill.archify` | `packages/dsh-archify-projects/skills/archify/SKILL.md:2` | `modules/archify/skills/archify/SKILL.md:2` |
     | `preset.archify-projects` | `packages/dsh-archify-projects/src/host/config.ts:64` | `modules/archify/src/host/presets.ts:46` |
     | `preset.archify-projects-ask` | `packages/dsh-archify-projects/src/host/config.ts:65` | `modules/archify/src/host/presets.ts:48` |

     （模块侧这 10 个位置的行号本轮逐条用 `sed -n` 核对过。）

5. **M4 预演发现的两个「旧包独有」工具依赖 / 引用**
   - **`tsdown`**：只声明在旧包 devDependencies；删旧包后 `pnpm install` 不再有 `node_modules/.bin/tsdown`，
     `dsh-harness:build` 报「找不到 tsdown」。**已在 AR1 地界内修**：加进 `packages/dsh-harness/package.json`
     的 `devDependencies`（`^0.23.5`，与旧包同版本；清单生成器保留该字段），`pnpm-lock.yaml` 新增
     `packages/dsh-harness` importer。版本归主会话时若想放根 devDependencies 可以挪，模块侧不依赖它。
   - **`tools/selftest/run.mjs` 仍读旧包文件**：第 5 组 ts-morph 的目标是
     `packages/dsh-archify-projects/src/shared/model-key.ts`；删旧包后 `dsh-harness:verify` 会在
     `workspace-tools:selftest` 失败（**不是 `mod-archify:verify`/`dsh-harness:build`**）。`tools/**` 归主会话，
     删旧包时把目标改到 `modules/archify/src/shared/model-key.ts` 即可（本轮未改）。
   - 另：根 `README.md` / `AGENTS.md` 仍列旧包；`libs/dsh-api/api-inventory.json` 仍含旧包路径（删旧包后
     重新 `node libs/dsh-api/scripts/inventory.mjs --write` 即可，生成器会自动去掉）。这些都属于 M4 收尾。

6. **大文件未拆分**（不挡验收，留后续）
   - `runner.ts` 1313 行、`page.tsx` 1246 行、`routes.ts` 933 行、`components.tsx` 521 行仍是旧包原样；
     本轮拆了文案字典（`messages-zh/en.ts`）并新增 `presets.ts` / `install.ts` / `i18n.ts`。
     217 条冻结测试要逐条跟，强行拆文件风险高，建议后续工作包用 `runner-helpers` / `page-parts` 两类纯搬移拆分。
