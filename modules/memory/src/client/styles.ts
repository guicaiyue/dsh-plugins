/**
 * Horon 六页的模块样式（旧包 `packages/dsh-horon/client.js` 的 `CSS` 常量，迁到 DSG6 阶段 4）。
 *
 * 为什么单独一个文件：样式是一整块模板字符串，放在入口里会把 TS/TSX 的阅读面搅浑；
 * 这里只导出 CSS 文本与装配函数（注入 / 卸载），页面组件不 import 它 —— 页面块只拿类名。
 *
 * 迁移后只保留「本模块特有的布局 / 阅读器 / 图谱画布」样式：颜色一律走角色变量
 *（`--bg` `--bg-elev` `--text` `--text-2` `--text-3` `--border` `--accent` `--ok` `--warn`
 * `--danger` `--new-chat` …），字号 / 圆角 / 间距走 `--fs-*` `--r-*` `--sp-*` 阶梯。
 * 按钮、输入、下拉、字段标签、卡片、徽标、提示条、空态、加载态、列表行等共享外观已由
 * `@dsh-harness/ui-react` 与 `.ds-*` kit 接管，这里不再重定义 `.dshhw-field` / `.dshhw-input` /
 * `.dshhw-ok` / `.dshhw-error` 等旧皮肤，也不覆盖任何 `.ds-*` 外观。
 *
 * 入口级常驻贡献：由模块浏览器入口 `install(ctx)` 注入一次并挂 `ctx.effect` 清理
 *（M0 V1 可重入），标记与 context-domains 同款：`data-plugin="dsh-horon"` +
 * `data-plugin-css="dsh-horon/plugin.css"`。
 */

import { MAINTENANCE_CSS } from './maintenance/styles.ts'
import { SETTINGS_CSS } from './settings/styles.ts'
import { REVIEW_CSS } from './review/styles.ts'

