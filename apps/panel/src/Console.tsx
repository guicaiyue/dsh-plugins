// 2026-12-19：删除旧配对二维码卡与语音页，顶栏只留状态与语言/主题/窗口操作。
// 2026-12-09：顶栏中间那块空区放 ModelGo 入口（合作卡的缩略版），点开直接去注册页。
// 2026-12-03：撤掉群码入口，顶栏这一排只剩 Star 与赞助两颗。
// 2026-11-29：端口设置入口挪到连接卡局域网端口那行的图标按钮，顶栏文字按钮撤掉。
// 2026-11-29：顶栏语音入口接入 Button 组件。
// 2026-11-29：控制台顶栏加「端口设置」文字按钮，开同一个端口弹窗（含备用入口口）。
// 2026-12-17：移除 Cloudflare / ZeroNews / FRP 与一键搭建网络后，控制台只剩首页与语音页。
// 2026-11-26 用户要求：顶栏的重启 / 检查更新 / 收件箱三颗按钮从前端撤掉，功能逻辑与接口不动。
// 2026-11-25：兜底仍不可用时弹端口冲突指引，按钮直接打开已有的端口设置弹窗。
// 2026-11-24 用户要求：更新按钮挪到顶栏后底部横条空了，撤掉固定高度的空容器，组件逻辑照旧。
// 2026-11-24：远程控制总开关按 applyError 报下发失败，不再弹「已停用/已启用」的成功回执。
// 2026-11-24：重启 sidecar / 检查更新两颗图标按钮从更新卡挪进顶栏，位置在这页给。
// 2026-11-24：顶栏那颗「网络配置」按钮已撤——配置自 11-23 起铺在首页，按钮只把它滚进视野，多余。
// 固定端口与端口号通过同一次配置保存。
/**
 * 面板控制台（`/api/relay/panel/console`，也是面板主页）：桌面端那颗手机图标点开的那一窗。
 *
 * 定位：**面板唯一的主页**（2026-11-15 起取代了原先的网页设置页，老版 `App.tsx` 已下线）。
 * 它不另画一套控件，而是把那些功能块（连接状态、已绑定设备、插件更新、收件
 * 目录、公告、网页管理窗口）与它们全部弹窗都接进来，只把**页面编排**重做一遍：没有大标题、
 * 没有说明段，顶上一条紧凑的状态栏，下面内容按屏幕宽度自己铺开、整页可以滚动。重要的事
 * （扫码、连没连上）排最前。
 *
 * 这一页最常出现的地方是 DSH 里嵌的那一窗（`lib/client.js` 的 `openConsole`），而那一窗
 * **收起时不销毁**、下次直接亮回来 —— 所以这一页的轮询由 `pageVisible()` 统一判「现在该不该
 * 跑」（父窗口收起时会通知，见 `lib/embed-visibility.ts`），别写回裸的 `document.hidden`。
 *
 * 设备卡按连接卡高度封顶，多出来的在卡内滚动。
 */
// 控制台按实际状态报告就绪，地址读取错误可独立重试。
// 2026-12-09 用户要求：顶栏那枚状态点与版本徽标一并撤掉，这一条从 Star / 赞助那一组开始。
// 2026-11-20 用户要求：顶栏不再写设备名。
import { Alert, AlertDescription, AlertIcon, AlertTitle } from '@appica/ui-react/alert'
import { Card } from '@appica/ui-react/card'
import { Spinner } from '@appica/ui-react/spinner'
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@appica/ui-react/dialog'
import { useCallback, useEffect, useRef, useState } from 'react'

import { ConnectionCard } from './components/ConnectionCard.tsx'
import { AutoUpdateSection } from './components/AutoUpdateSection.tsx'
import { InfoList, InfoRow } from './components/InfoRow.tsx'
import { LanguageMenu } from './components/LanguageMenu.tsx'
import { NetworkPanel } from './components/NetworkPanel.tsx'
import { PanelWindowActions } from './components/PanelWindowActions.tsx'
import { ConsoleThemeToggle } from './components/ThemeToggle.tsx'
import { DevicesCard } from './components/DevicesCard.tsx'
import { FloatingActions } from './components/FloatingActions.tsx'
import { InboxCard } from './components/InboxCard.tsx'
import type { Issue } from './components/IssueMark.tsx'
import { P2PDialog } from './components/P2PDialog.tsx'
import { PortDialog } from './components/PortDialog.tsx'
import { PortConflictDialog, portConflictReason } from './components/PortConflictDialog.tsx'
import { RelayConfigDialog } from './components/RelayConfigDialog.tsx'
import { TailcatDialog } from './components/TailcatDialog.tsx'
import { TailscaleDialog } from './components/TailscaleDialog.tsx'
import { UpdateCard } from './components/UpdateCard.tsx'
import { Switch } from '@appica/ui-react/switch'
import {
  apiGet,
  apiPost,
  errorText,
  lanFallbackReason,
  type AddressBook,
  type ConfigPatch,
  type StatusView,
} from './lib/api.ts'
import { pageVisible } from './lib/embed-visibility.ts'
import { reportPanelState } from './lib/panel-load.ts'
import { t } from './lib/i18n/index.ts'
import { useNotify } from './lib/notify.ts'

