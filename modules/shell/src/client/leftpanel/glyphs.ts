/**
 * 注入的集合行 / 卡片里的 SVG 字形（旧包内联字符串，逐字搬过来）。
 *
 * 用字符串而不是 JSX：这份浏览器半边在 `modules/shell/src/client/` 里，合包后的
 * 浏览器入口按需 import 它；字符串让 `node --test` 能直接跑源码（不需要 JSX 转换）。
 */

/** 集合字形：三条横杠折成一条。 */
export function collectionGlyph(): string {
  return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">'
    + '<rect x="1.8" y="2.2" width="12.4" height="3.2" rx="1.3" stroke="currentColor" stroke-width="1.3"/>'
    + '<rect x="1.8" y="6.6" width="12.4" height="3.2" rx="1.3" stroke="currentColor" stroke-width="1.3" opacity=".62"/>'
    + '<rect x="1.8" y="11" width="12.4" height="3.2" rx="1.3" stroke="currentColor" stroke-width="1.3" opacity=".34"/>'
    + '</svg>'
}

/**
 * 行右缘的字形：不是下箭头。
 *
 * 下/右箭头读作「向下展开」，而卡片是向侧面开的。「在侧边打开」的记号 —— 一个面板
 * 轮廓加一条从右缘出去的箭头 —— 才是真的会发生的事。
 */
export function chevronGlyph(): string {
  return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">'
    + '<rect x="1.9" y="3.4" width="8.2" height="9.2" rx="1.7" stroke="currentColor" stroke-width="1.3"/>'
    + '<path d="M8.6 8h5.2M11.2 5.4 13.8 8l-2.6 2.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>'
    + '</svg>'
}
