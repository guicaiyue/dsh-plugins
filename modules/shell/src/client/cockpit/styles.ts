/**
 * 驾驶舱样式（搬自旧包 `packages/dsh-cockpit/client.js` 的 `CSS`）。
 *
 * 只做两处调整，都不改变视觉：
 *   - 字号 / 圆角改走设计系统的阶梯 token（`--fs-*` / `--r-*`，带原 px 兜底），
 *     因为 `tools/design` 的设计门禁对模块的 `src/client/` 也生效（`fs-on-scale` /
 *     `radius-on-scale`）；原值 13px / 14px / 12px 正好对应 sm / md / xs；
 *   - `font:13px/1.5 …` 简写拆成 `font-size` / `line-height` / `font-family`，
 *     简写里带 var() 会让兜底失效，而且简写更容易被门禁误判。
 *
 * 颜色全部走宿主的 `--dsw-alias-*` token（旧包如此），不写颜色字面量。
 */
export const COCKPIT_CSS = `
.dwc-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:var(--fs-sm,13px);line-height:1.5;font-family:var(--dsw-font-family,inherit);}
.dwc-header{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;padding:24px 28px 20px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-surface);flex:none;}
.dwc-heading{min-width:0;}
.dwc-eyebrow{margin:0 0 5px;font-size:var(--fs-2xs,11px);font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary);}
.dwc-title{margin:0;font-size:var(--fs-xl,20px);font-weight:650;letter-spacing:-.025em;line-height:1.15;}
.dwc-sub{max-width:620px;margin-top:7px;font-size:var(--fs-xs,12px);color:var(--dsw-alias-label-secondary);}
.dwc-count{flex:none;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--r-pill,999px);padding:4px 9px;font-size:var(--fs-2xs,11px);font-weight:600;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-base);}
.dwc-tabs{display:flex;gap:2px;padding:8px 20px 0;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-surface);flex:none;overflow-x:auto;scrollbar-width:none;}
.dwc-tabs::-webkit-scrollbar{height:0;}
.dwc-tab{appearance:none;border:none;border-bottom:2px solid transparent;background:none;color:var(--dsw-alias-label-secondary);padding:8px 13px 9px;cursor:pointer;font:inherit;font-size:var(--fs-xs,12px);white-space:nowrap;border-radius:var(--r-sm,6px) var(--r-sm,6px) 0 0;transition:background-color 120ms ease,color 120ms ease;}
.dwc-tab:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dwc-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-alias-state-business-primary);outline-offset:-2px;}
.dwc-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600;}
.dwc-content{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);}
.dwc-content>*{flex:1;min-height:0;}
.dwc-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;flex:1;padding:40px 24px;text-align:center;color:var(--dsw-alias-label-secondary);}
.dwc-empty-title{font-size:var(--fs-md,14px);font-weight:600;color:var(--dsw-alias-label-primary);}
.dwc-empty-hint{max-width:420px;font-size:var(--fs-xs,12px);line-height:1.6;color:var(--dsw-alias-label-tertiary);}
.dwc-missing{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:24px;font-size:var(--fs-xs,12px);color:var(--dsw-alias-label-tertiary);}
@media (max-width:640px){.dwc-header{align-items:flex-start;padding:18px 18px 16px;gap:12px}.dwc-sub{max-width:none}.dwc-tabs{padding-left:12px;padding-right:12px}.dwc-count{margin-top:2px}}
`
