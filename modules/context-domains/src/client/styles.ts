/**
 * 页面样式（搬自旧包 `packages/dsh-context-domains/client.js` 的 `CSS` 常量，逐字未改）。
 *
 * 为什么另起一个文件：样式是一整块模板字符串，放在入口里会把 TS/JSX 的阅读面搅浑；
 * 这里只导出 CSS 文本与装配函数（注入 / 卸载），页面组件不 import 它 —— 页面块只拿类名。
 *
 * 约定（旧包 AGENTS.md 硬约束 3）：
 *   1. 页面根（`.cdx-page` / `.cdx-scrim` / `.cdx-dock` / `.cdx-dock-pop` / `.cdx-hero-preset`）
 *      都带 `.dsh-ds` 作用域，颜色走 `--dsw-alias-*` 或角色变量，不写死色值；
 *   2. 字号 / 圆角 / 间距 / 控件高用 `--fs-*` / `--r-*` / `--sp-*` / `--ctl-*`；
 *   3. 按钮 / 输入 / 下拉 / 开关 / 复选 / 卡片 / 列表 / 标签用 `.ds-*` kit，本文件只写
 *      `cdx-` 前缀的布局修饰，不另造组件类；
 *   4. 注入是幂等的（同 `data-plugin-css` 已在就不重复插），卸载时整块摘掉。
 *
 * 与旧包 CSS 只有一处不同：`.cdx-page` 那条 `container-type:inline-size` 删了。整份样式里
 * 从来没有 `@container` 规则，它只剩下「布局包含」的副作用 —— 会把阅读弹层的 `position:fixed`
 * 遮罩框进页面盒子；新实现不再 portal 到 `document.body`（见 `kit/SkillReaderModal.tsx`），
 * 所以删掉它，遮罩跟旧包一样贴视口。
 */

