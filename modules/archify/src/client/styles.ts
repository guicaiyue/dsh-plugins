/**
 * 页面专用布局样式（DSG6 迁移后）。
 *
 * 规则：
 *   1. **只用设计系统角色变量上色**（`--bg` / `--bg-elev` / `--border` / `--text*` /
 *      `--accent` / `--danger` / `--ok` / `--warn` / `--dot-*`）；宿主切设计（stone /
 *      mist / paper）与明暗时自动翻转，页面不再写第二条样式分支。禁止 `#hex` / rgb。
 *   2. 字号 / 圆角 / 控件高度只用阶梯变量（`--fs-*` / `--r-*` / `--ctl-*`）；间距优先
 *      `--sp-*`。`pnpm lint:design` 会拦半档值。
 *   3. 按钮、状态徽标、卡片、chip、弹窗、字段、输入框、页签、进度条、空态、提示条的外观
 *      全部来自 `@dsh-harness/ui-react` 与 `.ds-*` kit（页面根带 `.dsh-ds`）；本文件只写
 *      `dap-` 前缀的布局修饰，**不覆盖** `.ds-*` 外观、不重定义角色/阶梯变量。
 *   4. 所有类名带 `dap-` 前缀，样式以 `<style data-plugin="dsh-archify-projects">` 注入，
 *      卸载时摘掉，不污染宿主。
 */

