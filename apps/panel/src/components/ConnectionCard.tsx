// 2026-12-11：中转格认出退役的官方公用中转地址后标停用并提示换线路，不再把 ECONNREFUSED 当普通错误。
// 2026-12-10：首次要下楼组件时单独报「正在准备组件」，不再和「正在重试」并成一档。
// 2026-12-07：通道行改成「配过 / 真在跑」才画——没配置的通道不再拿「未配置 / 不可用 / 可用」
// 占一行。
// 2026-12-04：手填 TCP 地址那行挂纯文案提示，引导用户自己清陈旧地址（不自动清）。
// 2026-11-29：局域网端口那行恢复一颗图标按钮，开端口设置弹窗（文字按钮挪到顶栏后改这里）。
// 2026-11-29：端口设置图标按钮接入 onOpenPortSettings 回调。
// 2026-11-28：宿主状态里的错误文案不再原样显示，外文界面收成通用失败。
// 2026-11-26 用户要求：撤掉局域网端口那行的编辑按钮；端口只读展示，逻辑与冲突修复入口不动。
// 2026-11-20 用户要求：去掉「设备名」「实例 ID」两行与 TCP 直连的地址。
// 2026-11-22：会话镜像 ok=true 时带的「内容未变，跳过重复推送」是良性跳过，不再当错误挂感叹号。
/**
 * 主页右栏「连接状态」卡：只读事实。
 *
 * 这一页的所有数字都来自宿主（`/api/relay/*`），界面不改写。
 */
import { t } from '../lib/i18n/index.ts'
import { Button } from '@appica/ui-react/button'
import { Card } from '@appica/ui-react/card'

import type {
  AddressBook,
  P2PStatus,
  StatusView,
  TailcatStatus,
  TailscaleStatus,
} from '../lib/api.ts'
import { apiMessageText, tailscaleMessageText } from '../lib/api.ts'
import { isRetiredRelayNotice, sidecarText, timeText, tunnelText, tunnelTone, type Tone } from '../lib/format.ts'
import { InfoList, InfoRow, ToneValue } from './InfoRow.tsx'
import { IssueMark, type Issue } from './IssueMark.tsx'
import { connectionFeedbackFacts } from '../lib/feedback-diagnostics.ts'

type Props = {
  status: StatusView
  /** 地址库：TCP 直连这条要从里面读配置的 `manualTcp`（状态接口不带它）。 */
  addressBook: AddressBook | null
  /** 2026-11-23 从配对卡挪来：端口与版本，都是只读展示。 */
  port: number
  portAdjusted?: boolean
  /** 端口那行的小图标按钮：打开端口设置弹窗。 */
  onOpenPortSettings: () => void
  version: string
  versionIssues: Issue[]
  busy: string
  /** 「管理」那颗：打开 Tailcat 隧道的弹窗（查看 / 开关 / 移除手机）。 */
  onManageTailcat: () => void
  /** 「管理」那颗：打开 Tailscale 线路的弹窗（查看 / 填 key / 断开）。 */
  onManageTailscale: () => void
  /** 「管理」那颗：打开 P2P 隧道的弹窗（只读现场）。 */
  onManageP2P: () => void
  /** 上次重启 sidecar 的失败原因；并入「旁挂进程」那行显示，不单独铺一块告警。 */
  restartError: string | null
}

/**
 * 隧道此刻的状态 → 一行字的键。
 *
 * 助手找不到时也就一个短词「不可用」：长说明进标签旁的感叹号（2026-11-20 的口径 —— 正文只报
 * 短状态，别把一段话铺进卡片）。这一行不能整条消失，它是这条通道唯一的入口。
 */
function tailcatTextKey(tailcat: TailcatStatus): string {
  if (!tailcat.available) return 'panel.tailcat.unavailableShort'
  if (!tailcat.enabled) return 'panel.tailcat.disabled'
  if (tailcat.error) return 'panel.tailcat.error'
  if (tailcat.ready) return 'panel.tailcat.ready'
  return 'panel.tailcat.starting'
}

/** 齿轮：打开端口设置。描边路径，跟这页其它小图标同一套画法。 */
function SettingsIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.09A1.7 1.7 0 0 0 10 3.05V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
    </svg>
  )
}

/**
 * P2P 那一行字。
 *
 * **先看通没通、再看起没起**：这条通道起来只代表本机这半边准备好了，通了才是通了。
 * 与上面 Tailcat 那条按 `ready` 说话的次序刻意不同 —— 那条起来了就基本等于能用。
 * 与 Tailcat 一样，助手找不到时整行不画，这里的 `available` 不用再判。
 */