export const CONTEXT_DOMAINS_CSS = `
.cdx-page{display:flex;flex-direction:column;gap:var(--sp-3, 12px);min-height:0;height:100%;padding:var(--sp-1, 4px);box-sizing:border-box;
  color:var(--dsw-alias-label-primary)}
.cdx-page *{box-sizing:border-box}
.cdx-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--sp-3, 12px);flex-wrap:wrap}
.cdx-head-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.cdx-title{margin:0;font-size:var(--fs-lg, 16px);font-weight:600;line-height:1.3}
.cdx-sub{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
/* 压缩阈值计数器 */
.cdx-counter{display:flex;align-items:center;gap:2px;padding:2px;border-radius:var(--r-md, 10px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.cdx-counter button{width:var(--ctl-xs, 20px);height:var(--ctl-xs, 20px);padding:0;border:0;border-radius:var(--r-sm, 6px);cursor:pointer;
  background:transparent;color:var(--dsw-alias-label-secondary);font-size:var(--fs-sm, 13px);line-height:1}
.cdx-counter button:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover));
  color:var(--dsw-alias-label-primary)}
.cdx-counter button:disabled{opacity:.4;cursor:default}
.cdx-counter-val{min-width:44px;padding:0 4px;text-align:center;white-space:nowrap;
  font-size:var(--fs-2xs, 11px);font-variant-numeric:tabular-nums;
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  color:var(--dsw-alias-label-secondary)}
.cdx-counter-unit{font-size:var(--fs-3xs, 10.5px);margin-left:1px;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-toolbar{display:flex;align-items:center;gap:var(--sp-2, 8px);flex-wrap:wrap}
.cdx-search{display:flex;flex:1 1 200px;align-items:center;gap:var(--sp-2, 8px);min-width:160px;height:var(--ctl-md, 28px);padding:0 var(--sp-2, 8px);
  border-radius:var(--r-md, 10px);background:var(--dsw-alias-bg-layer-2);
  border:1px solid var(--dsw-alias-border-l1)}
.cdx-search input{flex:1 1 auto;min-width:0;border:0;outline:0;background:transparent;
  color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--fs-2xs, 11px)}
.cdx-search input::placeholder{color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-search input::-webkit-search-cancel-button{display:none}
.cdx-search-meta{flex:0 0 auto;padding-left:var(--sp-2, 8px);font-size:var(--fs-2xs, 11px);white-space:nowrap;font-variant-numeric:tabular-nums;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  border-left:1px solid var(--dsw-alias-border-l1)}
.cdx-chips{display:flex;align-items:center;gap:var(--sp-1, 4px);flex-wrap:wrap}
.cdx-chip-n{font-variant-numeric:tabular-nums;opacity:.75;font-size:var(--fs-3xs, 10.5px)}
.cdx-list{flex:1 1 auto;min-height:180px;max-height:min(64vh,600px);overflow-y:auto;overscroll-behavior:contain;
  border-top:1px solid var(--dsw-alias-border-l1);padding:var(--sp-2, 8px) 2px;scrollbar-width:thin;
  scrollbar-color:var(--dsw-alias-scrollbar-bg-l2, color-mix(in srgb, var(--text-3) 35%, transparent)) transparent}
.cdx-list::-webkit-scrollbar{width:6px}
.cdx-list::-webkit-scrollbar-thumb{background:var(--dsw-alias-scrollbar-bg-l2, color-mix(in srgb, var(--text-3) 35%, transparent));border-radius:var(--r-xs, 4px)}
.cdx-section{display:flex;flex-direction:column;gap:2px;padding:var(--sp-2, 8px) 0 var(--sp-3, 12px)}
.cdx-section-hd{display:flex;align-items:center;gap:var(--sp-2, 8px);padding:2px var(--sp-2, 8px) var(--sp-1, 4px);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-section-hd strong{font-weight:500;color:var(--dsw-alias-label-secondary)}
.cdx-section-n{font-variant-numeric:tabular-nums;opacity:.8}
.cdx-row{display:flex;align-items:center;gap:var(--sp-2, 8px);min-height:var(--ctl-md, 28px);padding:var(--sp-1, 4px) var(--sp-2, 8px);border-radius:var(--r-sm, 6px)}
.cdx-row:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover))}
.cdx-row[data-off="true"]{opacity:.55}
.cdx-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-secondary)}
.cdx-provider{flex:0 0 auto;max-width:34%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:var(--fs-3xs, 10.5px);padding:0 5px;border-radius:var(--r-xs, 4px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.cdx-flags{display:flex;align-items:center;gap:3px;margin-left:auto;flex:0 0 auto}
.cdx-flag{font-size:var(--fs-3xs, 10.5px);line-height:1.4;padding:0 4px;border-radius:var(--r-xs, 4px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  border:1px solid var(--dsw-alias-border-l1)}
.cdx-flag[data-on="false"]{opacity:.45;text-decoration:line-through}
.cdx-scope{flex:0 0 auto;font-size:var(--fs-3xs, 10.5px);white-space:nowrap;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-note{margin:0;padding:var(--sp-1, 4px) 6px;font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--sp-2, 8px);
  min-height:180px;padding:var(--sp-4, 16px);text-align:center}
.cdx-empty-text{margin:0;font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-error{display:flex;align-items:center;gap:var(--sp-2, 8px);padding:var(--sp-2, 8px) 10px;border-radius:var(--r-md, 10px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-state-error-primary, var(--dsw-alias-label-primary))}
/* 旧八包开关迁移的语义冲突（例如「只关设计系统」）：明确摆在列表上方，不静默吞掉 */
.cdx-warn{display:flex;flex-direction:column;gap:2px;padding:var(--sp-1, 4px) 10px;border-radius:var(--r-md, 10px);
  background:var(--dsw-alias-bg-layer-2);
  border:1px solid var(--dsw-alias-state-warning-primary, var(--dsw-alias-border-l1));
  font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-state-warning-primary, var(--dsw-alias-label-secondary))}
.cdx-warn-title{font-weight:500}
.cdx-warn-text{margin:0;line-height:1.5}
.cdx-skel{height:var(--ctl-md, 28px);border-radius:var(--r-sm, 6px);background:var(--dsw-alias-bg-layer-2);animation:cdx-pulse 1.2s ease-in-out infinite}
@keyframes cdx-pulse{0%,100%{opacity:.55}50%{opacity:.9}}
.cdx-scrim{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;
  padding:var(--sp-5, 24px);background:color-mix(in srgb, var(--dsw-alias-bg-base) 62%, transparent);
  backdrop-filter:blur(2px)}
.cdx-modal{display:flex;flex-direction:column;gap:var(--sp-2, 8px);width:min(760px,92vw);max-height:82vh;
  padding:var(--sp-3, 12px) var(--sp-4, 16px);border-radius:var(--r-lg, 14px);background:var(--dsw-alias-bg-layer-1);
  border:1px solid var(--dsw-alias-border-l2);
  box-shadow:0 18px 48px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent)}
.cdx-modal-hd{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3, 12px)}
.cdx-modal-title{margin:0;font-size:var(--fs-sm, 13px);font-weight:600;
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace)}
.cdx-modal-body{flex:1 1 auto;min-height:0;margin:0;padding:var(--sp-2, 8px) var(--sp-3, 12px);overflow:auto;border-radius:var(--r-sm, 6px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size:var(--fs-xs, 12px);line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;
  color:var(--dsw-alias-label-secondary)}
/* 阅读弹层：左边目录、右边正文；正文按 markdown 结构渲染，不再是纯 <pre> */
.cdx-modal-read{width:min(880px,94vw);height:min(78vh,720px)}
.cdx-read-grid{display:flex;flex:1 1 auto;min-height:0;gap:var(--sp-2, 8px)}
.cdx-toc{flex:0 0 172px;display:flex;flex-direction:column;gap:1px;min-height:0;overflow-y:auto;
  padding:var(--sp-1, 4px) var(--sp-1, 4px) var(--sp-1, 4px) 0;border-right:1px solid var(--dsw-alias-border-l1);scrollbar-width:thin}
.cdx-toc-item{display:block;width:100%;padding:var(--sp-1, 4px) 6px;border:0;border-radius:var(--r-xs, 4px);cursor:pointer;
  background:transparent;color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  font:inherit;font-size:var(--fs-2xs, 11px);line-height:1.35;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cdx-toc-item:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover));
  color:var(--dsw-alias-label-primary)}
.cdx-toc-item[data-level="2"]{padding-left:14px}
.cdx-toc-item[data-level="3"]{padding-left:var(--sp-5, 24px);font-size:var(--fs-3xs, 10.5px)}
.cdx-md{flex:1 1 auto;min-height:0;overflow-y:auto;padding:2px var(--sp-3, 12px) var(--sp-5, 24px) var(--sp-1, 4px);scroll-behavior:smooth;
  color:var(--dsw-alias-label-secondary);font-size:var(--fs-xs, 12px);line-height:1.7;overflow-wrap:anywhere}
.cdx-md h3,.cdx-md h4,.cdx-md h5,.cdx-md h6{margin:var(--sp-4, 16px) 0 6px;line-height:1.35;scroll-margin-top:6px;
  color:var(--dsw-alias-label-primary);font-weight:600}
.cdx-md h3{font-size:var(--fs-md, 14px);padding-bottom:var(--sp-1, 4px);border-bottom:1px solid var(--dsw-alias-border-l1)}
.cdx-md h4{font-size:var(--fs-sm, 13px)}
.cdx-md h5,.cdx-md h6{font-size:var(--fs-xs, 12px)}
.cdx-md p{margin:6px 0}
.cdx-md ul,.cdx-md ol{margin:6px 0;padding-left:18px}
.cdx-md li{margin:2px 0}
.cdx-md code{padding:1px var(--sp-1, 4px);border-radius:var(--r-xs, 4px);font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size:var(--fs-2xs, 11px);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.cdx-md pre{margin:var(--sp-2, 8px) 0;padding:var(--sp-2, 8px) var(--sp-3, 12px);overflow-x:auto;border-radius:var(--r-sm, 6px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);line-height:1.55}
.cdx-md pre code{padding:0;border:0;background:transparent;font-size:var(--fs-2xs, 11px);white-space:pre}
.cdx-md blockquote{margin:var(--sp-2, 8px) 0;padding:var(--sp-1, 4px) 10px;border-left:2px solid var(--dsw-alias-brand-primary, var(--accent));
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-md a{color:var(--dsw-alias-brand-primary, var(--accent));text-decoration:none}
.cdx-md a:hover{text-decoration:underline}
.cdx-meta{display:flex;flex-wrap:wrap;gap:var(--sp-1, 4px) 10px;padding:var(--sp-2, 8px) 10px;border-radius:var(--r-sm, 6px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);
  font-size:var(--fs-3xs, 10.5px);color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-meta-k{opacity:.7}
.cdx-meta-v{color:var(--dsw-alias-label-secondary);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cdx-read-hd{display:flex;align-items:center;gap:var(--sp-2, 8px);min-width:0}
.cdx-read-sub{font-size:var(--fs-3xs, 10.5px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
/* 会话头右侧的「技能」图标与弹窗 */
.cdx-dock{display:inline-flex}
.cdx-dock-trigger[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-active, var(--bg-active));
  color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.cdx-dock-pop{position:fixed;z-index:1100;width:100%;max-width:340px;max-height:min(62vh,520px);display:flex;flex-direction:column;
  gap:6px;padding:var(--sp-3, 12px) var(--sp-3, 12px) var(--sp-2, 8px);border-radius:var(--r-md, 10px);background:var(--dsw-alias-bg-layer-1);
  border:1px solid var(--dsw-alias-border-l2);
  box-shadow:0 14px 36px color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent)}
.cdx-dock-hd{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-2, 8px);padding:0 2px}
.cdx-dock-hd strong{font-size:var(--fs-2xs, 11px);font-weight:600;color:var(--dsw-alias-label-primary)}
.cdx-dock-sub{font-size:var(--fs-3xs, 10.5px);white-space:nowrap;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-dock-list{flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:1px;
  scrollbar-width:thin;padding-right:2px}
.cdx-dock-row{display:flex;align-items:center;gap:6px;min-height:var(--ctl-sm, 24px);padding:2px var(--sp-1, 4px);border-radius:var(--r-xs, 4px)}
.cdx-dock-row:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover))}
.cdx-dock-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-secondary)}
.cdx-dock-tok{flex:0 0 auto;margin-left:auto;font-size:var(--fs-3xs, 10.5px);font-variant-numeric:tabular-nums;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-dock-hd2{display:flex;align-items:center;gap:6px;padding:5px var(--sp-1, 4px) 1px;font-size:var(--fs-3xs, 10.5px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-dock-hd2 .cdx-dock-n{font-variant-numeric:tabular-nums;opacity:.75}
/* 技能预设：管理页 + 新会话下拉 */
.cdx-hero-preset{display:inline-flex;align-items:center;gap:var(--sp-1, 4px);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.ds-select.cdx-fit-select{width:auto;min-width:120px;max-width:220px}
.cdx-panel{display:flex;flex-direction:column;gap:var(--sp-2, 8px)}
.ds-field.cdx-field{display:flex;flex-direction:column;gap:var(--sp-1, 4px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-pick-list{max-height:240px;overflow-y:auto;display:flex;flex-direction:column;gap:1px;padding:var(--sp-1, 4px);
  border-radius:var(--r-sm, 6px);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.cdx-pick-group{display:flex;flex-direction:column;gap:1px}
.cdx-pick-hd{padding:var(--sp-1, 4px) 6px 2px;font-size:var(--fs-3xs, 10.5px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-pick-note{margin:0;padding:0 6px var(--sp-1, 4px);font-size:var(--fs-3xs, 10.5px);line-height:1.5;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.ds-checkbox.cdx-check-row{display:flex;align-items:center;gap:var(--sp-2, 8px);width:100%;padding:var(--sp-1, 4px);border-radius:var(--r-xs, 4px);
  cursor:pointer;font-size:var(--fs-2xs, 11px);color:var(--dsw-alias-label-secondary)}
.ds-checkbox.cdx-check-row:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover))}
.ds-checkbox.cdx-check-row .cdx-name{flex:1 1 auto}
.ds-checkbox.cdx-check-row .ds-badge{margin-left:auto;flex:0 0 auto}
.cdx-panel-foot{display:flex;align-items:center;gap:var(--sp-2, 8px);justify-content:flex-end}
.cdx-preset-desc{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-preset-list{max-height:min(64vh,600px);overflow-y:auto}
.ds-list .cdx-preset-item{cursor:default;align-items:flex-start;flex-wrap:wrap;gap:var(--sp-2, 8px);min-height:0;padding:var(--sp-2, 8px) var(--sp-3, 12px)}
.cdx-preset-info{flex:1 1 220px;display:flex;flex-direction:column;gap:2px;min-width:0}
.cdx-preset-title{display:flex;align-items:center;gap:var(--sp-2, 8px);flex-wrap:wrap}
.cdx-preset-name{font-size:var(--fs-sm, 13px);font-weight:600;color:var(--dsw-alias-label-primary);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.cdx-preset-actions{display:flex;align-items:center;gap:var(--sp-2, 8px);flex:0 0 auto;flex-wrap:wrap}
.cdx-preset-hidden{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));overflow-wrap:anywhere}
/* 提示条里的「知道了」按钮：旧包是行内 style（marginLeft 8px），JSX 里改成这条，避免行内样式字面量 */
.cdx-note[role="status"] .ds-btn{margin-left:var(--sp-2, 8px)}
`

