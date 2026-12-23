/**
 * 「凭证库」页的样式（旧包 `client/client.js` 的 `CSS` 原样搬入，一个字符都没改）。
 *
 * 为什么保留 `--dsw-alias-*`：这是 DSH 宿主的设计 token（页面根挂 `.dsh-ds` 作用域，
 * 角色变量与 `.ds-*` kit 由设计系统提供）；旧页面就是这套写法，`tools/design/cli.mjs lint`
 * 对这批变量不报错。组件类继续用旧前缀 `.dsh-cv-*`，不新造 `.ds-*` 组件。
 *
 * 注入策略（CR2）：从旧包的 `apply()` 挪进页面组件的一个 `useEffect` —— 挂载时注入一个
 * `<style data-dsh-credentials-vaultwarden>`，卸载时移除；同一页面重复挂载不会堆叠样式
 * （注入前先查同属性节点）。
 */

/** 页面注入 `<style>` 时用的属性（与旧客户端一致，便于定位与清理）。 */
export const STYLE_ATTRIBUTE = 'data-dsh-credentials-vaultwarden'

/** 凭证库页面的 CSS 文本。 */
export const CREDENTIALS_CSS = `
.dsh-cv{display:flex;flex-direction:column;gap:14px;max-width:760px;color:var(--dsw-alias-label-primary);font-size:13px;}
.dsh-cv-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;}
.dsh-cv-head h3{margin:0;font-size:14px;}
.dsh-cv-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.ds-btn.dsh-cv-compact{min-width:var(--ctl-lg);padding:0 var(--sp-2);}
.dsh-cv-link{appearance:none;box-sizing:border-box;min-height:32px;border:0;background:transparent;padding:4px 6px;color:var(--dsw-alias-link);font:inherit;font-size:12px;cursor:pointer;border-radius:var(--dsw-radius-sm);white-space:nowrap;}
.dsh-cv-link:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}
.dsh-cv-link:disabled{opacity:.55;cursor:default;}
.dsh-cv-link:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-cv-link-danger{color:var(--dsw-alias-state-error-primary);}
.dsh-cv-stack{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dsh-cv-row{display:grid;grid-template-columns:minmax(110px,170px) 1fr;gap:10px;align-items:baseline;}
.dsh-cv-label{color:var(--dsw-alias-label-secondary);font-size:12px;}
.dsh-cv-value{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);}
.dsh-cv-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
.dsh-cv-muted{color:var(--dsw-alias-label-tertiary);font-size:12px;}
.dsh-cv-error{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:1.5;margin:0;}
.dsh-cv-state{border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 8px;font-size:var(--fs-2xs);display:inline-block;}
.dsh-cv-state-ready{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);}
.dsh-cv-state-degraded,.dsh-cv-state-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.dsh-cv-switch{appearance:none;display:inline-flex;align-items:center;gap:8px;min-height:32px;border:0;background:transparent;padding:0;font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;}
.dsh-cv-switch:disabled{opacity:.55;cursor:default;}
.dsh-cv-switch:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px;}
.dsh-cv-track{width:30px;height:17px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);position:relative;flex:0 0 auto;}
.dsh-cv-knob{position:absolute;top:1px;left:1px;width:13px;height:13px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .12s ease;}
.dsh-cv-switch[aria-checked="true"] .dsh-cv-track{border-color:var(--dsw-alias-brand-primary);}
.dsh-cv-switch[aria-checked="true"] .dsh-cv-knob{transform:translateX(13px);background:var(--dsw-alias-brand-primary);}
.dsh-cv-hint{margin:0;color:var(--dsw-alias-label-secondary);font-size:var(--fs-2xs);line-height:1.5;}
.dsh-cv-page{box-sizing:border-box;flex:1 1 auto;min-height:0;height:100%;overflow-y:auto;padding:calc(24px + var(--dsh-frame-top-clearance, 0px)) 24px 32px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5;}
.dsh-cv-inner{max-width:1040px;margin:0 auto;display:flex;flex-direction:column;gap:16px;min-width:0;}
.dsh-cv-heading{min-width:0;}
.dsh-cv-title{margin:0;font-size:var(--fs-lg);font-weight:600;line-height:26px;}
.dsh-cv-intro{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;}
.dsh-cv-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.dsh-cv-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:0 0 auto;}
.dsh-cv-banner{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:8px 12px;font-size:12px;line-height:1.5;background:var(--dsw-alias-bg-layer-1);}
.dsh-cv-banner-warn{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary);}
.dsh-cv-banner-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.dsh-cv-banner-info{color:var(--dsw-alias-label-secondary);}
.dsh-cv-banner-text{min-width:0;overflow-wrap:anywhere;}
.dsh-cv-notice{display:flex;align-items:center;justify-content:space-between;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:8px 12px;font-size:12px;background:var(--dsw-alias-bg-layer-1);}
.dsh-cv-notice-ok{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);}
.dsh-cv-notice-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.dsh-cv-tabs{display:inline-flex;gap:2px;padding:3px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);align-self:flex-start;max-width:100%;overflow-x:auto;}
.dsh-cv-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;min-height:var(--ctl-lg);padding:5px 12px;border-radius:var(--dsw-radius-md);cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;}
.dsh-cv-tab:hover{color:var(--dsw-alias-label-primary);}
.dsh-cv-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:var(--dsw-shadow-lv1);}
.dsh-cv-tab:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:-2px;}
.dsh-cv-tab-count{font-size:11px;color:var(--dsw-alias-label-tertiary);}
.dsh-cv-panel{display:flex;flex-direction:column;gap:12px;min-width:0;}
.dsh-cv-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.dsh-cv-search{flex:1 1 220px;min-width:0;}
.dsh-cv-input{box-sizing:border-box;width:100%;min-height:32px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.5;padding:5px 10px;}
.dsh-cv-input::placeholder{color:var(--dsw-alias-label-tertiary);}
.dsh-cv-input:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:-1px;}
.dsh-cv-textarea{min-height:96px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
.dsh-cv-table{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);overflow:hidden;}
.dsh-cv-thead,.dsh-cv-trow{display:grid;grid-template-columns:minmax(140px,1.1fr) minmax(120px,1fr) minmax(140px,1fr) minmax(110px,.7fr) auto;gap:10px;align-items:start;padding:10px 12px;}
.dsh-cv-thead{font-size:12px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l2);}
.dsh-cv-trow + .dsh-cv-trow{border-top:1px solid var(--dsw-alias-border-l1);}
.dsh-cv-trow:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dsh-cv-cell{min-width:0;overflow-wrap:anywhere;}
.dsh-cv-cell-label{display:none;}
.dsh-cv-key{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:500;}
.dsh-cv-desc{color:var(--dsw-alias-label-secondary);font-size:12px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere;}
.dsh-cv-secret{display:flex;flex-direction:column;gap:2px;align-items:flex-start;min-width:0;}
.dsh-cv-secret .dsh-cv-actions-cell{justify-content:flex-start;}
.dsh-cv-table-records .dsh-cv-thead,.dsh-cv-table-records .dsh-cv-trow{grid-template-columns:minmax(140px,1.1fr) minmax(120px,.8fr) minmax(110px,.7fr) auto;}
.dsh-cv-secret-value{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;overflow-wrap:anywhere;white-space:pre-wrap;}
.dsh-cv-actions-cell{display:flex;gap:2px;flex-wrap:wrap;justify-content:flex-end;align-items:center;}
.dsh-cv-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:36px 16px;text-align:center;border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);color:var(--dsw-alias-label-secondary);}
.dsh-cv-empty-title{margin:0;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary);}
.dsh-cv-empty-hint{margin:0;font-size:12px;line-height:1.6;}
.dsh-cv-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;}
.dsh-cv-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);}
.dsh-cv-dialog{position:relative;z-index:1;box-sizing:border-box;width:min(560px,100%);max-height:calc(100vh - 48px);display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-panel);box-shadow:var(--dsw-shadow-lv3);color:var(--dsw-alias-label-primary);}
.dsh-cv-dialog:focus{outline:none;}
.dsh-cv-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:16px 20px 10px;}
.dsh-cv-dialog-title{margin:0;font-size:16px;font-weight:600;line-height:24px;}
.dsh-cv-dialog-body{padding:4px 20px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;}
.dsh-cv-dialog-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px 18px;border-top:1px solid var(--dsw-alias-border-l1);}
.dsh-cv-field{display:flex;flex-direction:column;gap:4px;min-width:0;}
.dsh-cv-field-label{font-size:12px;color:var(--dsw-alias-label-secondary);}
.dsh-cv-field-hint{margin:0;font-size:11px;color:var(--dsw-alias-label-tertiary);line-height:1.5;}
.dsh-cv-field-error{margin:0;font-size:12px;color:var(--dsw-alias-state-error-primary);line-height:1.5;}
.dsh-cv-detail{display:grid;grid-template-columns:minmax(90px,140px) 1fr;gap:8px 12px;font-size:13px;}
.dsh-cv-detail-label{color:var(--dsw-alias-label-secondary);font-size:12px;}
.dsh-cv-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
@media (max-width:720px){
  .dsh-cv-row{grid-template-columns:1fr;gap:2px;}
  .dsh-cv-page{padding:calc(16px + var(--dsh-frame-top-clearance, 0px)) 16px 24px;}
  .dsh-cv-thead{display:none;}
  .dsh-cv-table{border:0;background:transparent;display:flex;flex-direction:column;gap:10px;overflow:visible;}
  .dsh-cv-trow{display:flex;flex-direction:column;gap:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:12px;}
  .dsh-cv-trow + .dsh-cv-trow{border-top:1px solid var(--dsw-alias-border-l2);}
  .dsh-cv-cell-label{display:block;font-size:11px;color:var(--dsw-alias-label-tertiary);margin-bottom:2px;}
  .dsh-cv-actions-cell{justify-content:flex-start;}
  .dsh-cv-detail{grid-template-columns:1fr;gap:2px;}
  .dsh-cv-overlay{padding:12px;}
  .dsh-cv-dialog{width:100%;max-height:calc(100vh - 24px);}
}
`
