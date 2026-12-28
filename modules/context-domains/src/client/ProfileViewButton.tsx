import { Button } from '@dsh-harness/ui-react'
import type { ButtonProps } from '@dsh-harness/ui-react'

interface ProfileViewButtonProps extends Pick<ButtonProps, 'children' | 'size' | 'variant'> {
  page: 'context-domains' | 'context-domains-agents'
}

export function ProfileViewButton({ page, children, size = 'md', variant = 'neutral' }: ProfileViewButtonProps) {
  return <Button size={size} variant={variant} data-profile-view={page} onClick={(event) => {
    event.currentTarget.dispatchEvent(new CustomEvent('dsh-cockpit:profile-view', { bubbles: true, detail: page }))
  }}>{children}</Button>
}
