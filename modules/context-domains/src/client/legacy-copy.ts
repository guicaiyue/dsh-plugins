/**
 * 旧八包开关迁移提示的页面文案（zh / en）。
 *
 * 为什么放浏览器侧：宿主只给**稳定原因码**（`LegacyNote.code`）与中文 `reason` 兜底；
 * 页面按 `<html lang>` 选语言，文案集中一处，别把两种语言塞进 API 响应。
 * 原因码见 `src/host/legacy.ts` 的 `LegacyNoteCode`。
 */
import type { LegacyNote } from './kit/types.ts'

export type LegacyLang = 'zh' | 'en'

const ZH: Readonly<Record<string, string>> = {
  'legacy-design-system-without-row':
    '旧「设计系统」开关在新装配里没有独立行（它和驾驶舱同属 harness-shell）：驾驶舱不会被自动关闭，这条旧记录原样保留，点开关即可恢复。',
  'legacy-cockpit-merged':
    '旧「驾驶舱」开关已并入 harness-shell：它和设计系统页是同一条行，关掉会一起关。',
  'legacy-shell-merged':
    '旧「驾驶舱」与「设计系统」两个开关当时都已关闭，已合并成一条 harness-shell 记录。',
  'legacy-unresolved':
    '旧开关 {provider} 在新装配里找不到对应的行（{target}），记录原样保留，没有静默丢弃。',
  'legacy-manager-unavailable':
    '插件管理器不可见，暂时无法确认旧开关 {provider} 对应的新行；记录原样保留，稍后自动重试。',
}

const EN: Readonly<Record<string, string>> = {
  'legacy-design-system-without-row':
    'The legacy "Design system" switch has no row of its own in the new bundle (it shares harness-shell with the cockpit): the cockpit is NOT turned off and the old record is kept as-is, so you can switch it back any time.',
  'legacy-cockpit-merged':
    'The legacy "Cockpit" switch is merged into harness-shell: it is the same row as the design-system page, so turning it off turns both off.',
  'legacy-shell-merged':
    'Both legacy switches ("Cockpit" and "Design system") were off, so they are merged into one harness-shell record.',
  'legacy-unresolved':
    'Legacy switch {provider} has no matching row in the new bundle ({target}); the record is kept as-is instead of being silently dropped.',
  'legacy-manager-unavailable':
    'The plugin manager is not visible, so the new row for legacy switch {provider} cannot be confirmed yet; the record is kept as-is and retried later.',
}

function fill(template: string, note: LegacyNote): string {
  return template
    .replaceAll('{provider}', String(note.provider ?? ''))
    .replaceAll('{target}', String(note.target ?? ''))
}

/** 页面语言：`<html lang="en…">` 走英文，其余（含取不到）走中文。 */
export function legacyLangOf(root?: { readonly documentElement?: { readonly lang?: string } | null } | null): LegacyLang {
  let lang: unknown
  if (root !== undefined && root !== null) lang = root.documentElement?.lang
  else if (typeof document !== 'undefined') lang = document.documentElement?.lang
  return typeof lang === 'string' && lang.toLowerCase().startsWith('en') ? 'en' : 'zh'
}

/** 一条提示的展示文案：认得的码走表，认不得的退回宿主给的中文 `reason`。 */
export function legacyNoteText(note: LegacyNote, lang: LegacyLang): string {
  const table = lang === 'en' ? EN : ZH
  const template = typeof note.code === 'string' ? table[note.code] : undefined
  if (template === undefined) return String(note.reason ?? '')
  return fill(template, note)
}
