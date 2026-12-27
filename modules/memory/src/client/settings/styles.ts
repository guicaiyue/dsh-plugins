export const SETTINGS_CSS = `
[data-harness-page="memory:horon-settings"]{container-type:inline-size;min-width:0;overflow-wrap:anywhere;}
.dshhw-settings-header{position:sticky;inset-block-start:0;z-index:1;display:flex;flex-direction:column;gap:var(--sp-2);padding-block:var(--sp-2);border-bottom:1px solid var(--border);background:var(--bg);}
.dshhw-settings-toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--sp-2);}
.dshhw-settings-runtime{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);}
.dshhw-settings-runtime>:first-child{flex:1;min-width:0;}
.dshhw-settings-runtime>:last-child{margin-inline-start:auto;}
.dshhw-settings-models,.dshhw-settings-service{display:flex;flex-direction:column;gap:var(--sp-2);}
.dshhw-settings-models{padding-block-start:var(--sp-2);}
.dshhw-settings-heading{margin:0;}
.dshhw-settings-disclosure{box-sizing:border-box;}
.dshhw-settings-disclosure-title{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:var(--sp-3);padding-block:var(--sp-1);text-align:start;}
.dshhw-settings-row{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:var(--sp-1) var(--sp-4);align-items:start;}
.dshhw-settings-row>.ds-settings-row__control{min-width:0;}
.dshhw-settings-control{width:100%;min-width:0;box-sizing:border-box;}
.dshhw-settings-control,.dshhw-settings-disclosure button{scroll-margin-block-start:calc(var(--ctl-md) + var(--sp-5));}
@container (max-width:33rem){
  .dshhw-settings-row{grid-template-columns:minmax(0,1fr);}
  .dshhw-settings-disclosure-title{flex-direction:column;gap:0;}
}
`
