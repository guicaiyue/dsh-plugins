---
paths:
  - modules/shell/design-library
  - modules/shell/src/host/design-library.ts
  - modules/shell/src/host/design-library
  - modules/shell/src/client/design
  - modules/shell/test
---

# 设计资料库的检索、预览与写入

## 概要
- `design-library.ts:55-91` 把同一库实例交给鉴权路由 `/api/harness/design-library/*` 与工具 `design_library`；下文相对 `design-library/`。
- `http.ts:5-20` 分 `/list` 元数据、`/get` 加 prompt 与 related、`/preview` 演示；`search.ts` 用字段权重、同义词、相邻双字匹配。
- 只读资产随包复制，`validate.ts` 校验 974 条。
- 页面：画廊 + 详情弹窗（`LibraryView.tsx`/`LibraryGallery.tsx`）。

## 用户路径与验收
本节限 API/工具层；页面入口未跑浏览器。
- 入口：`harness-shell` 启用且有 `tools` 时注册 `design_library`；路由走鉴权闸，无 peer 401；记录写 `$DSH_HOME/design-library/records/<id>.json`，内置 974 条只读。
- 只读：`search`/`list` 只回元数据；`get` 给 prompt + related，`includeDemo`/`preview` 才给 demoHtml；`tags`/`guide`/`status` 可读；`contracts`（工具 action，`contracts.ts`）查 `ui-react` 契约与 propsDoc（传 `names`），只读资产不落盘。
- create/update：写完整记录并标 `unreviewed`、`executable:false`；`expectedRevision` 过期返回冲突（tool `{ok:false}`，HTTP 409）。
- delete：写 tombstone 到同一 `<id>.json`；再次 `get`/`list` 不返回（`not-found`）；批量看 `conflicts`。
- 执行入口：`node --test modules/shell/test/design-library.host.test.mjs`（假 ctx + 临时 home，`finally` 清理）。

## 踩坑
- `library.ts:283-302,665-731` 按 id 叠加记录：改存完整、删存标记；批量看 `conflicts`。
- 编辑内置项后来源变 user；`sanitize.ts:292-294,334-358` 只让已审内容预览，未审返回源码与 `executable:false`。
- 预览边界：`sandbox="allow-scripts"`（无 `allow-same-origin`）+ 宿主 CSP；未审不生成 `srcdoc`。
- 旧库需显式 `POST /import`（`ui-design-pro`），见 `design-library.library.test.mjs:624`。

## 关键变更
`library.ts:370-383` 串行写并原子落盘；并发与写失败见测试 332–435。
