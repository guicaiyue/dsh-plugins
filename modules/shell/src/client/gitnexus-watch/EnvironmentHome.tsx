import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Dialog, Loading, Progress, StatusAlert } from '@dsh-harness/ui-react'
import {
  describeWatchError,
  requestEnvironment,
  type Environment,
  type GitNexusInstallPhase,
} from './api.ts'

/** 安装阶段（与宿主 `gitnexus-watch/environment.ts` 的 `GitNexusInstallPhase` 一一对应）。 */
const INSTALL_STEPS: readonly { phase: GitNexusInstallPhase; label: string; detail: string }[] = [
  { phase: 'preparing', label: '准备安装环境', detail: '定位 npm 并创建宿主私有目录。' },
  { phase: 'installing', label: '下载并安装 GitNexus', detail: '通过 npm 安装 gitnexus@1.6.12，取决于下载源，通常十几秒到一分钟。' },
  { phase: 'verifying', label: '校验并接入', detail: '校验版本，连接 MCP 工具并加载随包提供的官方技能。' },
]

const INSTALL_POLL_MS = 1500

function formatElapsed(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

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
  const [dialogOpen, setDialogOpen] = useState(false)
  const [progress, setProgress] = useState<{ phase?: GitNexusInstallPhase; startedAt?: number }>({})
  const [clock, setClock] = useState(() => Date.now())
  const active = useRef<AbortController | null>(null)
  const refreshAfterInstall = useRef(false)
  const startedLocally = useRef<number | undefined>(undefined)

  const run = useCallback(async (install: boolean) => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const timer = window.setTimeout(() => controller.abort(), install ? 660_000 : 30_000)
    setBusy(install ? 'install' : 'check')
    setError('')
    if (install) {
      startedLocally.current = Date.now()
      setProgress({ startedAt: startedLocally.current })
      setDialogOpen(true)
    }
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

  const installing = busy === 'install' || env?.installing === true

  // 安装的 POST 会一直等到完成；这里并发 GET，读取宿主当前阶段与开始时间。
  useEffect(() => {
    if (!installing) return
    let stopped = false
    const controller = new AbortController()
    const poll = async () => {
      try {
        const current = await requestEnvironment(false, controller.signal)
        if (stopped) return
        if (current.installed || !current.installing) {
          setEnv(current)
          if (current.installed && !current.tools.length) refreshAfterInstall.current = true
          return
        }
        // 同步安装中状态，让弹窗能展示宿主选定的下载源。
        setEnv(current)
        const parsed = current.startedAt === undefined ? undefined : Date.parse(current.startedAt)
        setProgress(previous => {
          const phase = current.phase ?? previous.phase
          const startedAt = parsed === undefined || Number.isNaN(parsed) ? previous.startedAt : parsed
          return {
            ...(phase === undefined ? {} : { phase }),
            ...(startedAt === undefined ? {} : { startedAt }),
          }
        })
      } catch {
        // 轮询失败不打断安装；下一轮继续。
      }
    }
    const timer = window.setInterval(() => void poll(), INSTALL_POLL_MS)
    return () => {
      stopped = true
      controller.abort()
      window.clearInterval(timer)
    }
  }, [installing])

  // 安装中重新进入页面时，继续跟踪并重新打开进度弹窗。
  useEffect(() => {
    if (env?.installing) setDialogOpen(true)
  }, [env?.installing])

  useEffect(() => {
    // 刚安装完留一点时间给 MCP 握手，再补查一次。
    if (!refreshAfterInstall.current) return
    const timer = window.setTimeout(() => {
      refreshAfterInstall.current = false
      void run(false)
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [env, run])

  useEffect(() => {
    if (!dialogOpen || !installing) return
    setClock(Date.now())
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [dialogOpen, installing])

  const phase = progress.phase ?? env?.phase ?? 'preparing'
  const currentStep = Math.max(0, INSTALL_STEPS.findIndex(step => step.phase === phase))
  const envStarted = env?.startedAt === undefined ? undefined : Date.parse(env.startedAt)
  const startedAt = progress.startedAt ?? startedLocally.current ?? (Number.isNaN(envStarted) ? undefined : envStarted)
  const elapsed = startedAt === undefined ? 0 : Math.max(0, Math.floor((clock - startedAt) / 1000))
  const installedEnv = !installing && env?.installed === true ? env : null
  const succeeded = dialogOpen && installedEnv !== null
  const failed = !installing && dialogOpen && error !== ''
  // 安装失败后重新检测成功（error 清空）时，不让空白的失败弹窗继续留在页面上。
  const dialogVisible = dialogOpen && (installing || succeeded || failed)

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
          {installing && !dialogOpen && (
            <Button data-gnw-action="progress" onClick={() => setDialogOpen(true)}>查看安装进度</Button>
          )}
          <Button data-gnw-action="check" disabled={!!busy} onClick={() => void run(false)}>重新检测</Button>
          {env && !env.installed && env.canInstall && !env.installing && (
            <Button data-gnw-action="install" variant="primary" disabled={!!busy} loading={busy === 'install'}
              onClick={() => void run(true)}>一键安装 GitNexus</Button>
          )}
        </div>
      </Card>
      {error && !dialogOpen && <StatusAlert tone="danger">{error}</StatusAlert>}
      {env?.installed && <>
        <Integration title="MCP 工具" names={env.tools} hint="MCP 正在连接或尚未启用，请稍后重新检测。" />
        <Integration title="GitNexus 技能" names={env.skills} hint="未找到随 GitNexus 安装的官方技能，请检查安装包。" />
        <div className="dsh-gnw-main">
          <strong>首次建立索引</strong>
          <p className="dsh-gnw-detail">在同一环境的 Git 仓库根目录运行以下命令，再到「文件变更监听」开启自动更新。</p>
          <code className="dsh-gnw-path">{`'${env.path.replaceAll("'", "'\\''")}' analyze . --index-only`}</code>
        </div>
      </>}
      <Dialog
        open={dialogVisible}
        onClose={() => { if (!installing) setDialogOpen(false) }}
        title={installing ? '正在安装 GitNexus' : installedEnv !== null ? 'GitNexus 安装完成' : 'GitNexus 安装失败'}
        description={installing ? '安装到宿主私有目录，不修改项目依赖或全局环境；完成前请勿关闭 DSH。' : undefined}
        size="md"
        busy={installing}
        footer={installing
          ? <span className="dsh-gnw-detail" data-gnw-install-elapsed="">已用时 {formatElapsed(elapsed)}</span>
          : installedEnv !== null
            ? <Button variant="primary" data-gnw-action="finish" onClick={() => setDialogOpen(false)}>完成</Button>
            : <>
                <Button data-gnw-action="close-install" onClick={() => setDialogOpen(false)}>关闭</Button>
                <Button variant="primary" data-gnw-action="retry-install" onClick={() => void run(true)}>重试</Button>
              </>}
      >
        {installing ? (
          <>
            <Progress indeterminate label="GitNexus 安装进度" />
            <ol className="dsh-gnw-steps" data-gnw-install-steps="">
              {INSTALL_STEPS.map((step, index) => {
                const state = index < currentStep ? 'done' : index === currentStep ? 'current' : 'pending'
                return (
                  <li key={step.phase} className="dsh-gnw-step" data-gnw-step={step.phase} data-gnw-step-state={state}
                    aria-current={state === 'current' ? 'step' : undefined}>
                    <span className="dsh-gnw-step-mark" aria-hidden="true">{state === 'done' ? '✓' : String(index + 1)}</span>
                    <span className="dsh-gnw-step-body">
                      <strong>{step.label}</strong>
                      <span className="dsh-gnw-detail">{step.detail}</span>
                    </span>
                    {state === 'current' && <Loading size="sm">进行中…</Loading>}
                  </li>
                )
              })}
            </ol>
            {env?.registry !== undefined && (
              <p className="dsh-gnw-detail" data-gnw-registry="">下载源：{env.registry.label}（{env.registry.url}）</p>
            )}
            <p className="dsh-gnw-detail">完成后会自动接入 MCP 工具与官方技能；通常十几秒到一分钟。</p>
          </>
        ) : installedEnv !== null ? (
          <>
            <StatusAlert tone="ok" title={`GitNexus ${installedEnv.version} 已安装`}>
              {installedEnv.source === 'managed'
                ? '已安装到宿主私有目录，不修改项目依赖或全局环境。'
                : '正在使用系统 PATH 中的 GitNexus。'}
            </StatusAlert>
            <p className="dsh-gnw-detail">MCP 工具 {installedEnv.tools.length} 项 · GitNexus 技能 {installedEnv.skills.length} 项</p>
            {installedEnv.registry !== undefined && (
              <p className="dsh-gnw-detail">下载源：{installedEnv.registry.label}（{installedEnv.registry.url}）</p>
            )}
            {installedEnv.tools.length === 0 && <p className="dsh-gnw-detail">MCP 工具正在连接，稍后会自动刷新。</p>}
          </>
        ) : failed ? (
          <StatusAlert tone="danger">{error}</StatusAlert>
        ) : null}
      </Dialog>
    </>
  )
}
