import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Loading, StatusAlert } from '@dsh-harness/ui-react'
import { describeWatchError, requestEnvironment, type Environment } from './api.ts'

function Integration({ title, names, hint }: { title: string; names: string[]; hint?: string }) {
  return (
    <Card className="dsh-gnw-item">
      <div className="dsh-gnw-main">
        <div className="dsh-gnw-row-head">
          <strong>{title}</strong>
          <Badge tone={names.length ? 'ok' : 'neutral'}>{names.length ? `${names.length} 项` : '暂未检测到'}</Badge>
        </div>
        {(names.length > 0 || hint) && <p className="dsh-gnw-detail">{names.length ? names.join(' · ') : hint}</p>}
      </div>
    </Card>
  )
}

export function EnvironmentHome() {
  const [env, setEnv] = useState<Environment | null>(null)
  const [busy, setBusy] = useState<'check' | 'install' | null>(null)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  const refreshAfterInstall = useRef(false)
  const run = useCallback(async (install: boolean) => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const timer = window.setTimeout(() => controller.abort(), install ? 660_000 : 30_000)
    setBusy(install ? 'install' : 'check')
    setError('')
    try {
      const result = await requestEnvironment(install, controller.signal)
      if (active.current === controller) {
        refreshAfterInstall.current = install && result.installed && !result.tools.length
        setEnv(result)
      }
    } catch (cause) {
      if (active.current !== controller) return
      const action = install ? '安装' : '检测'
      setError(controller.signal.aborted ? `${action}超时，请重新检测以确认结果。` : `${action}失败：${describeWatchError(cause)}`)
      if (!install || controller.signal.aborted) setEnv(null)
    } finally {
      window.clearTimeout(timer)
      if (active.current === controller) {
        active.current = null
        setBusy(null)
      }
    }
  }, [])

  useEffect(() => {
    void run(false)
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [run])

  useEffect(() => {
    // 安装中重新进入页面时继续跟踪；刚安装完留一点时间给 MCP 握手，再补查一次。
    if (!env?.installing && !refreshAfterInstall.current) return
    const timer = window.setTimeout(() => void run(false), 3000)
    return () => window.clearTimeout(timer)
  }, [env, run])

  const installing = busy === 'install' || env?.installing
  return (
    <>
      <p className="dsh-gnw-lede">检测运行 DSH 的宿主机或容器中的 GitNexus 环境。</p>
      <Card className="dsh-gnw-item">
        <div className="dsh-gnw-main" aria-live="polite">
          <div className="dsh-gnw-row-head">
            <strong>GitNexus CLI</strong>
            {installing ? <Loading>安装中…</Loading> : busy ? <Loading>检测中…</Loading> : env && (
              <Badge tone={env.installed ? 'ok' : 'neutral'}>{env.installed ? '已安装' : '未安装'}</Badge>
            )}
          </div>
          {env?.installed ? <>
            <p className="dsh-gnw-detail">版本 {env.version} · {env.source === 'managed' ? '宿主私有安装' : '系统 PATH'}</p>
            <code className="dsh-gnw-path">{env.path}</code>
          </> : env && !installing && <>
            <p className="dsh-gnw-detail">{env.detail}</p>
            {env.canInstall && <p className="dsh-gnw-detail">通过 npm 安装到宿主私有目录，不修改项目依赖或全局环境。</p>}
          </>}
        </div>
        <div className="dsh-gnw-actions">
          <Button data-gnw-action="check" disabled={!!busy} onClick={() => void run(false)}>重新检测</Button>
          {env && !env.installed && env.canInstall && !env.installing && (
            <Button data-gnw-action="install" variant="primary" disabled={!!busy} loading={busy === 'install'}
              onClick={() => void run(true)}>一键安装 GitNexus</Button>
          )}
        </div>
      </Card>
      {error && <StatusAlert tone="danger">{error}</StatusAlert>}
      {env?.installed && <>
        <Integration title="MCP 工具" names={env.tools} hint="MCP 正在连接或尚未启用，请稍后重新检测。" />
        <Integration title="GitNexus 技能" names={env.skills} hint="未找到随 GitNexus 安装的官方技能，请检查安装包。" />
        <div className="dsh-gnw-main">
          <strong>首次建立索引</strong>
          <p className="dsh-gnw-detail">在同一环境的 Git 仓库根目录运行以下命令，再到「文件变更监听」开启自动更新。</p>
          <code className="dsh-gnw-path">{`'${env.path.replaceAll("'", "'\\''")}' analyze . --index-only`}</code>
        </div>
      </>}
    </>
  )
}
