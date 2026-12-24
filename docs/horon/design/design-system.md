---
paths:
  - libs/ui
  - tools/design
  - modules/shell/skills/dsh-design
---

# 设计系统与门禁

## 概要
- 唯一来源是共享件 `libs/ui`（`@dsh-harness/ui`，Nx 项目 `ui`，`type:shared`）：`design/ui-spec.json`、`design/designs/{stone,mist,paper}.json`、`design/active.json`（当前 `{"id":"stone"}`）、`design/dsh-map.json`、`spec/kit.css`（`.ds-*` kit）（`libs/ui/README.md`）。
- 生成物（`model.json` / `tokens.css` / `tokens.dtcg.json` / `kit.d.ts` / `src/generated/design-data.ts`）由 `libs/ui/scripts/build.mjs` 产出，新鲜度由 `pnpm -s nx run ui:styles:check` 守。
- `tools/design/cli.mjs:72` 的 `DESIGN_SYSTEM_DIR` 指 `libs/ui`，lint / baseline / token 审计都对着这一份数据跑。
- 持久化：当前设计 id 的唯一键是 `localStorage['dsh-design-system:design']`（`libs/ui/src/store.ts:17`，冻结在契约守卫）。
- 页面与 skill：`modules/shell` 的「设计系统」陈列页（`cockpit.page` key `design-system`，order 5）与 `dsh-design` skill（`modules/shell/skills/dsh-design/SKILL.md:2`）。
- 门禁：`pnpm run verify` 带 `lint:design` + `baseline --check` + `tokens.mjs audit`；视觉检查 `pnpm visual:design` 需自备 playwright + axe，不在必过步骤。
- 宿主级换装（`ctx.theme.overrideTokens`）依赖 DSH 主题服务，**没有**搬进 `libs/ui`（`libs/ui/src/index.ts:6-7`）；合包后的浏览器入口只登记页面。

## 踩坑
- portal 到 `document.body` 的浮层会掉出 `.dsh-ds` 作用域：portal 根节点要补 `.dsh-ds`（例：`modules/context-domains/src/client/SkillDock.tsx:159`）。
- 别手改生成物；改 `design/` 或 `spec/` 后要重跑 `build.mjs`。

## 关键变更
- 设计数据与 `.ds-*` kit 下沉到 `type:shared` 的 `libs/ui`，供 shell / memory / credentials 等模块共用；依赖 DSH 宿主主题服务的那部分不随合包迁移。
