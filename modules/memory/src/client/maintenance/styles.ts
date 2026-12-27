export const MAINTENANCE_CSS = `
.dshhw-maint-nav{max-width:100%;flex-wrap:wrap;}
.dshhw-maint-flow{max-width:78ch;}
.dshhw-maint-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,36ch),1fr));gap:var(--sp-4);align-items:start;}
.dshhw-maint-grid>*{min-width:0;}
.dshhw-maint-node{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dshhw-maint-node .ds-input{width:100%;box-sizing:border-box;}
.dshhw-maint-confirm{display:flex;flex-direction:column;gap:var(--sp-2);border-top:1px solid var(--border);padding-top:var(--sp-3);}
.dshhw-maint-confirm h5{margin:0;font-size:var(--fs-sm);}
`
