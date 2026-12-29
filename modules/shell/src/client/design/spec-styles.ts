/**
 * 「基础规范 / 页面检查」两个二级页自己的样式（DSG6）。
 *
 * 与 `styles.ts`（设计系统页外壳，含主题/设计库/组件视图）分文件，避免两侧同时改一个字符串；
 * 与 `styles.ts` 一样只写**布局 + `.dsg-spec-*` 局部类**：
 *   - 不覆盖 `.ds-*` 共享控件外观（`no-shared-override`），选择器 subject 里没有 `.ds-*`；
 *   - 不重定义角色 / 阶梯变量；颜色只用角色变量，字号只用 `--fs-*`，圆角只用 `--r-*`；
 *   - 不写死宽度（用 flex / grid / `minmax()` / 百分比），窄屏不横向溢出。
 *
 * 注入方式：`acquireSpecViewStyles()` 引用计数 + `<style data-dsh-design-spec>`，
 * 两个 `SpecView` 实例同时挂载也只注入一次，卸载后移除；K13 页面基线只看
 * `.dsg-root[data-dsh-design-system]`，不受影响。
 */

const SPEC_STYLE_ATTR = 'data-dsh-design-spec'

export const SPEC_VIEW_CSS = `
.dsg-spec{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dsg-spec[hidden]{display:none;}
.dsg-spec-head{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;}
.dsg-spec-head-top{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:var(--sp-2) var(--sp-3);min-width:0;}
.dsg-spec-head-main{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;flex:1 1 320px;}
.dsg-spec-title{margin:0;font-size:var(--fs-lg);font-weight:650;letter-spacing:-.015em;line-height:1.25;color:var(--text);}
.dsg-spec-desc{margin:0;max-width:72ch;font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);}
.dsg-spec-meta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1) var(--sp-2);min-width:0;}
.dsg-spec-note{margin:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text-3);overflow-wrap:anywhere;}
.dsg-spec-strong{color:var(--text);font-weight:600;}
.dsg-spec-mono{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-2);word-break:break-all;overflow-wrap:anywhere;}
.dsg-spec-badges{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1);min-width:0;}
.dsg-spec-section{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;padding:var(--sp-3) var(--sp-4);border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);}
.dsg-spec-section-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:var(--sp-2);min-width:0;}
.dsg-spec-section-title{margin:0;font-size:var(--fs-md);font-weight:650;letter-spacing:-.01em;color:var(--text);}
.dsg-spec-count{margin:0;font-size:var(--fs-2xs);color:var(--text-3);}
.dsg-spec-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);min-width:0;}
.dsg-spec-search{flex:1 1 240px;min-width:0;}
.dsg-spec-chips{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1);min-width:0;}
.dsg-spec-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;min-width:0;}
.dsg-spec-pattern{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-1) var(--sp-2);min-width:0;padding:var(--sp-2) 0;border-top:1px solid var(--border);}
.dsg-spec-pattern:first-child{padding-top:0;border-top:0;}
.dsg-spec-rules{display:grid;grid-template-columns:minmax(0,1fr) max-content max-content;column-gap:var(--sp-3);margin:0;padding:0;list-style:none;min-width:0;}
.dsg-spec-rule{display:grid;grid-template-columns:minmax(0,1fr) max-content max-content;grid-column:1/-1;align-items:baseline;column-gap:var(--sp-3);min-width:0;padding:var(--sp-2) 0;border-top:1px solid var(--border);}
@supports (grid-template-columns:subgrid){.dsg-spec-rule{grid-template-columns:subgrid;}}
.dsg-spec-rule:first-child{padding-top:0;border-top:0;}
.dsg-spec-rule-meta{display:contents;}
.dsg-spec-rule-id{justify-self:end;min-width:0;overflow-wrap:anywhere;}
.dsg-spec-rule-text{margin:0;min-width:0;font-size:var(--fs-xs);line-height:1.55;color:var(--text);overflow-wrap:anywhere;}
.dsg-spec-folds{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dsg-spec-kv{display:grid;grid-template-columns:minmax(96px,max-content) minmax(0,1fr);gap:var(--sp-1) var(--sp-3);align-items:baseline;margin:0 0 var(--sp-2);font-size:var(--fs-xs);}
.dsg-spec-kv-group{display:contents;}
.dsg-spec-kv dt{color:var(--text-3);white-space:nowrap;}
.dsg-spec-kv dd{margin:0;min-width:0;color:var(--text-2);line-height:1.55;overflow-wrap:anywhere;}
.dsg-spec-kv-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--sp-1) var(--sp-3);margin:0;padding:0;list-style:none;min-width:0;}
.dsg-spec-kv-item{display:flex;flex-direction:column;gap:1px;min-width:0;}
.dsg-spec-scale{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;padding:var(--sp-2) 0;border-top:1px solid var(--border);}
.dsg-spec-scale:first-child{padding-top:0;border-top:0;}
.dsg-spec-scale-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-2);min-width:0;}
.dsg-spec-refs{display:flex;flex-wrap:wrap;gap:var(--sp-1);min-width:0;}
.dsg-spec-ref{display:inline-flex;align-items:center;gap:2px;padding:2px var(--sp-2);border:1px solid var(--border);border-radius:var(--r-xs);background:var(--bg);font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-2);word-break:break-all;}
.dsg-spec-flow{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;}
.dsg-spec-flow-item{display:flex;align-items:flex-start;gap:var(--sp-2);min-width:0;}
.dsg-spec-step{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:var(--r-pill);background:var(--accent);color:var(--on-accent);font-size:var(--fs-3xs);font-weight:650;}
.dsg-spec-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:var(--sp-2);min-width:0;}
.dsg-spec-stat{display:flex;flex-direction:column;gap:1px;min-width:0;padding:var(--sp-2) var(--sp-3);border:1px solid var(--border);border-radius:var(--r-sm);background:var(--bg);}
.dsg-spec-stat-value{font-size:var(--fs-lg);font-weight:650;line-height:1.2;color:var(--text);}
.dsg-spec-stat-label{font-size:var(--fs-2xs);color:var(--text-2);overflow-wrap:anywhere;}
.dsg-spec-pages{display:flex;flex-direction:column;min-width:0;}
.dsg-spec-page{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--sp-2);min-width:0;padding:var(--sp-2) 0;border-top:1px solid var(--border);}
.dsg-spec-page:first-child{padding-top:0;border-top:0;}
.dsg-spec-page-main{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;flex:1 1 260px;}
.dsg-spec-page-title{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-1) var(--sp-2);min-width:0;}
.dsg-spec-page-actions{display:flex;align-items:center;gap:var(--sp-2);flex:none;margin-left:auto;}
.dsg-spec-pagebar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--sp-2);min-width:0;padding-top:var(--sp-1);}
.dsg-spec-detail{display:flex;flex-direction:column;gap:var(--sp-3);min-width:0;}
.dsg-spec-detail-meta{display:flex;flex-direction:column;gap:1px;min-width:0;}
.dsg-spec-detail-block{display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;}
.dsg-spec-block-title{margin:0;font-size:var(--fs-2xs);font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--text-3);}
.dsg-spec-signals{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;}
.dsg-spec-signal{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-1) var(--sp-2);min-width:0;padding:var(--sp-1) var(--sp-2);border:1px solid var(--border);border-radius:var(--r-xs);background:var(--bg);}
.dsg-spec-migrations{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:var(--sp-1);min-width:0;}
.dsg-spec-migration{font-size:var(--fs-xs);line-height:1.55;color:var(--text-2);overflow-wrap:anywhere;}
.dsg-spec-path{font-family:var(--font-mono,ui-monospace,monospace);font-size:var(--fs-2xs);color:var(--text-3);word-break:break-all;overflow-wrap:anywhere;}
.dsg-spec-ref-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-1) var(--sp-2);min-width:0;padding:var(--sp-1) 0;border-top:1px solid var(--border);}
.dsg-spec-ref-row:first-child{padding-top:0;border-top:0;}
.dsg-spec-files{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:1px;min-width:0;}
@media (max-width:860px){
.dsg-spec{width:100%;max-width:100%;min-width:0;}
.dsg-spec-head-main{flex:1 1 100%;}
.dsg-spec-toolbar{flex-direction:column;align-items:stretch;}
.dsg-spec-search{flex:none;width:100%;max-width:100%;min-width:0;}
.dsg-spec-chips,.dsg-spec-section,.dsg-spec-folds,.dsg-spec-stats{width:100%;max-width:100%;min-width:0;}
.dsg-spec-stats{grid-template-columns:repeat(3,minmax(0,1fr));}
.dsg-spec-page-actions{width:100%;justify-content:space-between;margin-left:0;}
}
@media (max-width:720px){
.dsg-spec-rules{display:flex;flex-direction:column;}
.dsg-spec-rule{display:flex;flex-direction:column;gap:var(--sp-1);}
.dsg-spec-rule-meta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1) var(--sp-2);}
.dsg-spec-rule-id{justify-self:auto;}
}
@media (max-width:640px){
.dsg-spec-section{padding:var(--sp-3);}
.dsg-spec-stats{grid-template-columns:repeat(2,minmax(0,1fr));}
.dsg-spec-kv{grid-template-columns:minmax(0,1fr);gap:1px 0;}
.dsg-spec-kv dt{margin-top:var(--sp-1);white-space:normal;}
}
`

let styleElement: HTMLStyleElement | null = null
let refCount = 0

/**
 * 让本视图的 CSS 在 `document.head` 里存在一次；返回释放函数（引用计数归零时移除节点）。
 * 在 `useEffect` 里调用：两个常驻实例各调一次也只有一个 `<style>`。
 */
export function acquireSpecViewStyles(): () => void {
  if (typeof document === 'undefined' || document.head === null || document.head === undefined) {
    return () => {}
  }
  refCount += 1
  if (styleElement === null || !styleElement.isConnected) {
    const existing = document.head.querySelector<HTMLStyleElement>(`style[${SPEC_STYLE_ATTR}]`)
    const style = existing ?? document.createElement('style')
    style.setAttribute(SPEC_STYLE_ATTR, '')
    style.textContent = SPEC_VIEW_CSS
    if (existing === null) document.head.appendChild(style)
    styleElement = style
  }
  let released = false
  return () => {
    if (released) return
    released = true
    refCount = Math.max(0, refCount - 1)
    if (refCount === 0 && styleElement !== null) {
      styleElement.remove()
      styleElement = null
    }
  }
}
