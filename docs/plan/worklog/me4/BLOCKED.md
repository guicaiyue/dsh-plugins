# ME4 · BLOCKED / 交接

## 1. `pnpm agent:verify` 仍红一条：`verify-target-missing: dsh-horon`（预期，留给主会话）

`tools/baseline/verify-baseline.json` 还是合并态的 10 包 1539（含 `dsh-horon` 360），任务书要求本轮
**不跑 `record.mjs`**、由主会话重录。`record.mjs` 的 `PACKAGES`/`EXPECTED` 与 `tools/baseline/README.md`
已改成现役 9 项 **1179**；主会话重录后这一条自然消失。

```text
$ pnpm agent:verify
agent:verify → FAIL · 6/7 道门禁通过；10 个包 1179 个测试（fail=0, skipped=0）；未通过：nx-verify
错误: [verify-target-missing] (nx-verify) dsh-horon: 在验证范围内，但 Nx 找不到它的 verify target
（其余 9 个现役包逐个与基线一致：dsh-harness 31 / kernel 104 / mod-archify 238 / mod-context-domains 134 /
  mod-credentials 143 / mod-distribution 49 / mod-memory 383 / mod-shell 84 / ui 13）
```

证据：`docs/plan/worklog/me4/evidence/agent-verify.json`。

## 2. `add-page` 的「页面 key 撞名」分支已经不可测（ME2 遗留，不在 ME4 地界）

`tools/generators/add-page/index.mjs` 生成的页面 key 是 `harness-<page-id>`（`naming.mjs` 的 `rowId`），
而 ME2 把 `modules/memory` 的占位页 `harness-memory` 换成六个冻结 key（`dsh-horon` 等）之后，**全仓已经没有
任何 `harness-*` 页面 key**；`collectUsage` 只读真实仓库清单，所以「撞到既有页面 key」这一支构造不出来。
原来 `tools/generators/test/generators.test.mjs:109` 的夹具断言 `modules/memory` 页面 key 以 `harness-` 开头，
在合并态（`c41dd25`）就是红的 —— 而 `tools:test` 是 ME4 验收项。

处置：**不改生成器的页面 key 规则**（那是 M1 生成器的设计余留，改了会让新页面与现役冻结 key 撞车）；
把该用例的撞车夹具换成同一 fail 分支里仍可构造的「组件文件已存在」：仍然 `assert.rejects(/撞车/)`、
仍然断言非法 page-id 与不存在的模块被拒，并**新增**两条更严的断言（撞车时不改清单、不写任何文件）。
断言强度不降，但「页面 key 撞名」这一支的覆盖确实丢了 —— 要恢复覆盖，需要主会话决定：是让生成器读
假 tree / 允许注入已有 key，还是改新页面的 key 规则。

## 3. `dsh-harness` 发布包仍不带 `horon-src/` 与 `skills/`（ME1 BLOCKED 2/3 的延续）

旧包 `scripts/assemble.mjs`（从 `horon.lock.json` 锁定的上游 commit 生成 `skills/` 与 `horon-src/`）随旧包
删除，没有搬。`dsh-harness` 的 `files` 只有 `lib` / `dist` / `cordis.patch.yml` / `README.md`，工作树里也没有
`horon-src/`，所以记忆六页在无 `horon-src/` 的形态下按降级状态渲染（K13 的四条 allowedFailures 仍是它们）。
`release.yml` 原位置留了 `TODO(ME4)` 注释；真正补组装属于 `tools/harness-manifest` 的地界，本轮未做。

## 4. 可写地界之外的过期措辞（没改，也不必改）

- `modules/shell/src/client/cockpit/pages.ts:8` 注释「还没搬进模块的旧插件（现役只剩 `dsh-horon`…）」——
  ME4 后没有旧插件包了；`modules/shell` 不在 ME4 可写清单。
- 页面数在几处文档里还是 ME2/ME3 之前的 10 页 / 四页 Horon（现役 12 页 / 六页 Horon）：
  `modules/distribution/AGENTS.md:71`、`modules/shell/src/client/cockpit/{pages,registry}.ts` 注释、
  `modules/shell/test/shell.cockpit.test.mjs:684`、`skills/harness/SKILL.md:134`、`tools/generators/README.md:91`。
  都不在 ME4 可写清单（`tools/generators/**` 非任务书列举项），只报不改。
- `modules/memory/**` 的「搬自旧包 `packages/dsh-horon/...`」是**出处注释**（不是可执行引用），按任务书
  「`modules/memory` 只读优先」保留；`module.json` 的 description 同理。

## 5. 不需要 BLOCKED 但值得知道的两处既有红（已修，见 RESULT）

- `tools:test`（`generators.test.mjs`）与 `node --test tools/design/test`（discover 快照）在合并态 `c41dd25`
  就是红的，原因分别是 ME2 改掉 memory 页面 key 与 ME2/CR2 加了页面但没更新快照；ME4 验收要求两者绿，
  已按上面第 2 条与 RESULT 第 7 条修好（都不放宽断言）。
