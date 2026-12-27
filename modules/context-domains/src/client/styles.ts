/**
 * 页面样式：**只留布局与业务私有类**（`.cdx-*`），组件皮肤全部来自设计系统。
 *
 * 迁移（DSG6 阶段 4）：页面块改用 `@dsh-harness/ui-react` 的 `Button` / `Input` / `Select` /
 * `Switch` / `Chip` / `Badge` / `Card` / `Checkbox` / `Field` / `StatusAlert` / `EmptyState` /
 * `Skeleton` 等共享组件，本文件里与 `.ds-*` kit 重复的皮肤（按钮、输入框、下拉、开关、复选、
 * 徽标、卡片、空态、错误条、骨架、列表）已删除；`.cdx-*` 不再对 `.ds-*` 写外观，也不再声明
 * 角色 / 阶梯变量。
 *
 * 约定：
 *   1. 页面根（`.cdx-page` / `.cdx-scrim` / `.cdx-dock` / `.cdx-dock-pop` / `.cdx-hero-preset`）
 *      都带 `.dsh-ds` 作用域；颜色用设计系统角色变量（`--text` / `--text-2` / `--text-3` /
 *      `--bg` / `--bg-elev` / `--bg-hover` / `--border` / `--border-strong` / `--accent` /
 *      `--danger` / `--warn` / `--shadow`），不写死色值，也不再引用宿主 `--dsw-alias-*` 别名；
 *   2. 字号 / 圆角 / 间距 / 控件高用 `--fs-*` / `--r-*` / `--sp-*` / `--ctl-*`；
 *   3. 按钮 / 输入 / 下拉 / 开关 / 复选 / 卡片 / 列表 / 标签用 `.ds-*` kit 或共享组件，
 *      本文件只写 `cdx-` 前缀的布局修饰，不另造组件类；
 *   4. 注入是幂等的（同 `data-plugin-css` 已在就不重复插），卸载时整块摘掉；
 *   5. 动效只剩阅读弹层正文的平滑滚动，`prefers-reduced-motion: reduce` 时关掉；共享组件的
 *      动效由 kit 的全局 `prefers-reduced-motion` 块统一关掉。
 *
 * 入口块（`install.ts` / `SkillDock.tsx` / `SkillPresetHeroOption.tsx` / `kit/SkillReaderModal.tsx`）
 * 受冻结的 `packages/dsh-harness/test/entry.test.mjs` 限制不能 import `@dsh-harness/ui-react`
 * （入口块只许 require `react` / `react/jsx-runtime`），所以这几处仍用原生元素 + `.ds-*` kit 类
 *（外观仍来自共享 kit，不在这里重写皮肤）。详见 `docs/plan/design-system/MIGRATION-CONTEXT-DOMAINS.md`。
 */

