/**
 * 左侧面板的整份样式（旧包 `CSS` 数组逐条搬过来）。
 *
 * 规矩（旧包 AGENTS.md 硬约束 1）：注入 DOM 的类名必须避开宿主与本插件设置页已用的
 * 名字 —— 设置页容器是 `.lp-panel`，侧栏浮层只能用 `.lp-fly*`；把浮层也叫
 * `.lp-card` 会让 `position:fixed` 落到设置页卡片上，整页叠成一团。
 *
 * DSG6 阶段 4（migrate-shell）之后的边界：
 *   - **重复皮肤交给共享 kit**：按钮 `ds-btn`（`.lp-act` 只留布局）、开关 `ds-switch`
 *     （替换 `.lp-switch` / `.lp-knob`）、状态徽标 `ds-badge`（替换 `.lp-state` 皮肤）、
 *     卡片 `ds-card`（`.lp-panel` / `.lp-note`）、提示条 `ds-alert`（`.lp-err`）、
 *     空态 `ds-empty`（`.lp-empty`）、浮层菜单 `ds-menu` / `ds-menu__item` / `ds-kbd`
 *     （`.lp-fly` / `.lp-fly-item` / 底部键帽）。这些外观由入口常驻基础样式提供，
 *     类名限定在 `.dsh-ds` 子树内（页面外不泄漏）。
 *   - **这里只留本模块自己的东西**：侧栏行（`.lp-coll*`，要抄外壳自己的行高/字形/折叠轨）、
 *     浮层的定位与两列布局（`.lp-fly*`）、设置页的排版与行/字形/字号、响应式。
 *   - **颜色与阶梯只用角色变量**（`--bg*` / `--text*` / `--border*` / `--accent` / `--warn` /
 *     `--danger` / `--shadow`）与阶梯（`--fs-*` / `--r-*` / `--sp-*` / `--ctl-*`）。它们由
 *     `.dsh-ds` 作用域按当前设计（stone / mist / paper）× 明暗注入：浮层、注入的行、
 *     设置页根都带 `.dsh-ds`，所以换设计不需要改这里。
 *   - **例外：外壳拥有的节点**（行列表 `nav` 上的钉标记 `[data-dsh-leftpanel-pinned]`）。
 *     它不在 `.dsh-ds` 子树里，角色变量取不到，所以写「角色变量 → 宿主 token」的
 *     回退链（`var(--bg-sidebar, var(--dsw-alias-bg-module-platform, …))`）；宿主
 *     token 由 JS 主题层（`theme/state.ts` 的 `overrideTokens`）按当前设计覆盖，仍是
 *     换设计跟着走。
 *
 * 没有 @import、没有远程 URL：换主题只会让外观降级，不会让页面渲染不出来。
 */
import {
  COLLECTION_ATTR,
  HARVEST_ATTR,
  HIDE_ATTR,
  MORE_HIDE_ATTR,
  PIN_ATTR,
} from './constants.ts'

