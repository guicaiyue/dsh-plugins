/**
 * 「凭证库」页的页面专用布局样式。
 *
 * 阶段 2 试点（DSG4）：按钮、输入框/文本域、标签栏、表格、徽标、空态、加载态、错误/提示条、
 * 开关、表单字段、对话框全部改用共享组件 `@dsh-harness/ui-react`（外观来自 `.ds-*` kit）；
 * 这里只保留页面自己的布局（页头、工具条、表格单元格里的排布、详情网格、响应式）。
 *
 * 颜色/间距/字号/圆角一律走 `.dsh-ds` 作用域下的设计变量（`--text`/`--border`/`--sp-*`/`--fs-*`），
 * 不写死颜色；旧 `.dsh-cv-*` 皮肤（链接按钮、开关、标签、弹窗、输入框、空态、横幅、状态点）已删。
 */
export const CREDENTIALS_CSS = `
.dsh-cv-page{display:flex;flex-direction:column;height:100%;min-height:0;overflow-y:auto;
  box-sizing:border-box;padding:var(--sp-4) var(--sp-4) var(--sp-5);color:var(--text)}
.dsh-cv-inner{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0}
.dsh-cv-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--sp-3);flex-wrap:wrap}
.dsh-cv-heading{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;flex:1 1 0}
.dsh-cv-title{margin:0;font-size:var(--fs-lg);font-weight:600;color:var(--text)}
.dsh-cv-intro{margin:0;color:var(--text-2);font-size:var(--fs-xs)}
.dsh-cv-head-actions{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap}
.dsh-cv-panel{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0}
.dsh-cv-panel:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:var(--r-sm)}
.dsh-cv-toolbar{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap}
.dsh-cv-search{flex:1 1 220px;min-width:0;max-width:420px}
.dsh-cv-tab-label{display:inline-flex;align-items:center;gap:var(--sp-1)}
.dsh-cv-count{font-variant-numeric:tabular-nums;color:var(--text-2);font-size:var(--fs-2xs)}
.dsh-cv-muted{color:var(--text-2);font-size:var(--fs-xs)}
.dsh-cv-key{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-xs);color:var(--text);
  word-break:break-all}
.dsh-cv-desc{color:var(--text);font-size:var(--fs-xs)}
.dsh-cv-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-xs);word-break:break-all}
.dsh-cv-value{margin:0;color:var(--text);font-size:var(--fs-xs)}
.dsh-cv-hint{margin:0;color:var(--text-2);font-size:var(--fs-2xs)}
.dsh-cv-secret{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap;min-width:0}
.dsh-cv-secret-value{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-xs);
  color:var(--text);word-break:break-all}
.dsh-cv-row-actions{display:flex;align-items:center;gap:var(--sp-1);flex-wrap:wrap}
.dsh-cv-link-danger{color:var(--danger)}
.dsh-cv-cell-stack{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-cv-stack{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0}
.dsh-cv-inline{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap}
.dsh-cv-block{display:block}
.dsh-cv-block + .dsh-cv-block{margin-top:var(--sp-1)}
.dsh-cv-detail{display:grid;grid-template-columns:minmax(88px,auto) minmax(0,1fr);gap:var(--sp-1) var(--sp-3);
  align-items:start;min-width:0}
.dsh-cv-detail-label{color:var(--text-2);font-size:var(--fs-2xs);line-height:var(--ctl-md)}
@media (max-width:720px) {
  .dsh-cv-page{padding:var(--sp-3) var(--sp-3) var(--sp-4)}
  .dsh-cv-head{flex-direction:column;align-items:stretch}
  .dsh-cv-head-actions{justify-content:flex-start}
  .dsh-cv-search{max-width:none;flex-basis:100%}
  .dsh-cv-detail{grid-template-columns:minmax(0,1fr)}
}
`

/** 页面注入 <style> 时用的属性（与旧页面一致，便于定位与清理）。 */
export const STYLE_ATTRIBUTE = 'data-dsh-credentials-vaultwarden'