export const HORON_CSS = `
.dshhw-page{display:flex;flex-direction:column;gap:var(--sp-3);max-width:760px;}
.dshhw-page h3{margin:0;font-size:var(--fs-md);}
.dshhw-page[data-harness-page="memory:dsh-horon"]{width:100%;max-width:none;flex:1;min-height:0;gap:0;overflow:hidden;background:var(--bg);container:horon / inline-size;}
.dshhw-workspace{display:grid;grid-template-columns:9rem minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);flex:1;min-height:0;overflow:hidden;}
.dshhw-workspace-header{grid-area:1/1;display:flex;align-items:center;gap:var(--sp-1);padding:var(--sp-2) var(--sp-3);border-right:1px solid var(--border);background:var(--bg-elev);}
.dshhw-workspace-header h3{margin-inline-end:auto;font-size:var(--fs-sm);}
.dshhw-menu-trigger{display:none;}
.dshhw-workspace-body{display:contents;}
.dshhw-rail{grid-area:2/1;border-right:1px solid var(--border);padding:var(--sp-1) var(--sp-2);background:var(--bg-elev);overflow:auto;}
.dshhw-workspace-nav{display:flex;flex-direction:column;gap:var(--sp-2);}
.dshhw-workspace-nav .dshhw-workspace-nav-item{justify-content:flex-start;gap:var(--sp-3);}
.dshhw-workspace-main{grid-area:1/2/3/3;min-width:0;min-height:0;overflow:auto;padding:var(--sp-3) var(--sp-4);container:horon-main / inline-size;}
.dshhw-workspace-main>.dshhw-page{max-width:none;min-height:100%;}
.dshhw-runtime{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);flex-wrap:wrap;overflow-wrap:anywhere;margin-bottom:var(--sp-3);}
.dshhw-overview{display:flex;flex-direction:column;gap:var(--sp-4);}
.dshhw-overview-heading{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);}
.dshhw-overview-heading h4{margin:0;font-size:var(--fs-sm);}
.dshhw-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--sp-4);border-block:1px solid var(--border);padding-block:var(--sp-4);margin:0;}
.dshhw-metrics dt{color:var(--text-2);font-size:var(--fs-sm);}
.dshhw-metrics dd{font-size:var(--fs-xl);line-height:1.4;font-weight:600;font-variant-numeric:tabular-nums;margin:var(--sp-1) 0 0;}
.dshhw-overview-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--sp-5);}
.dshhw-overview-columns>section{display:flex;flex-direction:column;min-width:0;gap:var(--sp-2);}
@container horon (width < 48rem){
  .dshhw-workspace{grid-template-columns:minmax(0,1fr);}
  .dshhw-rail{display:none;}
  .dshhw-menu-trigger{display:flex;}
  .dshhw-workspace-header{padding:var(--sp-1) var(--sp-2);gap:var(--sp-2);border-right:none;border-bottom:1px solid var(--border);}
  .dshhw-workspace-main{grid-area:2/1;padding:var(--sp-3);}
}
@container horon (width < 26rem){
  .dshhw-workspace-header h3{display:none;}
  .dshhw-menu-trigger{margin-inline-end:auto;}
}
@container horon-main (width < 40rem){
  .dshhw-overview-columns{grid-template-columns:minmax(0,1fr);}
  .dshhw-metrics{grid-template-columns:repeat(2,minmax(0,1fr));}
}
.dshhw-section{border-top:1px solid var(--border);padding-top:var(--sp-3);display:flex;flex-direction:column;gap:var(--sp-2);}
.dshhw-section>h4{margin:0;font-size:var(--fs-sm);}
.dshhw-row{display:flex;flex-wrap:wrap;gap:var(--sp-2);align-items:flex-end;}
.dshhw-actions{display:flex;gap:var(--sp-2);align-items:center;flex-wrap:wrap;}
.dshhw-spacer{flex:1;}
.dshhw-tabs{display:flex;flex-wrap:wrap;gap:var(--sp-1);}
.dshhw-pre{margin:0;padding:var(--sp-2) var(--sp-3);background:var(--bg);border:1px solid var(--border);border-radius:var(--r-sm);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:var(--fs-xs);line-height:1.5;color:var(--text);white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;}
.dshhw-preview{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:var(--fs-xs);color:var(--text-2);word-break:break-all;}
.dshhw-history{display:flex;flex-direction:column;gap:var(--sp-1);}
.dshhw-history-item{display:flex;flex-wrap:wrap;gap:var(--sp-2);align-items:baseline;padding-top:var(--sp-1);border-top:1px solid var(--border);font-size:var(--fs-xs);line-height:1.5;}
.dshhw-history-time{color:var(--text-3);font-variant-numeric:tabular-nums;}
.dshhw-history-cmd{flex:1 1 240px;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;}
.dshhw-history-exit{color:var(--text-2);font-variant-numeric:tabular-nums;}
.dshhw-graph-page{max-width:none;gap:var(--sp-2);}
.dshhw-graph-head{display:flex;gap:var(--sp-3);align-items:center;justify-content:space-between;flex-wrap:wrap;}
.dshhw-graph{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;
  --dshhw-graph-l:calc(l * .37 + .47);
  --dshhw-graph-hue-0:oklch(from var(--text) var(--dshhw-graph-l) .10 332);
  --dshhw-graph-hue-1:oklch(from var(--text) var(--dshhw-graph-l) .09 145);
  --dshhw-graph-hue-2:oklch(from var(--text) var(--dshhw-graph-l) .13 38);
  --dshhw-graph-hue-3:oklch(from var(--text) var(--dshhw-graph-l) .13 80);
  --dshhw-graph-hue-4:oklch(from var(--text) var(--dshhw-graph-l) .11 298);
  --dshhw-graph-hue-5:oklch(from var(--text) var(--dshhw-graph-l) .08 190);
  --dshhw-graph-hue-6:oklch(from var(--text) var(--dshhw-graph-l) .15 4);
  --dshhw-graph-hue-7:oklch(from var(--text) var(--dshhw-graph-l) .10 106);
  --dshhw-graph-hue-8:oklch(from var(--text) var(--dshhw-graph-l) .08 48);
  --dshhw-graph-hue-9:oklch(from var(--text) var(--dshhw-graph-l) .07 270);
  --dshhw-graph-surface:color-mix(in oklch,var(--bg) 90%,var(--dshhw-graph-hue-0));
}
.dshhw-graph-filters{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) auto;align-items:center;gap:var(--sp-2);flex:1;min-width:0;}
.dshhw-graph-filters>.ds-field{min-width:0;}
.dshhw-graph-filters .ds-field__label,.dshhw-dissection-filters .ds-field__label{position:absolute;clip-path:inset(50%);}
.dshhw-graph-filters .ds-input,.dshhw-graph-filters .ds-select{width:100%;box-sizing:border-box;}
.dshhw-graph-body{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-3);align-items:start;}
.dshhw-graph-body.has-detail{grid-template-columns:minmax(0,1fr) min(40%,32rem);}
.dshhw-graph-canvas{border-radius:var(--r-md);background:radial-gradient(ellipse at 58% 50%,color-mix(in oklch,var(--bg-elev) 50%,var(--dshhw-graph-surface)),var(--dshhw-graph-surface));overflow:hidden;min-width:0;position:relative;}
.dshhw-graph-canvas[data-paused] *{animation-play-state:paused;}
@media (prefers-reduced-motion: reduce){.dshhw-graph-canvas .dshhw-graph-motion{display:none;}}
.dshhw-graph-tools{position:absolute;right:var(--sp-3);bottom:var(--sp-3);display:flex;align-items:center;border-radius:var(--r-md);background:var(--bg-elev);border:1px solid var(--border);}
.dshhw-graph-svg{display:block;width:100%;height:clamp(20rem,52vh,42rem);user-select:none;touch-action:none;cursor:grab;}
.dshhw-graph-svg:active{cursor:grabbing;}
.dshhw-graph-link{fill:none;stroke-linecap:round;vector-effect:non-scaling-stroke;}
.dshhw-graph-link--tag{stroke-width:.8;opacity:.26;}
.dshhw-graph-link--association{stroke:var(--text-2);stroke-width:1.2;stroke-dasharray:2 4;}
.dshhw-graph-link--directed{stroke:var(--text-2);stroke-width:1.1;opacity:.55;}
.dshhw-graph-link--undirected{stroke:var(--text-3);stroke-width:1;stroke-dasharray:4 3;opacity:.5;}
.dshhw-graph-link--or{stroke:var(--warn);stroke-width:1.25;opacity:.68;}
.dshhw-graph-link--inhibition{stroke:var(--danger);stroke-width:1.25;stroke-dasharray:5 3;opacity:.68;}
.dshhw-graph-link-inactive{opacity:.28;}
.dshhw-graph-link-active{stroke:var(--accent);stroke-width:1.9;opacity:.95;stroke-dasharray:none;}
.dshhw-graph-link-focus{stroke-width:1.5;opacity:.9;}
.dshhw-graph-link--tag.dshhw-graph-link-focus{stroke-width:1;opacity:.45;}
.dshhw-graph-link--association.dshhw-graph-link-focus{stroke:var(--accent);}
@media (prefers-reduced-motion: no-preference){
  .dshhw-graph-halo{animation:dshhw-pulse 2.2s ease-in-out infinite alternate;}
  .dshhw-graph-link-active,.dshhw-graph-link--association{animation:dshhw-flow 1.6s linear infinite;stroke-dasharray:3 5;}
}
@keyframes dshhw-pulse{from{opacity:.25;stroke-width:1;}to{opacity:.85;stroke-width:3;}}
@keyframes dshhw-flow{to{stroke-dashoffset:-24;}}
.dshhw-graph-node{cursor:pointer;}
.dshhw-graph-node:hover .dshhw-graph-shape{filter:brightness(1.15);}
.dshhw-graph-shape{transition:fill .12s,stroke .12s,opacity .12s;}
.dshhw-graph-halo{pointer-events:none;}
.dshhw-graph-label{visibility:hidden;font-family:inherit;font-size:var(--fs-xs);fill:var(--text);paint-order:stroke;stroke:var(--dshhw-graph-surface);stroke-width:4px;stroke-linejoin:round;pointer-events:none;user-select:none;}
.dshhw-graph-label-hub{font-size:var(--fs-md);font-weight:650;fill:color-mix(in oklch,currentColor 65%,var(--text));}
.dshhw-graph-label-hub tspan{font-size:var(--fs-2xs);font-weight:500;fill:var(--text-2);}
.dshhw-graph-footer{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);flex-wrap:wrap;}
.dshhw-graph-legend{display:flex;flex-wrap:wrap;gap:var(--sp-1) var(--sp-4);align-items:center;font-size:var(--fs-xs);color:var(--text-2);}
.dshhw-graph-legend-item{display:inline-flex;align-items:center;gap:var(--sp-1);white-space:nowrap;}
.dshhw-graph-legend-item svg{width:12px;height:12px;flex:none;overflow:visible;}
.dshhw-graph-legend-item strong{color:var(--text);font-variant-numeric:tabular-nums;}
.dshhw-graph-legend-sep{width:1px;height:12px;background:var(--border-strong);}
.dshhw-graph-detail{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dshhw-graph-detail-head{display:flex;gap:var(--sp-2);align-items:flex-start;justify-content:space-between;}
.dshhw-graph-detail-head h4{margin:0;font-size:var(--fs-md);line-height:1.4;word-break:break-word;}
.dshhw-graph-detail-grid{display:grid;grid-template-columns:5em minmax(0,1fr);gap:var(--sp-1) var(--sp-2);font-size:var(--fs-xs);line-height:1.5;margin:0;}
.dshhw-graph-detail-grid>dt{color:var(--text-3);margin:0;}
.dshhw-graph-detail-grid>dd{margin:0;color:var(--text);word-break:break-word;white-space:pre-wrap;}
.dshhw-graph-tags>*{max-width:100%;}
.dshhw-tag-name{white-space:normal;overflow-wrap:anywhere;}
.dshhw-graph-tags{display:flex;flex-wrap:wrap;gap:var(--sp-1);}
.dshhw-graph-summary{display:flex;align-items:center;gap:var(--sp-2);font-size:var(--fs-xs);color:var(--text-2);font-variant-numeric:tabular-nums;flex-wrap:wrap;}
.dshhw-graph-summary button{margin-inline-start:auto;}
.dshhw-graph-reader{min-height:0;overflow:auto;overflow-wrap:anywhere;display:flex;flex-direction:column;gap:var(--sp-3);border-top:1px solid var(--border);padding-block-start:var(--sp-3);}
.dshhw-graph-reader>*{flex:none;}
.dshhw-graph-detail-head button{flex:none;}
.dshhw-graph-node:focus-visible{outline:2px solid var(--accent);}
@container horon-main (width >= 42rem){
  .dshhw-workspace-main>.dshhw-graph-page{height:100%;min-height:28rem;}
  .dshhw-graph,.dshhw-graph-body{flex:1;min-height:0;}
  .dshhw-graph-body{align-items:stretch;grid-template-rows:minmax(0,1fr);}
  .dshhw-graph-svg{height:100%;max-height:none;}
  .dshhw-graph-detail{overflow:auto;}
}
@container horon-main (width < 49rem){
  .dshhw-graph-filters{order:1;flex-basis:100%;}
}
@container horon-main (width < 42rem){
  .dshhw-graph-filters{grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;}
  .dshhw-graph-filters>.ds-field:first-child{grid-column:1/-1;}
  .dshhw-graph-label-hub{font-size:var(--fs-xs);}
  .dshhw-graph-body.has-detail{grid-template-columns:minmax(0,1fr);}
  .dshhw-graph-body.has-detail .dshhw-graph-detail{order:-1;max-height:52vh;}
}
${MAINTENANCE_CSS}
${SETTINGS_CSS}
${REVIEW_CSS}
.dshhw-dissection-page{max-width:none;gap:var(--sp-3);}
.dshhw-dissection{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dshhw-dissection-filters{display:grid;grid-template-columns:auto minmax(0,2fr) minmax(0,1fr) 7rem auto;gap:var(--sp-2);align-items:center;}
.dshhw-dissection-filters>.ds-field{min-width:0;}
@container horon-main (width < 42rem){
  .dshhw-dissection-filters{grid-template-columns:minmax(0,1fr) 6rem auto;}
  .dshhw-dissection-filters h3{grid-area:1/1/2/4;}
  .dshhw-dissection-filters>.ds-field:first-of-type{grid-column:1/-1;}
}
.dshhw-dissection-filters .ds-input,.dshhw-dissection-filters .ds-select{width:100%;box-sizing:border-box;}
.dshhw-suggestions{min-height:0;overflow:auto;}
.dshhw-search-results{gap:0;max-height:45vh;overflow:auto;flex:none;}
.dshhw-search-item{align-items:flex-start;padding-top:var(--sp-1);padding-bottom:var(--sp-1);}
.dshhw-neighbor-item{align-items:flex-start;padding-top:var(--sp-1);padding-bottom:var(--sp-1);}
.dshhw-link-when{display:-webkit-box;white-space:normal;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;margin-block:var(--sp-1);}
.dshhw-concept-head{display:flex;align-items:center;flex-wrap:wrap;gap:var(--sp-2);padding:0 0 var(--sp-2);border-bottom:1px solid var(--border);}
.dshhw-concept-title{margin:0;font-size:var(--fs-lg);line-height:1.4;font-weight:600;color:var(--text);word-break:break-word;}
.dshhw-concept-badges{display:flex;flex-wrap:wrap;gap:var(--sp-2);}
.dshhw-when-box{border-inline-start:3px solid var(--border-strong);padding-inline-start:var(--sp-3);font-size:var(--fs-sm);line-height:1.6;color:var(--text-2);overflow-wrap:anywhere;}
.dshhw-when-box strong{color:var(--text);margin-inline-end:var(--sp-2);}
.dshhw-concept-content{font-family:inherit;font-size:var(--fs-sm);line-height:1.75;color:var(--text);overflow-wrap:anywhere;}
.dshhw-concept-content>*{margin:0;white-space:pre-wrap;}
.dshhw-concept-content>ul{padding-inline-start:var(--sp-4);}
.dshhw-concept-content>h5{font-size:var(--fs-md);line-height:1.5;}
.dshhw-concept-content>pre{font-size:var(--fs-xs);background:var(--bg-elev);padding:var(--sp-2);border-radius:var(--r-sm);}
.dshhw-concept-content>*+*{margin-block-start:var(--sp-3);}
.dshhw-dissection-main .dshhw-concept-content{font-size:var(--fs-md);}
.dshhw-dissection-main .dshhw-aliases{overflow-wrap:anywhere;margin:0;}
@container horon-main (width >= 45rem){
  .dshhw-workspace-main>.dshhw-dissection-page{height:100%;min-height:24rem;}
  .dshhw-dissection,.dshhw-dissection-body{min-height:0;flex:1;}
  .dshhw-dissection-body>.dshhw-dissection-main,.dshhw-dissection-body>.dshhw-dissection-side{height:100%;overflow:auto;box-sizing:border-box;padding-inline-end:var(--sp-2);}
}
.dshhw-meta-grid{display:grid;grid-template-columns:max-content 1fr;gap:var(--sp-1) var(--sp-4);margin:0;font-size:var(--fs-sm);line-height:1.5;}
.dshhw-meta-grid dt{color:var(--text-3);}
.dshhw-meta-grid dd{color:var(--text-2);margin:0;overflow-wrap:anywhere;}
.dshhw-panel-section{display:flex;flex-direction:column;gap:var(--sp-2);}
.dshhw-panel-section h2{margin:0;font-size:var(--fs-sm);font-weight:600;color:var(--text-2);}
.dshhw-rule-item{display:flex;flex-direction:column;gap:var(--sp-1);border:1px solid var(--border);border-radius:var(--r-sm);padding:var(--sp-2) var(--sp-3);font-size:var(--fs-xs);line-height:1.5;color:var(--text);background:var(--bg-elev);}
.dshhw-rule-item code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:var(--fs-xs);color:var(--text-2);word-break:break-all;}
.dshhw-dissection-body{display:flex;gap:var(--sp-4);align-items:flex-start;min-width:0;}
.dshhw-dissection-main{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:var(--sp-3);}
.dshhw-dissection-side{flex:0 0 min(300px,38%);min-width:0;display:flex;flex-direction:column;gap:var(--sp-3);border-left:1px solid var(--border);padding-left:var(--sp-3);}
@container horon-main (width < 45rem){.dshhw-dissection-body{flex-direction:column;}.dshhw-dissection-side{box-sizing:border-box;flex:1 1 auto;width:100%;border-left:0;padding-left:0;border-top:1px solid var(--border);padding-top:var(--sp-3);}}
/* 本模块自身动效（图谱节点形状过渡）；共享控件的动效由 kit 的 reduced-motion 块负责。 */
@media (prefers-reduced-motion: reduce){.dshhw-graph-shape{transition:none;}}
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
