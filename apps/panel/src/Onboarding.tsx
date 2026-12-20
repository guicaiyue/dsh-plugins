// 2026-12-19：旧配对移除后第三页改为 Tailscale 连接引导，不再取码 / 自检配对地址。
// 2026-12-15：整页不显示右侧赞助合作入口；第一页标题/提示换成「下载APP」与「你得先下载APP然后才可以绑定设备」，下载区换成官网三端链接。
// 2026-12-07：回环被宿主 403 拒绝时单独说「电脑端没允许浏览器访问」，不再显示端口被抢占。
// 2026-11-28：宿主状态里的错误文案不再原样塞进提示，外文界面收成通用失败。
// 2026-12-17：移除服务商线路（Cloudflare / ZeroNews）后，引导页收成三页。
// 2026-11-26：引导页拆成三页——下载 App / 配网络（可跳过，跳过直接进控制台）/ 扫码连接。
// 2026-11-26：第三页出码前先让宿主把码里的地址真拨一遍；全不通不出码，只有回环通要另说。
// 2026-11-25：引导页加「跳过」出口——不想扫码的人也能进控制台自己配线路。
// 2026-11-25：直连那一行复用错误档带回环 health 被抢的原因。
// 用途：首次接入引导页；错误处可直接提交脱敏摘要与诊断附件，并回显反馈编号。
/**
 * 首次接入引导（三步）：宿主还没配过、或走 `/api/relay/panel/setup` 时进这一页。
 *
 * 一屏一页，顺序照新用户真实的动作走：
 *   1. **下载 App** —— 手机还没装 App 的话，后面也没处连；
 *   2. **选个方式** —— 先看用户有没有网络基础：小白走引导，自己会配的直接进控制台；
 *   3. **Tailscale 连接** —— 在「Tailscale 线路」里填一次 auth key，手机加入同一个 tailnet 后直连；
 *      不想继续的可以跳过进控制台。
 */
import { Alert, AlertDescription, AlertIcon, AlertTitle } from '@appica/ui-react/alert'
import { Button } from '@appica/ui-react/button'
import { Card } from '@appica/ui-react/card'
import { CopyButton } from '@appica/ui-react/copy-button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@appica/ui-react/dialog'
import { useEffect, useRef, useState } from 'react'

import { LanguageMenu } from './components/LanguageMenu.tsx'
import { PanelWindowActions } from './components/PanelWindowActions.tsx'
import { PortConflictDialog, portConflictReason } from './components/PortConflictDialog.tsx'
import { ConsoleThemeToggle } from './components/ThemeToggle.tsx'
import { connectionFeedbackFacts } from './lib/feedback-diagnostics.ts'
import { DownloadPlatformLinks } from './components/DownloadAppButton.tsx'
import { FirewallDialog } from './components/FirewallDialog.tsx'
import { InfoList, InfoRow, ToneValue } from './components/InfoRow.tsx'
import { QuestionMark } from './components/QuestionMark.tsx'
import { submitDirectFeedback } from './components/IssueMark.tsx'
import { TailscaleDialog } from './components/TailscaleDialog.tsx'
import {
  apiGet,
  apiMessageText,
  apiPost,
  errorText,
  lanFallbackReason,
  type AddressBook,
  type ConfigPatch,
  type StatusView,
} from './lib/api.ts'
import { cn, lanText, lanTone, toneText, tunnelText, tunnelTone, type Tone } from './lib/format.ts'
import {
  firewallRow,
  mobileLooksIdle,
  useLoopbackProbe,
  useSelfCheck,
  verdictText,
  verdictTone,
} from './lib/selfcheck.ts'
import { t } from './lib/i18n/index.ts'
import { pageVisible } from './lib/embed-visibility.ts'

type Props = {
  /** 配好之后去哪。默认回插件主页。 */
  onDone?: () => void
}

/** 优先局域网地址：宿主存过的还在清单里就用它，否则用宿主的第一条。 */
function defaultPreferred(book: AddressBook): string {
  const saved = (book.preferred || '').trim()
  if (saved && book.lan.some((item) => item.address === saved)) return saved
  return book.lan[0]?.address ?? ''
}

/**
 * 接入引导。
 *
 * @param props.onDone 配好之后去哪
 */
