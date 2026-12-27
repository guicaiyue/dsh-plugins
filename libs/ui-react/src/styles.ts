/**
 * ui-react 的补充样式：只补 `libs/ui/spec/kit.css` 里没有的类。
 *
 * 约定：
 * - 不重复 kit 已定义的 `.ds-*`；只新增 kit 缺失的契约组件类（ds-alert / ds-empty /
 *   ds-drawer / ds-table / ds-pagination / ds-breadcrumb / ds-avatar / ds-kbd / ds-spinner …）
 *   与组合件专用类（anchor 定位、settings-row 布局等）。
 * - 颜色只用 kit 角色变量（--bg / --text / --accent / --danger / --ok / --warn / --border / --scrim …），
 *   需要透明叠加时用 color-mix(in srgb, var(--role) N%, transparent)，不写颜色字面量。
 * - 字号/圆角/控件高度只用阶梯变量（--fs-* / --r-* / --ctl-*），不写死 px 阶梯外的值。
 * - 所有类名以 `ds-` 开头：设计 lint 的 no-custom-component 跳过它们；kit 的
 *   prefers-reduced-motion 规则（[class^="ds-"] …）也会覆盖到这里的动效。
 * - 与构建期限定版 kit 同形：**每个选择器都以 `.dsh-ds ` 限定**（后代组合符），
 *   动画名统一用 `dsh-ds-` 前缀（`dsh-ds-spin` 由限定版 kit 提供；`dsh-ds-drawer-in*` 在本文件定义）。
 *   页面外/第三方同名 `.ds-*` 元素不会命中；宿主与第三方也不会被本文件的 keyframes 污染。
 *   因此组件必须渲染在 `.dsh-ds` 子树里；Dialog/Drawer 的 portal 根自带 `.dsh-ds` 包裹层。
 *
 * 使用：根入口把 `UI_REACT_CSS` 并入常驻基础样式（theme 的 `<style data-dsh-design-base>`），
 * 业务页不各自注入。`injectUIReactStyles()` 只是测试/独立场景的幂等兜底。
 * 本文件没有 import 语句：入口只 import `@dsh-harness/ui-react/styles`（取字符串），
 * 页面只 import `@dsh-harness/ui-react`（取组件），入口块与页面块不共享模块。
 */

export const UI_REACT_STYLE_ID = 'dsh-ui-react-styles'

