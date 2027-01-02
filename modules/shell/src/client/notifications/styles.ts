export const notificationCss = `
.hn-dock{position:relative;display:inline-flex;align-items:center}
.hn-counter{position:absolute;inset-block-start:0;inset-inline-end:0;transform:translate(30%,-30%);min-width:1.5em;padding-inline:var(--sp-1);border-radius:var(--r-pill);font-size:var(--fs-2xs);line-height:1.5;text-align:center;background:var(--danger);color:var(--bg);pointer-events:none}
.hn-tray{position:fixed;inset:0 0 auto auto;width:min(20rem,92vw);max-width:none;max-height:100dvh;margin:0;padding:0;color:var(--text);background:var(--bg-elev);border:0;border-radius:0 0 0 var(--r-lg);box-shadow:0 1rem 3rem color-mix(in srgb,var(--text) 15%,transparent);overflow:hidden;font-size:var(--fs-sm)}
.hn-tray:popover-open{display:flex;flex-direction:column}
.hn-tray header,.hn-tray footer,.hn-message,.hn-toast{display:flex;align-items:center;gap:var(--sp-2);padding:var(--sp-2) var(--sp-3);text-align:left}
.hn-tray header strong,.hn-message time,.hn-toast time{margin-inline-start:auto}
.hn-tray header strong{margin:0 auto 0 0}
.hn-tray footer{justify-content:space-between}
.hn-tray footer,.hn-message time,.hn-toast small,.hn-toast time{color:var(--text-2);font-size:var(--fs-xs);font-weight:400}
.hn-messages{overflow:auto;overscroll-behavior:contain;border-block:1px solid var(--border)}
.hn-messages p{text-align:center;padding:var(--sp-4);color:var(--text-2)}
.hn-message,.hn-toast{width:100%;font:inherit;color:var(--text);border:none;background:var(--bg-elev);cursor:pointer;box-sizing:border-box}
.hn-line{display:flex;align-items:center;padding-inline-end:var(--sp-2)}
.hn-messages .hn-line+.hn-line{border-top:1px solid var(--border)}
.hn-body{display:flex;align-items:center;gap:inherit;padding:0;border:0;background:none;color:inherit;text-align:left;font:inherit;cursor:pointer}
.hn-body,.hn-message{flex:1;min-width:0;overflow-wrap:anywhere}
.hn-line time,.hn-line i,.hn-line .hn-stamp,.hn-line .ds-btn{flex:none}
.hn-message:hover,.hn-toast:hover{background:var(--bg-hover)}
.hn-message[aria-disabled=true]{color:var(--text-2);cursor:default}
.hn-message i{width:var(--sp-2);aspect-ratio:1;border-radius:50%;background:var(--ok)}
.hn-message[aria-disabled=true] i{opacity:0;transform:scale(0)}
.hn-stamp{display:inline-grid;place-items:center;color:var(--ok);background:color-mix(in srgb,currentColor 11%,transparent);width:var(--ctl-xs);aspect-ratio:1;border-radius:var(--r-sm)}
.hn-message[aria-disabled=true] .hn-stamp{color:var(--text-3)}
.hn-toasts{position:fixed;right:var(--sp-4);bottom:max(var(--sp-4),env(safe-area-inset-bottom));width:min(21rem,calc(100vw - 2 * var(--sp-4)));display:flex;flex-direction:column-reverse;gap:var(--sp-2);pointer-events:none;max-height:80dvh;overflow:auto;overscroll-behavior:contain;font-size:var(--fs-sm);z-index:10}
.hn-toast{flex:none;position:relative;pointer-events:auto;overflow:hidden;gap:var(--sp-3);padding:var(--sp-3) var(--sp-4);border:1px solid var(--border);border-radius:var(--r-md);box-shadow:0 var(--sp-1) var(--sp-4) color-mix(in srgb,var(--text) 9%,transparent)}
.hn-toast .hn-stamp{width:var(--ctl-md)}
.hn-body::after{content:'';position:absolute;inset:0}
.hn-toast .ds-btn{position:relative}
.hn-toast small{display:block;margin-top:var(--sp-1)}
.hn-toast time{align-self:flex-start}
.hn-toast i{pointer-events:none;position:absolute;inset:auto 0 0;height:var(--sp-1);background:var(--ok);transform-origin:left;animation:hn-expire linear forwards}
@keyframes hn-expire{to{transform:scaleX(0)}}
@keyframes hn-slide{from{transform:translateX(100%)}}
@keyframes hn-pop{50%{scale:1.18}}
@media(prefers-reduced-motion:no-preference){.hn-tray[open]{animation:hn-slide .32s cubic-bezier(.2,.9,.25,1)}.hn-counter{animation:hn-pop .26s}.hn-message i{transition:opacity .22s,transform .22s}}
`
