---
paths:
  - modules/shell/src/client/leftpanel
  - modules/shell/src/host/leftpanel.ts
  - modules/shell/src/host/leftpanel-state.ts
  - modules/shell/test/shell.leftpanel-client.test.mjs
  - modules/shell/test/shell.leftpanel-host.test.mjs
---

# 左侧面板的隐藏列表与集合

## 概要
- `modules/shell/module.json` 将面板路由放在第二行 `harness-leftpanel`。浏览器由 `src/client/install.ts` 调用 `mountLeftpanel`，卸载时释放挂载句柄。
- `src/client/leftpanel/mount.ts:98-99,343` 先读 `dsh-leftpanel:hidden` 与 `dsh-leftpanel:collection` 两个镜像，再通过 `host-bridge.ts` 请求 `GET /api/left-panel/state`。成功取回的宿主文档刷新两部分状态。持久化文件是 `$DSH_HOME/left-panel.json`。
- `src/host/leftpanel-state.ts` 的 `createLeftpanelStore` 缓存读取结果。POST 只提交变动的 `hidden` 或 `collection`，串行合并到最新文档，原子写后返回完整文档。老文件缺 collection 时默认启用集合，选中项为 null。

## 踩坑
- 先看请求是否通过鉴权，再看响应体。文件不可写时 POST 可能得到 HTTP 200 和 `error: "state-failed"`（`leftpanel-state.ts:270-273`）。排查刷新后丢失设置时，单看状态码无法证明落盘。
- 侧栏行错位查 `src/client/leftpanel/state.ts` 的 `projectPanels` 与 `dom.ts` 的 `readRowModel`。前者按 id 去重后按 order 排序，和驾驶舱标签排序分开维护。

## 关键变更
并发修改两个字段的回归见 `modules/shell/test/shell.leftpanel-host.test.mjs:284-339`。读、合并、写要在同一队列中完成。
