import { Badge, Button, Field, Input, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useRef, useState } from 'react'
import { agentRequest, errorCode, errorMessage } from './agents/api.ts'

export interface ProfileCatalog {
  currentProfile: string
  targets: { name: string; status: 'configured' }[]
  destinations: { sourceId: string; profile: string; id: string; activeVersion: number | null; archived: boolean }[]
}

export function useProfiles() {
  const [catalog, setCatalog] = useState<ProfileCatalog | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setError('')
    void agentRequest<ProfileCatalog>('profiles').then(
      (value) => { if (active) setCatalog(value) },
      (cause) => { if (active) setError(errorMessage(cause)) },
    )
    return () => { active = false }
  }, [attempt])
  return { catalog, error, refresh: () => setAttempt((value) => value + 1) }
}

const profileNamePattern = /^[a-z0-9][a-z0-9_-]{0,63}$/

const reservedProfiles = new Set(['node_modules', 'default', 'web', 'headless', 'acp', 'tui'])

function ProfileSetup({ name }: { name: string }) {
  return <details>
    <summary>安装与启动 {name}</summary>
    <ol>
      <li>在插件仓库运行 <code>pnpm -s release:pack</code>，将生成的包复制到 DSH 主机。命令中的路径换成包的绝对路径。当前版本已发布时，也可使用对应版本的 GitHub Release 包地址。
        <div><code>dsh plugin --profile {name} add /path/to/dsh-harness.tgz</code></div>
      </li>
      <li>启动 Web Profile，在浏览器打开终端显示的地址。
        <div><code>dsh --profile {name} --host 127.0.0.1 --port 0 --no-open</code></div>
        Docker 环境需另行配置可访问的绑定地址和端口映射，或通过反向代理访问。
      </li>
    </ol>
  </details>
}

export function ProfileManagement() {
  const { catalog, error, refresh } = useProfiles()
  const [name, setName] = useState('')
  const [created, setCreated] = useState('')
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const nameError = !name ? '' : !profileNamePattern.test(name)
    ? '名称限 1–64 个字符，以小写字母或数字开头，其余可用小写字母、数字、连字符和下划线。'
    : reservedProfiles.has(name) ? '这是 DSH 保留的 Profile 名称。'
    : name === catalog?.currentProfile || catalog?.targets.some((target) => target.name === name) ? '此名称已有配置。' : ''
  const valid = Boolean(name) && !nameError
  const targets = catalog?.targets ?? []
  const configured = created && !targets.some(({ name }) => name === created) ? [...targets, { name: created }] : targets
  const create = async () => {
    if (!valid || saving.current) return
    saving.current = true
    setBusy(true)
    setFailure('')
    try {
      const profile = await agentRequest<{ name: string; status: 'configured' }>('create-profile', { name })
      setCreated(profile.name)
      setName('')
      refresh()
    } catch (cause) {
      setFailure(errorCode(cause) === 'profile-exists' ? '此名称已有配置。请选择另一名称。' : errorMessage(cause))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return <SettingsGroup title="DSH Profile" description="查看当前环境及其他已配置的 Web Profile。">
    {error && <StatusAlert tone="danger" action={<Button size="sm" onClick={refresh}>重新读取</Button>}>{error}</StatusAlert>}
    {!catalog && !error && <p role="status">正在读取 Profile 配置…</p>}
    {catalog && <div className="cdx-agent-flow">
      <p>当前 Profile <strong>{catalog.currentProfile}</strong></p>
      {configured.length === 0 ? <p>暂无其他已配置的 Web Profile。</p> : <ul className="cdx-agent-entries">
        {configured.map(({ name }) => <li key={name}><div className="cdx-agent-line"><code>{name}</code><Badge>已配置</Badge></div><ProfileSetup name={name} /></li>)}
      </ul>}
    </div>}
    <p>各 Profile 默认共用用户技能和 DSH 主目录下的共享资源。此处新建的 Web Profile 会配置独立的会话目录。全局补丁或命令行补丁可以覆盖该目录配置。</p>
    <form className="cdx-agent-flow" onSubmit={(event) => { event.preventDefault(); void create() }}>
      <Field label="新 Web Profile 名称" error={nameError || undefined} hint="以小写字母或数字开头，可使用小写字母、数字、连字符和下划线。">
        <Input value={name} onChange={(event) => setName(event.currentTarget.value)} spellCheck={false} />
      </Field>
      <div><Button type="submit" variant="primary" disabled={!valid} loading={busy}>创建 Web Profile</Button></div>
    </form>
    {failure && <StatusAlert tone="danger" title="Profile 未创建">{failure}</StatusAlert>}
    {created && <StatusAlert tone="ok" title={`${created} 已配置`}>展开该 Profile 的安装与启动步骤。</StatusAlert>}
  </SettingsGroup>
}
