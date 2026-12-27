import { Badge, Checkbox, Field, Radio, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useId } from 'react'
import type { AgentListItem } from '../../shared/agents/types.ts'
import type { EditingProps } from './IdentitySections.tsx'
import { fieldError, fieldId } from './model.ts'

export function ChildVisibilitySection({ definition, change, catalog, diagnostics, rows }: EditingProps & { rows: readonly AgentListItem[] }) {
  const group = useId()
  const scope = definition.childScope
  const selected = scope?.mode === 'local' ? scope.parents : []
  const choices = [
    ...(catalog?.presets ?? []).filter((preset) => preset.category !== 'custom' && preset.status === 'ready')
      .map((preset) => ({
        key: `dsh:${preset.id}`, label: preset.name,
        blocked: preset.childPresetAvailability === 'blocked'
          ? '宿主未开放子 Preset 工具'
          : preset.childPresetAvailability === 'unverified' ? '请在在线主会话中核验可用性' : undefined,
      })),
    ...rows.filter((preset) => preset.id !== definition.id && preset.usage.includes('primary') && !preset.archived)
      .map((preset) => ({ key: `custom:${preset.id}`, label: preset.name || preset.id, blocked: undefined })),
  ]
  const byKey = new Map(choices.map((choice) => [choice.key, choice]))
  for (const key of selected) if (!byKey.has(key)) byKey.set(key, { key, label: key, blocked: '当前未列出' })

  return <>
    {definition.usage.includes('child') && <SettingsGroup title="可见范围" description="启用此版本后，符合范围的主会话可通过子 Preset 工具发现并调用它。">
      {scope === undefined && <StatusAlert tone="info">此草稿沿用旧版固定引用。选择可见范围后，新的启用版本会走动态分发。</StatusAlert>}
      <fieldset className="cdx-agent-group">
        <legend>可调用此子 Preset 的主会话</legend>
        <Radio id={fieldId('childScope')} name={group} value="local" checked={scope?.mode === 'local'} label="局部 · 仅限绑定的主 Preset"
          onChange={() => change({ childScope: { mode: 'local', parents: selected } })} />
        <Radio name={group} value="global" checked={scope?.mode === 'global'} label="全局 · 对支持委派的主会话开放"
          onChange={() => change({ childScope: { mode: 'global' } })} />
      </fieldset>
      {scope?.mode === 'local' && <Field id={fieldId('childScope.parents')} label="允许调用的主 Preset" required error={fieldError(diagnostics, 'childScope.parents')}>
        {byKey.size === 0 && <p className="cdx-agent-muted">当前没有可绑定的主 Preset。</p>}
        {[...byKey.values()].map(({ key, label, blocked }) => <Checkbox key={key}
          label={blocked ? `${label}（${blocked}）` : label}
          disabled={Boolean(blocked) && !selected.includes(key)} checked={selected.includes(key)}
          onChange={(checked) => change({ childScope: { mode: 'local', parents: checked ? [...selected, key] : selected.filter((item) => item !== key) } })} />)}
      </Field>}
    </SettingsGroup>}
    {definition.usage.includes('primary') && <MainChildren definition={definition} catalog={catalog} />}
  </>
}

function MainChildren({ definition, catalog }: Pick<EditingProps, 'definition' | 'catalog'>) {
  const children = catalog?.dynamicChildren?.filter((item) => item.id !== definition.id &&
    (item.scope.mode === 'global' || item.scope.parents.includes(`custom:${definition.id}`)))
  return <SettingsGroup title="主会话可调用的子 Preset" description="按当前已启用版本更新。父会话无需重新启用。">
    {children === undefined
      ? <StatusAlert tone="warn">当前宿主的子 Preset 服务暂不可用。</StatusAlert>
      : children.length === 0
        ? <p className="cdx-agent-muted">暂无已启用的全局或绑定到此处的局部子 Preset。</p>
        : <ul className="cdx-agent-entries">{children.map((item) => <li key={item.presetId} className="cdx-agent-stack">
          <div className="cdx-agent-row"><strong>{item.name} · v{item.version}</strong><Badge>{item.scope.mode === 'global' ? '全局' : '局部'}</Badge></div>
          {item.description && <span className="cdx-agent-muted">{item.description}</span>}
        </li>)}</ul>}
  </SettingsGroup>
}