function p2pTextKey(p2p: P2PStatus): string {
  if (!p2p.available) return 'panel.p2p.unavailableShort'
  if (!p2p.enabled) return 'panel.p2p.disabled'
  if (p2p.path === 'direct' && p2p.active) return 'panel.p2p.open'
  if (p2p.error) return 'panel.p2p.error'
  if (p2p.path === 'failed') return 'panel.p2p.blocked'
  if (!p2p.ready) return p2p.started ? 'panel.p2p.punching' : 'panel.p2p.waiting'
  if (p2p.path === 'waiting') return 'panel.p2p.waiting'
  return 'panel.p2p.punching'
}

function p2pTone(p2p: P2PStatus): Tone {
  if (!p2p.available || !p2p.enabled) return 'off'
  if (p2p.path === 'direct' && p2p.active) return 'ok'
  if (p2p.error || p2p.path === 'failed') return 'error'
  return 'warn'
}

function tailcatTone(tailcat: TailcatStatus): Tone {
  if (!tailcat.available || !tailcat.enabled) return 'off'
  if (tailcat.error) return 'error'
  if (tailcat.ready) return 'ok'
  return 'warn'
}

/** Tailscale 那一行字：不可用 → 报错 → 没开/没入网 → 上线 → 启动中 → 运行中 → 已停止。 */
function tailscaleTextKey(ts: TailscaleStatus): string {
  if (!ts.available) return ts.enabled || ts.bound ? 'panel.tailscale.unavailableShort' : 'panel.tailscale.unbound'
  if (ts.error || ts.state === 'error') return 'panel.tailscale.error'
  if (!ts.enabled) return ts.bound ? 'panel.tailscale.disabled' : 'panel.tailscale.unbound'
  if (ts.online) return 'panel.tailscale.online'
  if (ts.state === 'running') return 'panel.tailscale.running'
  if (ts.state === 'starting') return 'panel.tailscale.starting'
  return 'panel.tailscale.stopped'
}

function tailscaleTone(ts: TailscaleStatus): Tone {
  if (!ts.available || !ts.enabled) return 'off'
  if (ts.error || ts.state === 'error') return 'error'
  if (ts.online) return 'ok'
  return 'warn'
}

/**
 * 连接状态：把「概览」「连接状态」合成一张卡。
 *
 * **只画用户配过、或者真在跑的东西**（2026-12-07 用户要求）：这条通道没配、也不在动，就不
 * 占一行，别拿「未配置 / 不可用 / 可用」这种空状态凑数。没配的通道它的配置入口在别处
 * （网络配置、国际线路），这张卡不为它们留门。
 *
 * 「远程控制」那颗开关（这段隧道开不开）与「允许配对」都已搬到「配对与二维码」的右列，
 * 这里只剩此刻的只读事实（宿主给的字段，界面不改写）。隧道被中转拒绝时，把「为什么被拒、
 * 下一步做什么」摆在同一张卡里 —— 那句英文原文（`1008 bad registration secret`）不指向
 * 任何可执行动作。
 *
 * 「局域网端口」与「运行中版本」两行 2026-11-23 由用户从配对卡挪到这里：它们本来就是只读
 * 事实，和这张卡其余各行放一起更顺。端口那颗编辑按钮 2026-11-26 按用户要求撤掉，
 * 这里只报端口数；端口被占时的修复入口仍在端口冲突弹窗里。
 *
 * **中转地址不在这张卡里**（2026-10-26 用户要求删）：域名长的时候那一行会把「隐藏」那颗
 * 按钮顶下去，而左边的「配对与二维码」里本来就有同一个值 —— 两处摆同一个东西只是多一处
 * 会看错的地方。
 */
