export const REVIEW_CSS = `
.dshhw-page.dshhw-review-page{max-width:none;min-width:0;container:dshhw-review / inline-size;}
.dshhw-review-top{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3);flex-wrap:wrap;}
.dshhw-review-top>input{flex:1;min-width:0;max-width:26rem;margin-inline-end:auto;}
.dshhw-review-layout{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:var(--sp-4);}
.dshhw-review-queue,.dshhw-review-detail{display:flex;flex-direction:column;min-width:0;gap:var(--sp-3);}
.dshhw-review-heading,.dshhw-review-name{margin:0;font-size:var(--fs-md);line-height:1.4;overflow-wrap:anywhere;}
.dshhw-review-list,.dshhw-review-diffs{min-width:0;max-block-size:58vh;overflow:auto;}
.dshhw-review-badges{padding-block-end:var(--sp-1);}
.dshhw-review-back{align-self:flex-start;}
.dshhw-review-item,.dshhw-review-head{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dshhw-review-meta,.dshhw-review-badges,.dshhw-diff-head{display:flex;align-items:center;flex-wrap:wrap;gap:var(--sp-1) var(--sp-2);}
.dshhw-review-time{font-size:var(--fs-2xs);color:var(--text-3);font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}
.dshhw-review-diffs{display:grid;gap:var(--sp-3);}
.dshhw-diff{display:grid;gap:var(--sp-2);min-width:0;border-top:1px solid var(--border);padding-top:var(--sp-2);}
.dshhw-diff-head{justify-content:space-between;}
.dshhw-diff-field{margin:0;font-size:var(--fs-xs);font-weight:600;color:var(--text-2);overflow-wrap:anywhere;}
.dshhw-diff-values{display:grid;gap:var(--sp-2);}
.dshhw-diff-block{min-width:0;padding:var(--sp-3);background:var(--bg-elev);border-radius:var(--r-sm);border-block-start:2px solid var(--diff-color);}
.dshhw-diff-block[data-kind="del"]{--diff-color:var(--danger);}
.dshhw-diff-block[data-kind="ins"]{--diff-color:var(--ok);}
.dshhw-diff-label::before{content:"−";color:var(--diff-color);margin-inline-end:var(--sp-1);font-weight:600;}
.dshhw-diff-block[data-kind="ins"] .dshhw-diff-label::before{content:"+";}
.dshhw-diff-values[data-single="true"]{grid-template-columns:minmax(0,1fr);}
.dshhw-diff-values[data-single="true"] .dshhw-diff-block:has(.dshhw-muted){display:none;}
.dshhw-diff-label{font-size:var(--fs-2xs);color:var(--text-3);margin-bottom:var(--sp-1);}
.dshhw-diff-text{margin:0;font-family:inherit;font-size:var(--fs-sm);line-height:1.7;color:var(--text);white-space:pre-wrap;overflow-wrap:anywhere;}
.dshhw-diff-text del,.dshhw-diff-text ins{color:var(--text);text-decoration:none;}
.dshhw-diff-text del{background:color-mix(in srgb,var(--danger) 16%,transparent);}
.dshhw-diff-text ins{background:color-mix(in srgb,var(--ok) 16%,transparent);}
.dshhw-review-actions{display:flex;align-items:center;flex-wrap:wrap;gap:var(--sp-2);padding-top:var(--sp-2);justify-content:flex-end;}
.dshhw-review-audit .dshhw-pre{max-block-size:25vh;}
.dshhw-workspace-main>.dshhw-page.dshhw-review-page{height:100%;min-height:26rem;}
.dshhw-review-diffs{align-content:start;}
.dshhw-review-layout,.dshhw-review-list,.dshhw-review-diffs{flex:1;min-height:0;max-block-size:none;}
.dshhw-review-layout{grid-template-rows:minmax(0,1fr);align-items:stretch;}
.dshhw-review-queue,.dshhw-review-detail{min-height:0;}
.dshhw-review-detail .dshhw-review-item{display:flex;flex-direction:column;min-height:0;flex:1;}
.dshhw-review-actions{border-top:1px solid var(--border);}
.dshhw-locate-change{margin-inline-end:auto;}
@container dshhw-review (width < 44rem){
  .dshhw-review-layout[data-detail-open="false"] .dshhw-review-detail,
  .dshhw-review-layout[data-detail-open="true"] .dshhw-review-queue{display:none;}
}
@container dshhw-review (width >= 44rem){
  .dshhw-review-layout:has(.dshhw-review-detail){grid-template-columns:minmax(0,1fr) minmax(0,2fr);}
  .dshhw-review-layout .dshhw-review-detail .dshhw-review-back{display:none;}
}
@container dshhw-review (width >= 58rem){
  .dshhw-diff-values{grid-template-columns:repeat(2,minmax(0,1fr));}
}
`
