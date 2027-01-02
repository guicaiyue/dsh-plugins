export const centerCss = `
.hn-center{height:100%;overflow:auto;container-type:inline-size;color:var(--text);background:var(--bg);font-size:var(--fs-md);font-variant-numeric:tabular-nums}
.hn-workspace{max-width:68rem;margin:auto;padding:var(--sp-6) var(--sp-5);box-sizing:border-box}
.hn-workspace h2{margin:0;font-size:var(--fs-xl)}
.hn-workspace small,.hn-rule p,.hn-day{font-size:var(--fs-xs);color:var(--text-2);line-height:1.6}
.hn-stack{display:grid;gap:var(--sp-4);align-content:start;min-width:0;grid-template-columns:minmax(0,1fr)}
.hn-between,.hn-rule,.hn-label,.hn-sample{display:flex;align-items:center;gap:var(--sp-2)}
.hn-between,.hn-rule{justify-content:space-between;flex-wrap:wrap}
.hn-label{display:inline-flex}
.hn-columns{display:grid;grid-template-columns:minmax(0,2.1fr) minmax(17rem,1fr);gap:var(--sp-5);align-items:start}
.hn-columns>*{min-width:0}
.hn-day{border-block:1px solid var(--border);background:var(--bg-hover);padding:var(--sp-2) var(--sp-3);margin-block:var(--sp-3)}
.hn-new{color:var(--ok)}
.hn-rule{border-top:1px solid var(--border);padding-block:var(--sp-4)}
.hn-rule p{margin:var(--sp-1) 0 0}
.hn-preview{display:grid;place-items:center;background:var(--bg-hover);padding:var(--sp-4);min-height:7rem}
.hn-sample{background:var(--bg-elev);border:1px solid var(--border);border-radius:var(--r-sm);padding:var(--sp-3);box-sizing:border-box;width:100%;position:relative;overflow:hidden}
.hn-sample small{display:block}
.hn-sample:after{content:'';position:absolute;inset:auto 35% 0 0;height:var(--sp-1);background:var(--ok)}
.hn-metrics{display:grid;grid-template-columns:repeat(3,1fr);padding:var(--sp-2)}
.hn-metrics>div+div{padding-inline-start:var(--sp-5);border-inline-start:1px solid var(--border)}
.hn-metrics strong,.hn-ring strong{display:block;font-size:var(--fs-xl);margin-top:var(--sp-1)}
.hn-bars{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:var(--sp-1);padding-top:var(--sp-5)}
.hn-col{text-align:center;white-space:nowrap}
.hn-well{height:10rem;display:flex;align-items:end;justify-content:center;background:linear-gradient(to top,var(--border) 1px,transparent 1px) 0 0 / 100% 25%}
.hn-mini .hn-well{height:4rem;background:none}
.hn-ink{width:50%;max-width:2.5rem;position:relative;background:var(--ok);border-radius:var(--r-xs) var(--r-xs) 0 0}
.hn-ink b{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);font-size:var(--fs-xs)}
.hn-ink i{display:block;position:absolute;inset:auto 0 0}
.hn-key{display:inline-block;width:var(--sp-2);height:var(--sp-2);background:var(--ok);border-radius:50%}
.hn-ink i,.hn-pale{background:color-mix(in srgb,var(--ok) 32%,var(--bg-elev))}
.hn-ring{position:relative;width:min(9rem,70%);margin:var(--sp-5) auto}
.hn-ring svg{display:block;width:100%}
.hn-ring div{position:absolute;inset:0;display:grid;place-content:center;text-align:center}
@container(max-width:46rem){.hn-columns{grid-template-columns:minmax(0,1fr)}.hn-workspace{padding:var(--sp-4)}}
@container(max-width:34rem){.hn-bars[data-period='14'] .hn-col:nth-child(even):not(:last-child) small,.hn-bars[data-period='14'] .hn-col:nth-last-child(2) small{visibility:hidden}.hn-col small{font-size:var(--fs-2xs)}.hn-metrics>div+div{padding-inline-start:var(--sp-2)}.hn-label svg{display:none}}
`
