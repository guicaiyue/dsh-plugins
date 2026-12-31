---
paths:
  - modules/shell/src/host/gitnexus-watch
  - modules/shell/src/client/gitnexus-watch
  - modules/shell/test/gitnexus-watch.test.mjs
---

# 驾驶舱 GitNexus 文件变更索引

## 概要
- 驾驶舱「GitNexus 索引」是 `shell` 清单的顶层标签。列表来自本机 GitNexus 已注册仓库；不会替未注册目录建索引。入口与页面根标记对齐 `modules/shell/module.json` 和 K13 页面目录。
- `GET/PUT /api/harness/gitnexus-watch` 只允许宿主所有者读取和切换。默认全关，设置保存在 `$DSH_HOME/gitnexus-watch.json`；宿主启动时只恢复用户开启的项。关闭开关或宿主行会停止本行管理的监听，不会删除 GitNexus 索引。
- 开关运行 `gitnexus analyze <仓库> --watch`，不变更 GitNexus 版本、MCP 配置或外部巡检。页面状态表示本行托管的监听进程是否就绪，不代表任意 MCP 查询已读到最新图。

## 验证
- `modules/shell/test/gitnexus-watch.test.mjs` 使用隔离数据和进程替身，不触碰实际监听配置。
