/**
 * 页面样式。
 *
 * 四条硬规则：
 *   1. **只用 DSH alias 令牌**（`--dsw-alias-*` / `--dsw-radius-*`），不写死任何色值 ——
 *      宿主切深浅色时 alias 自动翻转，页面不需要第二条样式分支；
 *   2. 所有类名带 `dap-` 前缀，样式以 `<style data-plugin>` 注入并在卸载时摘掉，
 *      不污染宿主；
 *   3. 字号 / 圆角 / 间距 / 控件高度只能用设计系统阶梯变量（`--fs-*` / `--r-*` /
 *      `--sp-*` / `--ctl-*`），别写 `11.5px` 这类半档值（`pnpm lint:design` 会拦）；
 *   4. 按钮、状态徽标、卡片、chip 的外观直接用 design-system 的 kit 类
 *      （`.ds-btn` / `.ds-badge` / `.ds-card` / `.ds-chip`，页面根节点带 `.dsh-ds`），
 *      本文件只写 `dap-` 前缀的布局修饰 —— 不要再自造 `*-btn` / `*-card` / `*-chip` 组件。
 */

export const PAGE_CSS = `
.dap-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family, inherit);
  font-size: 13px;
  line-height: 1.5;
}
.dap-scroll { flex: 1; min-height: 0; overflow: auto; padding: 18px 22px 26px; }
/* 工作台整屏：三栏各自滚动，右栏再长也不撑高页面 */
.dap-scroll--wb { overflow: hidden; display: flex; flex-direction: column; padding-bottom: 12px; }

/* ---------------------------------------------------------------- 顶栏 */
.dap-head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 20px;
  padding: 18px 22px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); flex: none;
}
.dap-head__title { margin: 0; font-size: var(--fs-lg); font-weight: 600; letter-spacing: -0.01em; }
.dap-head__title--spaced { margin-top: var(--sp-2); }
.dap-head__sub { margin: 3px 0 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.dap-head__actions { display: flex; gap: 8px; flex: none; }

/* ---------------------------------------------------------------- 通用 */
/* 按钮、状态徽标、项目卡、图型 chip 的外观全部来自设计系统 kit 类
   （ds-btn / ds-badge / ds-card / ds-chip，作用域 .dsh-ds）；
   这里只留 dap- 前缀的本地修饰，避免再造一套组件。 */

.dap-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); flex: none; }
.dap-dot--warn { background: var(--dsw-alias-state-warn-primary); }
.dap-dot--err { background: var(--dsw-alias-state-error-primary); }
.dap-dot--run { background: var(--dsw-alias-state-warn-primary); animation: dap-pulse 1.4s ease-in-out infinite; }
.dap-dot--tiny { width: 5px; height: 5px; background: currentColor; }
@keyframes dap-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }

/* ---------------------------------------------------------------- 总览 */
.dap-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 0 0 14px; }
.dap-stat { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); padding: 11px 13px; }
.dap-stat__k { font-size: var(--fs-2xs); color: var(--dsw-alias-label-tertiary); }
.dap-stat__v { margin-top: 3px; font-size: 20px; font-weight: 600; letter-spacing: -0.02em; }
.dap-stat__v small { font-size: var(--fs-2xs); font-weight: 500; color: var(--dsw-alias-label-tertiary); margin-left: 6px; letter-spacing: 0; }

.dap-atlas { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
/* 项目卡：面、描边、悬停都走 .ds-card；这里只管栅格里的排列与「整卡可点」。 */
.dap-tile {
  display: flex; flex-direction: column; gap: 10px;
  cursor: pointer; text-align: left; min-width: 0;
  /* 宿主没有全局 border-box：ds-card 的 100% 宽 + padding 会溢出栅格列。 */
  box-sizing: border-box;
}
.dap-tile__top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.dap-repo { display: flex; align-items: center; gap: 7px; min-width: 0; }
.dap-repo__name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dap-repo__path { font-size: 11px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-family: ui-monospace, monospace; }
.dap-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.dap-chips--spaced { margin-bottom: var(--sp-2); }
/* 图条：等宽分栏，行宽永远等于卡片内容宽。
   旧的 1fr 1fr 会被子项的 min-content 撑宽（撑出卡片边框外），必须 minmax(0, 1fr)；
   auto-fit 让「只有一张图」时自然占满整行，不再靠 grid-column: 1 / -1 单独拉长。 */
.dap-thumbs { display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 6px; }
.dap-thumb {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2); padding: 6px 8px;
  min-width: 0; box-sizing: border-box;
}
.dap-thumb__title { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary); min-width: 0; }
.dap-thumb__title b { flex: 1 1 auto; min-width: 0; font-weight: 550; color: var(--dsw-alias-label-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dap-thumb__title .dap-thumb__count { flex: none; }
.dap-thumb__count { font-size: 10.5px; color: var(--dsw-alias-label-tertiary); }
.dap-tile__foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--fs-2xs); color: var(--dsw-alias-label-tertiary); min-width: 0; }
.dap-tile__foot > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ---------------------------------------------------------------- 工作台 */
.dap-wb { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 12px; align-items: stretch; flex: 1; min-height: 0; }
.dap-panel { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); overflow: hidden; display: flex; flex-direction: column; min-height: 0; }
.dap-panel__body { overflow: auto; flex: 1; min-height: 0; }
.dap-panel__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 11px; border-bottom: 1px solid var(--dsw-alias-border-l1); font-size: var(--fs-2xs); color: var(--dsw-alias-label-tertiary); }
.dap-panel__body { padding: 7px; }

.dap-strip {
  display: flex; gap: 2px; align-items: center; padding: 4px 8px;
  overflow-x: auto; border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1); flex: none;
}
.dap-strip__sep { flex: none; width: 1px; height: 16px; background: var(--dsw-alias-border-l1); margin: 0 4px; }
.dap-tabitem {
  display: inline-flex; align-items: center; gap: 6px; flex: none; max-width: 220px;
  height: 26px; padding: 0 9px; border-radius: var(--dsw-radius-md);
  border: 1px solid transparent; background: transparent;
  color: var(--dsw-alias-label-secondary); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.dap-tabitem:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dap-tabitem--on {
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font-weight: 550; border-color: var(--dsw-alias-border-l1);
}
.dap-tabitem--child { margin-left: 10px; }
.dap-tabitem--child::before { content: "└"; color: var(--dsw-alias-label-tertiary); font-size: var(--fs-3xs); }
.dap-tabitem__name { overflow: hidden; text-overflow: ellipsis; }
.dap-tabitem__tag {
  font-size: var(--fs-3xs); padding: 0 4px; border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-tertiary); font-weight: 400;
}
.dap-strip__new {
  flex: none; margin-left: auto; height: 26px; padding: 0 9px; border-radius: var(--dsw-radius-md);
  border: 1px dashed var(--dsw-alias-border-l2); background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: var(--fs-2xs); cursor: pointer; white-space: nowrap;
}
.dap-strip__new:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l3); }

.dap-viewer { display: flex; flex-direction: column; min-width: 0; }
.dap-viewer__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 11px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dap-viewer__title { display: flex; align-items: center; gap: 6px; font-size: var(--fs-xs); font-weight: 600; min-width: 0; }
.dap-viewer__title span { color: var(--dsw-alias-label-tertiary); font-weight: 400; font-size: var(--fs-2xs); }
.dap-viewer__tools { display: flex; gap: 2px; }
.dap-stage { background: var(--dsw-alias-bg-layer-2); padding: 11px; flex: 1; min-height: 0; overflow: auto; }
.dap-frame { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); overflow: hidden; }
.dap-frame__cap { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; font-size: 11px; color: var(--dsw-alias-label-tertiary); border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dap-iframe { display: block; width: 100%; height: clamp(420px, 56vh, 720px); border: 0; background: var(--dsw-alias-bg-base); }
.dap-insets { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-top: 8px; }
.dap-inset {
  display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); cursor: pointer;
  font-size: 11px; color: var(--dsw-alias-label-secondary); text-align: left; min-width: 0;
}
.dap-inset:hover { border-color: var(--dsw-alias-border-l3); }
.dap-inset--on { border-color: var(--dsw-alias-border-l3); box-shadow: 0 0 0 1px var(--dsw-alias-border-l3) inset; color: var(--dsw-alias-label-primary); }
.dap-inset__name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.dap-tabs { display: flex; gap: 2px; padding: 5px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dap-tab { height: var(--ctl-sm); padding: 0 10px; border-radius: var(--dsw-radius-md); font-size: 12px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dap-tab--on { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-weight: 550; }
.dap-insp { padding: 10px; display: flex; flex-direction: column; gap: 10px; flex: 1; min-height: 0; overflow: auto; }
.dap-field { display: flex; flex-direction: column; gap: 4px; }
.dap-field--spaced { margin-top: var(--sp-2); }
.dap-field--spaced-lg { margin-top: var(--sp-2); }
.dap-field__label { font-size: 10.5px; color: var(--dsw-alias-label-tertiary); letter-spacing: .02em; }
.dap-box {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2); padding: 7px 9px; font-size: 12px; line-height: 1.6;
  white-space: pre-wrap; word-break: break-word;
}
.dap-box__meta { display: flex; align-items: center; justify-content: space-between; margin-top: 6px; font-size: 10.5px; color: var(--dsw-alias-label-tertiary); }

.dap-qa { display: flex; flex-direction: column; gap: 8px; }
.dap-qa__hint { padding: 0 var(--sp-3) var(--sp-3); }
.dap-msg { display: flex; flex-direction: column; gap: 3px; }
.dap-msg__who { font-size: 10.5px; color: var(--dsw-alias-label-tertiary); }
.dap-msg__bubble {
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2);
  border-radius: var(--dsw-radius-md); padding: 7px 9px; font-size: 12px; line-height: 1.55;
  white-space: pre-wrap; word-break: break-word;
}
.dap-msg--me .dap-msg__bubble { background: var(--dsw-alias-bg-layer-1); }
.dap-msg__acts { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 2px; }
.dap-ask { display: flex; gap: 6px; align-items: flex-end; padding: 9px 10px; border-top: 1px solid var(--dsw-alias-border-l1); position: sticky; bottom: 0; background: var(--dsw-alias-bg-layer-1); z-index: 2; }
.dap-ask textarea {
  flex: 1; resize: none; min-height: var(--ctl-xl); max-height: 120px; padding: 7px 9px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 12px; outline: none;
}
.dap-ask textarea:focus { border-color: var(--dsw-alias-border-l3); }
.dap-hint { font-size: 10.5px; color: var(--dsw-alias-label-tertiary); line-height: 1.5; }

.dap-runbar {
  display: flex; align-items: center; gap: 8px; margin-bottom: 8px; padding: 7px 10px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1); font-size: var(--fs-2xs); color: var(--dsw-alias-label-secondary);
  flex: none;
}
.dap-runbar b { color: var(--dsw-alias-label-primary); font-weight: 600; }
.dap-runbar__step { color: var(--dsw-alias-label-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dap-runbar__bar { flex: 1; max-width: 240px; height: 4px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
.dap-runbar__bar i { display: block; width: var(--dap-bar-w, 0%); height: 100%; background: var(--dsw-alias-state-business-primary); border-radius: inherit; }
.dap-runbar__pct { font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary); }
.dap-runbar__tok { margin-left: auto; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dap-spinner { width: 11px; height: 11px; border-radius: 50%; border: 2px solid var(--dsw-alias-state-business-primary); border-right-color: transparent; animation: dap-spin 1s linear infinite; flex: none; display: inline-block; }
@keyframes dap-spin { to { transform: rotate(360deg); } }

.dap-todos { display: flex; flex-direction: column; gap: 3px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); padding: 6px 8px; }
.dap-todo { display: flex; align-items: center; gap: 7px; font-size: var(--fs-2xs); color: var(--dsw-alias-label-secondary); }
.dap-todo__mark { width: 13px; flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--dsw-alias-state-success-primary); }
.dap-todo--done { color: var(--dsw-alias-label-tertiary); }
.dap-todo--now { color: var(--dsw-alias-label-primary); font-weight: 550; }
.dap-todo--now .dap-todo__mark { color: var(--dsw-alias-state-business-primary); }

.dap-usage { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); padding: 7px 9px; display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-2xs); }
.dap-usage > div { display: flex; align-items: baseline; gap: 6px; }
.dap-usage span { color: var(--dsw-alias-label-tertiary); }
.dap-usage b { font-size: 13px; }
.dap-usage em { font-style: normal; color: var(--dsw-alias-label-tertiary); font-size: 10.5px; }
.dap-usage__detail { justify-content: space-between; font-size: 10.5px; }

/* ---------------------------------------------------------------- 对话框 */
.dap-mask { position: fixed; inset: 0; background: var(--dsw-alias-bg-mask-1); display: grid; place-items: center; z-index: 40; }
.dap-dialog {
  width: min(540px, calc(100vw - 40px)); max-height: calc(100vh - 60px); overflow: auto;
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg); box-shadow: var(--dsw-shadow-lv2); padding: 16px;
}
.dap-dialog__title { margin: 0 0 2px; font-size: var(--fs-md); font-weight: 600; }
.dap-dialog__sub { font-size: var(--fs-2xs); color: var(--dsw-alias-label-tertiary); margin-bottom: 12px; }
.dap-dialog__row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 10px 0 4px; font-size: 12px; }
.dap-dialog__row--tight { margin-bottom: var(--sp-1); }
.dap-dialog__actions { display: flex; gap: var(--sp-2); }
.dap-dialog__foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 14px; }
.dap-seg { display: inline-flex; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); padding: 2px; }
.dap-seg__btn { height: var(--ctl-sm); padding: 0 9px; border-radius: var(--dsw-radius-md); font-size: var(--fs-2xs); color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dap-seg__btn--on { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-weight: 550; box-shadow: var(--dsw-shadow-lv2); }
.dap-input, .dap-textarea {
  width: 100%; padding: 7px 9px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: var(--fs-xs); outline: none;
}
.dap-input:focus, .dap-textarea:focus { border-color: var(--dsw-alias-border-l3); }
.dap-textarea { resize: vertical; min-height: 84px; line-height: 1.6; }
.dap-concepts { display: flex; flex-wrap: wrap; gap: 4px; }
.dap-concept {
  height: 20px; display: inline-flex; align-items: center; padding: 0 7px; border-radius: 999px;
  font-size: 11px; border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); cursor: pointer;
}
.dap-concept--on { border-color: transparent; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-state-business-primary); }


.dap-dialog--wide { width: min(680px, calc(100vw - 40px)); }

/* 头部图标按钮（设置齿轮）：与 ds-btn--sm 同高，窄一点 */
.dap-iconbtn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px; border-radius: var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary); cursor: pointer;
}
.dap-iconbtn:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }

/* 设置弹窗的模型下拉：原生 select 最省事，长列表也能滚动 */
.dap-select {
  min-width: min(240px, 100%); max-width: 380px; height: var(--ctl-md); padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 12px; outline: none; cursor: pointer;
}
.dap-select:focus { border-color: var(--dsw-alias-border-l3); }
.dap-hint--warn { color: var(--dsw-alias-state-warning-primary, var(--dsw-alias-label-tertiary)); }
.dap-typebar { display: flex; flex-wrap: wrap; gap: 5px; margin: 6px 0 8px; }
/* 图型 chip：外观走 .ds-chip（选中由 kit 的 .is-selected 接管），这里只压字号与键名。 */
.dap-type-pick { font-size: var(--fs-2xs); }
.dap-type-pick__k { font-size: var(--fs-3xs); opacity: .65; font-family: ui-monospace, monospace; }
.dap-type-detail {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2); padding: 8px 10px; display: flex;
  flex-direction: column; gap: 5px; min-height: 82px;
}
.dap-type-detail__empty { font-size: var(--fs-2xs); color: var(--dsw-alias-label-secondary); line-height: 1.6; margin: auto 0; }
.dap-type-detail__head { display: flex; align-items: center; gap: 7px; font-size: var(--fs-xs); }
.dap-type-detail__head code { font: var(--fs-3xs)/1 ui-monospace, monospace; color: var(--dsw-alias-label-tertiary); }
.dap-type-detail__row { display: grid; grid-template-columns: 56px 1fr; gap: 8px; font-size: var(--fs-2xs); line-height: 1.55; }
.dap-type-detail__row span { color: var(--dsw-alias-label-tertiary); }
.dap-type-detail__row p { margin: 0; color: var(--dsw-alias-label-primary); }

/* ---------------------------------------------------------------- 空状态 / 提示 */
.dap-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 44px 20px; text-align: center; color: var(--dsw-alias-label-secondary); }
.dap-empty__title { font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dap-empty__body { max-width: 460px; font-size: 12px; }
.dap-notice { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; padding: 7px 10px; border-radius: var(--dsw-radius-md); font-size: var(--fs-2xs); border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); }
.dap-notice--error { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }

@media (max-width: 1180px) {
  .dap-wb { grid-template-columns: minmax(0, 1fr); }
  .dap-wb > .dap-panel:last-child { grid-column: 1 / -1; max-height: 420px; }
  .dap-atlas { grid-template-columns: repeat(2, 1fr); }
  .dap-stats { grid-template-columns: repeat(2, 1fr); }
}
`

/** 把样式挂到 document；返回卸载函数（HMR / 插件停用时摘标签）。 */
export function installStyles(): () => void {
  const style = document.createElement('style')
  style.setAttribute('data-plugin', 'dsh-archify-projects')
  style.textContent = PAGE_CSS
  document.head.appendChild(style)
  return () => style.remove()
}
