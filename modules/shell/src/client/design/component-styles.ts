/**
 * 「组件与规范」视图的局部布局样式（并入 `DESIGN_PAGE_CSS` 一起注入）。
 *
 * 约定：
 * - 只写 `.dsg-cv-*` / `.dsg-cb-*` 自有类的布局、留白、分隔与层级，选择器 subject 不选 `.ds-*`，
 *   也不覆盖共享控件外观（按钮、输入、分段、徽标、分页的外观由 kit + 角色变量决定）；
 * - 颜色只用角色变量或 `color-mix`，字号 `--fs-*`，圆角 `--r-*`，间距 `--sp-*`，控件高度 `--ctl-*`；
 * - 不写死宽度（用 flex / grid / `minmax()` / 百分比），窄屏不横向溢出。
 *
 * 两级结构：
 *   桌面 —— `.dsg-cv` 左导航(148) + 内容；「组件浏览」是 顶行(跳到示例) + 目录列(可滚) + 详情列(可滚)；
 *   ≤860 —— 导航折成顶部横条，目录搬进共享 Drawer（详情列独占主区），整页纵向滚动。
 *
 * 窄屏的约束链（二修根因）：`.dsg-cv-body` 必须是 **column**，三个常驻 section 明确
 * `width:100%;min-width:0`，详情链 `width:100%;max-width:none` —— 否则 row flex 里的
 * `flex:none` 子项会按内容 intrinsic 宽撑到 1000px+，只能被外层裁掉。
 */
