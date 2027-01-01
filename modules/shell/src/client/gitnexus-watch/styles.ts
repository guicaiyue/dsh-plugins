/**
 * 「GitNexus 索引」页的布局样式（只写本页布局与排版；颜色 / 字号 / 圆角 / 间距全部走角色变量与阶梯，
 * 不覆盖任何共享 `.ds-*` 控件外观 —— 控件外观来自 `@dsh-harness/ui-react` 与 kit）。
 */
export const WATCH_CSS = `
.dsh-gnw-root{display:flex;flex-direction:column;gap:var(--sp-3);height:100%;min-height:0;overflow-y:auto;
  box-sizing:border-box;padding:var(--sp-4) var(--sp-4) var(--sp-5);color:var(--text);background:var(--bg);
  font-size:var(--fs-sm);line-height:var(--lh)}
.dsh-gnw-root *{box-sizing:border-box}
.dsh-gnw-root > section:not([hidden]){display:flex;flex-direction:column;gap:var(--sp-3);overflow-wrap:anywhere}
.dsh-gnw-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--sp-4);flex-wrap:wrap}
.dsh-gnw-heading{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;flex:1 1 0}
.dsh-gnw-title{margin:0;font-size:var(--fs-md);font-weight:600;color:var(--text)}
.dsh-gnw-lede{margin:0;color:var(--text-2);font-size:var(--fs-xs)}
.dsh-gnw-meta{display:flex;align-items:center;gap:var(--sp-1);flex-wrap:wrap;color:var(--text-2);
  font-size:var(--fs-2xs);font-variant-numeric:tabular-nums}
.dsh-gnw-actions{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap}
.dsh-gnw-list{list-style:none;display:flex;flex-direction:column;gap:var(--sp-2);margin:0;padding:0}
.dsh-gnw-row{margin:0;padding:0}
.dsh-gnw-item{--ds-card-pad:var(--sp-3) var(--sp-4);display:flex;align-items:flex-start;justify-content:space-between;
  gap:var(--sp-4);flex-wrap:wrap}
.dsh-gnw-main{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;flex:1 1 0}
.dsh-gnw-row-head{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap;min-width:0}
.dsh-gnw-name{font-size:var(--fs-sm);font-weight:600;color:var(--text);overflow-wrap:anywhere}
.dsh-gnw-state{display:inline-flex;align-items:center;min-width:0}
.dsh-gnw-path{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-2xs);
  color:var(--text-2);word-break:break-all}
.dsh-gnw-detail{margin:0;color:var(--text-2);font-size:var(--fs-xs);overflow-wrap:anywhere}
.dsh-gnw-detail-error{color:var(--danger)}
.dsh-gnw-updated{margin:0;color:var(--text-2);font-size:var(--fs-2xs);font-variant-numeric:tabular-nums}
.dsh-gnw-side{display:flex;align-items:center;justify-content:flex-end;gap:var(--sp-2);flex-wrap:wrap;flex:0 0 auto}
.dsh-gnw-toggle-text{color:var(--text-2);font-size:var(--fs-2xs);white-space:nowrap}
.dsh-gnw-loading{display:flex;align-items:center;justify-content:center;padding:var(--sp-5) 0}
.dsh-gnw-steps{list-style:none;display:flex;flex-direction:column;gap:var(--sp-3);margin:0;padding:0}
.dsh-gnw-step{display:flex;align-items:flex-start;gap:var(--sp-3);margin:0}
.dsh-gnw-step-mark{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;
  width:var(--ctl-sm);height:var(--ctl-sm);border:1px solid var(--border);border-radius:var(--r-pill);
  background:var(--bg-input);color:var(--text-2);font-size:var(--fs-2xs);font-variant-numeric:tabular-nums}
.dsh-gnw-step[data-gnw-step-state="current"] .dsh-gnw-step-mark{color:var(--on-accent);background:var(--accent);border-color:var(--accent)}
.dsh-gnw-step[data-gnw-step-state="done"] .dsh-gnw-step-mark{color:var(--ok);border-color:var(--ok)}
.dsh-gnw-step[data-gnw-step-state="pending"] .dsh-gnw-step-mark{color:var(--text-3)}
.dsh-gnw-step-body{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;flex:1 1 0}
@media (max-width: 720px) {
  .dsh-gnw-head{align-items:stretch}
  .dsh-gnw-actions{justify-content:flex-start}
  .dsh-gnw-item{--ds-card-pad:var(--sp-3)}
  .dsh-gnw-side{width:100%;justify-content:flex-start}
}
`

/** 页面注入 <style> 时用的属性（页面卸载时按同一属性移除）。 */
export const WATCH_STYLE_ATTRIBUTE = 'data-dsh-gitnexus-watch'
