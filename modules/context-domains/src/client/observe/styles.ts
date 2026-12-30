/** 「会话观测」页业务与布局样式：只用角色变量与阶梯变量（fs/r/sp），不覆盖共享控件外观。 */
export const OBSERVE_CSS = `
.cdx-so-root, .cdx-so-root * { box-sizing: border-box; }
.cdx-so-root { flex: 1 1 0; width: 100%; max-width: 100%; min-width: 0; height: 100%; min-height: 0; overflow: hidden; display: flex; flex-direction: column; padding: 0 var(--sp-6) var(--sp-5); color: var(--text); background: var(--bg); font-size: var(--fs-sm); line-height: var(--lh); overflow-wrap: anywhere; }
.cdx-so-root > .cdx-so-stack-lg { flex: 1 1 0; min-height: 0; height: 100%; display: flex; flex-direction: column; gap: var(--sp-3); }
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
.cdx-so-body-grid { flex: 1 1 0; display: grid; grid-template-columns: minmax(0, 14rem) minmax(0, 1fr); gap: var(--sp-4); align-items: stretch; min-width: 0; max-width: 100%; min-height: 0; overflow: hidden; }
.cdx-so-body-grid > .cdx-so-stack-lg { display: flex; flex-direction: column; gap: var(--sp-3); min-width: 0; min-height: 0; height: 100%; overflow: hidden; }
.cdx-so-nav { display: flex; flex-direction: column; gap: var(--sp-1); min-width: 0; min-height: 0; padding: var(--sp-1); background: var(--bg); }
.cdx-so-nav-item { width: 100%; justify-content: space-between; }
.cdx-so-nav-label { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); width: 100%; }
.cdx-so-name-wrap { display: flex; justify-content: flex-start; min-width: 0; }
.cdx-so-list { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-2); min-width: 0; }
.cdx-so-list-plain { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-1); }
.cdx-so-list > li, .cdx-so-list-plain > li { min-width: 0; max-width: 100%; }
.cdx-so-root .ds-collapsible__trigger > span:first-child { flex: 1 1 0; min-width: 0; text-align: left; }
.cdx-so-title { display: flex; align-items: baseline; flex-wrap: wrap; text-align: left; gap: var(--sp-1) var(--sp-3); width: 100%; min-width: 0; max-width: 100%; }
.cdx-so-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); min-width: 0; padding-top: var(--sp-2); }
.cdx-so-pane { flex: 1 1 0; display: grid; grid-template-columns: minmax(0, 1fr) 1.125rem; gap: var(--sp-2); min-height: 0; height: 100%; overflow: hidden; }
.cdx-so-pane[hidden] { display: none; }
.cdx-so-pane-scroll { min-width: 0; min-height: 0; height: 100%; overflow-y: auto; overflow-x: hidden; scrollbar-width: none; }
.cdx-so-pane-scroll::-webkit-scrollbar { display: none; }
.cdx-so-rail { position: relative; display: flex; flex-direction: column; align-items: center; min-height: 0; height: 100%; width: 1.125rem; }
.cdx-so-rail-lane { position: relative; flex: 1 1 0; width: 1.125rem; min-height: 0; }
.cdx-so-rail-track, .cdx-so-rail-fill { position: absolute; left: calc(50% - 0.125rem); top: 0; width: 0.25rem; border-radius: var(--r-sm); }
.cdx-so-rail-track { bottom: 0; background: var(--border); }
.cdx-so-rail-fill { height: var(--cdx-rail-fill); background: var(--accent); transition: height 0.16s ease-out; }
.cdx-so-rail-node { position: absolute; left: 0; top: var(--cdx-node-top); margin-top: calc(var(--cdx-hit-h, 0.75rem) * -0.5); width: 1.125rem; height: var(--cdx-hit-h, 0.75rem); display: flex; align-items: center; justify-content: center; cursor: pointer; }
.cdx-so-rail-node:focus-visible .cdx-so-rail-dot { box-shadow: 0 0 0 0.125rem var(--bg), 0 0 0 0.1875rem var(--accent); }
.cdx-so-rail-dot { display: block; width: var(--cdx-dot-size, 0.625rem); height: var(--cdx-dot-size, 0.625rem); border-radius: 50%; background: var(--bg-elev); border: 1px solid var(--border); transition: background-color 0.16s ease-out, border-color 0.16s ease-out; pointer-events: none; }
.cdx-so-rail-node.is-passed .cdx-so-rail-dot { background: var(--accent); border-color: var(--accent); }
.cdx-so-rail-node.is-active .cdx-so-rail-dot { background: var(--accent); border-color: var(--accent); box-shadow: 0 0 0 0.0625rem var(--bg), 0 0 0 0.125rem var(--accent); }
.cdx-so-rail-pulse-ring { position: absolute; width: 1.125rem; height: 1.125rem; border-radius: 50%; border: 0.125rem solid var(--accent); opacity: 0; pointer-events: none; }
@media (prefers-reduced-motion: reduce) {
  .cdx-so-rail-fill, .cdx-so-rail-dot { transition: none; }
}
.cdx-so-pre { margin: 0; padding: var(--sp-3); max-width: 100%; max-height: 24rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: var(--fs-xs); line-height: var(--lh); background: var(--bg); border: 1px solid var(--border); border-radius: var(--r-sm); }
.cdx-so-flow { margin: 0; max-width: 100%; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.cdx-so-seg-retired { color: var(--text-3); text-decoration-line: line-through; }

@keyframes cdx-so-tip-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes cdx-so-tip-rise { from { transform: translateY(var(--sp-1)); } to { transform: translateY(0); } }
.cdx-so-tip-pop { position: fixed; left: var(--cdx-tip-x); top: var(--cdx-tip-y); z-index: 1200; max-width: min(24rem, calc(100vw - var(--sp-3) * 2)); width: max-content; padding: var(--sp-1) var(--sp-3); border-radius: var(--r-md); background: color-mix(in srgb, var(--text) 92%, transparent); color: var(--bg); font-size: var(--fs-xs); line-height: var(--lh); white-space: normal; overflow-wrap: anywhere; box-shadow: var(--shadow); pointer-events: none; opacity: 1; transform: translateY(0); animation: cdx-so-tip-fade 0.12s ease-out, cdx-so-tip-rise 0.16s cubic-bezier(.2, .8, .25, 1); }
.cdx-so-tip-pop::after { content: ''; position: absolute; left: var(--cdx-arrow-x); width: var(--sp-2); height: var(--sp-2); background: color-mix(in srgb, var(--text) 92%, transparent); transform: translateX(-50%) rotate(45deg); }
.cdx-so-tip-pop[data-placement="top"]::after { bottom: calc(var(--sp-2) * -0.5); }
.cdx-so-tip-pop[data-placement="bottom"]::after { top: calc(var(--sp-2) * -0.5); }
.cdx-so-badges { display: flex; flex-wrap: wrap; gap: var(--sp-1); }
@media (max-width: 760px) {
  .cdx-so-root { padding: 0 var(--sp-3) var(--sp-3); }
  .cdx-so-root > .cdx-so-stack-lg { gap: var(--sp-2); }
  .cdx-so-desc-note { display: none; }
  .cdx-so-toolbar { gap: var(--sp-2); }
  .cdx-so-toolbar .cdx-so-select-box { flex: 1 1 9rem; }
  .cdx-so-toolbar .cdx-so-filter-box { flex: 1 1 6rem; }
  .cdx-so-info { padding: var(--sp-2); gap: var(--sp-1); }
  .cdx-so-body-grid { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); gap: var(--sp-2); }
  .cdx-so-nav { flex-direction: row; flex-wrap: wrap; gap: var(--sp-1); }
  .cdx-so-nav-item { width: auto; }
  .cdx-so-nav-label { width: auto; }
}
`