export const CONTEXT_DOMAINS_CSS = `
.cdx-page{display:flex;flex-direction:column;gap:var(--sp-3, 12px);min-height:0;height:100%;padding:var(--sp-1, 4px);box-sizing:border-box;color:var(--text)}
.cdx-page *{box-sizing:border-box}
.cdx-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--sp-3, 12px);flex-wrap:wrap}
.cdx-head-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.cdx-title{margin:0;font-size:var(--fs-lg, 16px);font-weight:600;line-height:1.3;color:var(--text)}
.cdx-sub{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;color:var(--text-3)}
/* 压缩阈值计数器：布局 + 值文本；± 按钮是共享 IconButton */
.cdx-counter{display:flex;align-items:center;gap:2px;padding:2px;border-radius:var(--r-md, 10px);background:var(--bg-elev);border:1px solid var(--border)}
.cdx-counter-val{min-width:44px;padding:0 4px;text-align:center;white-space:nowrap;font-size:var(--fs-2xs, 11px);font-variant-numeric:tabular-nums;font-family:var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);color:var(--text-2)}
.cdx-counter-unit{font-size:var(--fs-3xs, 10.5px);margin-left:1px;color:var(--text-3)}
.cdx-toolbar{display:flex;align-items:center;gap:var(--sp-2, 8px);flex-wrap:wrap}
.cdx-search{display:flex;flex:1 1 200px;align-items:center;gap:var(--sp-2, 8px);min-width:160px}
.cdx-search-input{flex:1 1 auto;min-width:0}
.cdx-search-meta{flex:0 0 auto;padding-left:var(--sp-2, 8px);font-size:var(--fs-2xs, 11px);white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--text-3);border-left:1px solid var(--border)}
.cdx-chips{display:flex;align-items:center;gap:var(--sp-1, 4px);flex-wrap:wrap}
.cdx-chip-n{font-variant-numeric:tabular-nums;opacity:.75;font-size:var(--fs-3xs, 10.5px)}
.cdx-list{flex:1 1 auto;min-height:180px;max-height:min(64vh,600px);overflow-y:auto;overscroll-behavior:contain;border-top:1px solid var(--border);padding:var(--sp-2, 8px) 2px;scrollbar-width:thin;scrollbar-color:color-mix(in srgb, var(--text-3) 35%, transparent) transparent}
.cdx-list::-webkit-scrollbar{width:6px}
.cdx-list::-webkit-scrollbar-thumb{background:color-mix(in srgb, var(--text-3) 35%, transparent);border-radius:var(--r-xs, 4px)}
.cdx-skel-row{height:var(--ctl-md, 28px);border-radius:var(--r-sm, 6px)}
.cdx-section{display:flex;flex-direction:column;gap:2px;padding:var(--sp-2, 8px) 0 var(--sp-3, 12px)}
.cdx-section-hd{display:flex;align-items:center;gap:var(--sp-2, 8px);padding:2px var(--sp-2, 8px) var(--sp-1, 4px);font-size:var(--fs-2xs, 11px);color:var(--text-3)}
.cdx-section-hd strong{font-weight:500;color:var(--text-2)}
.cdx-section-n{font-variant-numeric:tabular-nums;opacity:.8}
.cdx-row{display:flex;align-items:center;gap:var(--sp-2, 8px);min-height:var(--ctl-md, 28px);padding:var(--sp-1, 4px) var(--sp-2, 8px);border-radius:var(--r-sm, 6px)}
.cdx-row:hover{background:var(--bg-hover)}
.cdx-row[data-off="true"]{opacity:.55}
.cdx-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);font-size:var(--fs-2xs, 11px);color:var(--text-2)}
.cdx-provider{flex:0 0 auto;max-width:34%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cdx-flags{display:flex;align-items:center;gap:3px;margin-left:auto;flex:0 0 auto}
.cdx-flag[data-on="false"]{opacity:.45;text-decoration:line-through}
.cdx-scope{flex:0 0 auto;font-size:var(--fs-3xs, 10.5px);white-space:nowrap;color:var(--text-3)}
.cdx-note{margin:0;padding:var(--sp-1, 4px) 6px;font-size:var(--fs-2xs, 11px);color:var(--text-3)}
.cdx-error{margin:0;padding:var(--sp-1, 4px) 2px;font-size:var(--fs-2xs, 11px);color:var(--danger)}
.cdx-scrim{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:var(--sp-5, 24px);background:color-mix(in srgb, var(--bg) 62%, transparent);backdrop-filter:blur(2px)}
.cdx-modal{display:flex;flex-direction:column;gap:var(--sp-2, 8px);width:min(760px,92vw);max-height:82vh;padding:var(--sp-3, 12px) var(--sp-4, 16px);border-radius:var(--r-lg, 14px);background:var(--bg-elev);border:1px solid var(--border-strong);box-shadow:var(--shadow)}
.cdx-modal-hd{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3, 12px)}
.cdx-modal-title{margin:0;font-size:var(--fs-sm, 13px);font-weight:600;color:var(--text);font-family:var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)}
.cdx-modal-body{flex:1 1 auto;min-height:0;margin:0;padding:var(--sp-2, 8px) var(--sp-3, 12px);overflow:auto;border-radius:var(--r-sm, 6px);background:var(--bg-elev);border:1px solid var(--border);font-family:var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);font-size:var(--fs-xs, 12px);line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text-2)}
/* 阅读弹层：左边目录、右边正文；正文按 markdown 结构渲染，不再是纯 <pre> */
.cdx-modal-read{width:min(880px,94vw);height:min(78vh,720px)}
.cdx-read-grid{display:flex;flex:1 1 auto;min-height:0;gap:var(--sp-2, 8px)}
.cdx-toc{flex:0 0 172px;display:flex;flex-direction:column;gap:1px;min-height:0;overflow-y:auto;padding:var(--sp-1, 4px) var(--sp-1, 4px) var(--sp-1, 4px) 0;border-right:1px solid var(--border);scrollbar-width:thin}
.cdx-toc-item{display:block;width:100%;padding:var(--sp-1, 4px) 6px;border:0;border-radius:var(--r-xs, 4px);cursor:pointer;background:transparent;color:var(--text-3);font:inherit;font-size:var(--fs-2xs, 11px);line-height:1.35;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cdx-toc-item:hover{background:var(--bg-hover);color:var(--text)}
.cdx-toc-item[data-level="2"]{padding-left:14px}
.cdx-toc-item[data-level="3"]{padding-left:var(--sp-5, 24px);font-size:var(--fs-3xs, 10.5px)}
.cdx-md{flex:1 1 auto;min-height:0;overflow-y:auto;padding:2px var(--sp-3, 12px) var(--sp-5, 24px) var(--sp-1, 4px);scroll-behavior:smooth;color:var(--text-2);font-size:var(--fs-xs, 12px);line-height:1.7;overflow-wrap:anywhere}
.cdx-md h3,.cdx-md h4,.cdx-md h5,.cdx-md h6{margin:var(--sp-4, 16px) 0 6px;line-height:1.35;scroll-margin-top:6px;color:var(--text);font-weight:600}
.cdx-md h3{font-size:var(--fs-md, 14px);padding-bottom:var(--sp-1, 4px);border-bottom:1px solid var(--border)}
.cdx-md h4{font-size:var(--fs-sm, 13px)}
.cdx-md h5,.cdx-md h6{font-size:var(--fs-xs, 12px)}
.cdx-md p{margin:6px 0}
.cdx-md ul,.cdx-md ol{margin:6px 0;padding-left:18px}
.cdx-md li{margin:2px 0}
.cdx-md code{padding:1px var(--sp-1, 4px);border-radius:var(--r-xs, 4px);font-family:var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);font-size:var(--fs-2xs, 11px);background:var(--bg-elev);border:1px solid var(--border)}
.cdx-md pre{margin:var(--sp-2, 8px) 0;padding:var(--sp-2, 8px) var(--sp-3, 12px);overflow-x:auto;border-radius:var(--r-sm, 6px);background:var(--bg-elev);border:1px solid var(--border);line-height:1.55}
.cdx-md pre code{padding:0;border:0;background:transparent;font-size:var(--fs-2xs, 11px);white-space:pre}
.cdx-md blockquote{margin:var(--sp-2, 8px) 0;padding:var(--sp-1, 4px) 10px;border-left:2px solid var(--accent);color:var(--text-3)}
.cdx-md a{color:var(--accent);text-decoration:none}
.cdx-md a:hover{text-decoration:underline}
.cdx-meta{display:flex;flex-wrap:wrap;gap:var(--sp-1, 4px) 10px;padding:var(--sp-2, 8px) 10px;border-radius:var(--r-sm, 6px);background:var(--bg-elev);border:1px solid var(--border);font-size:var(--fs-3xs, 10.5px);color:var(--text-3)}
.cdx-meta-k{opacity:.7}
.cdx-meta-v{color:var(--text-2);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cdx-read-hd{display:flex;align-items:center;gap:var(--sp-2, 8px);min-width:0}
.cdx-read-sub{font-size:var(--fs-3xs, 10.5px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text-3)}
/* 会话头右侧的「技能」图标与弹窗（入口块：原生元素 + .ds-* kit 类，不 import ui-react） */
.cdx-dock{display:inline-flex}
.cdx-dock-trigger[aria-expanded="true"]{background:var(--bg-active);color:var(--text);border-color:var(--border-strong)}
.cdx-dock-pop{position:fixed;z-index:1100;width:100%;max-width:340px;max-height:min(62vh,520px);display:flex;flex-direction:column;gap:6px;padding:var(--sp-3, 12px) var(--sp-3, 12px) var(--sp-2, 8px);border-radius:var(--r-md, 10px);background:var(--bg-elev);border:1px solid var(--border-strong);box-shadow:var(--shadow)}
.cdx-dock-hd{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-2, 8px);padding:0 2px}
.cdx-dock-hd strong{font-size:var(--fs-2xs, 11px);font-weight:600;color:var(--text)}
.cdx-dock-sub{font-size:var(--fs-3xs, 10.5px);white-space:nowrap;color:var(--text-3)}
.cdx-dock-list{flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:1px;scrollbar-width:thin;padding-right:2px}
.cdx-dock-row{display:flex;align-items:center;gap:6px;min-height:var(--ctl-sm, 24px);padding:2px var(--sp-1, 4px);border-radius:var(--r-xs, 4px)}
.cdx-dock-row:hover{background:var(--bg-hover)}
.cdx-dock-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);font-size:var(--fs-2xs, 11px);color:var(--text-2)}
.cdx-dock-tok{flex:0 0 auto;margin-left:auto;font-size:var(--fs-3xs, 10.5px);font-variant-numeric:tabular-nums;color:var(--text-3)}
.cdx-dock-hd2{display:flex;align-items:center;gap:6px;padding:5px var(--sp-1, 4px) 1px;font-size:var(--fs-3xs, 10.5px);color:var(--text-3)}
.cdx-dock-hd2 .cdx-dock-n{font-variant-numeric:tabular-nums;opacity:.75}
/* 技能预设：管理页 + 新会话下拉（入口块） */
.cdx-hero-preset{display:inline-flex;align-items:center;gap:var(--sp-1, 4px);font-size:var(--fs-2xs, 11px);color:var(--text-3)}
.ds-select.cdx-fit-select{width:auto;min-width:120px;max-width:220px}
/* 预设编辑卡片（Card + Field + Input + Checkbox + Badge） */
.cdx-panel{display:flex;flex-direction:column;gap:var(--sp-3, 12px)}
.cdx-pick-list{max-height:240px;overflow-y:auto;display:flex;flex-direction:column;gap:1px;padding:var(--sp-1, 4px);border-radius:var(--r-sm, 6px);border:1px solid var(--border);background:var(--bg-elev)}
.cdx-pick-group{display:flex;flex-direction:column;gap:1px}
.cdx-pick-hd{padding:var(--sp-1, 4px) 6px 2px;font-size:var(--fs-3xs, 10.5px);color:var(--text-3)}
.cdx-pick-note{margin:0;padding:0 6px var(--sp-1, 4px);font-size:var(--fs-3xs, 10.5px);line-height:1.5;color:var(--text-3)}
.cdx-check-row{width:100%}
.cdx-check-row .ds-checkbox__label{display:flex;flex:1 1 auto;align-items:center;min-width:0}
.cdx-pick-label{display:flex;flex:1 1 auto;align-items:center;gap:var(--sp-2, 8px);min-width:0}
.cdx-pick-label .cdx-name{flex:1 1 auto}
.cdx-pick-label .ds-badge{margin-left:auto;flex:0 0 auto}
.cdx-panel-foot{display:flex;align-items:center;gap:var(--sp-2, 8px);justify-content:flex-end}
.cdx-preset-desc{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;color:var(--text-3)}
.cdx-preset-meta{display:flex;flex-direction:column;gap:2px}
.cdx-preset-list{max-height:min(64vh,600px);overflow-y:auto}
.ds-list .cdx-preset-item{cursor:default;align-items:flex-start;flex-wrap:wrap;gap:var(--sp-2, 8px);min-height:0;padding:var(--sp-2, 8px) var(--sp-3, 12px)}
.cdx-preset-info{flex:1 1 220px;display:flex;flex-direction:column;gap:2px;min-width:0}
.cdx-preset-title{display:flex;align-items:center;gap:var(--sp-2, 8px);flex-wrap:wrap}
.cdx-preset-name{font-size:var(--fs-sm, 13px);font-weight:600;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.cdx-preset-actions{display:flex;align-items:center;gap:var(--sp-2, 8px);flex:0 0 auto;flex-wrap:wrap}
.cdx-preset-hidden{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;color:var(--text-3);overflow-wrap:anywhere}
@media (prefers-reduced-motion: reduce){
  .cdx-md{scroll-behavior:auto}
}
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
