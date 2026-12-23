/**
 * 外壳自己的溢出菜单（「更多」）的读取与触发（旧包 `harvestMoreEntries` /
 * `activateMoreEntry`）。
 *
 * 「更多」的条目不是写死的：把外壳真实菜单开一次、读 `[role=menuitem]`、再关掉
 * （期间给 `<html>` 挂 `data-dsh-leftpanel-harvest` 让菜单透明）。所以别的插件往
 * `sidebar.panellist.actions` 加东西会自动跟上来。菜单内容是另一个插件的 React 树，
 * 没有 API 能枚举它，唯一诚实的来源就是菜单本身。
 */
import { HARVEST_ATTR } from './constants.ts'

/** 从外壳菜单里读到的一条（动作，不是面板）。 */
export interface MoreEntry {
  readonly label: string
  readonly glyph: string
}

export interface OverflowDeps {
  readonly doc: Document | null
  readonly win: Window | null
  /** 外壳的溢出启动器；没有就是 null。 */
  findLauncher(): { wrapper: Element; button: Element } | null
}

export interface OverflowController {
  entries(): readonly MoreEntry[]
  reset(): void
  /** 开一次真实菜单、读条目、关掉；成功（读到至少一条）返回 true。 */
  harvest(): Promise<boolean>
  /** 触发一条读到的动作：开真实菜单、点它。 */
  activate(label: string): Promise<void>
}

/** 等一帧，让 React 刚打开的菜单进 DOM。 */
function nextPaint(win: Window | null): Promise<void> {
  return new Promise((resolve) => {
    if (win !== null && typeof win.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => {
        win.setTimeout(resolve, 0)
      })
    } else {
      setTimeout(resolve, 32)
    }
  })
}

export function createOverflow(deps: OverflowDeps): OverflowController {
  let moreEntries: MoreEntry[] = []

  return {
    entries: () => moreEntries,
    reset() {
      moreEntries = []
    },
    async harvest() {
      const doc = deps.doc
      const win = deps.win
      const launcher = deps.findLauncher()
      const root = doc === null ? null : doc.documentElement
      if (launcher === null || doc === null || root === null || root === undefined) return false
      root.setAttribute(HARVEST_ATTR, '')
      try {
        launcher.button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        await nextPaint(win)
        const rows = [...doc.querySelectorAll('[role="menuitem"]')]
        if (rows.length === 0) return false
        moreEntries = rows
          .map((row) => {
            const glyphHost = row.querySelector('span')
            return {
              label: (row.getAttribute('aria-label') ?? row.textContent ?? '').trim(),
              glyph: glyphHost === null ? '' : glyphHost.innerHTML,
            }
          })
          .filter((entry) => entry.label !== '')
        return moreEntries.length > 0
      } catch {
        // 读别的插件的菜单是尽力而为：任何失败都只意味着「没有第二层」，绝不是坏侧栏。
        return false
      } finally {
        // 关掉开的东西，再停止隐藏菜单。
        try {
          doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          doc.body?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        } catch {
          // 没有事件的桩 document 也得干净收尾。
        }
        root.removeAttribute(HARVEST_ATTR)
      }
    },
    async activate(label) {
      const doc = deps.doc
      if (doc === null) return
      const launcher = deps.findLauncher()
      if (launcher === null) return
      launcher.button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await nextPaint(deps.win)
      const rows = [...doc.querySelectorAll('[role="menuitem"]')]
      const row = rows.find(
        (candidate) => (candidate.getAttribute('aria-label') ?? candidate.textContent ?? '').trim() === label,
      )
      if (row !== undefined) {
        row.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      } else {
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      }
    },
  }
}
