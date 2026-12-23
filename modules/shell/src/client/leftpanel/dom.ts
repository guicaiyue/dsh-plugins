/**
 * 侧栏行列表的 DOM 读取与隐藏标记（旧包 `rowEntries` / `findRowList` /
 * `applyRowMarks`）。
 *
 * 为什么是「表现层遍历」：行列表归外壳所有（它给每个活的 `sidebar.panellist` 条目
 * 渲染一行，没有 hidden 概念），注销别的插件的注册不是这里该做的。这里拥有的
 * 只是一次表现层遍历：找到外壳的行列表（那个 `<nav>`，子节点是面板行按钮），
 * 按同一套排序投影逐位匹配（再用可访问名交叉核对），给隐藏的行打上属性，由本包
 * 的一条 CSS 规则变成 `display:none`。
 *
 * 这样别的插件的组件仍然挂着、状态不丢，而且自愈：外壳重渲染（切语言、折叠/展开、
 * 插件晚加载）时 MutationObserver 会重新打标。行数与投影对不上、或名字对不上时，
 * 宁可「什么都不隐藏」，也不「隐藏错行」。
 */
import { COLLECTION_ATTR, HIDE_ATTR } from './constants.ts'
import type { PanelEntry } from './types.ts'

/** 行列表里的一项：外壳为一行布局的最外层盒子、带可访问名的按钮、是不是「更多」。 */
export interface RowEntry {
  readonly el: Element
  readonly button: Element
  readonly launcher: boolean
  readonly name: string
}

/**
 * 行列表里的行，按 DOM 顺序。
 *
 * 只有行*按钮*带可访问名，所以拿它和投影比对。要打隐藏标记的是外壳为这一行布局的
 * 最外层盒子，而这个盒子在两个 DSH 版本之间挪过位置：
 *
 *   - 0.2.x 把行包起来 —— `<div class="…panelEntry"><button class="…panelRow"
 *     aria-label="…">…</button><button class="…panelUnpin" …></button></div>`；
 *     隐藏里面的按钮会留下包装盒和「取消固定」按钮，所以包装盒才是行。
 *   - 0.1.x 把行按钮直接挂在 `<nav>` 下；那里按钮自己就是行。
 *
 * 两种形状都读，升级后照常工作。外壳自己的溢出启动器（「更多」）是同样的包装形状、
 * 也带名字，所以也会被列出来并打标：要投影*面板*条目的调用方跳过它。
 */
export function rowEntries(rowList: Element): RowEntry[] {
  const entries: RowEntry[] = []
  for (const node of [...rowList.children]) {
    if (node === null || node === undefined || typeof node.tagName !== 'string') continue
    const button = node.tagName === 'BUTTON' ? node : (node.firstElementChild ?? null)
    if (button === null || button === undefined || button.tagName !== 'BUTTON') continue
    // 我们自己注入的行也是行形状；它绝不能被当成面板条目读回来，否则它会把自己
    // 列进卡片里。
    if (button.getAttribute(COLLECTION_ATTR) !== null) continue
    entries.push({
      el: node,
      button,
      // 溢出启动器会开菜单；面板行从不。
      launcher: button.getAttribute('aria-haspopup') === 'menu',
      name: button.getAttribute('aria-label') ?? '',
    })
  }
  return entries
}

/**
 * 找侧栏的行列表：装着面板行的那个 `<nav>`。
 *
 * 按结构识别 —— 一个 `nav`，直接子节点都是行、每个行都带可访问名 —— 所以不依赖
 * 任何哈希类名、文案或插件自己的锚点。
 */
export function findRowList(doc: Document | null): Element | null {
  if (doc === null) return null
  for (const nav of [...doc.querySelectorAll('nav')]) {
    const entries = rowEntries(nav)
    if (entries.length === 0) continue
    // 面板行是带可访问名的行；工作区与底部座位是另一种形状的列表。
    if (entries.every((entry) => entry.name !== '')) return nav
  }
  return null
}

/**
 * 给隐藏的行打标，其余摘掉标记。
 *
 * 位置匹配用每行的可访问名交叉核对；行数与投影对不上时，只动名字与某个隐藏面板的
 * 标签完全一致的行。
 */
export function applyRowMarks(doc: Document | null, ids: readonly string[], list: readonly PanelEntry[]): void {
  const rowList = findRowList(doc)
  if (rowList === null) return

  // 启动器是列表里的一行但不是面板条目：它既不能挪动位置匹配，也不能被它隐藏。
  const entries = rowEntries(rowList).filter((entry) => !entry.launcher)
  const hiddenSet = new Set(ids)
  const positional = entries.length === list.length
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (entry === undefined) continue
    const { el, name } = entry
    const panel = positional ? list[index] : undefined
    let hide = false
    if (panel !== undefined) {
      hide = hiddenSet.has(panel.id)
      // 位置命中但可访问名对不上：不信它。
      if (hide && name !== '' && name !== panel.label) hide = false
    } else {
      hide = name !== '' && list.some((item) => item.label === name && hiddenSet.has(item.id))
    }
    if (hide) el.setAttribute(HIDE_ATTR, '')
    else el.removeAttribute(HIDE_ATTR)
  }
}

/** 外壳自己的溢出启动器（「更多」）：包着带 `aria-haspopup=menu` 的行按钮的包装盒。 */
export function findMoreLauncher(doc: Document | null): { wrapper: Element; button: Element } | null {
  const rowList = findRowList(doc)
  if (rowList === null) return null
  const launcher = rowEntries(rowList).find((entry) => entry.launcher)
  if (launcher === undefined) return null
  return { wrapper: launcher.el, button: launcher.button }
}

/** 从当前 DOM 读出的行模型：行列表、行按钮、面板条目（带字形与隐藏态）。 */
export interface RowModel {
  readonly rowList: Element
  readonly rows: Element[]
  readonly items: { id: string; label: string; glyph: string | null; hidden: boolean }[]
}

/** 收集活的面板行与每行画的字形（投影顺序；`rowEntries` 已排除注入行与启动器）。 */
export function readRowModel(doc: Document | null, panels: readonly PanelEntry[]): RowModel | null {
  const rowList = findRowList(doc)
  if (rowList === null) return null
  const entries = rowEntries(rowList).filter((entry) => !entry.launcher)
  const byLabel = new Map(panels.map((panel) => [panel.label, panel.id]))
  const items = entries.map(({ el, button, name }) => {
    const glyph = button.firstElementChild
    return {
      id: byLabel.get(name) ?? name,
      label: name,
      glyph: glyph === null || glyph === undefined ? null : glyph.innerHTML,
      hidden: el.getAttribute(HIDE_ATTR) !== null,
    }
  })
  return { rowList, rows: entries.map((entry) => entry.button), items }
}
