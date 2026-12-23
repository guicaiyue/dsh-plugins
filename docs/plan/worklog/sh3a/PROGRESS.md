# SH3a（左侧面板 · 宿主侧）进度记录

分支 `wp/sh3a`，基于 `wp/sh3` 的 WIP 提交 `63946a1`（已含 `leftpanel.ts` / `leftpanel-state.ts` 与浏览器骨架）。

## 2026-12-23

1. 读 `M2-RULES.md`、`SH3.md`（19:05 拆包说明）、旧包 `packages/dsh-leftpanel/index.js`（262 行）与
   `test/host-state.test.mjs`（236 行），以及 `libs/kernel` 的 `atomic-json` / `data-dir` / `http-auth` /
   `http-types` / `locale` 与 `libs/kernel/README.md` 的鉴权约定。
2. `pnpm install --frozen-lockfile` 补齐工作树 node_modules。
3. 跑 `mod-shell:verify` 发现两处 WIP 遗留红：
   - `shell.module.test.mjs` 写死 `hostRows.length === 1`（WIP 加了 leftpanel 行）→ 改为两行断言并加严；
   - `modules/shell/src/client/leftpanel/{messages,collection-row}.ts` 类型错（`Translate` 引错、
     `Element.hidden`）→ 最小类型修补（不涉 UI 行为，浏览器侧仍由 SH3b 接手）。
4. 复核宿主实现（WIP 已写好）与旧包逐条对齐：
   - GET/POST `/api/left-panel/state`、`auth: 'required'` + kernel 闸（无 peer 401）；
   - `$DSH_HOME/left-panel.json` 形状、默认值、归一化、旧文件缺 `collection` 回落默认、坏文件回落空；
   - bug② 修法：`createLeftpanelStore.patch()` 把「读当前文档 + 合并 + 写盘」整个放进同一条串行
     promise 链，handler 不再先 `read()` 再 `write()`；
   - 用 `readJsonFile` / `writeJsonFile`（原子写 0600）、`resolveDshHome`（数据文件在 DSH_HOME 根，
     不进 `modules/<id>/`，因为旧文件就在根上）、`createGuardedRoutes`。
5. 新增 `modules/shell/test/shell.leftpanel.host.test.mjs`（17 条，覆盖旧包 9 条 + 鉴权 / 并发 /
   权限 / 请求体上限 / 链失败恢复 / 直接 handler 等）。
6. 反向验证（日志在 `evidence/`）：
   - 去掉串行化 → 两条并发用例红（15/17）→ 还原 17/17 绿；
   - POST「缺省不改」改成「缺省覆盖」→ 6 条红 → 还原绿；
   - 写盘丢掉 `hidden` 字段 → 7 条红 → 还原绿。
7. 重生成产物：`manifest:write`（modules.ts 随 module.json 描述更新）；`inventory.mjs --write`
   （新增 `leftpanel.ts` 的 `inject webServer`，122→123 / inject 36→37，单独提交）。
8. 验收：`mod-shell:verify` 32/0/0；`dsh-harness:verify` 16/0/0；`agent:verify` OK（12 包 1067，
   八旧包 902）；`eslint modules` 0；`workspace-tools:deps` 0；`manifest:check` 0；`build` 0。
9. 写 RESULT（含「宿主接口约定」给 SH3b）与 BLOCKED（无阻塞，列越界说明）。

## 交接

- SH3b：浏览器侧（`modules/shell/src/client/leftpanel/**` 的 UI 组件、`client.js` 拆分、收纳/隐藏/排序、
  两个存储键兼容、bug① 清理、DOM 测试）。数据形状与路由约定以 `RESULT.md`「宿主接口约定」为准。
- 主会话：`libs/dsh-api/{api-inventory.json,dsh-api.md}` 的生成物 diff 在单独提交 `9c3cb93`，可裁决。
