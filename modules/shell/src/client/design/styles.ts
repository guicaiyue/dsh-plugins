/**
 * 设计系统页（DSG5）自己的外壳样式。
 *
 * 只写页面布局与 `.dsg-*` 局部类：
 *   - 不覆盖任何 `.ds-*` 共享控件的外观（`no-shared-override`），控件外观由 kit + 角色变量决定；
 *   - 不重定义角色 / 阶梯变量（局部试色的候选 token 以**内联自定义属性**挂在预览容器上，
 *     不是 CSS 里的局部重定义；`--ui-*` 显示层变量只出现在沙箱 srcdoc 的注入样式里）；
 *   - 颜色只用角色变量或 `color-mix`，字号只用 `--fs-*`，圆角只用 `--r-*`，控件高度留给 kit。
 *
 * 根元素沿用 `.dsg-root[data-dsh-design-system]`（K13 页面基线），由 `DesignSystemPage.tsx`
 * 以 `<style data-dsh-design-system-page>` 注入并在卸载时移除。
 */
export const DESIGN_PAGE_CSS = `
.dsg-root{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;background:var(--bg);color:var(--text);font-size:var(--fs-sm);line-height:1.55;font-family:var(--font-sans);}
.dsg-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding:22px 26px 16px;border-bottom:1px solid var(--border);background:var(--bg-elev);flex:none;flex-wrap:wrap;}
.dsg-head-main{min-width:0;}
.dsg-title{margin:0;font-size:var(--fs-xl);font-weight:650;letter-spacing:-.025em;line-height:1.15;color:var(--text);}
.dsg-lede{margin:8px 0 0;max-width:720px;font-size:var(--fs-xs);line-height:1.6;color:var(--text-2);}
.dsg-head-status{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:var(--fs-2xs);color:var(--text-2);}
.dsg-status-item{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--r-pill);background:var(--bg);white-space:nowrap;}
.dsg-status-dot{width:6px;height:6px;border-radius:var(--r-pill);background:var(--dot-running);flex:none;}
.dsg-status-dot.is-off{background:var(--text-3);}
.dsg-status-dot.is-err{background:var(--danger);}
.dsg-tabbar{flex:none;padding:6px 20px 0;border-bottom:1px solid var(--border);background:var(--bg-elev);}
.dsg-views{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;}
.dsg-view{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:18px 24px 40px;scrollbar-width:thin;}
.dsg-view[hidden]{display:none;}
.dsg-view-body{max-width:1120px;margin:0 auto;display:flex;flex-direction:column;gap:16px;min-width:0;}
.dsg-panel{min-width:0;padding:16px 18px;border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);box-shadow:0 1px 2px color-mix(in srgb,var(--text) 4%,transparent);}
.dsg-panel-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px;}
.dsg-panel-title{margin:0;font-size:var(--fs-md);font-weight:650;letter-spacing:-.01em;color:var(--text);}
.dsg-panel-desc{margin:4px 0 0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);}
.dsg-panel-body{display:flex;flex-direction:column;gap:12px;min-width:0;}
.dsg-panel-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px;}
.dsg-note{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-3);}
.dsg-muted{color:var(--text-3);}
.dsg-strong{color:var(--text);font-weight:600;}
.dsg-mono{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-2);word-break:break-all;}
.dsg-stack{display:flex;flex-direction:column;gap:10px;min-width:0;}
.dsg-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;}
.dsg-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;min-width:0;}
.dsg-grid-3{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;min-width:0;}
.dsg-preview{min-width:0;display:flex;flex-direction:column;gap:12px;padding:14px;border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg);color:var(--text);}
.dsg-preview-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:var(--fs-xs);color:var(--text-2);}
.dsg-preview-canvas{display:flex;flex-direction:column;gap:12px;min-width:0;}
.dsg-sample-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;min-width:0;}
.dsg-sample{min-width:0;display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg-elev);}
.dsg-sample-title{margin:0;font-size:var(--fs-2xs);font-weight:600;color:var(--text-3);letter-spacing:.02em;}
.dsg-kv{display:grid;grid-template-columns:minmax(96px,max-content) minmax(0,1fr);gap:6px 14px;align-items:baseline;margin:0;font-size:var(--fs-xs);}
.dsg-kv-group{display:contents;}
.dsg-kv dt{color:var(--text-3);white-space:nowrap;}
.dsg-kv dd{margin:0;min-width:0;color:var(--text-2);line-height:1.55;overflow-wrap:anywhere;}
.dsg-demo-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;min-width:0;}
.dsg-demo{min-width:0;display:flex;flex-direction:column;gap:10px;padding:14px;border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);}
.dsg-demo-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.dsg-demo-title{margin:0;font-size:var(--fs-sm);font-weight:650;color:var(--text);}
.dsg-demo-desc{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);}
.dsg-demo-body{display:flex;flex-direction:column;gap:10px;min-width:0;}
.dsg-demo-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.dsg-demo-note{margin:0;font-size:var(--fs-2xs);line-height:1.5;color:var(--text-3);}
.dsg-catalog-meta{display:flex;flex-direction:column;gap:4px;}
.dsg-catalog-refs{display:flex;flex-direction:column;gap:4px;align-items:flex-start;}
.dsg-ref{display:inline-flex;align-items:center;gap:6px;padding:2px 7px;border:1px solid var(--border);border-radius:var(--r-xs);background:var(--bg);font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-2);word-break:break-all;}
.dsg-lib-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.55fr);gap:16px;align-items:start;min-width:0;}
.dsg-lib-list{min-width:0;display:flex;flex-direction:column;gap:10px;}
.dsg-lib-scroll{max-height:62vh;overflow-y:auto;border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg-elev);scrollbar-width:thin;}
.dsg-lib-detail{min-width:0;display:flex;flex-direction:column;gap:12px;}
.dsg-lib-detail-head{display:flex;flex-direction:column;gap:6px;min-width:0;}
.dsg-lib-name{margin:0;font-size:var(--fs-lg);font-weight:650;letter-spacing:-.015em;color:var(--text);overflow-wrap:anywhere;}
.dsg-lib-tags{display:flex;flex-wrap:wrap;align-items:center;gap:6px;}
.dsg-lib-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-lib-block{min-width:0;display:flex;flex-direction:column;gap:6px;}
.dsg-lib-block-title{margin:0;font-size:var(--fs-2xs);font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--text-3);}
.dsg-lib-text{margin:0;font-size:var(--fs-xs);line-height:1.6;color:var(--text-2);white-space:pre-wrap;overflow-wrap:anywhere;}
.dsg-lib-frame-wrap{min-width:0;display:flex;flex-direction:column;gap:6px;border:1px solid var(--border);border-radius:var(--r-sm);overflow:hidden;background:var(--bg);}
.dsg-lib-frame{display:block;width:100%;height:420px;border:0;background:var(--bg);}
.dsg-lib-source{margin:0;max-height:320px;overflow:auto;padding:10px 12px;border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);line-height:1.5;color:var(--text-2);white-space:pre-wrap;word-break:break-word;scrollbar-width:thin;}
.dsg-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);}
.dsg-banner-text{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);min-width:0;overflow-wrap:anywhere;}
.dsg-banner-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.dsg-form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px 14px;min-width:0;}
.dsg-form-grid .ds-field{min-width:0;}
.dsg-form-wide{grid-column:1/-1;min-width:0;}
.dsg-guide{margin:0;max-height:340px;overflow:auto;padding:10px 12px;border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);font-size:var(--fs-xs);line-height:1.6;color:var(--text-2);white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin;}
.dsg-empty-hint{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-3);}
.dsg-spec-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;min-width:0;}
.dsg-rule-list,.dsg-flow-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px;}
.dsg-rule-item,.dsg-flow-item{display:flex;flex-direction:column;gap:3px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);min-width:0;}
.dsg-rule-item>.ds-badge{align-self:flex-start;}
.dsg-flow-item{flex-direction:row;gap:10px;align-items:flex-start;}
.dsg-flow-step{flex:none;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:var(--r-pill);background:var(--accent);color:var(--on-accent);font-size:var(--fs-2xs);font-weight:650;}
.dsg-rule-id{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-rule-text{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);overflow-wrap:anywhere;}
.dsg-token-value{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text);word-break:break-all;}
.dsg-token-source{font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-swatch{flex:none;width:14px;height:14px;border-radius:var(--r-xs);border:1px solid var(--border);background:var(--dsg-swatch);}
.dsg-swatch-row{display:inline-flex;align-items:center;gap:6px;min-width:0;}
.dsg-readable-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}
@media (max-width:1024px){.dsg-lib-layout{grid-template-columns:minmax(0,1fr);}.dsg-lib-scroll{max-height:40vh;}}
@media (max-width:640px){.dsg-head{align-items:flex-start;padding:18px 16px 14px;gap:12px}.dsg-tabbar{padding:4px 10px 0}.dsg-view{padding:14px 12px 32px}.dsg-panel{padding:12px 12px}.dsg-preview{padding:10px}.dsg-demo-grid,.dsg-grid-2,.dsg-spec-grid{grid-template-columns:minmax(0,1fr)}.dsg-kv{grid-template-columns:minmax(0,1fr);gap:2px 0}.dsg-kv dt{margin-top:6px}.dsg-lib-frame{height:320px}}
`
