/**
 * 设计示例预览的沙箱拼装（纯函数，页面与单测共用）。
 *
 * 约束（任务书 DSG5 · 安全）：
 *   - iframe 只给 `sandbox="allow-scripts"`；**绝不** `allow-same-origin`（同源 + 脚本 = 能碰
 *     宿主页面与存储）。宿主响应里的 `sandbox` 字段不直接采信，统一由本模块的常量决定；
 *   - `srcdoc` 只由宿主 `/preview` 返回的 `html` 加两段注入组成：第一段是
 *     `<meta http-equiv="Content-Security-Policy" content="<宿主响应的 csp>">`，第二段是
 *     示例配色变量样式（把当前设计的角色 token 映射到示例使用的 `--ui-*` 显示层变量，
 *     放在示例自身样式之前、选择器 `html:root` 比示例的 `:root` 更具体，所以能覆盖示例
 *     自带的配色，同时不拼任何页面 DOM）；
 *   - 未审（`executable !== true`）的示例不生成 `srcdoc`、不执行任何脚本，只给源码文本
 *     （`sourceText`），由页面用 `<pre>` 展示；
 *   - `srcdoc` 里不做任何字符串替换式「消毒」：安全边界是 sandbox + CSP，不是正则清洗。
 */
import { PREVIEW_IFRAME_TITLE, PREVIEW_SANDBOX_ALLOW } from './constants.ts'

/** 宿主响应 `/preview` 里与沙箱有关的字段（页面侧结构）。 */
export interface PreviewPayload {
  readonly executable?: boolean
  readonly mode?: string
  readonly html?: string | null
  readonly sourceText?: string | null
  readonly sandbox?: string | null
  readonly csp?: string | null
}

export interface PreviewFrameOptions {
  /** 当前设计（或局部试色候选）的角色变量：`--bg` / `--text` / `--accent` … */
  readonly roleVars?: Readonly<Record<string, string>> | undefined
}

export interface PreviewFrameSpec {
  readonly executable: boolean
  /** 可执行时才非 null（reviewed 内容）。 */
  readonly srcdoc: string | null
  /** 未审内容的源码文本（只作文本展示）。 */
  readonly sourceText: string | null
  /** 固定 `allow-scripts`；不可执行时为 null。 */
  readonly sandbox: string | null
  readonly csp: string | null
  readonly title: string
}

/**
 * 宿主响应缺 csp 时的兜底（与宿主 `PREVIEW_CSP` 的意图一致：只允许内联脚本/样式与 data/blob 资源，
 * 断开网络与导航）。正常情况下应始终使用宿主响应里的 csp。
 */
export const FALLBACK_PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'"

/**
 * 示例 HTML 常用的显示层变量 → 设计角色变量。
 * 示例在 `:root` 里写死了自己的 `--ui-*`；我们注入的 `html:root` 规则更具体，能在不改示例
 * 源码的前提下让示例跟着当前主题走。
 */
export const DISPLAY_VAR_MAP: Readonly<Record<string, string>> = Object.freeze({
  '--ui-bg': '--bg',
  '--ui-fg': '--text',
  '--ui-text': '--text',
  '--ui-text-dim': '--text-2',
  '--ui-muted': '--text-3',
  '--ui-brand': '--accent',
  '--ui-accent': '--accent',
  '--ui-line': '--border',
  '--ui-border': '--border',
  '--ui-hairline': '--border',
  '--ui-surface': '--bg-elev',
  '--ui-bg-elev': '--bg-elev',
  '--ui-success': '--ok',
  '--ui-ok': '--ok',
  '--ui-danger': '--danger',
  '--ui-warn': '--warn',
})

const SAFE_CSS_VALUE = /^[#(),.%\w\s-]+$/

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/**
 * 把角色 token 映射成示例的显示层变量（`html:root{...}`）。
 * 值里出现 `;` / `}` / `<` 等会破坏样式块的字符时跳过该变量（值来自生成物，正常不会出现）。
 */
export function displayVarsCss(roleVars: Readonly<Record<string, string>> | undefined): string {
  if (roleVars === undefined) return ''
  const declarations: string[] = []
  for (const [displayVar, roleVar] of Object.entries(DISPLAY_VAR_MAP)) {
    const value = roleVars[roleVar]
    if (typeof value !== 'string' || value.trim() === '') continue
    if (!SAFE_CSS_VALUE.test(value)) continue
    declarations.push(`${displayVar}:${value.trim()}`)
  }
  if (declarations.length === 0) return ''
  return `html:root{${declarations.join(';')}}`
}

/** 把注入标签放在 `<head>` 打开标签之后（示例自身样式之前）；没有 `<head>` 时补一个。 */
export function injectIntoHead(html: string, tags: string): string {
  if (tags === '') return html
  const headOpen = /<head\b[^>]*>/i
  if (headOpen.test(html)) return html.replace(headOpen, (match) => `${match}${tags}`)
  const htmlOpen = /<html\b[^>]*>/i
  if (htmlOpen.test(html)) return html.replace(htmlOpen, (match) => `${match}<head>${tags}</head>`)
  const doctype = /<!doctype[^>]*>/i
  if (doctype.test(html)) return html.replace(doctype, (match) => `${match}<head>${tags}</head>`)
  return `<head>${tags}</head>${html}`
}

/** 组装 CSP meta + 配色变量样式两段注入（顺序固定：CSP 在最前）。 */
export function previewHeadTags(csp: string | null | undefined, roleVars?: Readonly<Record<string, string>>): string {
  const effectiveCsp = typeof csp === 'string' && csp.trim() !== '' ? csp : FALLBACK_PREVIEW_CSP
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(effectiveCsp)}">`
  const css = displayVarsCss(roleVars)
  const style = css === '' ? '' : `<style data-dsh-preview-theme>${css}</style>`
  return `${meta}${style}`
}

/**
 * 由宿主 `/preview` 响应生成 iframe 规格。
 * 只有 `executable === true` 且拿到了 html 才可执行；其余一律只返回源码文本。
 */
export function buildPreviewFrame(preview: PreviewPayload, options: PreviewFrameOptions = {}): PreviewFrameSpec {
  const executable = preview.executable === true && typeof preview.html === 'string' && preview.html !== ''
  if (!executable) {
    return {
      executable: false,
      srcdoc: null,
      sourceText: typeof preview.sourceText === 'string' ? preview.sourceText : '',
      sandbox: null,
      csp: null,
      title: PREVIEW_IFRAME_TITLE,
    }
  }
  const csp =
    typeof preview.csp === 'string' && preview.csp.trim() !== '' ? preview.csp : FALLBACK_PREVIEW_CSP
  const srcdoc = injectIntoHead(preview.html as string, previewHeadTags(csp, options.roleVars))
  return {
    executable: true,
    srcdoc,
    sourceText: null,
    // 固定常量：即使宿主响应里塞了 allow-same-origin，也不会进入 iframe 属性。
    sandbox: PREVIEW_SANDBOX_ALLOW,
    csp,
    title: PREVIEW_IFRAME_TITLE,
  }
}
