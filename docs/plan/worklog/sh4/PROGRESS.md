# SH4 · PROGRESS

工作包：外壳 · 浏览器入口（唯一入口、页面按需加载、关行消失、可重入）+ 驾驶舱双来源（lead 20:05 补充）。

## 状态（2026-12-23 20:45）

- [x] 入口收口：`entry.tsx` 只注册（name/inject/apply，30 行）；初始化拆到
      `src/client/entry/{apply,pages,page-host,labels,types}`（单文件最大 150 行）。
      （拆到 `src/client/lib/` 会撞 depcruise 的 `(^|/)lib/`=宿主层规则，所以目录名用 `entry/`。）
- [x] 左侧面板由入口挂载一次：`modules/shell/src/client/install.ts` 在 `ctx.effect` 里
      `mountLeftpanel(ctx)` 并把 `dispose()` 挂到清理上（type:app 不能静态 import `modules/*`，
      只能走 `virtual:harness-client-modules` 的 `install(ctx)` 通道）。
- [x] 首屏只引入口 / 页面块按需：入口 `PageHost` 渲染时才 `require.async`；入口测试 +
      隔离 DSH 请求清单双证。
- [x] 关行消失：注册表 `activeModules` 决定登记哪些页面；根行不活跃 → 一页都不登记；
      根行关掉 → 浏览器模块整个不装（入口不请求）。
- [x] 可重入：页面登记用 `slots.inject` 的释放句柄 + effect 清理；`apply` 再跑一次不重复注入。
- [x] 入口测试：`packages/dsh-harness/test/entry.test.mjs` 13 条（dsh-harness 16 → 27 条）。
- [x] 驾驶舱双来源（lead 补充）：注册表模块页 + 运行期 `cockpit.page` 槽页（旧插件），
      同 key **插槽/旧插件优先**、按 order/label/key 合并；入口每页各自 try/catch，
      同 key 跳过模块页并 warn，不中断其余页面。
- [x] 页面标签 i18n：入口登记 `label` thunk 走 DSH `locale`（命名空间 `dsh-harness:pages`）+
      内核文案表 `page.<key>.title` 兜底；en = Design system，内核表没有的退回 module.json label。
- [x] 门禁：`dsh-harness:verify`（27 tests）/ `mod-shell:verify`（101）/ `eslint` 绿；
      `agent:verify` 7/7、12 包 1147（dsh-harness 27 > 基线 16，允许）。
- [x] 反向验证 A：同步 import 副本 → `bundle.test` 红（exit 1）→ 真实产物绿（exit 0）。
- [x] 隔离 DSH 实测（A/B/根行关再开/双来源）：`isolated-dsh.out` **54 PASS / 0 FAIL**（端口 13195 已释放）。
- [x] 反向验证 B：用户层补丁 `disabled: true` → 标签消失、块不请求（场景 A/B 各一次）。
- [x] lead 20:50 两条：同 key 冲突插槽/旧插件优先 + 每页 try/catch（不中断循环）；页面标签 i18n
      （驾驶舱注册 `dsh-harness:pages` / 入口 label thunk 绑同一命名空间；en = Design system）。
- [x] 入口改 `layout` inject（`ctx.layout` 未声明时 Cordis 抛错，隔离实测发现）。
- [x] 提交：代码 `508fe66`；工作记录 `docs(plan): SH4 worklog`。`git status --porcelain` = 0。
      RESULT.md 有全部命令与输出；BLOCKED.md 记基线重录 / dsh-api 行号 / depcruise lib 规则 / 环境事实。

## 关键文件

| 文件 | 作用 |
| ---- | ---- |
| `packages/dsh-harness/src/client/entry.tsx` | 唯一浏览器入口（只注册） |
| `packages/dsh-harness/src/client/entry/apply.ts` | 装模块贡献 + 读注册表登记页面（每页 try/catch、释放句柄） |
| `packages/dsh-harness/src/client/entry/pages.ts` | 纯逻辑：活跃模块 / 根行 / 页面选择 |
| `packages/dsh-harness/src/client/entry/page-host.tsx` | 一页的宿主：按需 `require.async` + 加载/错误占位 |
| `packages/dsh-harness/src/client/entry/labels.ts` | 页面标签 i18n（locale + 内核文案表） |
| `packages/dsh-harness/src/client/entry/types.ts` | 入口的 ctx / 清单 / 加载器类型面 |
| `modules/shell/src/client/install.ts` | 装驾驶舱 + 挂左侧面板（一次、可清理） |
| `modules/shell/src/client/cockpit/registry.ts` | 注册表解析 + `createCockpitSources`（双来源合并进 store） |
| `modules/shell/src/client/cockpit/pages.ts` | `pagesFromSlotEntries` / `mergePages`（先来的优先） |
| `packages/dsh-harness/test/entry.test.mjs` | 13 条入口测试（vm 跑真实 dist + 纯逻辑） |
| `modules/shell/test/shell.cockpit.test.mjs` | SH2 测试，入口 compose 变化后 3 处期望同步（lead 授权） |
| `docs/plan/worklog/sh4/isolated-dsh.mjs` | 隔离 DSH 实测（端口 13195、隔离 home） |
| `docs/plan/worklog/sh4/reverse-sync-import.mjs` | 反向验证 A（同步 import 副本 → 红） |

## 下一步（若上下文耗尽）

1. 看 `isolated-dsh.out` 是否 0 FAIL；有红就按日志修。
2. 写 RESULT.md（按 M2-RULES「交付」），提交（代码一个 commit，工作记录一个 commit）。
3. 确认 `ss -ltnp` 13195 空、`git status --porcelain` 干净、无残留 DSH/Chrome 进程。
