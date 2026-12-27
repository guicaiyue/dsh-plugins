import { Badge, Button, Checkbox, Dialog, EmptyState, Field, Filter, Input, Radio, Select, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useId, useRef, useState } from 'react'
import { pluginSkillEntry } from '../../shared/agents/plugin-sources.ts'
import { pluginIncluded } from './plugin-selection.ts'
import type { AgentCatalog, AgentSkillOption } from '../../shared/agents/types.ts'
import type { SkillRead } from '../kit/types.ts'
import { LoadingAgents, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { contextRequest, errorMessage } from './api.ts'
import type { EditingProps } from './IdentitySections.tsx'
import { fieldId } from './model.ts'
import { ContextContributions } from './ToolInventory.tsx'
import { matchesInventoryQuery } from './tool-inventory.ts'

const LEVELS = [
  { value: '', label: '所有来源' }, { value: 'user', label: '用户' }, { value: 'plugin', label: '插件' },
  { value: 'preset', label: '预设' }, { value: 'project', label: '项目' },
]
type SkillPreset = AgentCatalog['skillPresets'][number]

function ReadSkill({ skill, onClose }: { skill: AgentSkillOption | null; onClose: () => void }) {
  const [value, setValue] = useState<SkillRead | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!skill) return
    const controller = new AbortController()
    setValue(null)
    setError(null)
    contextRequest<SkillRead>('/skill/read', { name: skill.name }, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setValue(result) },
      (cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)) },
    )
    return () => controller.abort()
  }, [skill, attempt])
  return (
    <Dialog open={skill !== null} onClose={onClose} title={skill?.name ?? '技能正文'} size="lg" description={skill?.source} bodyClassName="cdx-agent-dialog-copy" footer={<Button modalAutofocus onClick={onClose}>关闭</Button>}>
      {error !== null ? <ReadError title="技能正文读取失败" message={error} retry={() => setAttempt((old) => old + 1)} /> : value === null ? <LoadingAgents label="正在读取技能正文…" /> : <pre className="cdx-agent-pre">{value.content || '没有可读正文。'}</pre>}
    </Dialog>
  )
}

