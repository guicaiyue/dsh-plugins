/**
 * 左侧面板的整份样式（旧包 `CSS` 数组逐条搬过来）。
 *
 * 规矩（旧包 AGENTS.md 硬约束 1）：注入 DOM 的类名必须避开宿主与本插件设置页已用的
 * 名字 —— 设置页容器是 `.lp-panel`，侧栏浮层只能用 `.lp-fly*`；把浮层也叫
 * `.lp-card` 会让 `position:fixed` 落到设置页卡片上，整页叠成一团。
 *
 * 颜色全部来自 `--dsw-*` 令牌，没有 @import、没有远程 URL：换主题只会让外观降级，
 * 不会让页面渲染不出来。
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

  '.lp-root{--lp-tint:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);--lp-tint-strong:color-mix(in srgb,var(--dsw-alias-label-primary) 13%,transparent);--lp-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;width:100%;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,inherit);font-size:14px;line-height:1.6;letter-spacing:.005em}',
  '.lp-root *,.lp-root *::before,.lp-root *::after{box-sizing:border-box}',
  '.lp-root h1,.lp-root h2,.lp-root h3,.lp-root p{margin:0}',
  '.lp-root button{font:inherit;color:inherit}',
  '.lp-root :focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',

  '.lp-head{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;flex-wrap:wrap}',
  '.lp-head-main{min-width:0}',
  '.lp-ico{display:block}',
  '.lp-h1{margin:0;font-size:16px;line-height:24px;font-weight:500}',
  '.lp-lede{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:var(--fs-xs,12px);max-width:560px}',
  // 本地动作样式，不是第二个按钮组件：设计系统 kit（`.ds-btn`）是可选插件，这一页
  // 不能假定它加载了，所以类名不占用任何组件名词。
  '.lp-act{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 11px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer;white-space:nowrap;flex:none;transition:border-color .15s ease,color .15s ease,background .15s ease}',
  '.lp-act:hover:not([disabled]){background:var(--lp-tint);border-color:var(--dsw-alias-border-l4);color:var(--dsw-alias-label-primary)}',
  '.lp-act:active:not([disabled]){background:var(--lp-tint-strong)}',
  '.lp-act[disabled]{opacity:.5;cursor:default}',
  '.lp-meta{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-tertiary);flex-wrap:wrap;margin-top:8px}',
  '.lp-sep{width:3px;height:3px;border-radius:50%;background:var(--dsw-alias-label-tertiary);opacity:.75;flex:none}',
  '.lp-err{margin-top:12px;padding:9px 12px;border-radius:var(--dsw-radius-sm);border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary);font-size:var(--fs-xs,12px)}',

  '.lp-section{margin-top:22px}',
  '.lp-section-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:8px}',
  '.lp-h2{margin:0;font-size:13px;font-weight:600}',
  '.lp-hint{color:var(--dsw-alias-label-tertiary);font-size:12px}',
  // `lp-panel` 是设置页的容器盒子。故意不叫 `.lp-card`：下面的浮层绝不能继承设置页的
  // 规则（见文件头与旧包 AGENTS.md 约束 1），而且这个名字不是任何 kit 组件名词。
  '.lp-panel{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);overflow:hidden}',

  '.lp-row{display:flex;align-items:center;gap:12px;padding:11px 14px;min-width:0}',
  '.lp-row + .lp-row{border-top:1px solid var(--dsw-alias-border-l2)}',
  '.lp-row[data-hidden="true"] .lp-name{color:var(--dsw-alias-label-tertiary);text-decoration:line-through;text-decoration-thickness:1px}',
  '.lp-glyph{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:var(--dsw-radius-sm);background:var(--lp-tint);color:var(--dsw-alias-label-secondary)}',
  '.lp-row[data-hidden="true"] .lp-glyph{color:var(--dsw-alias-label-tertiary)}',
  '.lp-main{flex:1 1 auto;min-width:0}',
  '.lp-name{display:block;font-size:var(--fs-sm,13px);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.lp-sub{display:block;margin-top:2px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:var(--lp-mono);font-size:11px}',
  '.lp-state{flex:none;font-size:11px;padding:1px 7px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
  '.lp-state[data-tone="hidden"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 45%,transparent);color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent)}',

  '.lp-switch{flex:none;position:relative;width:38px;height:var(--ctl-xs,20px);border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--lp-tint);cursor:pointer;padding:0;transition:background .15s ease,border-color .15s ease}',
  '.lp-switch:hover{border-color:var(--dsw-alias-border-l4)}',
  '.lp-switch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary);border-color:transparent}',
  '.lp-knob{position:absolute;top:1px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-shadow-lv1);transition:transform .15s ease}',
  '.lp-switch[aria-checked="true"] .lp-knob{transform:translateX(16px);background:var(--dsw-alias-label-on-color)}',
  '@media (prefers-reduced-motion:reduce){.lp-knob,.lp-switch,.lp-act{transition:none}}',

  // ── 集合行 + 卡片（注入侧栏 DOM 的样式） ──
  `[${COLLECTION_ATTR}]{position:relative}`,
  // 外壳自己的溢出启动器折进卡片当第二层；它是 `<span>` 包装，所以隐藏规则打包装上。
  `[${MORE_HIDE_ATTR}]{display:none !important}`,
  // 集合模式把所有面板行折起，行列表的高度就等于集合行 —— 钉*列表*就是钉那一行。
  // 下面的会话列表继续在它底下滚；不透明背景（加上填满外壳自己 8px 下边距的阴影）
  // 是两者不互相透色的原因。摘掉属性就恢复外壳原样。
  `[${PIN_ATTR}]{position:sticky;top:0;z-index:6;background:var(--dsw-specific-sidebar-fill,var(--dsw-alias-bg-layer-1));box-shadow:0 8px 0 0 var(--dsw-specific-sidebar-fill,var(--dsw-alias-bg-layer-1))}`,
  // 读真实溢出菜单要先打开它；这条让那次读取不可见，而不是闪一个挂到隐藏行上的菜单。
  `html[${HARVEST_ATTR}] [role="menu"]{opacity:0 !important;pointer-events:none !important}`,
  // 尺寸抄外壳自己的行（`.panelRow` + 包装层画的 3px `--dsh-sidebar-paint-inset` 边），
  // 注入的行在两代标记里都能和邻居对齐：0.2.x 的盒子是包装层、0.1.x 是按钮，而只有
  // 按钮是我们的。
  '.lp-coll{display:flex;align-items:center;gap:6px;box-sizing:border-box;width:100%;min-height:32px;padding:5px 9px;border:0;border-inline:3px solid transparent;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:22px;text-align:left;cursor:pointer;transition:background-color .15s ease}',
  '.lp-coll:hover,.lp-coll[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover)}',
  '.lp-coll:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',
  '.lp-coll-glyph{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px}',
  // 折叠轨：外壳给每行一个 36px 方块，行只留字形，文字部分全让开。
  '.lp-coll[data-collapsed="true"]{width:36px;justify-content:center;padding:0;gap:0;border-inline:0}',
  '.lp-coll[data-collapsed="true"] .lp-coll-label,'
    + '.lp-coll[data-collapsed="true"] .lp-coll-count,'
    + '.lp-coll[data-collapsed="true"] .lp-coll-slash,'
    + '.lp-coll[data-collapsed="true"] .lp-coll-item,'
    + '.lp-coll[data-collapsed="true"] .lp-coll-chev{display:none}',
  // 选中的条目在轨道里以角标保持存在。
  '.lp-coll[data-collapsed="true"]{position:relative}',
  '.lp-coll[data-collapsed="true"][data-has-selection="true"]::after{content:"";position:absolute;right:4px;bottom:5px;width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-state-business-primary)}',
  '.lp-coll-label{flex:0 0 auto;white-space:nowrap}',
  '.lp-coll-count{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:16px;padding:0 4px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}',
  '.lp-coll-slash{flex:0 0 auto;color:var(--dsw-alias-label-tertiary);margin:0 0}',
  '.lp-coll-item{flex:0 1 auto;display:inline-flex;align-items:center;gap:6px;min-width:0;color:var(--dsw-alias-label-primary)}',
  '.lp-coll-item[hidden],.lp-coll-slash[hidden]{display:none}',
  '.lp-coll-item-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.lp-coll-chev{flex:0 0 auto;margin-left:auto;color:var(--dsw-alias-label-tertiary);display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;transition:color .15s ease}',
  '.lp-coll:hover .lp-coll-chev,.lp-coll[aria-expanded="true"] .lp-coll-chev{color:var(--dsw-alias-label-secondary)}',

  '.lp-fly{position:fixed;z-index:2147483000;box-sizing:border-box;padding:6px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);border:var(--dsh-hairline-width,.5px) solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:22px}',
  '.lp-fly[hidden]{display:none}',
  '.lp-fly-cols{display:grid;grid-template-columns:1fr 1fr;position:relative}',
  '.lp-fly-cols::before{content:"";position:absolute;left:50%;top:8px;bottom:8px;width:1px;background:var(--dsw-alias-border-l2);transform:translateX(-.5px)}',
  '.lp-fly-col{display:flex;flex-direction:column;gap:2px;min-width:0;padding:0 2px}',
  '.lp-fly-item{position:relative;display:flex;align-items:center;gap:8px;width:100%;height:36px;padding:0 9px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:14px;line-height:22px;text-align:left;cursor:pointer;transition:background-color .14s ease,color .14s ease}',
  '.lp-fly-item:hover,.lp-fly-item[data-focus="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
  '.lp-fly-item:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',
  '.lp-fly-item-glyph{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;color:var(--dsw-alias-label-tertiary)}',
  '.lp-fly-item-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.lp-fly-item[data-selected="true"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-label-primary);font-weight:600}',
  '.lp-fly-item[data-selected="true"] .lp-fly-item-glyph{color:var(--dsw-alias-state-business-primary)}',
  '.lp-fly-item[data-selected="true"]::before{content:"";position:absolute;left:0;top:50%;width:2px;height:16px;border-radius:var(--dsw-radius-xs);transform:translateY(-50%);background:var(--dsw-alias-state-business-primary)}',
  '.lp-fly-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;padding:7px 10px 3px;border-top:var(--dsh-hairline-width,.5px) solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-size:var(--fs-2xs,11px);line-height:16px}',
  '.lp-fly-foot kbd{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;padding:0 4px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);color:var(--dsw-alias-label-secondary)}',
  '@media (prefers-reduced-motion:reduce){.lp-coll,.lp-coll-chev,.lp-fly-item{transition:none}}',

  '.lp-empty{padding:20px 14px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:var(--fs-xs,12px)}',
  '.lp-note{margin-top:22px;padding:13px 14px;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:var(--fs-xs,12px)}',
  '.lp-note b{display:block;margin-bottom:4px;font-size:12px;color:var(--dsw-alias-label-primary)}',
]

/** 整份样式表（一条 `<style>` 注入）。 */
export const LEFTPANEL_CSS: string = RULES.join('\n')
