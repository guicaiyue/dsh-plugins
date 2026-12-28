---
paths:
  - modules/shell/design-library
  - modules/shell/src/host/design-library.ts
  - modules/shell/src/host/design-library
  - modules/shell/src/client/design/views/LibraryView.tsx
  - modules/shell/src/client/design/views/LibraryGallery.tsx
  - modules/shell/src/client/design/preview-store.ts
  - modules/shell/test/shell.library.test.mjs
  - modules/shell/test/design-library.host.test.mjs
  - modules/shell/test/design-library.library.test.mjs
  - modules/shell/test/design-library.search.test.mjs
  - modules/shell/test/design-library.validate.test.mjs
---

# 设计资料库的检索、预览与写入

## 概要
- `modules/shell/src/host/design-library.ts:55-88` 将同一个库实例交给鉴权路由 `/api/harness/design-library/*` 和工具 `design_library`。工具通过 `ctx.inject(['tools'])` 动态注册。以下文件相对该宿主目录的 `design-library/`。
- `http.ts:5-20` 区分列表、详情和预览。`/list` 返回元数据，`/get` 加 prompt 与 related，`/preview` 提供演示内容。`search.ts` 使用字段权重、同义词和相邻双字匹配。读与检索不创建用户目录。
- `modules/shell/design-library/` 是只读资产，`tools/harness-manifest/assets.mjs` 随包复制。运行 `node modules/shell/src/host/design-library/validate.ts modules/shell/design-library` 校验 974 条索引、详情与来源校验和。
- 页面（`LibraryView.tsx` + `LibraryGallery.tsx`）是画廊 + 详情弹窗：首屏卡片网格，缩略图经 `preview-store.ts` 懒加载（`id@revision` 缓存、`PREVIEW_CONCURRENCY` 并发闸、`priority` 插队、`invalidate(id)` 失效）；点卡片打开 `Dialog size="2xl"` 左右分栏（左大尺寸演示、右独立滚动信息），打开即请求 `/preview`；`LibraryGallery.tsx` 用 `IntersectionObserver` 进入视口才 `request`、离开视口卸载 iframe，固定设计视口渲染后 `transform: scale(var(--dsg-shot-scale))`，缩略图 `pointer-events:none` + `tabIndex=-1` + `aria-hidden`。

## 踩坑
- `library.ts:283-302,665-731` 按 id 叠加 `$DSH_HOME/design-library/records/<id>.json`。修改保存完整记录，删除保存删除标记，升级后仍生效。更新或删除可传 `expectedRevision`，单条版本冲突返回 409，先重新读取。批量删除查看 `conflicts`。
- 编辑内置项后来源变为 user。`sanitize.ts:292-294,334-358` 只允许已审内容按沙箱策略预览，未审内容返回源码和 `executable: false`。
- 预览安全边界仍是 `sandbox="allow-scripts"`（无 `allow-same-origin`）+ 宿主 CSP 的 `buildPreviewFrame`：未审内容只展示源码文本，不生成 `srcdoc`、不建 iframe（缩略图与详情弹窗一致）。
- 旧库需显式 `POST /import`，指定 `source` 为 `ui-design-pro`，读取 `$DSH_HOME/storages/ui-design-pro/`。兼容格式与覆盖规则见 `modules/shell/test/design-library.library.test.mjs:624`。

## 关键变更
`library.ts:371-386` 串行执行写操作，并通过共享内核原子落盘。同版本并发编辑与写入失败的回归见上述测试 332–435 行。