const RULES: readonly string[] = [
  // 唯一的全局规则：打过标的侧栏行消失。`!important` 是因为外壳自己设了行的 display。
  `[${HIDE_ATTR}]{display:none !important}`,

  '.lp-root{--lp-tint:color-mix(in srgb,var(--text) 6%,transparent);--lp-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;width:100%;color:var(--text);font-family:var(--font-sans);font-size:var(--fs-sm);line-height:var(--lh);letter-spacing:.005em}',
  '.lp-root *,.lp-root *::before,.lp-root *::after{box-sizing:border-box}',
  '.lp-root h1,.lp-root h2,.lp-root h3,.lp-root p{margin:0}',

  '.lp-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--sp-5);flex-wrap:wrap}',
  '.lp-head-main{min-width:0}',
  '.lp-ico{display:block}',
  '.lp-h1{margin:0;font-size:var(--fs-lg);line-height:1.5;font-weight:500}',
  '.lp-lede{margin:var(--sp-1) 0 0;color:var(--text-2);font-size:var(--fs-xs);max-width:560px}',
  // 动作按钮的外观来自 `.ds-btn`（`ds-btn ds-btn--sm ds-btn--neutral`）；`.lp-act` 只留布局。
  '.lp-act{flex:none}',
  '.lp-meta{display:flex;align-items:center;gap:var(--sp-2);font-size:var(--fs-xs);color:var(--text-3);flex-wrap:wrap;margin-top:var(--sp-2)}',
  '.lp-sep{width:3px;height:3px;border-radius:50%;background:var(--text-3);opacity:.75;flex:none}',
  // 提示条的外观来自 `.ds-alert.ds-alert--danger`；这里只留外边距。
  '.lp-err{margin-top:var(--sp-3)}',

  '.lp-section{margin-top:var(--sp-5)}',
  '.lp-section-head{display:flex;align-items:baseline;gap:var(--sp-2);flex-wrap:wrap;margin-bottom:var(--sp-2)}',
  '.lp-h2{margin:0;font-size:var(--fs-sm);font-weight:600}',
  '.lp-hint{color:var(--text-3);font-size:var(--fs-xs)}',
  // `lp-panel` 是设置页的容器盒子（外观 `ds-card`，内边距归零让行自己撑满）。
  // 故意不叫 `.lp-card`：下面的浮层绝不能继承设置页的规则（见文件头与旧包 AGENTS.md
  // 约束 1），而且这个名字不是任何 kit 组件名词。
  '.lp-panel{--ds-card-pad:0;overflow:hidden}',

  '.lp-row{display:flex;align-items:center;gap:var(--sp-3);padding:var(--sp-3) var(--sp-4);min-width:0}',
  '.lp-row + .lp-row{border-top:1px solid var(--border)}',
  '.lp-row[data-hidden="true"] .lp-name{color:var(--text-3);text-decoration:line-through;text-decoration-thickness:1px}',
  '.lp-glyph{flex:none;display:inline-flex;align-items:center;justify-content:center;width:var(--ctl-md);height:var(--ctl-md);border-radius:var(--r-sm);background:var(--lp-tint);color:var(--text-2)}',
  '.lp-row[data-hidden="true"] .lp-glyph{color:var(--text-3)}',
  '.lp-main{flex:1 1 auto;min-width:0}',
  '.lp-name{display:block;font-size:var(--fs-sm);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.lp-sub{display:block;margin-top:2px;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:var(--lp-mono);font-size:var(--fs-2xs)}',
  // 状态徽标的外观来自 `.ds-badge`（隐藏时挂 `ds-badge--warn`）；这里只留布局。
  '.lp-state{flex:none}',

  // ── 集合行 + 卡片（注入侧栏 DOM 的样式） ──
  `[${COLLECTION_ATTR}]{position:relative}`,
  // 外壳自己的溢出启动器折进卡片当第二层；它是 `<span>` 包装，所以隐藏规则打包装上。
  `[${MORE_HIDE_ATTR}]{display:none !important}`,
  // 集合模式把所有面板行折起，行列表的高度就等于集合行 —— 钉*列表*就是钉那一行。
  // 下面的会话列表继续在它底下滚；不透明背景（加上填满外壳自己 8px 下边距的阴影）
  // 是两者不互相透色的原因。摘掉属性就恢复外壳原样。行列表是外壳的节点（不在
  // `.dsh-ds` 子树里），所以走「角色变量 → 宿主 token」的回退链。
  `[${PIN_ATTR}]{position:sticky;top:0;z-index:6;background:var(--bg-sidebar,var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1)));box-shadow:0 8px 0 0 var(--bg-sidebar,var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1)))}`,
  // 读真实溢出菜单要先打开它；这条让那次读取不可见，而不是闪一个挂到隐藏行上的菜单。
  `html[${HARVEST_ATTR}] [role="menu"]{opacity:0 !important;pointer-events:none !important}`,
  // 尺寸抄外壳自己的行（`.panelRow` + 包装层画的 3px `--dsh-sidebar-paint-inset` 边），
  // 注入的行在两代标记里都能和邻居对齐：0.2.x 的盒子是包装层、0.1.x 是按钮，而只有
  // 按钮是我们的。
  '.lp-coll{display:flex;align-items:center;gap:6px;box-sizing:border-box;width:100%;min-height:var(--ctl-lg);padding:5px 9px;border:0;border-inline:3px solid transparent;border-radius:var(--r-md);background:transparent;color:var(--text);font-family:var(--font-sans);font-size:var(--fs-md);line-height:1.6;text-align:left;cursor:pointer;transition:background-color .15s ease}',
  '.lp-coll:hover,.lp-coll[aria-expanded="true"]{background:var(--bg-hover)}',
  '.lp-coll:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 55%,transparent);outline-offset:-2px}',
  '.lp-coll-glyph{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px}',
  // 折叠轨：外壳给每行一个 36px 方块，行只留字形，文字部分全让开。
  '.lp-coll[data-collapsed="true"]{width:var(--ctl-xl);justify-content:center;padding:0;gap:0;border-inline:0}',
  '.lp-coll[data-collapsed="true"] .lp-coll-label,'
    + '.lp-coll[data-collapsed="true"] .lp-coll-count,'
    + '.lp-coll[data-collapsed="true"] .lp-coll-slash,'
    + '.lp-coll[data-collapsed="true"] .lp-coll-item,'
    + '.lp-coll[data-collapsed="true"] .lp-coll-chev{display:none}',
  // 选中的条目在轨道里以角标保持存在。
  '.lp-coll[data-collapsed="true"]{position:relative}',
  '.lp-coll[data-collapsed="true"][data-has-selection="true"]::after{content:"";position:absolute;right:4px;bottom:5px;width:5px;height:5px;border-radius:50%;background:var(--accent)}',
  '.lp-coll-label{flex:0 0 auto;white-space:nowrap}',
  '.lp-coll-count{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:16px;padding:0 4px;border-radius:var(--r-sm);background:color-mix(in srgb,var(--text) 8%,transparent);color:var(--text-3);font-size:var(--fs-2xs);line-height:16px;font-variant-numeric:tabular-nums}',
  '.lp-coll-slash{flex:0 0 auto;color:var(--text-3);margin:0}',
  '.lp-coll-item{flex:0 1 auto;display:inline-flex;align-items:center;gap:6px;min-width:0;color:var(--text)}',
  '.lp-coll-item[hidden],.lp-coll-slash[hidden]{display:none}',
  '.lp-coll-item-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.lp-coll-chev{flex:0 0 auto;margin-left:auto;color:var(--text-3);display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;transition:color .15s ease}',
  '.lp-coll:hover .lp-coll-chev,.lp-coll[aria-expanded="true"] .lp-coll-chev{color:var(--text-2)}',

  // 浮层：外观来自 `.ds-menu`（`--mat-pop` 底、描边、阴影、圆角、模糊）；这里只留
  // 定位（fixed + 贴行）与两列布局。`[hidden]` 必须自己写：kit 的 `display:flex`
  // 会盖掉 UA 的 `[hidden]{display:none}`。
  '.lp-fly{position:fixed;z-index:2147483000;box-sizing:border-box}',
  '.lp-fly[hidden]{display:none}',
  // 给读屏的标题：视觉上仍是「两列条目 + 底部提示」，不多个页头。
  '.lp-fly-title{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
  '.lp-fly-cols{display:grid;grid-template-columns:1fr 1fr;position:relative}',
  '.lp-fly-cols::before{content:"";position:absolute;left:50%;top:var(--sp-2);bottom:var(--sp-2);width:1px;background:var(--border);transform:translateX(-.5px)}',
  '.lp-fly-col{display:flex;flex-direction:column;gap:2px;min-width:0;padding:0 2px}',
  // 行的外观来自 `.ds-menu__item`（悬停/键盘高亮 `data-highlighted`、选中
  // `data-state="checked"`、focus-visible 都在 kit 里）；这里只留布局与选中项字形。
  '.lp-fly-item{position:relative}',
  '.lp-fly-item-glyph{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;color:var(--text-3)}',
  '.lp-fly-item[data-selected="true"] .lp-fly-item-glyph{color:var(--accent)}',
  '.lp-fly-foot{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);margin-top:var(--sp-1);padding:var(--sp-2) var(--sp-2) var(--sp-1);border-top:1px solid var(--border);color:var(--text-3);font-size:var(--fs-2xs);line-height:1.5}',
  // kit 自己的 `[class^="ds-"]` reduced-motion 规则已覆盖 `.ds-*` 元素；这两条是本模块
  // 自己的过渡（`.lp-coll` / 箭头颜色）。
  '@media (prefers-reduced-motion:reduce){.lp-coll,.lp-coll-chev{transition:none}}',

  '.lp-note{margin-top:var(--sp-5);--ds-card-pad:var(--sp-3) var(--sp-4)}',
  '.lp-note-title{display:block;margin-bottom:var(--sp-1);font-size:var(--fs-xs);color:var(--text)}',
  '.lp-note-body{font-size:var(--fs-xs);color:var(--text-2)}',
]

/** 整份样式表（一条 `<style>` 注入）。 */
export const LEFTPANEL_CSS: string = RULES.join('\n')
