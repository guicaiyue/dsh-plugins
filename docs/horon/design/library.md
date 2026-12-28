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
- `design-library.ts:55-88` 把同一库实例交给鉴权路由 `/api/harness/design-library/*` 与工具 `design_library`（`ctx.inject(['tools'])` 动态注册）。以下文件相对 `design-library/`。
- `http.ts:5-20` 分列表/详情/预览：`/list` 元数据、`/get` 加 prompt 与 related、`/preview` 演示内容；`search.ts` 用字段权重、同义词、相邻双字匹配。读与检索不落盘。
- `modules/shell/design-library/` 只读资产由 `tools/harness-manifest/assets.mjs` 随包复制；`validate.ts` 校验 974 条索引与校验和。
- 页面（`LibraryView.tsx` + `LibraryGallery.tsx`）为画廊 + 详情弹窗：缩略图经 `preview-store.ts`（`id@revision` 缓存、并发闸、`invalidate(id)`）懒加载，`IntersectionObserver` 进视口才请求、离开卸载；点卡片开 `Dialog size="2xl"` 左右分栏，关闭按钮固定在弹窗右上角。缩略图与详情共用 480×360 视口，`use-fit-scale.ts` 按容器算 `min(宽/480,高/360)`（可 >1）再 `transform: scale`；缩略图不可交互，详情可交互。

## 踩坑
- `library.ts:283-302,665-731` 按 id 叠加 `$DSH_HOME/design-library/records/<id>.json`。改存完整记录、删存删除标记，升级后仍生效。更新/删除可传 `expectedRevision`，单条冲突 409 先重读；批量删除看 `conflicts`。
- 编辑内置项后来源变 user。`sanitize.ts:292-294,334-358` 只让已审内容按沙箱策略预览；未审返回源码与 `executable: false`。
- 预览安全边界：`sandbox="allow-scripts"`（无 `allow-same-origin`）+ 宿主 CSP 的 `buildPreviewFrame`；未审只展示源码、不生成 `srcdoc`、不建 iframe。
- 旧库需显式 `POST /import`（`source: ui-design-pro`），读 `$DSH_HOME/storages/ui-design-pro/`；规则见 `design-library.library.test.mjs:624`。

## 关键变更
`library.ts:371-386` 串行写并经共享内核原子落盘；并发编辑与写失败回归见测试 332–435 行。
