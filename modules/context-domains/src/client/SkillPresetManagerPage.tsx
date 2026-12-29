import { EmptyState } from '@dsh-harness/ui-react'
import { ProfileViewButton } from './ProfileViewButton.tsx'

export function SkillPresetManagerPage() {
  return <div className="cdx-page dsh-ds" data-harness-page="context-domains:context-domains-presets">
    <EmptyState title="旧技能名单已迁移到 Preset"
      description="在 Preset 编辑器的「技能」中，可以将保存过的名单复制到配置。"
      action={<ProfileViewButton variant="primary" page="context-domains-agents">前往 Preset</ProfileViewButton>} />
  </div>
}