export const COMPONENT_PAGE_CSS = `
.dsg-cv,.dsg-cv *{box-sizing:border-box;}
.dsg-cv{flex:1;min-width:0;min-height:0;display:flex;overflow:hidden;background:var(--bg);color:var(--text);}
.dsg-cv-nav{flex:0 0 148px;display:flex;flex-direction:column;gap:var(--sp-2);padding:var(--sp-4) var(--sp-2) var(--sp-3);border-right:1px solid var(--border);background:var(--bg-elev);overflow-y:auto;}
.dsg-cv-nav-list{display:flex;flex-direction:column;gap:var(--sp-1);}
.dsg-cv .dsg-cv-nav-item{width:100%;justify-content:flex-start;}
.dsg-cv-body{flex:1;min-width:0;min-height:0;display:flex;overflow:hidden;}
.dsg-cv-body>[data-components-section]{min-width:0;}
.dsg-cv-main{flex:1;min-width:0;min-height:0;overflow-y:auto;padding:var(--sp-4) var(--sp-5) var(--sp-6);scrollbar-width:thin;}
.dsg-cv-main[hidden],.dsg-cb-browse[hidden]{display:none;}

/* 组件浏览：顶行 + 目录列 + 详情列 */
.dsg-cb-browse{position:relative;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;}
.dsg-cb-skip{position:absolute;top:var(--sp-2);left:var(--sp-3);z-index:3;display:inline-flex;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;}
.dsg-cb-skip:focus-within{width:auto;height:auto;overflow:visible;clip-path:none;padding:var(--sp-1);border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);box-shadow:0 2px 8px color-mix(in srgb,var(--text) 14%,transparent);}
.dsg-cb-topline{flex:none;display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);padding:var(--sp-2) var(--sp-3) 0;}
.dsg-cb-columns{flex:1;min-width:0;min-height:0;display:flex;overflow:hidden;}
.dsg-cb-catalog{flex:0 1 280px;min-width:180px;max-width:300px;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--border);background:var(--bg-elev);}
.dsg-cb-cat-controls{flex:none;display:flex;flex-direction:column;gap:var(--sp-2);padding:var(--sp-3) var(--sp-3) var(--sp-2);border-bottom:1px solid var(--border);}
.dsg-cb-cat-title-row{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-2);}
.dsg-cb-cat-heading{margin:0;font-size:var(--fs-xs);font-weight:650;color:var(--text);}
.dsg-cb-cat-count{font-size:var(--fs-2xs);color:var(--text-3);white-space:nowrap;}
.dsg-cb-cat-search{display:flex;min-width:0;}
.dsg-cb-search-input{width:100%;}
.dsg-cb-cat-filters{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-2);min-width:0;}
.dsg-cb-cat-list{flex:1;min-height:0;overflow-y:auto;padding:var(--sp-2);display:flex;flex-direction:column;gap:var(--sp-1);scrollbar-width:thin;}
.dsg-cb-catalog .dsg-cb-cat-item{width:100%;height:auto;min-height:var(--ctl-lg);line-height:1.4;justify-content:space-between;align-items:center;gap:var(--sp-2);padding:var(--sp-1) var(--sp-2);text-align:left;white-space:normal;}
.dsg-cb-item-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:0;}
.dsg-cb-item-zh{font-size:var(--fs-xs);font-weight:600;color:inherit;line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.dsg-cb-item-en{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-3);line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.dsg-cb-dot{flex:none;width:6px;height:6px;border-radius:var(--r-pill);background:var(--warn);}
.dsg-cb-cat-foot{flex:none;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:var(--sp-1);padding:var(--sp-2);border-top:1px solid var(--border);}
.dsg-cb-cat-empty{margin:auto;padding:var(--sp-4) var(--sp-2);display:flex;flex-direction:column;align-items:center;gap:var(--sp-2);text-align:center;}
.dsg-cb-pager-compact{display:inline-flex;align-items:center;gap:var(--sp-1);}
.dsg-cb-pager-text{font-size:var(--fs-2xs);color:var(--text-2);white-space:nowrap;}

/* Drawer 里的目录：占满抽屉正文，列表自己滚、分页常驻底部 */
.dsg-cb-catalog[data-in-drawer]{flex:1 1 auto;width:100%;max-width:none;min-width:0;min-height:0;border-right:0;background:transparent;}
.dsg-cb-catalog[data-in-drawer] .dsg-cb-cat-controls{padding:var(--sp-1) 0 var(--sp-2);}
.dsg-cb-catalog[data-in-drawer] .dsg-cb-cat-list{padding:var(--sp-2) 0;}

/* 详情列 */
.dsg-cb-detail-scroll{flex:1;min-width:0;min-height:0;overflow-y:auto;scrollbar-width:thin;}
.dsg-cb-detail-inner{width:100%;max-width:1080px;margin:0 auto;padding:var(--sp-4) var(--sp-5) var(--sp-6);display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dsg-cb-detail-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:var(--sp-2);min-width:0;}
.dsg-cb-crumb{font-size:var(--fs-2xs);color:var(--text-3);min-width:0;}
.dsg-cb-stepper{display:flex;align-items:center;gap:var(--sp-1);}
.dsg-cb-head{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;}
.dsg-cb-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);min-width:0;}
.dsg-cb-title{margin:0;font-size:var(--fs-lg);font-weight:650;line-height:1.3;color:var(--text);letter-spacing:-.01em;}
.dsg-cb-export{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-sm);color:var(--text-2);overflow-wrap:anywhere;}
.dsg-cb-badges{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1);min-width:0;}
.dsg-cb-desc{margin:0;font-size:var(--fs-xs);line-height:1.6;color:var(--text-2);max-width:76ch;overflow-wrap:anywhere;}

/* 试用设置：全局设计 / 尺寸 / 状态 */
.dsg-cb-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-4);padding:var(--sp-2) var(--sp-3);border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);min-width:0;}
.dsg-cb-tool-group{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);min-width:0;max-width:100%;}
.dsg-cb-tool-label{font-size:var(--fs-2xs);color:var(--text-3);white-space:nowrap;}
.dsg-cb-switch-msg{font-size:var(--fs-2xs);color:var(--text-2);min-width:0;overflow-wrap:anywhere;}

/* 真实示例画布 */
.dsg-cb-stage{min-width:0;display:flex;flex-direction:column;border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);}
.dsg-cb-stage:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}
.dsg-cb-stage-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--sp-2);padding:var(--sp-2) var(--sp-3);border-bottom:1px solid var(--border);border-radius:var(--r-md) var(--r-md) 0 0;background:var(--bg-elev);font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-cb-canvas{min-height:calc(var(--ctl-xl) * 5);display:flex;align-items:center;justify-content:center;padding:var(--sp-5) var(--sp-4);border-radius:0 0 var(--r-md) var(--r-md);background:var(--bg);color:var(--text);}
.dsg-cb-demo{width:100%;min-width:0;display:flex;flex-direction:column;gap:var(--sp-3);}
.dsg-cb-demo-center{width:100%;min-width:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:var(--sp-3);}
.dsg-cb-demo-row{width:100%;min-width:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:var(--sp-2);}
.dsg-cb-demo-stack{width:100%;min-width:0;max-width:560px;margin:0 auto;display:flex;flex-direction:column;gap:var(--sp-3);}
.dsg-cb-demo-form{width:100%;min-width:0;max-width:480px;margin:0 auto;display:flex;flex-direction:column;gap:var(--sp-3);}
.dsg-cb-caption{margin:0;padding:0 var(--sp-3) var(--sp-2);font-size:var(--fs-2xs);line-height:1.5;color:var(--text-3);overflow-wrap:anywhere;}
.dsg-cb-planned{width:100%;min-width:0;max-width:520px;margin:0 auto;display:flex;flex-direction:column;align-items:flex-start;gap:var(--sp-2);padding:var(--sp-4);border:1px dashed var(--border-strong);border-radius:var(--r-md);background:var(--bg-elev);}

/* 契约规格（紧贴示例） */
.dsg-cb-spec{min-width:0;display:flex;flex-direction:column;gap:var(--sp-2);padding-top:var(--sp-3);border-top:1px solid var(--border);}
.dsg-cb-spec-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:var(--sp-2);}
.dsg-cb-spec-title{margin:0;font-size:var(--fs-sm);font-weight:650;color:var(--text);letter-spacing:-.01em;}
.dsg-cb-specgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:0 var(--sp-4);min-width:0;}
.dsg-cb-kvcell{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;padding:var(--sp-2) 0;border-top:1px solid var(--border);}
.dsg-cb-kvcell-wide{grid-column:1/-1;}
.dsg-cb-key{font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-cb-val{font-size:var(--fs-xs);line-height:1.55;color:var(--text);overflow-wrap:anywhere;}
.dsg-cb-chiplist{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1);min-width:0;}
.dsg-cb-refs{display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--sp-1);min-width:0;}

/* 业务引用弹窗（全量列表） */
.dsg-refs-list{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-1);max-height:60vh;overflow-y:auto;scrollbar-width:thin;}
.dsg-refs-item{display:flex;min-width:0;}

@media (max-width: 1100px){
  .dsg-cb-catalog{flex:0 1 224px;max-width:240px;}
  .dsg-cb-detail-inner{padding:var(--sp-3) var(--sp-4) var(--sp-5);}
}
@media (max-width: 860px){
  .dsg-cv{flex-direction:column;overflow-y:auto;overflow-x:hidden;}
  .dsg-cv-nav{flex:none;flex-direction:row;align-items:center;gap:var(--sp-2);padding:var(--sp-2) var(--sp-3);border-right:0;border-bottom:1px solid var(--border);overflow-x:auto;overflow-y:hidden;}
  .dsg-cv-nav-list{flex-direction:row;gap:var(--sp-1);}
  .dsg-cv .dsg-cv-nav-item{width:auto;flex:none;}
  .dsg-cv-body{flex:none;flex-direction:column;align-items:stretch;overflow:visible;}
  .dsg-cv-body>[data-components-section]{flex:none;width:100%;min-width:0;}
  .dsg-cb-browse{flex:none;overflow:visible;}
  .dsg-cb-columns{flex:none;flex-direction:column;overflow:visible;}
  .dsg-cb-topline{padding:var(--sp-2) var(--sp-3) 0;}
  .dsg-cb-detail-scroll{flex:none;width:100%;overflow:visible;}
  .dsg-cb-detail-inner{max-width:none;padding:var(--sp-3);}
  .dsg-cv-main{flex:none;width:100%;overflow:visible;padding:var(--sp-3);}
  .dsg-cb-canvas{padding:var(--sp-4) var(--sp-3);}
  .dsg-cb-toolbar{padding:var(--sp-2);}
  .dsg-cb-specgrid{grid-template-columns:minmax(0,1fr);}
}
`
