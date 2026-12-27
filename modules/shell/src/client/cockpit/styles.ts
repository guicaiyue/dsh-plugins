/**
 * 驾驶舱样式（搬自旧包 `packages/dsh-cockpit/client.js` 的 `CSS`）。
 *
 * DSG6 阶段 4（migrate-shell）之后的边界：
 *   - **重复皮肤交给共享 kit**：标签栏 `ds-tabs` / `ds-tabs__tab`、
 *     空态 `ds-empty`（由入口常驻基础样式提供，页面外不泄漏，见 `libs/ui` 的 scoped kit）；
 *   - **这里只留布局**：顶栏、页签条、内容区、响应式、溢出滚动，以及页面特有自己的
 *     标题/说明排版；
 *   - **颜色与阶梯只用角色变量**（`--bg` / `--text` / `--text-2` / `--text-3` /
 *     `--border`）与阶梯（`--fs-*` / `--sp-*`），它们由 `.dsh-ds` 作用域按当前设计
 *     （stone / mist / paper）× 明暗注入，所以换设计不需要改这里；
 *   - 入口块不能 import `@dsh-harness/ui-react`（会拆出额外公共块、破冻结的入口
 *     require 测试），所以外观靠 `.ds-*` 类名、结构与行为在本目录里用原生元素 +
 *     宿主 React 实现。
 *
 * 冻结的对外选择器（`tools/design/system/lib/browser.mjs`、K13 页面基线、发布演练）：
 * `.dwc-root` / `.dwc-tab` / `.dwc-content` / `.dwc-empty` 都还在（其中 `.dwc-tab`
 * 仍带着自己的类名，另外挂 `ds-tabs__tab` 拿共享外观）。
 */
export const COCKPIT_CSS = `
.dwc-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--bg);color:var(--text);font-family:var(--font-sans);font-size:var(--fs-sm);line-height:var(--lh);}
.dwc-header{display:flex;align-items:stretch;flex:none;min-width:0;border-bottom:1px solid var(--border);}
.dwc-title{display:flex;align-items:center;margin:0;flex:none;padding-inline:var(--sp-3);color:var(--text-2);}
.dwc-title::after{content:"";height:1em;border-right:1px solid var(--border-strong);margin-inline-start:var(--sp-3);}
.dwc-tabs{display:flex;gap:var(--sp-1);min-width:0;align-items:center;padding-block:var(--sp-1);flex:1;overflow-x:auto;scrollbar-width:none;}
.dwc-tabs::-webkit-scrollbar{height:0;}
.dwc-tab{flex:none;}
.dwc-content{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;background:var(--bg);}
.dwc-content>*{flex:1;min-height:0;}
.dwc-empty{flex:1;}
.dwc-missing{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:var(--sp-5);font-size:var(--fs-xs);line-height:var(--lh);color:var(--text-3);}
@media (max-width:640px){.dwc-title{display:none;}}
`
