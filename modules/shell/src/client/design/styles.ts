import { COMPONENT_PAGE_CSS } from './component-styles.ts'

/**
 * 设计系统页（DSG5）自己的外壳样式。
 *
 * 只写页面布局与 `.dsg-*` 局部类：
 *   - 不覆盖任何 `.ds-*` 共享控件的外观（`no-shared-override`），控件外观由 kit + 角色变量决定；
 *   - 不重定义角色 / 阶梯变量（局部试色的候选 token 以**内联自定义属性**挂在预览容器上，
 *     不是 CSS 里的局部重定义；`--ui-*` 显示层变量只出现在沙箱 srcdoc 的注入样式里）；
 *   - 颜色只用角色变量或 `color-mix`，字号只用 `--fs-*`，圆角只用 `--r-*`，控件高度留给 kit；
 *   - 画廊缩略图与详情弹窗都按固定设计视口（480×360）渲染再等比 `transform: scale(...)`：
 *     缩略图写 `--dsg-shot-scale`、详情写 `--dsg-fit-scale`（由 `useFitScale` 的 ResizeObserver 算，
 *     可 > 1）；设计视口宽高由页面以 `--dsg-preview-w` / `--dsg-preview-h` 挂在 `.dsg-gallery-root`
 *     与 `.dsg-detail-split`（与 constants.ts 同源）。
 *
 * 根元素沿用 `.dsg-root[data-dsh-design-system]`（K13 页面基线），由 `DesignSystemPage.tsx`
 * 以 `<style data-dsh-design-system-page>` 注入并在卸载时移除。
 */
