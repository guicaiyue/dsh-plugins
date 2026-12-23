# SH3 · BLOCKED（需要任务书之外的人处理）

## 1. `libs/dsh-api` 接口清单要重生成（`dsh-api:verify` 因此红）

新代码给接口清单加了 4 处使用，`libs/dsh-api/api-inventory.json` 与 `dsh-api.md` 还是旧的
（122 处），`--check` 报 126。四处的来源：

| kind | 名字 | 位置 |
| ---- | ---- | ---- |
| inject | `webServer` | `modules/shell/src/host/leftpanel.ts`（新宿主行的 `export const inject`） |
| service | `slots` / `locale` / `layout` | `modules/shell/src/client/leftpanel/services.ts`（`ctx.get('…')` 的服务解析） |

修法（`libs/dsh-api/**` 不在 SH3 地界，没有自己动手）：

```bash
node libs/dsh-api/scripts/inventory.mjs --write   # 重生成 api-inventory.json 与 dsh-api.md
```

影响：`workspace-tools:*`、`contract-guard:verify`、`dsh-harness:manifest:check/build/typecheck/test`
全绿；**只有** `dsh-api:verify` 红，连带 `dsh-harness:verify` 的第 11 个任务与
`pnpm agent:verify` 的第 7 道门（`nx run-many -t verify`）红。八旧包 + kernel + ui + mod-shell
的测试计数不受影响。

## 2. 浏览器入口挂载左侧面板（SH4 地界）

`packages/dsh-harness/src/client/entry.tsx` 是 SH4 的收口点，SH3 没碰它。SH3 交付的是可挂载的
接口：

```ts
// modules/shell/src/client/leftpanel/index.ts
export { mountLeftpanel, LEFTPANEL_CLIENT_ID, LEFTPANEL_CLIENT_INJECT } from './mount.ts'
//   LEFTPANEL_CLIENT_ID    = 'dsh-harness/leftpanel'
//   LEFTPANEL_CLIENT_INJECT = ['slots', 'locale']  （locale 只用于注册文案，缺了走 kernel 兜底译者）
```

入口需要的动作：在 `apply(ctx)` 里 `mountLeftpanel(ctx)` 并把返回句柄的 `dispose()` 挂到
`ctx.effect` 的清理上；`ctx.slots` 必需、`ctx.locale` 可选（要文案走 DSH 命名空间就把 `locale`
放进根行 `client.inject`，`module.json` 的 `client.inject` 也可以同步加）。

隔离 DSH 实测里已经把这一份用 tsdown 打成普通脚本注入真页面验证过（真侧栏 DOM、真 Chrome，
见 `isolated-dsh.mjs` 的 4a–4i），**唯一没做的是「由唯一浏览器入口自动挂载」这一步**。

## 3. `shell.module.test.mjs` 的一处期望更新（SH1 的测试文件）

`module.json` 加第二行宿主后，SH1 那条 `manifest.hostRows.length === 1` 必然红。改动只有
「1 → 2 行 + 断言新行存在、旧的 `harness-shell` 断言原样保留」，是清单驱动的期望更新，不是放宽。
SH2 的 cockpit 行会同样撞这条，合并时注意顺序（谁的 module.json 后落，谁的 `hostRows` 期望要按
最终清单再确认一次）。

## 4. 基线要重录（`tools/baseline/**` 属主会话）

`mod-shell` 的测试数 15 → 66。`pnpm agent:verify` 第 7 道门会把「实际 > 基线」判为通过并提示
「基线可更新」，需要主会话合入后重录 `tools/baseline/verify-baseline.json`。

另：18:53 有一次外部进程在本工作树跑过 `node tools/baseline/record.mjs`（12 包 1050 全绿那次），
它改写了 `verify-baseline.json` 的 `worktree`/`recordedAt`；我一发现就用 `git checkout` 还原了，
那个文件不在我的提交里。