export const UI_REACT_CSS = `.dsh-ds .ds-btn__icon { display: inline-flex; align-items: center; justify-content: center; flex: none; }.dsh-ds .ds-btn--block { width: 100%; }.dsh-ds .ds-icon-btn__icon { display: inline-flex; align-items: center; justify-content: center; }.dsh-ds .ds-icon-btn.is-loading { position: relative; color: transparent; pointer-events: none; }.dsh-ds .ds-icon-btn.is-loading::after {
  content: "";
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: var(--r-pill);
  border: 2px solid color-mix(in srgb, var(--text) 25%, transparent);
  border-top-color: var(--text);
  animation: dsh-ds-spin .7s linear infinite;
}.dsh-ds .ds-tooltip-anchor { position: relative; display: inline-flex; align-items: center; }.dsh-ds .ds-tooltip-anchor > .ds-tooltip {
  position: absolute;
  top: calc(100% + var(--sp-1));
  left: 50%;
  transform: translateX(-50%);
  z-index: 1000;
  width: max-content;
  max-width: 240px;
  pointer-events: none;
  white-space: normal;
  text-align: left;
}.dsh-ds .ds-menu-anchor { position: relative; display: inline-flex; align-items: center; }.dsh-ds .ds-menu-anchor > .ds-menu, .dsh-ds .ds-menu-anchor > .ds-popover {
  position: absolute;
  top: calc(100% + var(--sp-1));
  left: 0;
  z-index: 1000;
}.dsh-ds .ds-menu-anchor--end > .ds-menu, .dsh-ds .ds-menu-anchor--end > .ds-popover { left: auto; right: 0; }.dsh-ds .ds-menu__item--danger { color: var(--danger); }.dsh-ds .ds-menu__item--danger:is(:hover, [data-highlighted], .is-hover) {
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}.dsh-ds .ds-switch-field {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  font-family: var(--font-sans);
  font-size: var(--fs-sm);
  color: var(--text);
  cursor: pointer;
}.dsh-ds .ds-switch-field__label { min-width: 0; }.dsh-ds .ds-drawer__scrim {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: var(--scrim);
  -webkit-backdrop-filter: blur(6px) saturate(1.2);
  backdrop-filter: blur(6px) saturate(1.2);
}.dsh-ds .ds-drawer {
  position: fixed;
  top: 0;
  bottom: 0;
  z-index: 101;
  display: flex;
  flex-direction: column;
  width: min(420px, 100%);
  max-width: 100%;
  background: var(--mat-pop);
  -webkit-backdrop-filter: var(--mat-blur);
  backdrop-filter: var(--mat-blur);
  box-shadow: var(--mat-hi), var(--shadow);
  font-family: var(--font-sans);
  color: var(--text);
  outline: none;
  animation: dsh-ds-drawer-in var(--dur) var(--ease);
}.dsh-ds .ds-drawer--right { right: 0; border-left: 1px solid var(--border-strong); }.dsh-ds .ds-drawer--left {
  left: 0;
  border-right: 1px solid var(--border-strong);
  animation-name: dsh-ds-drawer-in-left;
}.dsh-ds .ds-drawer--sm { width: min(320px, 100%); }.dsh-ds .ds-drawer--lg { width: min(560px, 100%); }.dsh-ds .ds-drawer__head {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-3) var(--sp-3) var(--sp-2) var(--sp-4);
}.dsh-ds .ds-drawer__title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: 600;
  overflow-wrap: anywhere;
}.dsh-ds .ds-drawer__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-1) var(--sp-4) var(--sp-4);
}.dsh-ds .ds-drawer__foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--sp-2);
  padding: 0 var(--sp-4) var(--sp-4);
}@keyframes dsh-ds-drawer-in { from { transform: translateX(100%); opacity: 0; } }@keyframes dsh-ds-drawer-in-left { from { transform: translateX(-100%); opacity: 0; } }.dsh-ds .ds-list__main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }.dsh-ds .ds-list__desc { font-size: var(--fs-xs); color: var(--text-3); line-height: var(--lh); }.dsh-ds .ds-alert {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  width: 100%;
  padding: var(--sp-3) var(--sp-4);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-elev);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: var(--fs-sm);
  line-height: var(--lh);
}.dsh-ds .ds-alert--info { border-color: color-mix(in srgb, var(--accent) 35%, var(--border)); }.dsh-ds .ds-alert--ok {
  border-color: color-mix(in srgb, var(--ok) 40%, var(--border));
  background: color-mix(in srgb, var(--ok) 7%, var(--bg-elev));
}.dsh-ds .ds-alert--warn {
  border-color: color-mix(in srgb, var(--warn) 45%, var(--border));
  background: color-mix(in srgb, var(--warn) 8%, var(--bg-elev));
}.dsh-ds .ds-alert--danger {
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
  background: color-mix(in srgb, var(--danger) 8%, var(--bg-elev));
}.dsh-ds .ds-alert__body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: var(--sp-1); }.dsh-ds .ds-alert__title { margin: 0; font-weight: 600; color: var(--text); }.dsh-ds .ds-alert__text { color: var(--text-2); }.dsh-ds .ds-alert__text > p { margin: 0; }.dsh-ds .ds-alert__action { flex: none; display: flex; align-items: center; gap: var(--sp-2); }.dsh-ds .ds-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  width: 100%;
  padding: var(--sp-6) var(--sp-4);
  text-align: center;
  font-family: var(--font-sans);
}.dsh-ds .ds-empty__icon { display: inline-flex; color: var(--text-3); }.dsh-ds .ds-empty__title { margin: 0; font-size: var(--fs-sm); font-weight: 600; color: var(--text); }.dsh-ds .ds-empty__text {
  margin: 0;
  max-width: 360px;
  font-size: var(--fs-sm);
  color: var(--text-2);
  line-height: var(--lh);
  text-wrap: pretty;
}.dsh-ds .ds-empty__action { margin-top: var(--sp-1); display: flex; align-items: center; gap: var(--sp-2); }.dsh-ds .ds-loading {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  font-family: var(--font-sans);
  font-size: var(--fs-sm);
  color: var(--text-2);
}.dsh-ds .ds-loading__text { min-width: 0; }.dsh-ds .ds-spinner {
  display: inline-block;
  flex: none;
  width: var(--ctl-sm);
  height: var(--ctl-sm);
  border-radius: var(--r-pill);
  border: 2px solid color-mix(in srgb, var(--text) 18%, transparent);
  border-top-color: var(--accent);
  animation: dsh-ds-spin .8s linear infinite;
}.dsh-ds .ds-spinner--sm { width: var(--ctl-xs); height: var(--ctl-xs); }.dsh-ds .ds-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: var(--ctl-xs);
  height: var(--ctl-xs);
  padding: 0 var(--sp-1);
  border: 1px solid var(--border-strong);
  border-radius: var(--r-xs);
  background: var(--bg-elev);
  color: var(--text-2);
  font-family: var(--font-mono);
  font-size: var(--fs-2xs);
  line-height: 1;
  box-shadow: inset 0 -1px 0 var(--border-strong);
}.dsh-ds .ds-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: var(--ctl-md);
  height: var(--ctl-md);
  overflow: hidden;
  border-radius: var(--r-pill);
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-2);
  font-family: var(--font-sans);
  font-size: var(--fs-xs);
  font-weight: 600;
}.dsh-ds .ds-avatar--sm { width: var(--ctl-sm); height: var(--ctl-sm); font-size: var(--fs-2xs); }.dsh-ds .ds-avatar--lg { width: var(--ctl-lg); height: var(--ctl-lg); font-size: var(--fs-sm); }.dsh-ds .ds-avatar__img { display: block; width: 100%; height: 100%; object-fit: cover; }.dsh-ds .ds-avatar__initials { line-height: 1; }.dsh-ds .ds-breadcrumb {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-1);
  font-family: var(--font-sans);
  font-size: var(--fs-xs);
  color: var(--text-2);
}.dsh-ds .ds-breadcrumb__part { display: inline-flex; align-items: center; gap: var(--sp-1); min-width: 0; }.dsh-ds .ds-breadcrumb__sep { color: var(--text-3); }.dsh-ds .ds-breadcrumb__item {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  text-decoration: none;
  cursor: pointer;
}.dsh-ds .ds-breadcrumb__item:hover { color: var(--text); text-decoration: underline; }.dsh-ds .ds-breadcrumb__item--current { color: var(--text); font-weight: 500; cursor: default; }.dsh-ds .ds-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-1);
  font-family: var(--font-sans);
  font-size: var(--fs-xs);
  color: var(--text-2);
}.dsh-ds .ds-pagination__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: var(--ctl-sm);
  height: var(--ctl-sm);
  padding: 0 var(--sp-2);
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-2);
  font: inherit;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease);
}.dsh-ds .ds-pagination__btn:hover { background: var(--bg-hover); color: var(--text); }.dsh-ds .ds-pagination__btn:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  outline-offset: 1px;
}.dsh-ds .ds-pagination__btn[aria-current="page"] {
  background: var(--bg-elev);
  border-color: var(--border-strong);
  color: var(--text);
  font-weight: 600;
}.dsh-ds .ds-pagination__btn:disabled { opacity: .45; cursor: default; pointer-events: none; }.dsh-ds .ds-pagination__gap { padding: 0 var(--sp-1); color: var(--text-3); }.dsh-ds .ds-filter { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--sp-2); width: 100%; }.dsh-ds .ds-filter__fields {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--sp-2);
  flex: 1 1 auto;
  min-width: 0;
}.dsh-ds .ds-filter__actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); flex: none; }.dsh-ds .ds-table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-elev);
}.dsh-ds .ds-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-sans);
  font-size: var(--fs-sm);
  color: var(--text);
}.dsh-ds .ds-table th {
  height: var(--ctl-md);
  padding: 0 var(--sp-3);
  text-align: left;
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text-2);
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}.dsh-ds .ds-table td {
  padding: var(--sp-2) var(--sp-3);
  vertical-align: middle;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}.dsh-ds .ds-table tbody tr:last-child td { border-bottom: 0; }.dsh-ds .ds-table tbody tr:hover { background: var(--bg-hover); }.dsh-ds .ds-table__align-left { text-align: left; }.dsh-ds .ds-table__align-center { text-align: center; }.dsh-ds .ds-table__align-right { text-align: right; }.dsh-ds .ds-settings-group { display: flex; flex-direction: column; gap: var(--sp-2); width: 100%; min-width: 0; }.dsh-ds .ds-settings-group__title {
  margin: 0;
  font-family: var(--font-sans);
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--text);
}.dsh-ds .ds-settings-group__desc {
  margin: 0;
  font-family: var(--font-sans);
  font-size: var(--fs-xs);
  color: var(--text-3);
  line-height: var(--lh);
}.dsh-ds .ds-settings-group__body { display: flex; flex-direction: column; gap: var(--sp-2); }.dsh-ds .ds-settings-row__main { display: flex; flex: 1 1 160px; flex-direction: column; gap: 2px; min-width: 0; }.dsh-ds .ds-settings-row__hint {
  font-family: var(--font-sans);
  font-size: var(--fs-2xs);
  color: var(--text-3);
  line-height: var(--lh);
}.dsh-ds .ds-settings-row__control { display: flex; flex: none; align-items: center; gap: var(--sp-2); }.dsh-ds .ds-scroll--sm { max-height: 120px; }.dsh-ds .ds-scroll--md { max-height: 200px; }.dsh-ds .ds-scroll--lg { max-height: 360px; }@media (prefers-reduced-motion: reduce) {.dsh-ds .ds-drawer, .dsh-ds .ds-spinner, .dsh-ds .ds-icon-btn.is-loading::after {
    animation: none;
  }}`

/**
 * 把 UI_REACT_CSS 注入 document（幂等：已有同 id 的 <style> 就直接返回）。
 * 页面入口调用一次即可；kit.css 与主题 token 仍需由主题服务/根入口提供。
 */
export function injectUIReactStyles(doc: Document = document): HTMLStyleElement {
  const existing = doc.getElementById(UI_REACT_STYLE_ID)
  if (existing !== null) return existing as HTMLStyleElement
  const style = doc.createElement('style')
  style.id = UI_REACT_STYLE_ID
  style.textContent = UI_REACT_CSS
  doc.head.appendChild(style)
  return style
}
