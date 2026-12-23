/**
 * 四个 Horon 驾驶舱页面的样式（逐字搬自旧包 `packages/dsh-horon/client.js` 的 `CSS` 常量）。
 *
 * 为什么单独一个文件：样式是一整块模板字符串，放在入口里会把 TS/TSX 的阅读面搅浑；
 * 这里只导出 CSS 文本与装配函数（注入 / 卸载），页面组件不 import 它 —— 页面块只拿类名。
 *
 * 与旧包唯一的差别：旧实现把 `<style>` 作为页面里的 `Styles` 组件渲染（每页各一份、随页面
 * 卸载一起消失但不是幂等的）；新实现由模块浏览器入口 `install(ctx)` 注入一次并挂 `ctx.effect`
 * 清理（M0 V1 可重入），标记与 context-domains 同款：`data-plugin="dsh-horon"` +
 * `data-plugin-css="dsh-horon/plugin.css"`。
 *
 * 样式内容一个字没改（K13 基线的 `.dshhw-*` 类名与设计门禁 0 违规都靠它）。
 */

export const HORON_CSS = `
.dshhw-page{display:flex;flex-direction:column;gap:12px;max-width:760px;}
.dshhw-page h3{margin:0;font-size:14px;}
.dshhw-section{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px;display:flex;flex-direction:column;gap:10px;}
.dshhw-section>h4{margin:0;font-size:13px;}
.dshhw-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;}
.dshhw-field{display:flex;flex-direction:column;gap:4px;min-width:0;}
.dshhw-field>label{font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshhw-input{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:6px 9px;font-size:13px;font-family:inherit;min-width:0;}
.dshhw-input:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}
.dshhw-hint{font-size:11px;color:var(--dsw-alias-label-tertiary);line-height:1.45;word-break:break-all;}
.dshhw-note{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5;}
.dshhw-error{font-size:12px;color:var(--dsw-alias-state-error-primary);line-height:1.5;white-space:pre-wrap;}
.dshhw-ok,.dshhw-warn{display:flex;gap:6px;align-items:flex-start;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);}
.dshhw-ok::before,.dshhw-warn::before{content:"";flex:none;width:7px;height:7px;margin-top:6px;border-radius:50%;}
.dshhw-ok::before{background:var(--dsw-alias-state-success-primary);}
.dshhw-warn::before{background:var(--dsw-alias-state-warn-primary);}
.dshhw-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.dshhw-spacer{flex:1;}
.dshhw-status{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5;}
.dshhw-tabs{display:flex;flex-wrap:wrap;gap:6px;}
.dshhw-pre{margin:0;padding:8px 10px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;}
.dshhw-preview{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-secondary);word-break:break-all;}
.dshhw-textarea{resize:vertical;min-height:64px;line-height:1.5;}
.dshhw-check{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshhw-history{display:flex;flex-direction:column;gap:6px;}
.dshhw-history-item{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1);font-size:12px;line-height:1.5;}
.dshhw-history-time{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;}
.dshhw-history-cmd{flex:1 1 240px;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;}
.dshhw-history-exit{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;}
.dshhw-graph-page{max-width:none;}
.dshhw-graph-head{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;}
.dshhw-graph-head>div:first-child{min-width:0;display:flex;flex-direction:column;gap:4px;}
.dshhw-graph{display:flex;flex-direction:column;gap:10px;min-width:0;
  --dshhw-graph-hue-0:var(--dsw-alias-brand-primary);
  --dshhw-graph-hue-1:var(--dsw-alias-state-success-primary);
  --dshhw-graph-hue-2:var(--dsw-alias-state-warn-primary);
  --dshhw-graph-hue-3:var(--dsw-alias-state-business-primary);
  --dshhw-graph-hue-4:var(--dsw-alias-state-error-primary);
  --dshhw-graph-hue-5:var(--dsw-alias-link);
  --dshhw-graph-hue-6:var(--dsw-alias-state-idle-primary);
}
.dshhw-graph-filters{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;}
.dshhw-graph-filters>.dshhw-field{flex:1 1 150px;}
.dshhw-graph-filters>.dshhw-field:first-child{flex:2 1 220px;}
.dshhw-graph-filters .dshhw-input{width:100%;box-sizing:border-box;}
.dshhw-graph-body{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start;}
.dshhw-graph-body.has-detail{grid-template-columns:minmax(0,1fr) 260px;}
.dshhw-graph-canvas{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--r-sm);background:var(--dsw-alias-bg-layer-1);overflow:hidden;min-width:0;position:relative;}
.dshhw-graph-svg{display:block;width:100%;height:auto;aspect-ratio:1000/680;max-height:72vh;user-select:none;}
.dshhw-graph-empty{padding:28px 14px;text-align:center;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);}
.dshhw-graph-empty strong{display:block;color:var(--dsw-alias-label-primary);font-size:13px;margin-bottom:4px;}
.dshhw-graph-link{fill:none;stroke-linecap:round;}
.dshhw-graph-link--tag{stroke-width:.8;opacity:.24;}
.dshhw-graph-link--association{stroke:var(--dsw-alias-label-tertiary);stroke-width:.8;stroke-dasharray:1 3;opacity:.22;}
.dshhw-graph-link--directed{stroke:var(--dsw-alias-label-secondary);stroke-width:1.1;opacity:.55;}
.dshhw-graph-link--undirected{stroke:var(--dsw-alias-label-tertiary);stroke-width:1;stroke-dasharray:4 3;opacity:.5;}
.dshhw-graph-link--or{stroke:var(--dsw-alias-state-warn-primary);stroke-width:1.25;opacity:.68;}
.dshhw-graph-link--inhibition{stroke:var(--dsw-alias-state-error-primary);stroke-width:1.25;stroke-dasharray:5 3;opacity:.68;}
.dshhw-graph-link-inactive{opacity:.28;}
.dshhw-graph-link-active{stroke:var(--dsw-alias-brand-primary);stroke-width:1.9;opacity:.95;stroke-dasharray:none;}
.dshhw-graph-link-focus{stroke:var(--dsw-alias-brand-primary);stroke-width:1.7;opacity:1;stroke-dasharray:none;}
.dshhw-graph-node{cursor:pointer;}
.dshhw-graph-node:hover .dshhw-graph-shape{filter:brightness(1.15);}
.dshhw-graph-shape{transition:fill .12s,stroke .12s,opacity .12s;}
.dshhw-graph-halo{pointer-events:none;}
.dshhw-graph-node-active{filter:drop-shadow(0 0 3px var(--dsw-alias-brand-primary));}
.dshhw-graph-label{font-family:inherit;font-size:11px;fill:var(--dsw-alias-label-primary);paint-order:stroke;stroke:var(--dsw-alias-bg-layer-1);stroke-width:3px;stroke-linejoin:round;pointer-events:none;user-select:none;}
.dshhw-graph-label-hub{font-size:12px;font-weight:600;}
.dshhw-graph-label-focus{font-weight:600;fill:var(--dsw-alias-label-primary);}
.dshhw-graph-legend{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshhw-graph-legend-item{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;}
.dshhw-graph-legend-item svg{width:12px;height:12px;flex:none;overflow:visible;}
.dshhw-graph-legend-item strong{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;}
.dshhw-graph-legend-sep{width:1px;height:12px;background:var(--dsw-alias-border-l3);}
.dshhw-graph-detail{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--r-sm);background:var(--dsw-alias-bg-layer-1);padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-width:0;}
.dshhw-graph-detail-head{display:flex;gap:8px;align-items:flex-start;justify-content:space-between;}
.dshhw-graph-detail-head h4{margin:0;font-size:13px;line-height:1.4;word-break:break-word;}
.dshhw-graph-detail-grid{display:grid;grid-template-columns:88px minmax(0,1fr);gap:4px 8px;font-size:12px;line-height:1.5;margin:0;}
.dshhw-graph-detail-grid>dt{color:var(--dsw-alias-label-tertiary);margin:0;}
.dshhw-graph-detail-grid>dd{margin:0;color:var(--dsw-alias-label-primary);word-break:break-word;white-space:pre-wrap;}
.dshhw-graph-tags{display:flex;flex-wrap:wrap;gap:4px;}
.dshhw-graph-detail-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
@media (max-width:960px){.dshhw-graph-body.has-detail{grid-template-columns:minmax(0,1fr);}}
@media (max-width:640px){.dshhw-graph-filters{gap:8px;}.dshhw-graph-svg{max-height:none;}}
`

/** 样式标签的唯一标记（与 context-domains 的 `<id>/plugin.css` 同款）。 */
export const STYLE_TAG = 'dsh-horon/plugin.css'

/** 样式标签的插件标记。 */
export const STYLE_PLUGIN = 'dsh-horon'

/**
 * 把样式挂进 `document.head`；返回卸载函数。
 * 已有同标记的标签时不再插第二个（HMR / 重复 apply 不叠标签），返回空清理。
 */
export function installStyles(): () => void {
  const existing =
    typeof document.querySelector === 'function'
      ? document.querySelector(`style[data-plugin-css="${STYLE_TAG}"]`)
      : null
  if (existing !== null) return () => {}
  const style = document.createElement('style')
  // 用 setAttribute 而不是 `style.dataset.*`：测试给的最小 `<style>` 桩只有 setAttribute。
  style.setAttribute('data-plugin', STYLE_PLUGIN)
  style.setAttribute('data-plugin-css', STYLE_TAG)
  style.textContent = HORON_CSS
  document.head.appendChild(style)
  return () => {
    style.remove()
  }
}
