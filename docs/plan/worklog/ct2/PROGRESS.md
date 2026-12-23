# CT2 进度（环境调控 · 页面）

工作树 `~/work/worktrees/dsh-plugins/ct2`，分支 `wp/ct2`（基 `ea01921` = 已含 CT1 宿主）。

## 状态：全部完成

| 提交 | 内容 |
| --- | --- |
| `a8a3ecb` | 代码：`modules/context-domains/src/client/**`（拆件）+ `module.json` 两页 + 生成物 + 测试（+40） |
| 本文件所在提交 | 工作记录：`PROGRESS` / `BLOCKED` / `RESULT` + 实测脚本与输出（`isolated-dsh.*`、`reverse-verify.*`、`gates.out`、`agent-verify.out`、`k13-red-*.out`） |

## 做了什么

1. **拆件**：旧包 `packages/dsh-context-domains/client.js`（1839 行单文件）搬进
   `modules/context-domains/src/client/`，按职责拆成 TypeScript + JSX（22 个文件，源码单文件最大 368 行，
   CSS 那份 236 行含 180 行逐字搬来的旧样式）。
2. **两个驾驶舱页面**（`module.json` 的 `pages`）：
   - `context-domains`（标签「技能」，order 35，`SkillsPage.tsx`）
   - `context-domains-presets`（标签「技能预设」，order 36，`SkillPresetManagerPage.tsx`）
   - `client: { slot: 'cockpit.page', inject: ['slots'] }`；生成物 `packages/dsh-harness/src/generated/modules.ts` 已重生成。
3. **两处会话插槽**（入口 `install(ctx)`）：
   - `conversation.hero.options` id `context-domains.skill-preset` order 20 → hero 行的「技能预设」下拉；
   - `conversation.session.header.utilities` id `context-domains.skill-dock` order -20 → 会话头「项目技能」弹窗。
   - 样式注入用 `ctx.effect`、插槽用 `ctx.effect` 包清理；套件发布也挂 `ctx.effect`，卸载一起摘。
4. **测试**（94 → 134，+40）：`_client-harness.mjs`（node:vm 里的小 React + 按块 `deps` 加载的假宿主）、
   `context-domains.client.test.mjs`（14）、`context-domains.pages.test.mjs`（18）、
   `context-domains.entry.test.mjs`（7）；`context-domains.module.test.mjs` 的 `pages` 断言从 `[]` 升到两页。
5. **实测**：隔离 DSH（端口 13211）跑两轮 —— 只装 harness（两页可开、阈值 ±、用户级目录搬运、阅读弹层、
   预设增删改、0 console error / 0 失败请求），再装 harness + 旧包（旧页面仍由旧包渲染）。
6. **反向验证**：三处改坏各自变红、还原全绿（页面根标记 / module.json 页 key 不重生成 / 样式标签标记）。

## 关键取舍（细节见 `RESULT.md`）

- **页面块的「套件」走全局键**（`__dshContextDomainsKit`）：冻结的 `entry.test` 要求浏览器入口只 `require`
  `react` / `react/jsx-runtime`；`bundle.test` 要求每个产物块都从宿主取 React —— 跨块共享纯函数会拆出
  不含 React 的公共块。所以共享实现只进块（入口），页面块运行时从全局键取（同 `modules/archify` 的
  `__dshArchifyTranslate` 先例）。结果：产物只有「入口 + 每页一块」，没有公共块、没有 `deps`。
- **阅读弹层不再 portal**（那要 `react-dom`，入口不许取）：改普通节点；顺手删掉 `.cdx-page` 的
  `container-type:inline-size`（整份 CSS 没有 `@container`，只剩布局包含的副作用，会把 fixed 遮罩框进页面盒子）。
- **样式标签用 `setAttribute`**：冻结测试给的最小 `<style>` 桩没有 `dataset`（也没有 `querySelector`）。

## 环境笔记（给下一个人）

- 端口 **13211**，隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-ct2/`（`home` / `home-old` / `user-home` / `evidence`）。
  脚本开头无条件 `export DSH_HOME`，每一轮再钉住并把 `HOME` 也指到 `user-home`（用户级 skill 根是
  `~/.agents/skills`，走 `os.homedir()`；不隔离就会去动真人的 skill 目录）。
- 工具链：`node --test modules/context-domains/test` 直接跑（Node 26 可 import `.ts`；`.tsx` 只能经构建产物 vm 跑）。
  改完 `src/client/**` 必须先 `pnpm -s nx run dsh-harness:build`，页面/入口测试读的是 `dist/`。
- `pnpm agent:verify` 里 `mod-shell` 有一条「注册表读不到 → 入口与驾驶舱各 warn 一次」：那条测试的 document 桩
  没有 `querySelector`，模块 `installStyles` 里判幂等时必须容错（已按 `typeof document.querySelector === 'function'` 兜住）。
- `dsh-harness:manifest:check` 认的是生成物；改 `module.json` 后跑 `pnpm -s nx run dsh-harness:manifest:write`。
  `libs/dsh-api` 的清单是 `node libs/dsh-api/scripts/inventory.mjs --write`（145 uses / slot 30）。
- **K13 当前是红的，且在基线上就红**（`ea01921` 同样红）：`harness-context` 行与旧包都注册
  `/context-domains/api` 前缀 → DSH 启动 `duplicate prefix route`。见 `BLOCKED.md` 与 `k13-red-*.out`。