export function Onboarding({ onDone }: Props) {
  const [status, setStatus] = useState<StatusView | null>(null)
  const [fatal, setFatal] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [connectionAttemptSettled, setConnectionAttemptSettled] = useState(false)
  const [addresses, setAddresses] = useState<AddressBook | null>(null)
  const [preferred, setPreferred] = useState('')
  /** 走到第几页：1 下载 App、2 选个方式、3 Tailscale 连接。 */
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [firewallOpen, setFirewallOpen] = useState(false)
  const [tailscaleOpen, setTailscaleOpen] = useState(false)
  const [tailcatOpen, setTailcatOpen] = useState(false)
  const [copied, setCopied] = useState('')
  const [feedbackBusy, setFeedbackBusy] = useState<Record<string, boolean>>({})
  const [feedbackKeys, setFeedbackKeys] = useState<Record<string, string>>({})
  const [feedbackSummaries, setFeedbackSummaries] = useState<Record<string, string>>({})
  const [feedbackErrors, setFeedbackErrors] = useState<Record<string, string>>({})

  const selfcheck = useSelfCheck(
    mobileLooksIdle(status?.lastMobileAt),
    status ? `${status.enabled ? 1 : 0}|${status.lan.enabled ? 1 : 0}|${status.lan.state}|${status.tunnel.state}|${(status.lastMobileAt ?? 0) > 0 ? 1 : 0}` : '',
  )
  const firewallInfo = firewallRow(selfcheck.data)
  const selfcheckVerdict = selfcheck.data?.verdict ?? ''
  // verdict 的 ok 仍只说「手机从任意路径来过」，不改它的含义；端口被抢单独把直连那行标红，
  // 复用已有的错误档与 panel.lan.error 文案，原因塞进现成的 detail，不加新颜色 / 新行。
  const liveLoopback = useLoopbackProbe(Boolean(status?.enabled), status?.lan.port || 0)
  const loopbackInfo = liveLoopback || selfcheck.data?.listening?.loopback
  const lanState = loopbackInfo?.state === 'blocked' ? 'error' : (status?.lan.state ?? 'off')

  /** 轮询要能被卸载打断，否则关掉页面后它还在打接口。 */
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // 与主页同样每三秒读状态。
  useEffect(() => {
    let active = true
    const tick = async () => {
      if (!pageVisible()) return
      try {
        const current = await apiGet<StatusView>('/api/relay/status')
        if (active) setStatus(current)
      } catch {
        /* 临时读取失败不打断引导，下一轮继续。 */
      }
    }
    const timer = window.setInterval(() => void tick(), 3000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  /** 地址清单：决定优先局域网地址，先到、取不到不挡路。 */
  useEffect(() => {
    void (async () => {
      try {
        const book = await apiGet<AddressBook>('/api/relay/addresses')
        setAddresses(book)
        setPreferred(defaultPreferred(book))
      } catch {
        setAddresses(null)
        setConnectionAttemptSettled(true)
      }
    })()
  }, [])

  /** 宿主状态：进页就取。 */
  useEffect(() => {
    void (async () => {
      try {
        const current = await apiGet<StatusView>('/api/relay/status')
        setStatus(current)
        if (current.enabled) setConnectionAttemptSettled(true)
      } catch (err) {
        setFatal(errorText(err))
      }
    })()
  }, [])

  /**
   * 进页把局域网直连打开、并把远程控制启用；新装用户得自己配一条能用的网络。
   */
  const openedRef = useRef(false)
  useEffect(() => {
    if (openedRef.current) return
    if (addresses === null || status === null) return
    openedRef.current = true
    if (status.enabled) return
    void connect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只要第一次那一轮
  }, [addresses, status])

  /** 局域网直连是否已就绪：直连在听，或中转已连上。 */
  const anyReady =
    status !== null &&
    status.enabled &&
    (status.lan.state === 'listening' || status.tunnel.state === 'connected')

  /** 弹窗里点名用的端口。 */
  const lanPortText = String(status?.lan.port || addresses?.port || 51887)
  const portConflict = portConflictReason(lanFallbackReason(status) || status?.lan.routeIssue || '')

  const showSelfcheckVerdict =
    status !== null &&
    connectionAttemptSettled &&
    !selfcheck.checking &&
    selfcheckVerdict !== 'ok' &&
    !(selfcheckVerdict === 'not-listening' && anyReady)

  async function applyAuto(toggle: boolean) {
    if (busy || connecting) return
    setBusy(true)
    if (toggle) {
      setConnecting(true)
      setConnectionAttemptSettled(false)
    }
    setError('')
    const patch: ConfigPatch = {
      lanEnabled: true,
    }
    if (preferred) patch.preferredLanAddress = preferred
    try {
      setStatus(await apiPost<StatusView>('/api/relay/config', patch))
      if (toggle) {
        setStatus(await apiPost<StatusView>('/api/relay/toggle', { enabled: true }))
        await apiPost('/api/relay/onboarded', {}).catch(() => undefined)
      }
      if (toggle) {
        await watch()
        if (alive.current) setConnectionAttemptSettled(true)
      }
    } catch (err) {
      if (toggle && alive.current) setConnectionAttemptSettled(true)
      setError(errorText(err))
    } finally {
      setBusy(false)
      if (toggle) setConnecting(false)
    }
  }

  /** 按下去之后盯到「局域网在听」为止。 */
  async function watch() {
    const startedAt = Date.now()
    while (alive.current && Date.now() - startedAt < 20_000) {
      await new Promise((resolve) => window.setTimeout(resolve, 1500))
      if (!alive.current) return
      let current: StatusView
      try {
        current = await apiGet<StatusView>('/api/relay/status')
      } catch {
        continue
      }
      setStatus(current)
      if (current.lan.state === 'listening' || current.lan.state === 'error') return
    }
  }

  async function connect() {
    await applyAuto(true)
  }

  /** 进插件：引导过了就直接去主页，没指定去向就跳根路径。 */
  function enterNow() {
    if (onDone) onDone()
    else window.location.assign('/')
  }

  /**
   * 跳过扫码配置：不接线路也让人进控制台自己配（局域网直连进页时已开好）。
   * 2026-11-26 起这颗按钮常驻在配网络那页，跳过就直接进控制台，不再走扫码页。
   * 进页那一发 `connect()` 会写 onboarded，这里再补一次幂等写入 —— 万一点得比它快，
   * 下次打开 /panel 又会被判成「没配过」弹回引导页。
   */
  async function skipSetup() {
    await apiPost('/api/relay/onboarded', {}).catch(() => undefined)
    enterNow()
  }

  async function copyTailcatPrompt() {
    const text = [
      t('panel.onboarding.tailcatPrompt.intro'),
      '',
      t('panel.onboarding.tailcatPrompt.situation'),
      t('panel.onboarding.tailcatPrompt.state', { state: tailcatText }),
      t('panel.onboarding.tailcatPrompt.guess'),
      '',
      t('panel.onboarding.tailcatPrompt.ask'),
      t('panel.onboarding.tailcatPrompt.ask1'),
      t('panel.onboarding.tailcatPrompt.ask2'),
      t('panel.onboarding.tailcatPrompt.ask3'),
    ].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }

  async function sendFeedback(slot: string, title: string, message: string) {
    if (feedbackBusy[slot]) return
    setFeedbackBusy((prev) => ({ ...prev, [slot]: true }))
    setFeedbackSummaries((prev) => ({ ...prev, [slot]: `${title}\n${message}` }))
    setFeedbackKeys((prev) => ({ ...prev, [slot]: '' }))
    setFeedbackErrors((prev) => ({ ...prev, [slot]: '' }))
    const detail = [
      `title=${title}`,
      `error=${message}`,
      `lan=${status?.lan.state ?? ''}`,
      `tunnel=${status?.tunnel.state ?? ''}`,
      `tailcat=${tailcatText || ''}`,
      `firewall=${firewallInfo.text || ''}`,
      `verdict=${selfcheckVerdict || ''}`,
      ...Object.entries(connectionFeedbackFacts(status)).map(([key, value]) => `${key}=${value}`),
    ].join('\n')
    try {
      const result = await submitDirectFeedback({
        summary: `${title}\n${message}`,
        detail,
        context: connectionFeedbackFacts(status),
      })
      setFeedbackKeys((prev) => ({ ...prev, [slot]: result.threadKey }))
    } catch (error) {
      setFeedbackErrors((prev) => ({ ...prev, [slot]: t('panel.feedback.failed', { error: (error as Error).message || String(error) }) }))
    } finally {
      setFeedbackBusy((prev) => ({ ...prev, [slot]: false }))
    }
  }

  function feedbackAction(slot: string, title: string, message: string) {
    const sameIssue = feedbackSummaries[slot] === `${title}\n${message}`
    const key = sameIssue ? feedbackKeys[slot] || '' : ''
    const failure = sameIssue ? feedbackErrors[slot] || '' : ''
    return (
      <div className="flex flex-col items-start gap-2">
        <Button variant="outline" size="sm" disabled={!!feedbackBusy[slot]} onClick={() => void sendFeedback(slot, title, message)}>
          {feedbackBusy[slot] ? t('panel.feedback.sending') : t('panel.onboarding.feedback')}
        </Button>
        {failure ? <p className="text-xs text-error">{failure}</p> : null}
        {key ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-foreground-muted">{t('panel.feedback.receipt', { key })}</p>
            <CopyButton value={key} label={t('panel.feedback.copyKey')} copiedLabel={t('panel.feedback.keyCopied')} size="sm" variant="outline">
              {t('panel.feedback.copyKey')}
            </CopyButton>
          </div>
        ) : null}
      </div>
    )
  }

  const tailcat = status?.tailcat ?? null
  const tailcatState = !tailcat || !tailcat.available
    ? 'unavailable'
    : !tailcat.enabled
      ? 'disabled'
      : tailcat.error
        ? 'error'
        : tailcat.ready
          ? 'ready'
          : 'starting'
  const tailcatAsking = tailcatState !== 'ready' && tailcatState !== 'starting'
  const tailcatText = {
    ready: t('panel.tailcat.ready'),
    starting: t('panel.tailcat.starting'),
    disabled: t('panel.tailcat.disabled'),
    error: t('panel.tailcat.error'),
    unavailable: t('panel.tailcat.unavailable'),
  }[tailcatState]
  const tailcatToneValue: Tone = tailcatState === 'ready' ? 'ok' : tailcatState === 'starting' ? 'warn' : 'off'

  const tailscale = status?.tailscale ?? null
  const tailscaleText = !tailscale || !tailscale.available
    ? t('panel.tailscale.unavailableShort')
    : tailscale.state === 'running'
      ? t('panel.tailscale.running')
      : tailscale.state === 'starting'
        ? t('panel.tailscale.starting')
        : tailscale.state === 'error'
          ? t('panel.tailscale.error')
          : tailscale.enabled || tailscale.bound
            ? t('panel.tailscale.stopped')
            : t('panel.tailscale.unbound')
  const tailscaleToneValue: Tone = tailscale?.state === 'running' ? 'ok' : tailscale?.state === 'starting' ? 'warn' : tailscale?.state === 'error' ? 'error' : 'off'

  const statusFailure = status !== null && (status.lan.state === 'error' || status.tunnel.state === 'error')
    ? {
        title: status.lan.state === 'error' ? t('panel.onboarding.lanFailed') : t('panel.onboarding.relayFailed'),
        message: status.lan.state === 'error'
          ? status.lan.error
            ? t('panel.onboarding.lanErrorWithPort', { error: apiMessageText(status.lan.error) })
            : t('panel.onboarding.lanNoStart')
          : status.tunnel.error
            ? t('panel.onboarding.tunnelErrorHint', { error: apiMessageText(status.tunnel.error) })
            : t('panel.onboarding.tunnelNoStart'),
      }
    : null

  /** 三步的标题都取自现成文案，不另起一套叫法。 */
  const steps: { value: 1 | 2 | 3; title: string }[] = [
    { value: 1, title: t('panel.download.title') },
    { value: 2, title: t('panel.onboarding.modeTitle') },
    { value: 3, title: t('panel.tailscale.title') },
  ]

  return (
    <main className="flex min-h-screen flex-col items-center gap-4 px-6 pt-6 pb-24">
      {/* 用自动外边距代替 justify-center：内容比视口高时边距收成 0，页顶不会被顶出屏幕；
          自检结果这类动态内容出现时，也不会把整页从中间重新推一遍。 */}
      <div className="my-auto flex w-full max-w-4xl flex-col gap-4">
      <div className="flex w-full max-w-4xl flex-wrap items-center justify-end gap-1">
        <LanguageMenu />
        <ConsoleThemeToggle />
        <PanelWindowActions />
      </div>
      {fatal ? (
        <Alert className="w-full max-w-4xl" variant="error">
          <AlertIcon />
          <AlertTitle>{t('panel.onboarding.statusFailed')}</AlertTitle>
          <AlertDescription>{fatal}</AlertDescription>
          {feedbackAction('fatal', t('panel.onboarding.statusFailed'), fatal)}
        </Alert>
      ) : null}

      {error ? (
        <Alert className="w-full max-w-4xl" variant="error">
          <AlertIcon />
          <AlertTitle>{t('panel.onboarding.stepFailed')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          {feedbackAction('step', t('panel.onboarding.stepFailed'), error)}
        </Alert>
      ) : null}

      {/* 步骤条：一屏一页，走过的页点得回去，没走到的点不动。 */}
      <div className="flex w-full max-w-4xl flex-wrap items-center gap-2">
        {steps.map((item) => {
          const reached = item.value <= step
          return (
            <button
              key={item.value}
              type="button"
              aria-current={item.value === step ? 'step' : undefined}
              disabled={!reached}
              onClick={() => setStep(item.value)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
                item.value === step
                  ? 'border-primary bg-primary-subtle text-foreground-strong'
                  : reached
                    ? 'cursor-pointer border-border-muted text-foreground-muted hover:text-foreground-strong'
                    : 'border-border-muted text-foreground-muted opacity-60',
              )}
            >
              <span className="font-medium">{item.value}</span>
              <span>{item.title}</span>
            </button>
          )
        })}
      </div>

      {/* 第一页：装 App。手机还没装 App 的话，后面扫码也没处扫。 */}
      {step === 1 ? (
        <Card frame="solid" className="w-full max-w-4xl">
          <div className="flex flex-col gap-3 p-4">
            <p className="text-center text-sm font-medium text-foreground-strong">{t('panel.download.title')}</p>
            <p className="text-center text-xs leading-5 text-foreground-muted">{t('panel.onboarding.installAppHint')}</p>
            <DownloadPlatformLinks />
          </div>
          <div className="flex items-center justify-end gap-2 px-4 pb-4">
            <Button variant="primary" onClick={() => setStep(2)}>
              {t('panel.onboarding.next')}
            </Button>
          </div>
        </Card>
      ) : null}

      {/* 第二页：先问网络基础。小白顺着引导走，自己会配的直接进控制台。 */}
      {step === 2 ? (
        <Card frame="solid" className="w-full max-w-4xl">
          <div className="flex flex-col gap-4 p-4">
            <p className="text-center text-sm font-medium text-foreground-strong">{t('panel.onboarding.modeTitle')}</p>
            <p className="text-center text-xs leading-5 text-foreground-muted">{t('panel.onboarding.modeHint')}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="primary" onClick={() => setStep(3)}>
                {t('panel.onboarding.modeBeginner')}
              </Button>
              <Button variant="outline" onClick={() => void skipSetup()}>
                {t('panel.onboarding.modeExpert')}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {/* 第三页：Tailscale 连接。填一次 auth key 入网后，手机在 App 的「连接 Tailscale 宿主」页直连。 */}
      {step === 3 ? (
        <Card frame="solid" className="w-full max-w-4xl">
          <div className="flex flex-col gap-4 p-4">
            <div className="flex flex-col items-center gap-2 text-center">
              <p className="text-sm font-medium leading-5 text-foreground-strong">{t('panel.tailscale.title')}</p>
              <p className="max-w-xl text-xs leading-5 text-foreground-muted">{t('panel.tailscale.hint')}</p>
            </div>
            <div className="w-full [&_dt]:text-foreground-strong">
              <InfoList>
                <InfoRow label={t('panel.onboarding.direct')}>
                  <ToneValue
                    tone={lanTone(lanState, true)}
                    text={lanText(lanState, true)}
                    detail={loopbackInfo?.state === 'blocked' ? loopbackInfo.reason : loopbackInfo?.state === 'browser-disabled' ? t('panel.onboarding.check.browserDisabled') : undefined}
                  />
                </InfoRow>
                <InfoRow label={t('panel.connection.tunnel')}>
                  <ToneValue tone={tunnelTone(status?.tunnel.state ?? 'off')} text={tunnelText(status?.tunnel.state ?? 'off')} />
                </InfoRow>
                <InfoRow label={t('panel.tailscale.title')} tone={tailscaleToneValue}>
                  <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
                    <ToneValue tone={tailscaleToneValue} text={tailscaleText} />
                    <Button variant="ghost" size="sm" onClick={() => setTailscaleOpen(true)}>
                      {t('panel.tailscale.manage')}
                    </Button>
                  </span>
                </InfoRow>
                <InfoRow label={t('panel.tailcat.title')}>
                  <span className="inline-flex items-center justify-end gap-1.5">
                    <ToneValue tone={tailcatToneValue} text={tailcatText} />
                    {tailcatAsking ? (
                      <button
                        type="button"
                        aria-label={t('panel.onboarding.tailcatWhy')}
                        title={t('panel.onboarding.tailcatWhy')}
                        className="cursor-pointer text-foreground-muted hover:text-foreground-strong focus-visible:outline-none"
                        onClick={() => setTailcatOpen(true)}
                      >
                        <QuestionMark />
                      </button>
                    ) : null}
                  </span>
                </InfoRow>
                <InfoRow label={t('panel.selfcheck.firewall')}>
                  <ToneValue tone={firewallInfo.tone} text={firewallInfo.text} detail={firewallInfo.detail} />
                </InfoRow>
              </InfoList>

              {loopbackInfo ? (
                <p className={`mt-2 text-sm leading-relaxed break-words ${toneText[loopbackInfo.state === 'ok' ? 'ok' : loopbackInfo.state === 'blocked' ? 'error' : 'warn']}`}>
                  {t('panel.onboarding.check.loopback')}：{t(loopbackInfo.state === 'ok' ? 'panel.onboarding.check.reachable' : loopbackInfo.state === 'blocked' ? 'panel.onboarding.check.unreachable' : loopbackInfo.state === 'browser-disabled' ? 'panel.onboarding.check.browserDisabled' : 'panel.selfcheck.notChecked')}{loopbackInfo.state === 'browser-disabled' || !loopbackInfo.reason ? '' : ` · ${loopbackInfo.reason}`}
                </p>
              ) : null}

              {showSelfcheckVerdict ? (
                <p className={`mt-2 text-sm leading-relaxed break-words ${toneText[verdictTone(selfcheckVerdict)]}`}>
                  {verdictText(selfcheckVerdict)}
                </p>
              ) : null}

              {statusFailure ? (
                <Alert className="mt-2" variant="error">
                  <AlertIcon />
                  <AlertTitle>{statusFailure.title}</AlertTitle>
                  <AlertDescription>{statusFailure.message}</AlertDescription>
                  {feedbackAction('status', statusFailure.title, statusFailure.message)}
                </Alert>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-4">
            <button
              type="button"
              className="cursor-pointer text-sm text-foreground-intense underline underline-offset-2 hover:text-foreground-strong"
              onClick={() => setFirewallOpen(true)}
            >
              {t('panel.onboarding.checkFirewall')}
            </button>
            <Button variant="ghost" size="sm" onClick={() => void skipSetup()}>
              {t('panel.onboarding.skipSetup')}
            </Button>
            <Button variant="primary" onClick={enterNow}>
              {t('panel.onboarding.enterPlugin')}
            </Button>
          </div>
        </Card>
      ) : null}

      </div>

      <FirewallDialog open={firewallOpen} onOpenChange={setFirewallOpen} port={lanPortText} />
      <PortConflictDialog
        reason={portConflict}
        port={status?.lan.ingressPort || status?.lan.port || 51887}
      />

      <TailscaleDialog
        open={tailscaleOpen}
        onOpenChange={setTailscaleOpen}
        onChanged={() => {
          void apiGet<StatusView>('/api/relay/status').then(setStatus).catch(() => undefined)
        }}
      />

      <Dialog open={tailcatOpen} onOpenChange={setTailcatOpen}>
        <DialogContent className="max-w-md" closeLabel={t('panel.common.close')}>
          <DialogHeader>
            <DialogTitle>{t('panel.tailcat.title')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-2.5">
            <p className="text-xs leading-5 text-foreground-muted">{t('panel.onboarding.tailcatWhat')}</p>
            <p className="text-sm text-foreground">{t(`panel.onboarding.tailcat.${tailcatState}`)}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void copyTailcatPrompt().then((ok) => setCopied(t(ok ? 'panel.onboarding.copiedOk' : 'panel.onboarding.copiedFailed')))
              }}
            >
              {t('panel.onboarding.copyPromptHint')}
            </Button>
            {copied ? <p className="text-xs text-foreground-muted">{copied}</p> : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </main>
  )
}
