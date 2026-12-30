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
.cdx-so-list-plain { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-1); }
.cdx-so-list-plain > li { min-width: 0; max-width: 100%; }
.cdx-so-root .ds-collapsible__trigger > span:first-child { flex: 1 1 0; min-width: 0; text-align: left; }
.cdx-so-title { display: flex; align-items: baseline; flex-wrap: wrap; text-align: left; gap: var(--sp-1) var(--sp-3); width: 100%; min-width: 0; max-width: 100%; }
.cdx-so-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); min-width: 0; padding-top: var(--sp-2); }
.cdx-so-pane { flex: 1 1 0; display: grid; grid-template-columns: minmax(0, 1fr) 1.125rem; gap: var(--sp-2); min-height: 0; height: 100%; overflow: hidden; }
.cdx-so-pane[hidden] { display: none; }
.cdx-so-pane-scroll { min-width: 0; min-height: 0; height: 100%; overflow-y: auto; overflow-x: hidden; scrollbar-width: none; }
.cdx-so-pane-scroll::-webkit-scrollbar { display: none; }
.cdx-so-rail { position: relative; display: flex; flex-direction: column; align-items: center; min-height: 0; height: 100%; width: 1.125rem; }
.cdx-so-rail-track, .cdx-so-rail-fill { position: absolute; left: calc(50% - 0.125rem); top: 0; width: 0.25rem; border-radius: var(--r-sm); }
.cdx-so-rail-track { bottom: 0; background: var(--border); }
.cdx-so-rail-fill { height: var(--cdx-rail-fill, 0%); background: var(--accent); transition: height 0.16s ease-out; }
.cdx-so-pre { margin: 0; padding: var(--sp-3); max-width: 100%; max-height: 24rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: var(--fs-xs); line-height: var(--lh); background: var(--bg); border: 1px solid var(--border); border-radius: var(--r-sm); }
.cdx-so-flow { margin: 0; max-width: 100%; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.cdx-so-seg-retired { color: var(--text-3); text-decoration-line: line-through; }

.cdx-so-seg-unit { display: inline; }
.cdx-so-explain-wrap { display: inline-flex; vertical-align: middle; margin-right: var(--sp-1); position: relative; }
.cdx-so-explain { width: 1.125rem; height: 1.125rem; padding: 0; border-radius: 50%; border: 1px solid var(--border-strong); background: var(--bg-elev); color: var(--text-2); font-size: var(--fs-2xs); font-weight: 600; line-height: 1; display: inline-grid; place-items: center; cursor: pointer; flex: none; transition: border-color 0.15s ease-out, color 0.15s ease-out; }
.cdx-so-explain:hover, .cdx-so-explain[aria-expanded="true"] { border-color: var(--accent); color: var(--accent); }
.cdx-so-explain:focus-visible { outline: 0.125rem solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 0.0625rem; }
.cdx-so-explain-bubble { position: fixed; left: var(--cdx-pop-left); top: var(--cdx-pop-top); z-index: 1200; width: min(13.25rem, calc(100vw - 1.5rem)); padding: var(--sp-3) var(--sp-4); border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-elev); box-shadow: var(--shadow); white-space: normal; overflow-wrap: anywhere; }
.cdx-so-explain-arrow { position: absolute; top: -0.3125rem; width: 0.5625rem; height: 0.5625rem; background: var(--bg-elev); border-left: 1px solid var(--border); border-top: 1px solid var(--border); transform: rotate(45deg); }
.cdx-so-explain-bubble[data-placement="top"] .cdx-so-explain-arrow { top: auto; bottom: -0.3125rem; transform: rotate(225deg); }
.cdx-so-explain-text { margin: 0; font-size: var(--fs-2xs); line-height: var(--lh); color: var(--text-2); }
.cdx-so-tile-grid { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--cdx-tile-min-w, 12rem), 1fr)); gap: var(--sp-2); align-items: stretch; min-width: 0; }
.cdx-so-tile-grid-mcp { --cdx-tile-min-w: 16rem; }
.cdx-so-tile-item { min-width: 0; display: flex; }
.cdx-so-tile { width: 100%; height: 4rem; display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: var(--sp-2); padding: var(--sp-3); border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-elev); color: var(--text); text-align: left; cursor: pointer; min-width: 0; transition: transform 0.16s ease-out, box-shadow 0.16s ease-out, border-color 0.16s ease-out; }
.cdx-so-tile:hover { transform: translateY(-0.125rem); box-shadow: var(--shadow); border-color: var(--border-strong); }
.cdx-so-tile:focus-visible { outline: 0.125rem solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 0.125rem; }
.cdx-so-tile-mcp { height: 6.5rem; }
.cdx-so-tile-name { font-size: var(--fs-xs); font-weight: 500; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.cdx-so-tile-badges { display: flex; flex-wrap: wrap; gap: var(--sp-1); min-width: 0; }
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
  .cdx-so-tile-grid { grid-template-columns: minmax(0, 1fr); }
  .cdx-so-nav { flex-direction: row; flex-wrap: wrap; gap: var(--sp-1); }
  .cdx-so-nav-item { width: auto; }
  .cdx-so-nav-label { width: auto; }
}
@media (prefers-reduced-motion: reduce) {
  .cdx-so-rail-fill, .cdx-so-explain, .cdx-so-tile { transition: none; }
}
`
