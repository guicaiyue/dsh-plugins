/**
 * 内嵌预览的主题联动：把宿主当前设计与明暗同步进成品 iframe（archify 生成的单文件 HTML）。
 *
 * 三条约束（设计系统迁移）：
 *   1. 只改运行中的 iframe DOM，**不改写**磁盘上的产物文件；同一份产物在「新窗口」独立打开时
 *      仍走模板自带的 `archify-theme` 存储 / `?theme=` 参数 / 系统偏好兜底。
 *   2. 明暗同步到产物根 `data-theme`；新模板（`Archify.theme.apply`）顺带刷新主题按钮文案与
 *      `aria-pressed`，旧产物没有这个出口时只改属性，按钮下一次点击仍按模板自己的逻辑工作。
 *   3. 设计（stone / mist / paper）不覆盖产物自带的 `data-preset`（图形语言与语义节点色由模板
 *      决定），而是把宿主 `.dsh-ds` 的角色变量（底色 / 面 / 描边 / 文字 / 强调 / 工具条）按
 *      `html[data-theme=…][data-preset]` 注入 iframe 的 `<head>`。这样：
 *      - 预览的面色随宿主设计变化，图形语言保持产物原样；
 *      - 用户点产物工具栏的明暗切换时 `data-theme` 翻转，两个分支各用宿主对应明暗的角色值，
 *        按钮行为与独立打开一致；
 *      - 选择器以 `html` 开头，不会被模板的 SVG 导出（只收 `svg` / `:root` / `[data-theme` 等
 *        开头的规则）抄进导出文件；导出仍按当前计算值取色（所见即所得）。
 */

/** 宿主明暗（与 DSH 的 `body[data-ds-dark-theme]` 对应）。 */
export type PreviewThemeMode = 'light' | 'dark'

/** 宿主当前外观。 */
export interface HostAppearance {
  readonly mode: PreviewThemeMode
  /** 当前设计 id（`html[data-ds-design]`，缺省 stone）；只用于观测变化与样式标记。 */
  readonly design: string
}

/** 宿主角色变量 → 模板变量（只映射外观面 / 文字 / 强调 / 工具条，不碰语义节点色与几何）。 */
const ROLE_TO_ARTIFACT: readonly (readonly [hostVar: string, artifactVar: string])[] = [
  ['--bg', '--bg'],
  ['--bg', '--mask'],
  ['--bg-elev', '--panel'],
  ['--border', '--panel-border'],
  ['--border', '--grid'],
  ['--border-strong', '--canvas-dot'],
  ['--border-strong', '--lane-stroke'],
  ['--text', '--text'],
  ['--text-2', '--text-muted'],
  ['--text-2', '--text-faint'],
  ['--text-3', '--text-dim'],
  ['--text-3', '--arrow'],
  ['--accent', '--arrow-emphasis'],
  ['--bg-menu', '--toolbar-bg'],
  ['--bg-menu', '--toolbar-menu-bg'],
  ['--border', '--toolbar-border'],
  ['--text', '--toolbar-text'],
  ['--bg-hover', '--toolbar-hover'],
]

/** 宿主当前明暗与设计。纯读 DOM，不触发样式计算。 */
export function readHostAppearance(doc: Document = document): HostAppearance {
  const body = doc.body
  const mode: PreviewThemeMode =
    body !== null && typeof body.hasAttribute === 'function' && body.hasAttribute('data-ds-dark-theme')
      ? 'dark'
      : 'light'
  const design = doc.documentElement?.getAttribute('data-ds-design') ?? 'stone'
  return { mode, design }
}

/**
 * 生成注入 iframe 的变量样式。`readVar` 读宿主角色变量（页面根 `.dsh-ds` 的 computed style）。
 * 值里出现 `;` / `{` / `}` 一律丢弃，避免把异常值拼进样式表。
 */
export function artifactThemeCss(
  mode: PreviewThemeMode,
  readVar: (hostVar: string) => string,
): string {
  const decls: string[] = []
  const seen = new Set<string>()
  for (const [hostVar, artifactVar] of ROLE_TO_ARTIFACT) {
    if (seen.has(artifactVar)) continue
    const value = readVar(hostVar).trim()
    if (value === '' || /[;{}]/.test(value)) continue
    seen.add(artifactVar)
    decls.push(`${artifactVar}: ${value};`)
  }
  if (decls.length === 0) return ''
  const body = decls.join(' ')
  // 两条规则：`html[data-theme]` 压过模板的 `[data-theme]`；带上 `[data-preset]` 的那条
  // 压过模板 `[data-preset="x"][data-theme="y"]`（两者同优先级时后写者胜，这里直接抬优先级）。
  return [
    `html[data-theme="${mode}"] { ${body} }`,
    `html[data-theme="${mode}"][data-preset] { ${body} }`,
  ].join('\n')
}

/** 成品模板挂在 iframe 窗口上的主题出口（新模板才有 `apply`）。 */
interface ArtifactThemeApi {
  apply?: (theme: string) => void
}

interface ArtifactWindow extends Window {
  Archify?: { theme?: ArtifactThemeApi }
}

/** 把宿主外观同步进成品 iframe。跨域 / 沙箱拦截时静默跳过（保留成品原样）。 */
export function syncPreviewTheme(frame: HTMLIFrameElement, hostRoot: Element | null): void {
  try {
    const doc = frame.contentDocument
    if (doc === null) return
    const hostDoc = frame.ownerDocument ?? document
    const host = readHostAppearance(hostDoc)
    const root = doc.documentElement
    const win = frame.contentWindow as ArtifactWindow | null
    const apply = win?.Archify?.theme?.apply
    if (typeof apply === 'function') {
      apply.call(win?.Archify?.theme, host.mode)
    } else {
      root.setAttribute('data-theme', host.mode)
    }

    const computed = hostRoot === null ? null : getComputedStyle(hostRoot)
    const css =
      computed === null
        ? ''
        : artifactThemeCss(host.mode, (name) => computed.getPropertyValue(name))
    const head = doc.head
    if (head === null) return
    let style = head.querySelector<HTMLStyleElement>('style[data-dsh-preview-theme]')
    if (style === null) {
      style = doc.createElement('style')
      style.setAttribute('data-dsh-preview-theme', '')
      head.appendChild(style)
    }
    style.setAttribute('data-dsh-host-design', host.design)
    style.textContent = css
  } catch {
    // 跨域或沙箱拦截：保留成品原样（与 hideArtifactHeader 同一策略）
  }
}