export function SkillSection({ definition, catalog, change, onRescan, rescanning, scope, onScope }: EditingProps & {
  onRescan: () => void
  rescanning: boolean
  scope: string
  onScope: (value: string) => void
}) {
  const groupName = useId()
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('')
  const [presetId, setPresetId] = useState('')
  const [copied, setCopied] = useState<SkillPreset | null>(null)
  const [reader, setReader] = useState<AgentSkillOption | null>(null)
  const [directory, setDirectory] = useState(scope)
  const seen = useRef(new Map<string, string>())
  const [changedSources, setChangedSources] = useState<string[]>([])
  const selection = definition.skills.mode === 'pick' ? definition.skills : null
  const keep = selection?.keep ?? []
  const eligible = (skill: AgentSkillOption) => skill.modelInvocable && !skill.hidden &&
    pluginIncluded(definition, pluginSkillEntry(skill), false)
  const skills = (catalog?.skills ?? []).filter((skill) =>
    pluginIncluded(definition, pluginSkillEntry(skill), keep.includes(skill.name)))
  const names = new Set(skills.map((skill) => skill.name))
  const rows = skills.filter((skill) => (!level || skill.level === level) && matchesInventoryQuery(query, [
    skill.name, skill.description, skill.source, skill.provider, skill.entryId, skill.moduleName,
  ]))
  const contributions = catalog?.toolInventory?.contributions ?? []
  const stale = selection?.source && catalog?.skillPresets.find((preset) => preset.id === selection.source?.id)?.digest !== selection.source.digest
  const missing = keep.filter((name) => !names.has(name))
  const preset = catalog?.skillPresets.find((item) => item.id === presetId)
  const updateKeep = (name: string, next: boolean) => {
    if (!selection) return
    const keep = next ? [...new Set([...selection.keep, name])].sort() : selection.keep.filter((current) => current !== name)
    change({ skills: { ...selection, keep } })
  }

  useEffect(() => {
    if (catalog === null) return
    const changes: string[] = []
    for (const skill of catalog.skills) {
      const before = seen.current.get(skill.name)
      if (before !== undefined && before !== skill.source) changes.push(skill.name)
      seen.current.set(skill.name, skill.source)
    }
    if (changes.length > 0) setChangedSources((current) => [...new Set([...current, ...changes])])
  }, [catalog])

  return (
    <div className="cdx-agent-flow">
      <fieldset className="cdx-agent-group">
        <legend>技能模式</legend>
        <Radio name={groupName} id={fieldId('skills')} value="off" label="关闭技能工具与目录注入" checked={definition.skills.mode === 'off'} onChange={() => change({ skills: { mode: 'off' } })} />
        <Radio name={groupName} value="all" label="跟随可见目录" disabled={definition.plugins?.some((source) => source.enabled) === true} checked={definition.skills.mode === 'all'} onChange={() => change({ skills: { mode: 'all' } })} />
        <Radio name={groupName} value="pick" label="只保留选中项" checked={selection !== null} disabled={catalog?.capabilities.skillPick !== true && selection === null} onChange={() => { if (!selection) change({ skills: { mode: 'pick', keep: [] } }) }} />
        {definition.plugins?.some((source) => source.enabled) && <p className="cdx-agent-muted">使用插件来源时，可逐项保留技能，或关闭技能工具及内置目录。关闭技能工具不会移除宿主插件另行登记的工具或钩子。</p>}
        {catalog?.capabilities.skillPick !== true && <p className="cdx-agent-muted">宿主尚未确认首次请求前的技能遮罩能力，保留名单目前无法启用。</p>}
      </fieldset>
      {definition.skills.mode === 'off' ? (
        <StatusAlert tone="info">此 Preset 不装配技能工具和内置技能目录。独立插件仍可能发出技能提醒，提醒中出现技能名只表示引用。文件可见性由宿主执行环境决定。</StatusAlert>
      ) : (
        <>
          <div className="cdx-agent-stack">
            <Field label="预览工作目录" hint="目录通过宿主验证，仅在当前预览中使用。">
              <Input value={directory} onChange={(event) => setDirectory(event.currentTarget.value)} placeholder="输入绝对路径" spellCheck={false} />
            </Field>
            <div className="cdx-agent-actions">
              <Button size="sm" disabled={directory.trim() === scope} onClick={() => onScope(directory.trim())}>使用此目录预览</Button>
              {scope && <Button size="sm" variant="ghost" onClick={() => { setDirectory(''); onScope('') }}>清除目录</Button>}
            </div>
          </div>
          <Filter label="筛选技能" actions={<Button size="sm" loading={rescanning} onClick={onRescan}>重新扫描</Button>}>
            <Input type="search" aria-label="搜索技能" placeholder="技能名称、说明或来源" className="cdx-agent-filter-text" value={query} onChange={(event) => setQuery(String(event.currentTarget.value ?? ''))} />
            <Select aria-label="技能来源" value={level} options={LEVELS} onChange={(event) => setLevel(event.currentTarget.value)} />
          </Filter>
          <p role="status" className="cdx-agent-muted">已发现 {skills.length} 项 · 命中 {rows.length} 项{selection ? ` · 已保留 ${keep.length} 项` : ''}</p>
          {catalog?.skillsComplete !== true && <StatusAlert tone="warn">技能目录尚不完整，草稿中的技能会保留。项目来源可能要等到启动后才能确定。</StatusAlert>}
          {selection && keep.length === 0 && <StatusAlert tone="info">模型目录为空。用户仍可能手动调用技能。</StatusAlert>}
          {selection && <p className="cdx-agent-muted">会话另选名单时，模型只能看到并调用两份名单都保留且未被全局隐藏的技能。</p>}
          {selection && <SettingsGroup title="从会话技能名单复制" description="复制时保留符合当前插件来源的技能。源名单变化后，可以复核并重新导入。">
            <div className="cdx-agent-actions">
              <Select aria-label="要复制的会话技能名单" placeholder="选择名单" value={presetId} options={(catalog?.skillPresets ?? []).map((item) => ({ value: item.id, label: item.name }))} onChange={(event) => setPresetId(event.currentTarget.value)} />
              <Button size="sm" disabled={preset === undefined} onClick={() => { if (preset) setCopied(preset) }}>比较后复制</Button>
              {stale && <Button size="sm" onClick={() => {
                const current = catalog?.skillPresets.find((item) => item.id === selection.source?.id)
                if (current) setCopied(current)
              }} disabled={!catalog?.skillPresets.some((item) => item.id === selection.source?.id)}>可重新导入</Button>}
            </div>
          </SettingsGroup>}
          {rows.length === 0 && catalog !== null && <EmptyState title="没有匹配的技能" />}
          <ul className="cdx-agent-entries">
            {rows.map((skill) => (
              <li className="cdx-agent-stack" key={`${skill.name}-${skill.source}`}>
                <div className="cdx-agent-line">
                  {selection ? <Checkbox checked={keep.includes(skill.name)} label={skill.name} disabled={!keep.includes(skill.name) && !eligible(skill)} onChange={(next) => updateKeep(skill.name, next)} /> : <strong>{skill.name}</strong>}
                  <div className="cdx-agent-actions">
                    <Badge>{LEVELS.find((option) => option.value === skill.level)?.label ?? skill.level}</Badge>
                    {skill.hidden ? <Badge tone="warn">全局隐藏</Badge> : !skill.modelInvocable && <Badge>模型不可调用</Badge>}
                    {!skill.userInvocable && <Badge>用户不可调用</Badge>}
                    <Button size="sm" variant="ghost" disabled={skill.level === 'project'} title={skill.level === 'project' ? '请在对应项目会话中阅读。' : undefined} onClick={() => setReader(skill)}>查看正文</Button>
                  </div>
                </div>
                {skill.description && <p className="cdx-agent-muted">{skill.description}</p>}
                <p className="cdx-agent-muted">
                  来源 <code className="cdx-agent-code">{skill.source}</code>
                  {skill.provider && skill.provider !== skill.source && <> · 提供者 <code className="cdx-agent-code">{skill.provider}</code></>}
                  {skill.entryId && <> · 插件行 <code className="cdx-agent-code">{skill.entryId}</code></>}
                </p>
                {Boolean(skill.observedIn?.length) && <p className="cdx-agent-muted">观测于 {skill.observedIn?.join('、')}</p>}
                {changedSources.includes(skill.name) && keep.includes(skill.name) && <StatusAlert tone="warn" title="所选技能的命中来源已变化" action={<Button size="sm" onClick={() => setChangedSources((items) => items.filter((name) => name !== skill.name))}>确认当前来源</Button>}>{skill.source}</StatusAlert>}
              </li>
            ))}
          </ul>
          {missing.length > 0 && <SettingsGroup title={catalog?.skillsComplete ? '当前目录中缺少的技能' : '尚未发现的已选技能'}>
            {missing.map((name) => <div className="cdx-agent-line" key={name}><code className="cdx-agent-code">{name}</code><Button size="sm" onClick={() => updateKeep(name, false)}>移除 {name}</Button></div>)}
          </SettingsGroup>}
        </>
      )}
      {contributions.length > 0 && <TechnicalDetails title="技能与上下文注入">
        <p className="cdx-agent-muted">宿主已登记的能力。具体会话的作用域和采集结果见运行检查。</p>
        <ContextContributions items={contributions} />
      </TechnicalDetails>}
      <ReadSkill skill={reader} onClose={() => setReader(null)} />
      <Dialog open={copied !== null} onClose={() => setCopied(null)} title="复制会话技能名单快照" size="md" bodyClassName="cdx-agent-dialog-copy" footer={<>
        <Button modalAutofocus onClick={() => setCopied(null)}>取消</Button>
        <Button variant="primary" onClick={() => {
          if (copied) change({ skills: { mode: 'pick', keep: copied.keep.filter((name) =>
            !(catalog?.skills ?? []).some((skill) => skill.name === name && !pluginIncluded(definition, pluginSkillEntry(skill), false))), source: { id: copied.id, digest: copied.digest } } })
          setCopied(null)
        }}>复制快照</Button>
      </>}>
        {copied && <div className="cdx-agent-stack">
          <strong>{copied.name}</strong>
          <dl className="cdx-agent-detail-pair">
            <div><dt>新增</dt><dd>{copied.keep.filter((name) => !keep.includes(name)).join('、') || '无'}</dd></div>
            <div><dt>删除</dt><dd>{keep.filter((name) => !copied.keep.includes(name)).join('、') || '无'}</dd></div>
            <div><dt>当前目录未发现</dt><dd>{copied.keep.filter((name) => !names.has(name)).join('、') || '无'}</dd></div>
          </dl>
        </div>}
      </Dialog>
    </div>
  )
}