export const DESIGN_PAGE_CSS = `
.dsg-root{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;background:var(--bg);color:var(--text);font-size:var(--fs-sm);line-height:1.55;font-family:var(--font-sans);}
.dsg-tabbar{flex:none;display:flex;align-items:center;gap:var(--sp-3);padding:var(--sp-1) var(--sp-5) 0;border-bottom:1px solid var(--border);background:var(--bg-elev);}
.dsg-tabs-wrap{flex:1 1 auto;min-width:0;display:flex;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;}
.dsg-tabs-wrap>*{flex:none;}
.dsg-status{flex:none;display:flex;flex-wrap:nowrap;align-items:center;gap:var(--sp-1);font-size:var(--fs-2xs);color:var(--text-2);}
.dsg-status-item{display:inline-flex;align-items:center;gap:var(--sp-1);padding:var(--sp-1) var(--sp-2);border:1px solid var(--border);border-radius:var(--r-pill);background:var(--bg);white-space:nowrap;}
.dsg-status-dot{width:6px;height:6px;border-radius:var(--r-pill);background:var(--dot-running);flex:none;}
.dsg-status-dot.is-off{background:var(--text-3);}
.dsg-status-dot.is-err{background:var(--danger);}
.dsg-views{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;}
.dsg-view{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:var(--sp-4) var(--sp-5) var(--sp-6);scrollbar-width:thin;}
.dsg-view[data-dsg-panel="components"]{padding:0;display:flex;flex-direction:column;overflow:hidden;}
.dsg-view[hidden]{display:none;}
.dsg-view-body{max-width:1120px;margin:0 auto;display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dsg-panel{min-width:0;padding:var(--sp-4);border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);box-shadow:0 1px 2px color-mix(in srgb,var(--text) 4%,transparent);}
.dsg-panel-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-3);flex-wrap:wrap;margin-bottom:var(--sp-2);}
.dsg-panel-title{margin:0;font-size:var(--fs-md);font-weight:650;letter-spacing:-.01em;color:var(--text);}
.dsg-panel-desc{margin:var(--sp-1) 0 0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);}
.dsg-panel-body{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dsg-panel-foot{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);margin-top:var(--sp-3);}
.dsg-note{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-3);}
.dsg-muted{color:var(--text-3);}
.dsg-strong{color:var(--text);font-weight:600;}
.dsg-mono{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-2);word-break:break-all;}
.dsg-stack{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dsg-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);min-width:0;}
.dsg-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:var(--sp-3);min-width:0;}
.dsg-grid-3{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--sp-3);min-width:0;}
.dsg-preview{min-width:0;display:flex;flex-direction:column;gap:var(--sp-3);padding:var(--sp-3);border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg);color:var(--text);}
.dsg-preview-head{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);font-size:var(--fs-xs);color:var(--text-2);}
.dsg-preview-canvas{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dsg-sample-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:var(--sp-3);min-width:0;}
.dsg-sample{min-width:0;display:flex;flex-direction:column;gap:var(--sp-2);padding:var(--sp-2);border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg-elev);}
.dsg-sample-title{margin:0;font-size:var(--fs-2xs);font-weight:600;color:var(--text-3);letter-spacing:.02em;}
.dsg-kv{display:grid;grid-template-columns:minmax(96px,max-content) minmax(0,1fr);gap:var(--sp-1) var(--sp-3);align-items:baseline;margin:0;font-size:var(--fs-xs);}
.dsg-kv-group{display:contents;}
.dsg-kv dt{color:var(--text-3);white-space:nowrap;}
.dsg-kv dd{margin:0;min-width:0;color:var(--text-2);line-height:1.55;overflow-wrap:anywhere;}
.dsg-demo-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:var(--sp-3);min-width:0;}
.dsg-demo{min-width:0;display:flex;flex-direction:column;gap:var(--sp-2);padding:var(--sp-3);border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);}
.dsg-demo-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-2);flex-wrap:wrap;}
.dsg-demo-title{margin:0;font-size:var(--fs-sm);font-weight:650;color:var(--text);}
.dsg-demo-desc{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);}
.dsg-demo-body{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dsg-demo-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);}
.dsg-demo-note{margin:0;font-size:var(--fs-2xs);line-height:1.5;color:var(--text-3);}
.dsg-catalog-meta{display:flex;flex-direction:column;gap:var(--sp-1);}
.dsg-catalog-refs{display:flex;flex-direction:column;gap:var(--sp-1);align-items:flex-start;}
.dsg-ref{display:inline-flex;align-items:center;gap:var(--sp-1);padding:2px var(--sp-2);border:1px solid var(--border);border-radius:var(--r-xs);background:var(--bg);font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-2);word-break:break-all;}

/* 设计库：画廊 */
.dsg-gallery-root{max-width:1280px;}
.dsg-gallery{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dsg-toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--sp-2);min-width:0;}
.dsg-toolbar-search{flex:1 1 260px;min-width:0;}
.dsg-toolbar-actions{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);}
.dsg-toolbar-meta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);min-width:0;}
.dsg-tagbar{flex:1 1 auto;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:var(--sp-1);overflow-x:auto;overflow-y:hidden;padding-bottom:2px;scrollbar-width:thin;}
.dsg-tagbar>*{flex:none;}
.dsg-gallery-grid{align-items:start;}
.dsg-gallery-foot{display:flex;justify-content:center;padding-top:var(--sp-2);}
.dsg-gal-item{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;cursor:pointer;}
.dsg-gal-shot{position:relative;width:100%;aspect-ratio:4/3;overflow:hidden;border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);}
.dsg-gal-frame{position:absolute;top:0;left:0;display:block;width:var(--dsg-preview-w);height:var(--dsg-preview-h);border:0;background:var(--bg);transform:scale(var(--dsg-shot-scale,1));transform-origin:top left;pointer-events:none;}
.dsg-gal-source{margin:0;width:100%;height:100%;overflow:hidden;padding:var(--sp-2);font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-3xs);line-height:1.5;color:var(--text-3);white-space:pre-wrap;word-break:break-word;background:var(--bg);}
.dsg-gal-shot-note{margin:auto;padding:var(--sp-2);text-align:center;}
.dsg-gal-skel{width:100%;height:100%;}
.dsg-gal-body{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;}
.dsg-gal-name{min-width:0;overflow-wrap:anywhere;}
.dsg-gal-summary{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;}
.dsg-gal-tags{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1);min-width:0;}
.dsg-gal-status{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1);min-width:0;}

/* 设计库：详情弹窗（左演示 / 右信息） */
.dsg-detail-dialog{position:relative;height:calc(100dvh - 2 * var(--sp-4));max-height:calc(100dvh - 2 * var(--sp-4));}
.dsg-detail-close{position:absolute;top:var(--sp-2);right:var(--sp-2);z-index:2;}
.dsg-detail-body{overflow:hidden;min-height:0;}
.dsg-detail-body>.dsg-detail-split{flex:1 1 auto;min-height:0;}
.dsg-detail-split{display:flex;gap:var(--sp-4);min-width:0;min-height:0;}
.dsg-detail-left{flex:1 1 0;min-width:0;min-height:0;display:flex;flex-direction:column;}
.dsg-detail-right{flex:0 0 38%;min-width:0;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:var(--sp-3);padding-right:var(--sp-6);scrollbar-width:thin;}
.dsg-detail{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dsg-detail-head{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dsg-detail-name{margin:0;font-size:var(--fs-lg);font-weight:650;letter-spacing:-.015em;line-height:1.25;color:var(--text);overflow-wrap:anywhere;}
.dsg-detail-meta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1) var(--sp-2);font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-detail-tags{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1);min-width:0;}
.dsg-detail-block{min-width:0;display:flex;flex-direction:column;gap:var(--sp-1);}
.dsg-detail-block-title,.dsg-lib-block-title{margin:0;font-size:var(--fs-2xs);font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--text-3);}
.dsg-detail-stage{flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column;gap:var(--sp-2);padding:var(--sp-2);border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg);overflow:hidden;}
.dsg-detail-center{flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center;padding:var(--sp-4);text-align:center;}
.dsg-detail-fitbox{flex:1 1 auto;min-height:0;min-width:0;width:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;}
.dsg-detail-viewport{flex:none;width:var(--dsg-preview-w);height:var(--dsg-preview-h);transform:scale(var(--dsg-fit-scale,1));transform-origin:center center;}
.dsg-detail-frame{display:block;width:100%;height:100%;border:0;border-radius:var(--r-sm);background:var(--bg);}
.dsg-detail-code{margin:0;min-height:0;overflow:auto;padding:var(--sp-2) var(--sp-3);border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);line-height:1.5;color:var(--text-2);white-space:pre-wrap;word-break:break-word;scrollbar-width:thin;}
.dsg-detail-prompt{flex:1 1 auto;max-height:360px;}
.dsg-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--sp-2);padding:var(--sp-2) var(--sp-3);border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);}
.dsg-banner-text{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);min-width:0;overflow-wrap:anywhere;}
.dsg-banner-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);}
.dsg-form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:var(--sp-2) var(--sp-3);min-width:0;}
.dsg-form-grid .ds-field{min-width:0;}
.dsg-form-wide{grid-column:1/-1;min-width:0;}
.dsg-guide{margin:0;max-height:340px;overflow:auto;padding:var(--sp-2) var(--sp-3);border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);font-size:var(--fs-xs);line-height:1.6;color:var(--text-2);white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin;}
.dsg-empty-hint{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-3);}
.dsg-spec-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:var(--sp-3);min-width:0;}
.dsg-rule-list,.dsg-flow-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:var(--sp-2);}
.dsg-rule-item,.dsg-flow-item{display:flex;flex-direction:column;gap:var(--sp-1);padding:var(--sp-2) var(--sp-3);border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);min-width:0;}
.dsg-rule-item>.ds-badge{align-self:flex-start;}
.dsg-flow-item{flex-direction:row;gap:var(--sp-3);align-items:flex-start;}
.dsg-flow-step{flex:none;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:var(--r-pill);background:var(--accent);color:var(--on-accent);font-size:var(--fs-2xs);font-weight:650;}
.dsg-rule-id{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-rule-text{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);overflow-wrap:anywhere;}
.dsg-token-value{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text);word-break:break-all;}
.dsg-token-source{font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-swatch{flex:none;width:14px;height:14px;border-radius:var(--r-xs);border:1px solid var(--border);background:var(--dsg-swatch);}
.dsg-swatch-row{display:inline-flex;align-items:center;gap:var(--sp-1);min-width:0;}
.dsg-readable-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}
@media (max-width:1024px){.dsg-detail-right{flex:0 0 42%;}}
@media (max-width:900px){.dsg-detail-split{flex-direction:column;}.dsg-detail-left{flex:none;padding-top:var(--sp-6);}.dsg-detail-stage{flex:none;aspect-ratio:4/3;}.dsg-detail-right{flex:1 1 auto;padding-right:var(--sp-1);}}
@media (max-width:640px){.dsg-tabbar{flex-wrap:wrap;align-items:flex-start;gap:var(--sp-1);padding:var(--sp-1) var(--sp-2) 0}.dsg-tabs-wrap{flex:1 1 100%}.dsg-status{flex:1 1 100%;overflow-x:auto;padding-bottom:var(--sp-1)}.dsg-view{padding:var(--sp-3) var(--sp-2) var(--sp-5)}.dsg-view[data-dsg-panel="components"]{padding:0}.dsg-panel{padding:var(--sp-3)}.dsg-preview{padding:var(--sp-2)}.dsg-demo-grid,.dsg-grid-2,.dsg-spec-grid{grid-template-columns:minmax(0,1fr)}.dsg-kv{grid-template-columns:minmax(0,1fr);gap:2px 0}.dsg-kv dt{margin-top:var(--sp-1)}.dsg-detail-dialog{height:calc(100dvh - 2 * var(--sp-2));max-height:calc(100dvh - 2 * var(--sp-2))}}
${COMPONENT_PAGE_CSS}
`
