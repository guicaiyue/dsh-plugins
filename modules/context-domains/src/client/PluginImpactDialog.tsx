import { Button, Dialog, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { AgentCatalog } from '../shared/agents/types.ts'
import type { PluginGroup } from './kit/types.ts'
import { skillsKit } from './skills-kit.ts'

export function PluginImpactDialog({ group, onClose, onConfirm }: {
  group: PluginGroup | null
  onClose: () => void
  onConfirm: (group: PluginGroup) => void
}) {
  const [catalog, setCatalog] = useState<AgentCatalog | null>(null)
  const [error, setError] = useState('')
  const entryId = group?.entryId
  useEffect(() => {
    if (!entryId) return
    const kit = skillsKit()
    const controller = new AbortController()
    void kit.call<AgentCatalog>('/agents/catalog', undefined, controller.signal).then(
      (value) => { if (!controller.signal.aborted) setCatalog(value) },
      (cause: unknown) => { if (!controller.signal.aborted) setError(kit.describeCause(cause)) },
    )
    return () => controller.abort()
  }, [entryId])

  const names = new Set([group?.moduleName, group?.provider].filter(Boolean))
  const belongs = (source: string, id?: string): boolean => id ? id === entryId : names.has(source)
  const matchedTools = catalog?.tools.filter((tool) => belongs(tool.source, tool.entryId)) ?? []
  const contributions = catalog?.toolInventory?.contributions.filter((item) => belongs(item.source)) ?? []
  const knownSkills = [...new Set([
    ...(group?.skills.map((skill) => skill.name) ?? []),
    ...(catalog?.skills.filter((skill) => belongs(skill.moduleName ?? skill.provider ?? skill.source, skill.entryId)).map((skill) => skill.name) ?? []),
  ])].sort()
  const waiting = catalog === null && error === ''
  return <Dialog open={group !== null} onClose={onClose} title={`关闭插件 ${group?.provider ?? ''}`} description={entryId} size="md" footer={<>
    <Button modalAutofocus onClick={onClose}>取消</Button>
    <Button variant="danger" disabled={group === null || group.readOnlyReason !== undefined || group.enabled === false || waiting}
      onClick={() => { if (group && !waiting && !group.readOnlyReason && group.enabled !== false) onConfirm(group) }}>确认关闭插件</Button>
  </>}>
    <p>此操作写入当前 DSH Profile。同一 Profile 的其他 Preset 和会话也可能失去此插件提供的能力。</p>
    <SettingsGroup title="关联技能">
      <p className="cdx-note">{knownSkills.length ? knownSkills.join('、') : '当前目录未发现关联技能。'}</p>
    </SettingsGroup>
    {waiting && <p role="status" className="cdx-note">正在查询关联工具和上下文注入…</p>}
    {error && <StatusAlert tone="warn" title="当前无法确认工具和上下文影响">{error}</StatusAlert>}
    {catalog && <>
      <SettingsGroup title="关联工具">
        <p className="cdx-note">{matchedTools.length ? matchedTools.map((tool) => tool.name).join('、') : '当前目录未确认关联工具。'}</p>
      </SettingsGroup>
      <SettingsGroup title="关联上下文注入">
        {contributions.length ? <ul>{contributions.map((item) => <li key={`${item.name}:${item.scope}`}><code>{item.name}</code> · {item.detail}</li>)}</ul>
          : <p className="cdx-note">当前目录未确认关联注入项。</p>}
      </SettingsGroup>
      <StatusAlert tone="info">{catalog.toolInventory?.complete
        ? '影响范围基于当前登记的能力。仅在会话中注册的工具、插件钩子和其他服务可能未列出。'
        : '宿主的能力证据尚不完整，部分工具、插件钩子和其他服务的变化仍未知。'}</StatusAlert>
    </>}
  </Dialog>
}