export const PAGE_CSS = `
.dap-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: var(--fs-sm);
  line-height: 1.5;
}
.dap-scroll { flex: 1; min-height: 0; overflow: auto; padding: 18px 22px 26px; }
/* 工作台整屏：三栏各自滚动，右栏再长也不撑高页面 */
.dap-scroll--wb { overflow: hidden; display: flex; flex-direction: column; padding-bottom: 12px; }

/* ---------------------------------------------------------------- 顶栏 */
.dap-head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 20px;
  padding: 18px 22px 12px; border-bottom: 1px solid var(--border); flex: none;
}
.dap-head__title { margin: 0; font-size: var(--fs-lg); font-weight: 600; letter-spacing: -0.01em; color: var(--text); }
.dap-head--wb { align-items: center; gap: var(--sp-2); padding-block: var(--sp-2); white-space: nowrap; overflow-x: auto; }
.dap-head__identity {
  display: grid; align-items: center; gap: var(--sp-3); flex: 1;
  grid-template-columns: max-content fit-content(50%) minmax(0, 1fr);
}
.dap-head__identity .dap-head__title, .dap-head__identity .dap-head__sub {
  margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis;
}
.dap-head__identity .dap-head__title { min-width: 3em; }
.dap-head__sub { margin: 3px 0 0; font-size: var(--fs-xs); color: var(--text-3); }
.dap-head__actions { display: flex; gap: var(--sp-2); flex: none; align-items: center; }

/* ---------------------------------------------------------------- 通用 */
/* 状态点走 kit 的 .ds-status-dot；这里只给「运行中」补运行色与脉冲，chip 里的点跟随文字色。 */
.dap-dot--run { --dot-bg: var(--dot-running); animation: dap-pulse 1.4s ease-in-out infinite; }
.dap-chipdot { --dot-bg: currentColor; }
@keyframes dap-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) {
  .dap-dot--run { animation: none; }
}

.dap-hint { font-size: var(--fs-2xs); color: var(--text-3); line-height: 1.5; }
.dap-notice { margin: 0 0 var(--sp-3); }
.dap-chips { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
.dap-chips--spaced { margin-bottom: var(--sp-2); }

/* ---------------------------------------------------------------- 总览 */
.dap-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0 0 14px; }
.dap-stat {
  --ds-card-pad: 11px 13px;
  display: flex; flex-direction: column; gap: 3px; min-width: 0;
}
.dap-stat__k { font-size: var(--fs-2xs); color: var(--text-3); }
.dap-stat__v { font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.02em; color: var(--text); }

.dap-atlas { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
/* 项目卡：面、描边、悬停都走 .ds-card；这里只管栅格里的排列与「整卡可点」。 */
.dap-tile {
  display: flex; flex-direction: column; gap: 10px;
  cursor: pointer; text-align: left; min-width: 0;
}
.dap-tile__top { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--sp-2); }
.dap-repo { display: flex; align-items: center; gap: 7px; min-width: 0; }
.dap-repo__text { min-width: 0; }
.dap-repo__name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text); }
.dap-repo__path { font-size: var(--fs-2xs); color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
/* 图条：等宽分栏，行宽永远等于卡片内容宽（minmax(0, 1fr) 防止 min-content 撑出卡片）。 */
.dap-thumbs { display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 6px; }
.dap-thumb {
  border: 1px solid var(--border); border-radius: var(--r-md);
  background: var(--bg-elev); padding: 6px 8px;
  min-width: 0; box-sizing: border-box;
}
.dap-thumb__title { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: var(--fs-2xs); color: var(--text-2); min-width: 0; }
.dap-thumb__title b { flex: 1 1 auto; min-width: 0; font-weight: 550; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dap-thumb__title .dap-thumb__count { flex: none; }
.dap-thumb__count { font-size: var(--fs-3xs); color: var(--text-3); }
.dap-tile__foot { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); font-size: var(--fs-2xs); color: var(--text-3); min-width: 0; }
.dap-tile__foot > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ---------------------------------------------------------------- 工作台 */
.dap-wb { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 12px; align-items: stretch; flex: 1; min-height: 0; }
.dap-panel {
  border: 1px solid var(--border); border-radius: var(--r-lg); background: var(--bg-elev);
  overflow: hidden; display: flex; flex-direction: column; min-height: 0;
}

.dap-strip {
  display: flex; gap: var(--sp-2); align-items: center; padding: 0 var(--sp-2);
  flex: none; min-width: 0;
}
.dap-strip__tabs { flex: 1 1 auto; min-width: 0; overflow-x: auto; }
.dap-tabitem { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 200px; }
.dap-tabitem--child::before { content: "└"; color: var(--text-3); font-size: var(--fs-3xs); }
.dap-tabitem--group::before { content: ""; flex: none; width: 1px; height: 12px; margin-right: var(--sp-1); background: var(--border); }
.dap-tabitem__name { overflow: hidden; text-overflow: ellipsis; }
.dap-tabitem__temp {
  font-size: var(--fs-3xs); padding: 0 var(--sp-1); border-radius: var(--r-xs);
  background: var(--bg-elev); color: var(--text-3); font-weight: 400; flex: none;
}
.dap-strip__new { flex: none; margin-left: auto; }

.dap-viewer { display: flex; flex-direction: column; min-width: 0; }
.dap-viewer__head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); padding: 8px 11px; border-bottom: 1px solid var(--border); }
.dap-viewer__title { display: flex; align-items: center; gap: 6px; font-size: var(--fs-xs); font-weight: 600; min-width: 0; color: var(--text); }
.dap-viewer__title span { color: var(--text-3); font-weight: 400; font-size: var(--fs-2xs); }
.dap-viewer__tools { display: flex; gap: 2px; align-items: center; flex: none; }
.dap-stage { background: var(--bg); padding: 11px; flex: 1; min-height: 0; overflow: auto; }
.dap-frame { background: var(--bg-elev); border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
.dap-frame__cap { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); padding: 7px 10px; font-size: var(--fs-2xs); color: var(--text-3); border-bottom: 1px solid var(--border); }
.dap-iframe { display: block; width: 100%; height: clamp(420px, 56vh, 720px); border: 0; background: var(--bg); }
.dap-insets { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-top: var(--sp-2); }
.dap-inset { justify-content: flex-start; min-width: 0; }
.dap-inset__name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.dap-insp { padding: 10px; display: flex; flex-direction: column; gap: 10px; flex: 1; min-height: 0; overflow: auto; }
.dap-group { display: flex; flex-direction: column; gap: var(--sp-1); }
.dap-group__label { font-size: var(--fs-3xs); color: var(--text-3); letter-spacing: .02em; }
.dap-box {
  border: 1px solid var(--border); border-radius: var(--r-md);
  background: var(--bg-elev); padding: 7px 9px; font-size: var(--fs-xs); line-height: 1.6;
  white-space: pre-wrap; word-break: break-word;
}
.dap-box__meta { display: flex; align-items: center; justify-content: space-between; margin-top: 6px; font-size: var(--fs-3xs); color: var(--text-3); }

.dap-qa { display: flex; flex-direction: column; gap: var(--sp-2); }
.dap-qa__hint { padding: 0 var(--sp-3) var(--sp-3); }
.dap-msg { display: flex; flex-direction: column; gap: 3px; }
.dap-msg__who { font-size: var(--fs-3xs); color: var(--text-3); }
.dap-msg__bubble {
  border: 1px solid var(--border); background: var(--bg-elev);
  border-radius: var(--r-md); padding: 7px 9px; font-size: var(--fs-xs); line-height: 1.55;
  white-space: pre-wrap; word-break: break-word;
}
.dap-msg--me .dap-msg__bubble { background: var(--bg-input); }
.dap-msg__acts { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 2px; align-items: center; }
.dap-ask {
  display: flex; gap: 6px; align-items: flex-end; padding: 9px 10px;
  border-top: 1px solid var(--border); position: sticky; bottom: 0;
  background: var(--bg-elev); z-index: 2;
}
.dap-ask__field { flex: 1 1 auto; min-width: 0; display: flex; }

.dap-runbar {
  display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-2); padding: 7px 10px;
  border: 1px solid var(--border); border-radius: var(--r-md);
  background: var(--bg-elev); font-size: var(--fs-2xs); color: var(--text-2);
  flex: none;
}
.dap-runbar b { color: var(--text); font-weight: 600; }
.dap-runbar__step { color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dap-runbar__bar { flex: 1; max-width: 240px; }
.dap-runbar__pct { font-variant-numeric: tabular-nums; color: var(--text-3); }
.dap-runbar__tok { margin-left: auto; color: var(--text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }

.dap-todos { display: flex; flex-direction: column; gap: 3px; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-elev); padding: 6px 8px; }
.dap-todo { display: flex; align-items: center; gap: 7px; font-size: var(--fs-2xs); color: var(--text-2); }
.dap-todo__mark { width: 13px; flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--ok); }
.dap-todo--done { color: var(--text-3); }
.dap-todo--now { color: var(--text); font-weight: 550; }
.dap-todo--now .dap-todo__mark { color: var(--accent); }

.dap-usage { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-elev); padding: 7px 9px; display: flex; flex-direction: column; gap: var(--sp-1); font-size: var(--fs-2xs); }
.dap-usage > div { display: flex; align-items: baseline; gap: 6px; }
.dap-usage span { color: var(--text-3); }
.dap-usage b { font-size: var(--fs-sm); color: var(--text); }
.dap-usage em { font-style: normal; color: var(--text-3); font-size: var(--fs-3xs); }
.dap-usage__detail { justify-content: space-between; font-size: var(--fs-3xs); }

/* ---------------------------------------------------------------- 对话框内容 */
.dap-dialog__stack { display: flex; flex-direction: column; gap: var(--sp-4); }
.dap-prompt-tabs { flex-wrap: wrap; }
.dap-prompt-detail { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-2); }
.dap-prompt-text {
  margin: 0; padding: var(--sp-3); border-radius: var(--r-md);
  background: var(--bg); color: var(--text); font-size: var(--fs-sm); line-height: 1.65;
  white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
}
.dap-diagram-options { display: grid; gap: var(--sp-2); min-width: 0; }
.dap-diagram-options__head { display: flex; align-items: center; justify-content: space-between; }
.dap-diagram-columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14em), 1fr)); gap: var(--sp-3); }
.dap-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); width: 100%; }
.dap-foot__note { font-size: var(--fs-2xs); color: var(--text-3); line-height: 1.5; }
.dap-foot__actions { display: flex; gap: var(--sp-2); flex: none; }

.dap-editpath {
  display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 0 var(--sp-2); line-height: var(--ctl-md);
  border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-elev);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--fs-xs);
  color: var(--text-2);
}
.dap-toggle { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--sp-3); }
.dap-toggle__text { display: flex; flex-direction: column; gap: var(--sp-1); min-width: 0; }
.dap-toggle__title { font-size: var(--fs-xs); font-weight: 550; color: var(--text); }
.dap-watchstate { display: flex; align-items: flex-start; gap: var(--sp-2); min-width: 0; }
.dap-watchstate__detail { min-width: 0; overflow-wrap: anywhere; }

.dap-typebar { display: flex; flex-wrap: wrap; gap: 5px; margin: 2px 0; }
.dap-type-pick__k { font-size: var(--fs-3xs); opacity: .65; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.dap-type-detail {
  border: 1px solid var(--border); border-radius: var(--r-md);
  background: var(--bg-elev); padding: 8px 10px; display: flex;
  flex-direction: column; gap: 5px; min-height: 82px;
}
.dap-type-detail__empty { font-size: var(--fs-2xs); color: var(--text-2); line-height: 1.6; margin: auto 0; }
.dap-type-detail__head { display: flex; align-items: center; gap: 7px; font-size: var(--fs-xs); color: var(--text); }
.dap-type-detail__head code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--fs-3xs); color: var(--text-3); }
.dap-type-detail__row { display: grid; grid-template-columns: 56px 1fr; gap: var(--sp-2); font-size: var(--fs-2xs); line-height: 1.55; }
.dap-type-detail__row span { color: var(--text-3); }
.dap-type-detail__row p { margin: 0; color: var(--text); }
.dap-concepts { display: flex; flex-wrap: wrap; gap: var(--sp-1); }

@media (max-width: 1180px) {
  .dap-wb { grid-template-columns: minmax(0, 1fr); }
  .dap-wb > .dap-panel:last-child { grid-column: 1 / -1; max-height: 420px; }
  .dap-atlas { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dap-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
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
