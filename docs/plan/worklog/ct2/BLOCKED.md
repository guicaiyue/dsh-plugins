# CT2 BLOCKED

**无未决阻塞**：CT2 任务书的五项验收全部成立（见 `RESULT.md`：`mod-context-domains:verify` 134/0/0、
`dsh-harness:verify` 30/30、旧包 83/83、`pnpm agent:verify` 7/7 门禁与 1449 tests 全绿、隔离 DSH 55 PASS / 0 FAIL、
反向验证三处红→绿）。

下面两条是**交接事项**（不是 CT2 的阻塞，其中第一条会挡住「K13 继续通过」这条验收，需要主会话裁决）：

## 1. K13 页面测试当前是红的 —— 但在基线提交上也红（不是 CT2 引入）

实测（同一命令 `cd packages/dsh-harness && pnpm exec playwright test`）：

| 工作树 | 结果 | 证据 |
| --- | --- | --- |
| CT2（`a8a3ecb`） | `1 failed / 12 did not run` | `k13-red-worktree.out` |
| 基线 `ea01921`（临时 worktree `/home/xirizhi/work/tmp/2026-12-23/ct2-base`） | `1 failed / 12 did not run` | `k13-red-base.out` |

两处失败都是同一个 DSH 启动期 fatal，和浏览器无关：

```
dsh: fatal load failure: Error: webserver: duplicate prefix route "/context-domains/api"
    at packages/dsh-context-domains/lib/http.js:498
```

原因：CT1 给模块加了宿主行 `harness-context`，它注册 `/context-domains/api` 前缀路由；K13 的装配
（`packages/dsh-harness/tests/pages/start-dsh.mjs`）同时装 `dsh-harness` 与旧包 `dsh-context-domains`，
旧包也注册同一个前缀 → 第二次注册 fatal。**CT2 没有动任何行、路由或 K13 的装配**，所以这条红在基线上就存在。

修法（两处都属别的任务包/别的目录，CT2 的允许改范围里没有它们，所以我没动）：
- `packages/dsh-harness/tests/pages/start-dsh.mjs` 的隔离 profile 用户层补丁里加 `- id: harness-context / disabled: true`
  （我在自己第二轮隔离实测里就是这么做的，进程能起、旧页面正常渲染）；**或者**
- 由 CT3 删旧包后自然消失（K13 基线里那两页从此由模块页面渲染，`page-catalog`/`baseline.json` 一起重录）。

`tools/harness-manifest/test`、`packages/dsh-harness/test/entry.test.mjs`（30 条）这些**没有**受影响，全绿。

## 2. 同时装 `dsh-harness` + 旧包时，会话插槽 id 撞车（次要）

两套各自注册 `context-domains.skill-preset` 与 `context-domains.skill-dock`，DSH 的 slots 服务对「同 id
再注册」抛错：`list slot "conversation.hero.options" already has an entry with id "context-domains.skill-preset" …`。
只在「两套都装」的装配里出现；隔离实测第二轮只允许这两条异常，其它异常为 0（见 `isolated-dsh.out` 第 7 节）。
CT3 删旧包后消失，不需要 CT2 处理。

## 留给主会话的事项（不阻塞，登记备查）

1. **`tools/baseline/verify-baseline.json`**：`mod-context-domains` 94 → 134（+40），`agent:verify` 已按
   「比基线多即通过」放行（合计 1409 → 1449）。重录归主会话 `node tools/baseline/record.mjs`。
2. **`contract-guard` 的 `source.file:line`**：context-domains 的 4 条不可变标识仍指旧包
   （`packages/dsh-context-domains/client.js` 等）。CT2 没删旧包，所以 `contract-guard:verify` 仍绿（41 条）；
   CT3 删旧包时把 `tools/contract-guard/identifiers.json` 指到 `modules/context-domains/src/client/**`。
3. **`libs/dsh-api` 清单已重生成**：`node libs/dsh-api/scripts/inventory.mjs --write` → 145 uses / 50 names
   （slot 26 → 30，新增的两处插槽；`page` 9 不变 —— 页面走清单，不走 `slots.register({name:'cockpit.page'})`）。
   `inventory:check` 绿。

## 需要主会话知道的一处**偏离**

任务书建议「共享 UI 原子」作为一个模块被页面/入口共用。冻结测试不允许跨块共享**值**（见 `RESULT.md`「取舍 1」），
所以共享实现（请求 / 口径常量 / SKILL.md 解析 / 阅读弹层）只存在于**入口块**，两个页面块在运行时从
`globalThis.__dshContextDomainsKit` 取（入口 `install(ctx)` 发布、卸载摘除）。这与 `modules/archify` 用全局键
传 translate 的先例一致；页面块的桥各自一份（两页共用同一个桥模块会拆出不含 React 的公共块）。