/**
 * 这一页轮询的相位偏移。
 *
 * 设备卡（`DevicesCard`）自己有一条 3 秒轮询，两条都从挂载那一刻起算就会永远同拍：每 3 秒
 * 两发请求一起到宿主、回来又一起触发重画，慢机器上就是隔一会儿顿一下。晚 1.5 秒起跑，
 * 两条就落在彼此的间隙里。**不追求精确**，只要不重合。
 */
const STATUS_PHASE_OFFSET_MS = 1500;

/** 首屏落地之后再补次要请求（地址库）的等待。 */
const AFTER_FIRST_PAINT_MS = 600;

export function Console() {
  const [status, setStatus] = useState<StatusView | null>(null)
  const [fatal, setFatal] = useState('')
  const [busy, setBusy] = useState('')
  const [addresses, setAddresses] = useState<AddressBook | null>(null)
  const [addressError, setAddressError] = useState('')
  /** 更新卡报上来的版本对不上详情，挂到左列「运行中版本」那行。 */
  const [versionIssues, setVersionIssues] = useState<Issue[]>([])
  const [portOpen, setPortOpen] = useState(false)
  const [tailcatOpen, setTailcatOpen] = useState(false)
  const [tailscaleOpen, setTailscaleOpen] = useState(false)
  const [p2pOpen, setP2POpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const notify = useNotify()
  useEffect(() => {
    if (status) reportPanelState('ready')
    else if (fatal) reportPanelState('error', fatal)
  }, [status, fatal])

  /**
   * 连接状态卡与「已绑定设备」并排：设备区高度跟左边连接卡一致，设备少时也撑着、不缩。
   * 连接卡内容较稳，量它的实际高度套给设备卡；设备多了在卡内滚动，不再把整列撑长。
   */
  const connectionRef = useRef<HTMLDivElement | null>(null)
  const devicesRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = connectionRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    // 直接把测到的高度写到设备卡节点上，不 setState：拖窗口时高度每帧都在变，一旦走 state
    // 就会整页 Console 跟着每帧重渲染，正是拖拽卡顿的来源。命令式改一个内联样式就够了。
    const measure = () => {
      const height = el.getBoundingClientRect().height
      const target = devicesRef.current
      if (target) target.style.height = height > 0 ? `${Math.round(height)}px` : ''
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [status])

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await apiGet<StatusView>('/api/relay/status'))
      setFatal('')
    } catch (err) {
      setFatal(errorText(err))
    }
  }, [])

  const loadAddresses = useCallback(async () => {
    try {
      setAddresses(await apiGet<AddressBook>('/api/relay/addresses'))
      setAddressError('')
    } catch (err) {
      setAddresses(null)
      setAddressError(errorText(err))
    }
  }, [])

  // 3 秒一轮，页面切到后台就停。
  //
  // 首拍必须**当场**发（整页在拿到状态之前只有一圈转圈），但此后那一串要跟设备卡自己的
  // 3 秒轮询**错开相位**（2026-11-13）：两条都从挂载那一刻起算，于是每 3 秒两发请求永远
  // 同时到达，宿主一起排队、主线程一起重画。这里补一次 1.5 秒的起跑偏移，两条就落在彼此
  // 的间隙里；差值不用精确，错开一拍就够。
  useEffect(() => {
    const tick = () => {
      if (!pageVisible()) return
      void loadStatus()
    }
    tick()
    let timer = 0;
    const offset = window.setTimeout(() => {
      timer = window.setInterval(tick, 3000)
    }, STATUS_PHASE_OFFSET_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearTimeout(offset)
      if (timer) window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [loadStatus])

  useEffect(() => {
    if (!status?.enabled) return undefined
    // 地址库只喂网络配置与连接卡，同样不必跟首屏抢。
    const timer = window.setTimeout(() => void loadAddresses(), AFTER_FIRST_PAINT_MS)
    return () => window.clearTimeout(timer)
  }, [status?.enabled, loadAddresses])

  /**
   * 全局 busy 的真相放在 ref 里：`busy` 状态给界面渲染用，但并发进来的第二个 `act`
   * 读不到还没生效的 `busy`，会把手上的操作覆盖掉、再提前清空。用 `busyRef` 挡住并发，
   * 并保证只有发起的那一次才把 busy 清回空串。
   */
  const busyRef = useRef('')
  const act = useCallback(async (label: string, run: () => Promise<void>) => {
    if (busyRef.current !== '') return
    busyRef.current = label
    setBusy(label)
    try {
      await run()
    } catch (err) {
      notify('error', errorText(err))
    } finally {
      busyRef.current = ''
      setBusy('')
    }
  }, [notify])

  const toggle = (enabled: boolean) =>
    act('toggle', async () => {
      const payload = await apiPost<StatusView & { applyError?: string }>('/api/relay/toggle', { enabled }, { keepApplyError: true })
      setStatus(payload)
      if (payload.applyError) {
        notify('error', t('panel.shell.toggleApplyFailed', { message: payload.applyError }))
      } else {
        notify('soft', enabled ? t('panel.shell.remoteEnabled') : t('panel.shell.remoteDisabled'))
      }
    })

  const restartSidecar = () =>
    act('restart', async () => {
      const payload = await apiPost<{ status: StatusView }>('/api/relay/restart-sidecar')
      setStatus(payload.status)
      notify('soft', t('panel.shell.sidecarRestarted'))
    })

  /** 保存网络配置。 */
  const saveConfig = (patch: ConfigPatch) =>
    act('config', async () => {
      try {
        setStatus(await apiPost<StatusView>('/api/relay/config', patch, { timeoutMs: 60_000 }))
      } catch (error) {
        throw error
      }
      await loadAddresses()
      notify('soft', t('panel.shell.configSaved'))
    })

  const saveLanPort = (port: number, lanPortFixed: boolean, ingressPort: number) =>
    act('lan', async () => {
      setStatus(await apiPost<StatusView>('/api/relay/config', { lanPort: port, lanPortFixed, tunnelIngressPort: ingressPort }))
      setPortOpen(false)
      notify('soft', t('panel.shell.lanSaved'))
    })

  const savePreferredLanAddress = (address: string) =>
    act('lan', async () => {
      setStatus(await apiPost<StatusView>('/api/relay/config', { preferredLanAddress: address }))
      await loadAddresses()
      notify('soft', address ? t('panel.shell.preferredAddress', { address }) : t('panel.shell.preferredAuto'))
    })

  if (!status) {
    return (
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-5">
        {fatal ? (
          <p className="text-sm text-error">{fatal}</p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-foreground-muted">
            <Spinner />
            {t('panel.shell.readingStatus')}
          </p>
        )}
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 p-4 sm:p-5">
      {/* 顶上一条窄栏：只剩「现在怎么样」与两个出口。没有大标题、没有说明段。 */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* 2026-12-09 用户要求：原先顶栏最左边那枚状态点与版本徽标一并撤掉，这一条从 Star 开始。
            版本号在下面的「运行中版本」那行与更新卡里都还在，不会丢。 */}
        <FloatingActions compact />
        {busy ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-foreground-muted">
            <Spinner />
            {t('panel.shell.busy')}
          </span>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {/* 顶栏合作推广入口已撤。 */}
          {/* 2026-11-17：原先这里有「报错调试」与「重新连接」两颗——调试页整体删掉；
              2026-11-20 用户要求：公告按钮与它的弹窗一并删掉。 */}
          {/* 2026-11-17 用户要求：语言与日夜排在顶栏最右，成整齐一排。语言是「这一页怎么显示」；
              昼夜拧的是这一窗的主题（默认跟随 DSH，按下之后改手动，见 `lib/shell-theme.ts`）。
              2026-11-26 用户要求：原先这排的重启 / 检查更新 / 收件箱三颗撤掉，功能逻辑不动。 */}
          <LanguageMenu />
          <ConsoleThemeToggle />
          {/* 内嵌窗的窗口操作（浏览器打开 / 关闭）画在页面里，动作交回外壳执行。 */}
          <PanelWindowActions />
        </div>
      </header>

      {fatal ? (
        <Alert variant="error">
          <AlertIcon />
          <AlertTitle>{t('panel.shell.statusFailed')}</AlertTitle>
          <AlertDescription>{fatal}</AlertDescription>
        </Alert>
      ) : null}

      {/*
        内容区自上而下：
        1. 顶栏是一张无标题整卡（2026-11-20 用户要求合并）：左边 6 成放二维码与只读信息
           （含运行中版本），右边 4 成全放控件；窄屏整卡收成单列。
           原先这一行的「远程电脑」已抽到独立页（桌面侧边栏那颗电脑图标点开）。
        2. 网络配置整卡（2026-11-23 用户要求放第二行）：中转 / 直连 / 局域网与 IPv6 / TCP 直连。
        3. 「连接状态 + 已绑定设备」并排：设备区高度对齐左边连接卡（见上面那个 ResizeObserver），
           设备再多也在卡内滚动。
        4. 其余维护类卡片按瀑布式几列铺开。
        整页滚动，不做单栏 sticky、也不套内滚动条。
      */}
      {/* 「网络配置」铺在首页第二行（2026-11-23 用户要求）：不再单开一页，也不再在顶栏摆按钮。 */}
      <div className="grid grid-cols-1 gap-3">
        <Card frame="solid" className="backdrop-blur-none">
          <div className="flex flex-col gap-4 p-4 min-[880px]:flex-row min-[880px]:gap-6">
            <div className="min-w-0 min-[880px]:w-3/5">
              <InfoList>
                <InfoRow label={t('panel.connection.remoteControl')}>
                  <Switch
                    size="md"
                    checked={status.enabled}
                    disabled={busy !== ''}
                    onCheckedChange={(enabled) => void toggle(enabled)}
                    aria-label={t('panel.connection.remoteControl')}
                  />
                </InfoRow>
              </InfoList>
              <AutoUpdateSection />
            </div>
            {/*
              右列宽屏用绝对定位填满：它的高度完全由左列决定，图表自身内容（指标卡 + svg）
              不参与撑高整行，避免把左列下面撑出空白。窄屏单列时退回普通文档流。
            */}
            <div className="relative min-w-0 min-[880px]:w-2/5">
              <div className="min-[880px]:absolute min-[880px]:inset-0">
                <NetworkPanel status={status} />
              </div>
            </div>
          </div>

          {/* 这一排没有内容了，撤掉固定高度与分隔线。组件留着，版本对不上的提示还挂在它上面。 */}
          <UpdateCard
            bare
            version={status.appVersion || ''}
            busy={busy}
            onRestartSidecar={() => void restartSidecar()}
            onIssues={setVersionIssues}
          />
        </Card>

        {/* 网络配置：首页第二行（顶栏整卡之下、连接与设备之上）。 */}
        <div>
          <RelayConfigDialog
            open
            status={status}
            addressBook={addresses}
            addressError={addressError}
            onRetryAddresses={() => void loadAddresses()}
            lanUrls={addresses ? [...addresses.lan, ...addresses.public].map((item) => item.url) : []}
            busy={busy}
            onSave={(patch) => void saveConfig(patch)}
            onSavePreferred={(address) => void savePreferredLanAddress(address)}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div ref={connectionRef}>
            <ConnectionCard
              status={status}
              addressBook={addresses}
              busy={busy}
              port={status.lan.port}
              portAdjusted={status.lan.adjusted}
              onOpenPortSettings={() => setPortOpen(true)}
              version={status.appVersion || ''}
              versionIssues={versionIssues}
              onManageTailcat={() => setTailcatOpen(true)}
              onManageTailscale={() => setTailscaleOpen(true)}
              onManageP2P={() => setP2POpen(true)}
              restartError={status.sidecar.restartError}
            />
          </div>
          <div ref={devicesRef} className="min-h-0">
            <DevicesCard busy={busy} fill />
          </div>
        </div>

      </div>

      <TailcatDialog open={tailcatOpen} onOpenChange={setTailcatOpen} onChanged={() => void loadStatus()} />
      <TailscaleDialog open={tailscaleOpen} onOpenChange={setTailscaleOpen} onChanged={() => void loadStatus()} />

      <P2PDialog open={p2pOpen} onOpenChange={setP2POpen} onChanged={() => void loadStatus()} />

      <PortDialog
        open={portOpen}
        onOpenChange={setPortOpen}
        port={status.lan.requestedPort ?? status.lan.port}
        ingressPort={status.lan.ingressPort ?? 0}
        busy={busy}
        fixed={status.lanPortFixed === true}
        onSave={(port, fixed, ingressPort) => void saveLanPort(port, fixed, ingressPort)}
      />

      <PortConflictDialog
        reason={portConflictReason(lanFallbackReason(status) || status.lan.routeIssue || '')}
        port={status.lan.ingressPort || status.lan.port}
        onOpenPortSettings={() => setPortOpen(true)}
      />

      {/* 收件文件：原先常驻的那张卡收进这扇弹窗，逻辑保留。 */}
      <Dialog open={inboxOpen} onOpenChange={setInboxOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('panel.inbox.title')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <InboxCard framed={false} busy={busy} />
          </DialogBody>
        </DialogContent>
      </Dialog>
    </main>
  )
}
