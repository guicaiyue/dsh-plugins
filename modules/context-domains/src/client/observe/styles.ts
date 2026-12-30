/** 「会话观测」页业务与布局样式：只用角色变量与阶梯变量（fs/r/sp），不覆盖共享控件外观。 */
export const OBSERVE_CSS = `
.cdx-so-root, .cdx-so-root * { box-sizing: border-box; }
.cdx-so-root { flex: 1 1 0; width: 100%; max-width: 100%; min-width: 0; height: 100%; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: var(--sp-5) var(--sp-6) var(--sp-6); color: var(--text); background: var(--bg); font-size: var(--fs-sm); line-height: var(--lh); overflow-wrap: anywhere; }
.cdx-so-stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); min-width: 0; }
.cdx-so-stack-lg { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); min-width: 0; }
.cdx-so-head { margin: 0; font-size: var(--fs-lg); font-weight: 650; color: var(--text); }
.cdx-so-h4 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); }
.cdx-so-muted { margin: 0; color: var(--text-2); font-size: var(--fs-xs); }
.cdx-so-code { font-family: var(--font-mono); font-size: var(--fs-xs); overflow-wrap: anywhere; }
.cdx-so-line { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2) var(--sp-3); min-width: 0; }
.cdx-so-toolbar { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--sp-3); }
.cdx-so-toolbar .cdx-so-select-box { flex: 1 1 18rem; min-width: 0; }
.cdx-so-toolbar .cdx-so-filter-box { flex: 1 1 14rem; min-width: 0; }
.cdx-so-info { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-2); padding: var(--sp-3); border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-elev); min-width: 0; }
.cdx-so-meta-line { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-1) var(--sp-4); min-width: 0; font-size: var(--fs-xs); }
.cdx-so-meta-cwd { overflow-wrap: anywhere; }
.cdx-so-body-grid { display: grid; grid-template-columns: minmax(0, 14rem) minmax(0, 1fr); gap: var(--sp-4); align-items: start; min-width: 0; max-width: 100%; }
.cdx-so-nav { position: sticky; top: 0; align-self: start; z-index: 2; display: flex; flex-direction: column; gap: var(--sp-1); min-width: 0; padding-top: var(--sp-1); padding-bottom: var(--sp-1); padding-right: var(--sp-2); background: var(--bg); }
.cdx-so-nav-item { width: 100%; justify-content: space-between; }
.cdx-so-nav-label { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); width: 100%; }
.cdx-so-list { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-2); min-width: 0; }
.cdx-so-list-plain { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-1); }
.cdx-so-list > li, .cdx-so-list-plain > li { min-width: 0; max-width: 100%; }
.cdx-so-root .ds-collapsible__trigger > span:first-child { flex: 1 1 0; min-width: 0; text-align: left; }
.cdx-so-title { display: flex; align-items: baseline; flex-wrap: wrap; text-align: left; gap: var(--sp-1) var(--sp-3); width: 100%; min-width: 0; max-width: 100%; }
.cdx-so-title-grid { display: grid; grid-template-columns: minmax(12rem, 20rem) minmax(0, 1fr); column-gap: var(--sp-3); align-items: baseline; width: 100%; min-width: 0; max-width: 100%; }
.cdx-so-name-cell { display: inline-flex; align-items: center; flex-wrap: wrap; gap: var(--sp-1) var(--sp-2); min-width: 0; }
.cdx-so-desc { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--text-2); font-size: var(--fs-xs); }
.cdx-so-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); min-width: 0; padding-top: var(--sp-2); }
.cdx-so-pane[hidden] { display: none; }
.cdx-so-pre { margin: 0; padding: var(--sp-3); max-width: 100%; max-height: 24rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: var(--fs-xs); line-height: var(--lh); background: var(--bg); border: 1px solid var(--border); border-radius: var(--r-sm); }
.cdx-so-flow { margin: 0; max-width: 100%; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.cdx-so-seg:hover, .cdx-so-seg:focus { text-decoration-line: underline; text-decoration-style: solid; }
.cdx-so-seg-retired { color: var(--text-3); text-decoration-line: line-through; }
.cdx-so-seg-retired:hover, .cdx-so-seg-retired:focus { text-decoration-line: line-through underline; text-decoration-style: solid; }

@keyframes cdx-so-tip-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes cdx-so-tip-rise { from { transform: translateY(var(--sp-1)); } to { transform: translateY(0); } }
.cdx-so-tip-pop { position: fixed; left: var(--cdx-tip-x); top: var(--cdx-tip-y); z-index: 1200; max-width: min(24rem, calc(100vw - var(--sp-3) * 2)); width: max-content; padding: var(--sp-1) var(--sp-3); border-radius: var(--r-md); background: color-mix(in srgb, var(--text) 92%, transparent); color: var(--bg); font-size: var(--fs-xs); line-height: var(--lh); white-space: normal; overflow-wrap: anywhere; box-shadow: var(--shadow); pointer-events: none; opacity: 1; transform: translateY(0); animation: cdx-so-tip-fade 0.12s ease-out, cdx-so-tip-rise 0.16s cubic-bezier(.2, .8, .25, 1); }
.cdx-so-tip-pop::after { content: ''; position: absolute; left: var(--cdx-arrow-x); width: var(--sp-2); height: var(--sp-2); background: color-mix(in srgb, var(--text) 92%, transparent); transform: translateX(-50%) rotate(45deg); }
.cdx-so-tip-pop[data-placement="top"]::after { bottom: calc(var(--sp-2) * -0.5); }
.cdx-so-tip-pop[data-placement="bottom"]::after { top: calc(var(--sp-2) * -0.5); }
.cdx-so-badges { display: flex; flex-wrap: wrap; gap: var(--sp-1); }
@media (max-width: 760px) {
  .cdx-so-root { padding: var(--sp-3); }
  .cdx-so-body-grid { grid-template-columns: minmax(0, 1fr); }
  .cdx-so-nav { flex-direction: row; flex-wrap: wrap; padding-right: 0; }
  .cdx-so-nav-item { width: auto; }
  .cdx-so-nav-label { width: auto; }
  .cdx-so-title-grid { grid-template-columns: minmax(0, 1fr); row-gap: var(--sp-1); }
}
`
