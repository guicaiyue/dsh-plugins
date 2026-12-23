/**
 * 「插件更新」页的样式（搬自旧包 `packages/dsh-plugin-updater/client/client.js` 的 `CSS`）。
 *
 * 只改了一处：页面根挂 `.dsh-ds` 作用域（旧客户端也是 `dsh-pu-cockpit dsh-ds`），
 * 角色变量与 `.ds-*` kit 由设计系统提供；组件类继续用旧前缀 `.dsh-pu-*`，不新造 `.ds-*` 组件。
 */
export const UPDATER_CSS = `
.dsh-pu-cockpit{display:flex;flex-direction:column;gap:var(--sp-3);height:100%;min-height:0;overflow-y:auto;
  box-sizing:border-box;padding:var(--sp-4) var(--sp-4) var(--sp-5)}
.dsh-pu-cockpit .dsh-pu{padding:0 0 var(--sp-2)}
.dsh-pu{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;padding:var(--sp-1) 0 var(--sp-5);
  color:var(--text);font-size:var(--fs-sm);line-height:var(--lh)}
.dsh-pu-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--sp-4);flex-wrap:wrap}
.dsh-pu-heading{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;flex:1 1 0}
.dsh-pu-title{margin:0;font-size:var(--fs-md);font-weight:600;color:var(--text)}
.dsh-pu-lede{margin:0;color:var(--text-2);font-size:var(--fs-xs)}
.dsh-pu-meta{display:flex;align-items:center;gap:var(--sp-1);flex-wrap:wrap;color:var(--text-2);font-size:var(--fs-2xs)}
.dsh-pu-repo{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--text-2)}
.dsh-pu-actions{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap}
.dsh-pu-notice{display:flex;align-items:flex-start;gap:var(--sp-2);padding:var(--sp-2) var(--sp-3);border-radius:var(--r-md);
  border:1px solid var(--border);background:var(--bg-elev);
  color:var(--text-2);font-size:var(--fs-xs)}
.dsh-pu-notice-error{border-color:var(--danger);color:var(--danger)}
.dsh-pu-list{list-style:none;display:flex;flex-direction:column;gap:var(--sp-2);margin:0;padding:0}
.dsh-pu-item{--ds-card-pad:var(--sp-3) var(--sp-4);display:flex;align-items:flex-start;justify-content:space-between;
  gap:var(--sp-4);flex-wrap:wrap}
.dsh-pu-item[data-status="update"]{border-color:color-mix(in srgb,var(--accent) 48%,var(--border))}
.dsh-pu-item[data-status="local"]{opacity:.88}
.dsh-pu-card-main{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;flex:1 1 0}
.dsh-pu-card-head{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap}
.dsh-pu-name{font-size:var(--fs-sm);font-weight:600;color:var(--text)}
.dsh-pu-status{display:inline-flex;align-items:center;height:var(--ctl-xs);padding:0 var(--sp-2);border-radius:var(--r-pill);
  border:1px solid var(--border);font-size:var(--fs-2xs);line-height:1;color:var(--text-2);
  background:var(--bg)}
.dsh-pu-status-update{border-color:var(--accent);color:var(--accent)}
.dsh-pu-status-current{border-color:var(--ok);color:var(--ok)}
.dsh-pu-status-missing,.dsh-pu-status-local,.dsh-pu-status-ahead{border-color:var(--border-strong);color:var(--text-2)}
.dsh-pu-package{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-2xs);
  color:var(--text-2);word-break:break-all}
.dsh-pu-desc{margin:0;color:var(--text-2);font-size:var(--fs-xs)}
.dsh-pu-version-row{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap;margin-top:2px;
  color:var(--text-2);font-size:var(--fs-2xs)}
.dsh-pu-version{font-variant-numeric:tabular-nums;color:var(--text)}
.dsh-pu-version-target{font-variant-numeric:tabular-nums}
.dsh-pu-source,.dsh-pu-date{color:var(--text-2);font-size:var(--fs-2xs)}
.dsh-pu-note{margin:2px 0 0;color:var(--text-2);font-size:var(--fs-2xs)}
.dsh-pu-card-actions{display:flex;align-items:center;justify-content:flex-end;gap:var(--sp-2);flex-wrap:wrap;flex:0 0 auto}
.dsh-pu-empty,.dsh-pu-loading{padding:var(--sp-4) var(--sp-3);border:1px dashed var(--border);
  border-radius:var(--r-lg);color:var(--text-2);font-size:var(--fs-xs)}
@media (max-width: 720px) {
  .dsh-pu-head{align-items:stretch}
  .dsh-pu-actions{justify-content:flex-start}
  .dsh-pu-item{--ds-card-pad:var(--sp-3)}
  .dsh-pu-card-actions{width:100%;justify-content:flex-start}
}
`

/** 页面注入 <style> 时用的属性（与旧客户端一致，便于定位与清理）。 */
export const STYLE_ATTRIBUTE = 'data-dsh-plugin-updater'

/** 自动刷新间隔：5 分钟（旧客户端 AUTO_CHECK_MS）。 */
export const AUTO_CHECK_MS = 5 * 60 * 1000

/** 安装/更新完成后的列表刷新延迟（旧页面等插件管理器改写 profile 的 250ms）。 */
export const REFRESH_DEBOUNCE_MS = 250
