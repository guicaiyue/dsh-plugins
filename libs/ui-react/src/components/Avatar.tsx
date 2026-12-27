import { cx } from '../cx.ts'

export interface AvatarProps {
  /** 名称（必填）：无图时显示首字母/首字，同时是可访问名称。 */
  name: string
  src?: string | undefined
  size?: 'sm' | 'md' | 'lg'
  className?: string | undefined
}

function initials(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '') return '?'
  const parts = trimmed.split(/\s+/)
  if (parts.length === 1) return Array.from(trimmed)[0]?.toUpperCase() ?? '?'
  return parts.slice(0, 2).map((part) => Array.from(part)[0] ?? '').join('').toUpperCase()
}

/** 头像：有图显示图，无图显示首字母/首字；role=img + aria-label=name。 */
export function Avatar({ name, src, size = 'md', className }: AvatarProps) {
  return (
    <span
      className={cx('ds-avatar', size === 'sm' && 'ds-avatar--sm', size === 'lg' && 'ds-avatar--lg', className)}
      role="img"
      aria-label={name}
    >
      {src !== undefined
        ? <img className="ds-avatar__img" src={src} alt="" />
        : <span className="ds-avatar__initials" aria-hidden="true">{initials(name)}</span>}
    </span>
  )
}