/** 样式标签的唯一标记（与旧包一致：`data-plugin-css="context-domains/plugin.css"`）。 */
export const STYLE_TAG = "context-domains/plugin.css"

/** 样式标签的插件标记（与旧包一致：`data-plugin="context-domains"`）。 */
export const STYLE_PLUGIN = "context-domains"

/**
 * 把样式挂进 `document.head`；返回卸载函数。
 * 已有同标记的标签时不再插第二个（HMR / 重复 apply 不叠标签），返回空清理。
 */
export function installStyles(): () => void {
  // 幂等：已有同标记的标签就不插第二个。`querySelector` 缺失的极简 document 桩（冻结的入口 /
  // 驾驶舱测试给的就是只有 head.appendChild 的桩）按「没有旧标签」处理，免得安装直接抛错。
  const existing =
    typeof document.querySelector === 'function'
      ? document.querySelector(`style[data-plugin-css="${STYLE_TAG}"]`)
      : null
  if (existing !== null) return () => {}
  const style = document.createElement("style")
  // 用 setAttribute 而不是 `style.dataset.*`：旧包写的是 dataset，但宿主与冻结的入口测试给
  // 的最小 `<style>` 桩只有 setAttribute（`dataset` 是 undefined），属性名与旧包等价。
  style.setAttribute("data-plugin", STYLE_PLUGIN)
  style.setAttribute("data-plugin-css", STYLE_TAG)
  style.textContent = CONTEXT_DOMAINS_CSS
  document.head.appendChild(style)
  return () => {
    style.remove()
  }
}
