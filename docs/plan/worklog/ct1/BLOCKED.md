# CT1 BLOCKED

**无未决阻塞。**

本工作包只有一处需要主会话裁决、并且已经拿到授权的偏差，记在这里备查（不是阻塞）：

## 已授权（不是阻塞）：动过 `packages/dsh-harness/test/entry.test.mjs`

任务书把 `packages/dsh-harness/test/*` 列为只读，但那段测试的两处断言写死了「除 shell 外只剩一个模块」：

- `:454`（关掉模块行那条）用 `pagesOf(ALL_MODULES.find((id) => id !== 'shell'))` 当期望值。
  加入 `context-domains`（CT1 期间 `pages: []`、字母序又排在 `memory` 前）后，实际注册了 `['harness-memory']`，
  期望 `[]` → 红。**即使 CT2 补上页面也还是红**：它只比一个模块的页面，不是所有非 shell 模块的并集。
- `:572`（单页登记抛错那条）用 `ALL_MODULES[0]` 当「第一个有页面的模块」，现在是 `context-domains`（无页面）
  → `firstPage === undefined`。

`dsh-harness:verify`（30 条）是验收 2 的一部分，也是 `pnpm agent:verify` 的 nx-verify 门禁成员，所以
**必须**修这两处才能让验收成立。已向 lead 请示并获授权，改动只有这两处（见 `RESULT.md`「改动清单」）：
按模块数无关的方式取期望值，保留原意（关掉 shell 行只剩非 shell 模块的页面；单页登记抛错不打断后面的页面）。

## 留给主会话 / 后续工作包的事项（不阻塞 CT1）

1. **contract-guard 的 `source.file:line`**：`tools/contract-guard/identifiers.json` 里 context-domains 的 4 条不可变
   标识仍然指向旧包（`packages/dsh-context-domains/{lib/http.js:15, lib/paths.js:13, client.js:1817, client.js:1829}`）。
   CT1 没删旧包，旧文件仍在，所以 `contract-guard:verify` 仍是绿的（41 条、不可变 0 失败），**不要**在 CT1 改它。
   CT3 删旧包时必须由主会话把 `source.file:line` 改到新位置（本模块的落点）：
   - `route.context-domains.prefix` → `modules/context-domains/src/host/http/types.ts`（`export const PREFIX = '/context-domains/api'`）
   - `data.context-domains.dir` → `modules/context-domains/src/host/paths.ts`（`path.join(dshHome(env), 'context-domains')`）
   - `cockpit.page.context-domains` / `cockpit.page.context-domains-presets` → CT2 的浏览器代码
   （正则 `match` 三条不变，源码里都还能匹配到。）
2. **`tools/baseline/record.mjs`**：新模块 `mod-context-domains`（94 条）还不在基线里，合并后由主会话加进去重录。
3. **CT2 页面**：`module.json` 的 `pages` 现在是空数组；页面 key 必须保持 `context-domains` 与
   `context-domains-presets`（contract-guard 的不可变标识），浏览器存储键与 locale 命名空间/key 也从旧包照搬。
4. **`inject` 收窄**：`['webServer', 'connection']` → `['webServer']`。DSH 0.3 有 `connection` 服务但没有
   `requestRejection`，0.2 兼容路径（`requestRejection`）仍然保留并由 6 条测试覆盖；只是不再因为
   `connection` 缺席而让整行挂不上。若 M3/M4 还要跑 DSH 0.2，请复核这条。