export function ConnectionCard({ status, addressBook, busy, port, portAdjusted, onOpenPortSettings, version, versionIssues, onManageTailcat, onManageTailscale, onManageP2P, restartError }: Props) {
  const tunnel = status.tunnel
  /**
   * 退役地址残留（2026-12-11）：权威解析指回 127.0.0.1，每轮重连都是 ECONNREFUSED。
   * 以前只按 `state` 画红字「连接失败」，用户不知道该换线路。这里只在展示层认地址：
   * 换文案、降色调、把长说明收进问号，不拦请求也不清配置。
   */
  const retiredRelay = isRetiredRelayNotice(tunnel.state, status.relayUrl)
  const tunnelToneValue = tunnelTone(tunnel.state, status.relayUrl)
  const tailcat = status.tailcat ?? null
  const tailscale = status.tailscale ?? null
  const p2p = status.p2p ?? null
  /**
   * 每条通道「要不要占一行」的判据（2026-12-07）：配过、或者此刻真在动才画。
   *
   * **内置、默认就开着的那几条例外**：Tailcat 与 P2P 的弹窗只从这一行进得去，关掉整行就等于
   * 把开关一起收走 —— 用户关了它，行还得在（写「已关闭」），否则再也找不回来。所以这两条只要
   * 宿主报了状态就画，助手没装时也画，一行短状态 + 感叹号里的长说明。
   */
  /** TCP 直连配没配、配的哪条：宿主把它放在地址库的 `manualTcp`（状态接口里没有这一格）。 */
  const tcpTarget = (addressBook?.manualTcp ?? '').trim()

  return (
    <Card frame="solid">
      <InfoList>
        <InfoRow label={t('panel.connection.platform')}>
          {status.platform} {status.osVersion} · {status.arch}
        </InfoRow>
        <InfoRow label={t('panel.pairing.port')} mono nowrap>
          <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
            <span>
              {port}
              {portAdjusted ? (
                <span className="ml-2 font-sans text-xs text-foreground-muted">{t('panel.pairing.portFallback')}</span>
              ) : null}
            </span>
            <Button
              variant="ghost"
              size="icon-md"
              aria-label={t('panel.pairing.portSettingsTitle')}
              title={t('panel.pairing.portSettingsTitle')}
              disabled={Boolean(busy)}
              onClick={onOpenPortSettings}
            >
              <SettingsIcon />
            </Button>
          </span>
        </InfoRow>
        <InfoRow
          label={t('panel.update.runningVersion')}
          mono
          labelExtra={versionIssues.length > 0 ? <IssueMark issue={versionIssues[0]} /> : undefined}
        >
          {version || t('panel.update.unknownVersion')}
        </InfoRow>
        <InfoRow
          label={t('panel.connection.tunnel')}
          tone={tunnelToneValue}
          hint={retiredRelay ? t('panel.connection.tunnelRetiredHint') : undefined}
          labelExtra={!retiredRelay && tunnel.error ? <IssueMark issue={{ facts: connectionFeedbackFacts(status), title: t('panel.connection.tunnel'), detail: apiMessageText(tunnel.error) }} /> : undefined}
        >
          <ToneValue tone={tunnelToneValue} text={tunnelText(tunnel.state, status.relayUrl)} />
        </InfoRow>
        {tailcat ? (
          <InfoRow
            label={t('panel.tailcat.title')}
            tone={tailcatTone(tailcat)}
            labelExtra={(!tailcat.available || tailcat.error)
              ? <IssueMark issue={{ facts: connectionFeedbackFacts(status), title: t('panel.tailcat.title'), detail: !tailcat.available ? t('panel.tailcat.unavailable') : apiMessageText(tailcat.error) }} />
              : undefined}
          >
            <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
              <ToneValue tone={tailcatTone(tailcat)} text={t(tailcatTextKey(tailcat))} />
              <Button variant="ghost" size="sm" onClick={onManageTailcat}>
                {t('panel.tailcat.manage')}
              </Button>
            </span>
          </InfoRow>
        ) : null}
        {tailscale ? (
          <InfoRow
            label={t('panel.tailscale.title')}
            tone={tailscaleTone(tailscale)}
            labelExtra={(((tailscale.enabled || tailscale.bound || tailscale.running) && (!tailscale.available || tailscale.error)) || tailscale.state === 'error')
              ? <IssueMark issue={{ facts: connectionFeedbackFacts(status), title: t('panel.tailscale.title'), detail: !tailscale.available ? t('panel.tailscale.unavailable') : (tailscaleMessageText(tailscale.error) || t('panel.tailscale.error')) }} />
              : undefined}
          >
            <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
              <ToneValue tone={tailscaleTone(tailscale)} text={t(tailscaleTextKey(tailscale))} />
              <Button variant="ghost" size="sm" onClick={onManageTailscale}>
                {t('panel.tailscale.manage')}
              </Button>
            </span>
          </InfoRow>
        ) : null}
        {p2p ? (
          <InfoRow
            label={t('panel.p2p.title')}
            tone={p2pTone(p2p)}
            labelExtra={(!p2p.available || p2p.error)
              ? <IssueMark issue={{ facts: connectionFeedbackFacts(status), title: t('panel.p2p.title'), detail: !p2p.available ? t('panel.p2p.unavailable') : apiMessageText(p2p.error) }} />
              : undefined}
          >
            <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
              <ToneValue tone={p2pTone(p2p)} text={t(p2pTextKey(p2p))} />
              <Button variant="ghost" size="sm" onClick={onManageP2P}>
                {t('panel.p2p.manage')}
              </Button>
            </span>
          </InfoRow>
        ) : null}
        {/* 2026-12-07：没填地址就整行不画。以前常驻一行「未配置」，既没有信息也不指向动作，
            这条线路的配置入口本来就在网络配置里。 */}
        {tcpTarget ? (
          <InfoRow label={t('panel.connection.tcp')} tone="ok" hint={t('panel.connection.tcpManualHint')}>
            <ToneValue tone="ok" text={t('panel.connection.tcpManual')} />
          </InfoRow>
        ) : null}
        <InfoRow
          label={t('panel.connection.sidecar')}
          labelExtra={restartError ? <IssueMark issue={{ facts: connectionFeedbackFacts(status), title: t('panel.connection.sidecar'), detail: restartError }} /> : undefined}
        >
          <ToneValue
            tone={restartError || status.sidecar.state !== 'healthy' ? 'error' : 'ok'}
            text={restartError ? t('panel.pairing.sidecarRestartFailed') : sidecarText(status.sidecar.state)}
            {...(!restartError && status.sidecar.restarts > 0 ? { detail: t('panel.connection.sidecarRestarts', { count: status.sidecar.restarts }) } : {})}
          />
        </InfoRow>
        <InfoRow
          label={t('panel.connection.mirror')}
          labelExtra={status.mirror.ok === false ? <IssueMark issue={{ facts: connectionFeedbackFacts(status), title: t('panel.connection.mirror'), detail: status.mirror.error ? apiMessageText(status.mirror.error) : '' }} /> : undefined}
        >
          <ToneValue
            tone={status.mirror.ok ? 'ok' : status.mirror.error ? 'error' : 'warn'}
            text={status.mirror.ok ? t('panel.connection.mirrorOk') : t('panel.connection.mirrorOff')}
            detail={timeText(status.mirror.pushedAt)}
          />
        </InfoRow>
      </InfoList>

      {status.lan.recovery?.state === 'awaiting-device' ? (
        <InfoList><InfoRow label={t('panel.connection.lan')}><ToneValue tone="warn" text={t('panel.connection.lanWaiting')} /></InfoRow></InfoList>
      ) : status.lan.recovery?.state === 'verified' ? (
        <InfoList><InfoRow label={t('panel.connection.lan')}><ToneValue tone="ok" text={t('panel.connection.lanVerified')} /></InfoRow></InfoList>
      ) : null}
      {status.lan.enabled && (status.lan.error || status.lan.discovery?.error) ? (
        <InfoList>
          <InfoRow
            label={t('panel.connection.lan')}
            labelExtra={<IssueMark issue={{ facts: connectionFeedbackFacts(status), title: t('panel.connection.lan'), detail: apiMessageText(status.lan.error || status.lan.discovery?.error) }} />}
          >
            <ToneValue tone="warn" text={t('panel.lan.error')} />
          </InfoRow>
        </InfoList>
      ) : null}
      <AdmissionNotice status={status} />
    </Card>
  )
}

/**
 * 隧道被拒的两种原因，各自给出**下一步动作**。
 * 注册密钥只存在于中转的部署参数里，中转不会通过任何接口公开它的值，
 * 所以这里说「向部署者索取，填进网络配置的自建中转那栏」——不假装有读出密钥的捷径。
 */
function AdmissionNotice({ status }: { status: StatusView }) {
  const hint = status.tunnel.admissionHint
  if (!hint) return null

  if (hint === 'register-secret') {
    return (
      <InfoList>
        <InfoRow label={t('panel.connection.relayNeedsSecret')}>
          <ToneValue tone="warn" text={t('panel.connection.relayNeedsSecret')} detail={t('panel.connection.relayNeedsSecretBody')} />
        </InfoRow>
      </InfoList>
    )
  }

  return (
    <InfoList>
      <InfoRow label={t('panel.connection.relayRejected')}>
        <ToneValue tone="warn" text={t('panel.connection.relayRejected')} detail={t('panel.connection.relayRejectedBody')} />
      </InfoRow>
    </InfoList>
  )
}
