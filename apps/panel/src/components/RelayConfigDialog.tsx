// 2026-12-12：中转配置加 QUIC 试点开关，沿用现有 Switch，变过才进 onSave 补丁。
// 2026-12-01：「添加地址」在局域网那栏按宿主同一判据先拦，只收裸 IPv4 且必须是检测到的候选。
// 2026-11-28：宿主状态里的错误文案不再原样显示，外文界面收成通用失败。
// 2026-11-28：按用户要求撤掉两张入口卡上的图标，只留标题、说明与进入提示。
// 2026-11-28：网络配置加「出站协议族」三档单选（auto / ipv4-first / ipv4-only），变了才进 patch。
// 2026-12-17：服务商线路与 FRP 移除后，网络配置只保留自定义网络字段。
// 各栏统一一颗「检测」按钮（回环命中本机才算通，http 与 主机:端口 两种目标都验 instanceId）。
// 2026-11-22：网络配置由弹窗改为独立一页（用户要求）；TCP 那格只收「主机:端口」，填了 scheme 提示去「直连地址」并拦下保存。
// 2026-11-23：IPv4 那栏补自动识别与候选下拉；
// 各栏的检测结论挪进标题行、不再另占一行；自建中转那颗仓库按钮靠右。
// 2026-11-23：网络配置改回铺在首页（用户要求），不再单开一页；去掉页面标题与「关闭返回」，只留保存。
// 2026-11-26：网络配置卡顶部加公告刘海，文案走字典、字重加粗；字段区加「自定义网络」标题；卡内页头标题撤掉。
// 用途：网络配置——自建中转、直连、IPv4/IPv6、TCP 与局域网地址都在这一页改。
import { Button } from '@appica/ui-react/button'
import { Card } from '@appica/ui-react/card'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@appica/ui-react/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@appica/ui-react/dropdown-menu'
import { Field, FieldLabel } from '@appica/ui-react/field'
import { Input } from '@appica/ui-react/input'
import { Radio } from '@appica/ui-react/radio'
import { RadioGroup } from '@appica/ui-react/radio-group'
import { Spinner } from '@appica/ui-react/spinner'
import { Switch } from '@appica/ui-react/switch'
import { useEffect, useRef, useState } from 'react'

import { probeDirect, publicIp, type AddressBook, type ConfigPatch, type StatusView } from '../lib/api.ts'
import { t } from '../lib/i18n/index.ts'
import { AddressPicker } from './AddressPicker.tsx'

type ComboOption = { value: string; label: string }
/** 一颗「检测」按钮（回环命中本机）的结果状态。 */
type ProbeState = { state: 'idle' | 'checking' | 'ok' | 'other' | 'fail' }

/**
 * 带候选下拉的地址输入框。
 *
 * 浏览器自带的 `datalist` 箭头要鼠标移上去才冒出来，看着像「这栏没有可选项」；这里改成
 * 输入框右侧常驻一颗箭头，点它列出候选、点一条就填进去 —— 同时还能照常手敲。候选为空时
 * 只显示一句说明，不致于开出一个空菜单。
 */
function AddressCombo({
  id,
  value,
  placeholder,
  ariaLabel,
  options,
  emptyText,
  onChange,
  readOnly = false,
}: {
  id: string
  value: string
  placeholder: string
  ariaLabel: string
  options: ComboOption[]
  emptyText: string
  onChange: (value: string) => void
  readOnly?: boolean
}) {
  return (
    <Input
      inputProps={{ id, className: 'font-mono', readOnly }}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      endSlot={
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={ariaLabel}
            className="-mr-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded text-foreground-muted hover:text-foreground-strong focus-visible:outline-none"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" style={{ width: 'auto', minWidth: '18rem', maxWidth: '32rem' }}>
            {options.length === 0 ? (
              <div className="px-3 py-2 text-xs text-foreground-muted">{emptyText}</div>
            ) : (
              options.map((item) => (
                <DropdownMenuItem key={item.value} onClick={() => onChange(item.value)}>
                  <span className="font-mono text-xs break-all">{item.label}</span>
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  )
}

type Props = {
  /** 首页显示网络配置时为真；离开首页（进语音页）置假，字段随之复位。 */
  open: boolean
  // QUIC 试点开关只在桌面 status 上回显；类型在这里就近补一格，不碰公共 StatusView（手机端不认它）。
  status: StatusView & { quicPilotEnabled?: boolean }
  /** 宿主枚举的地址库（`/api/relay/addresses`）：局域网选择与手填那两条都从它预填。 */
  addressBook: AddressBook | null
  addressError?: string
  onRetryAddresses?: (() => void) | undefined
  /** 宿主在二维码里给的那串地址：拿不到地址库（老宿主）时退回它，只显示不能选。 */
  lanUrls: string[]
  busy: string
  onSave: (patch: ConfigPatch) => void
  /** 「手机优先用这条」：点了就存、不关窗，所以和上面那个带保存按钮的 `onSave` 分开。 */
  onSavePreferred: (address: string) => void
}

/**
 * 网络配置（铺在首页，2026-11-23）：这台宿主能被手机摸到的几条地址都在这里改。
 *
 *   ① 中转地址（`relayUrl`）—— 自建中转，可编辑，右侧给中转仓库与「检测」；
 *   ② 局域网地址（`preferredLanAddress`）—— 网卡候选里「手机优先用哪条」，右上角一颗
 *      「选择地址」开选择弹窗（地址可能好几条，摊在本窗里会把版面撑变形）；
 *   ③ 直连地址（`manualLanUrl`）—— 自己把端口暴露到公网域名 / 公网 IP 时填的那一条；
 *   ④ IPv6 地址（`manualIpv6Url`）—— 手填 / 探测预填的公网 IPv6 入口；
 *   ⑤ TCP 直连地址（`manualTcpUrl`）—— 手机用裸 TCP 拨的 `主机:端口`（iOS 经本机回环、安卓直连）。
 *
 * 后四条都是「直连」的一套候选，彼此并存：拨不通的那条手机自己会换下一条，所以界面不强制
 * 只留一个。地址那一块原来分散在两个弹窗里（局域网直连 / 中转配置），用户要求并到一处，
 * 两个入口各改一半迟早对不上。
 *
 * **一屏两列**（2026-11-01 用户要求）：左列是「经公网的那几条」（设备名 / 中转 / 直连），
 * 右列是「局域网这一侧」（局域网地址 / IPv6 / 允许配对）。默认窗口高度下不出现滚动条 ——
 * 矮窗口留 `max-h` 只是兜底。网卡地址清单收进同级弹窗，主窗的尺寸不再随地址条数变。
 *
 * **局域网直连开关已撤**（2026-11-01 用户口径：它是基本能力，不该是个可关的选项）：
 * 宿主那份 `lanEnabled` 配置项原样留着，面板不再改它。
 * **「配对策略」改成「允许配对」开关**：开 = 凭配对码允许（`code`），关 = 一律拒绝（`deny`）。
 * 自建中转的注册密钥在地址框里那颗文字按钮上填写（只写不回显，留空 = 不改动）。
 *
 * 提交只带**真的变过的字段**：宿主每收一个字段都会走一次下发，把没动的值原样发回去等于
 * 每次都触发一轮隧道 / 监听的重建。
 */
export function RelayConfigDialog({
  open,
  status,
  addressBook,
  addressError = '',
  onRetryAddresses,
  lanUrls,
  busy,
  onSave,
  onSavePreferred,
}: Props) {
  /** IPv6 直连地址（`manualIpv6Url`）：手填的公网 IPv6 入口；没填过时先显示探测到的那条。 */
  const [manualIpv6Url, setManualIpv6Url] = useState('')
  /** 公网 IPv4 地址（`manualIpv4Url`）：只认 IPv4 字面量，与直连地址分栏。 */
  const [manualIpv4Url, setManualIpv4Url] = useState('')
  /** TCP 直连地址（`manualTcpUrl`）：用户手填的 `主机:端口`，手机用裸 TCP 拨它。 */
  const [manualTcpUrl, setManualTcpUrl] = useState('')
  /** 出站协议族策略（`ipVersionPolicy`）：auto / ipv4-first / ipv4-only，默认跟随系统。 */
  const [ipVersionPolicy, setIpVersionPolicy] = useState<'auto' | 'ipv4-first' | 'ipv4-only'>(status.ipVersionPolicy ?? 'auto')
  /** QUIC 试点开关：只认宿主回显的显式 true，缺省与坏值都是关。 */
  const [quicPilotEnabled, setQuicPilotEnabled] = useState(status.quicPilotEnabled === true)
  /** 出站协议族设置弹窗：正文只摆一个文字按钮点开，三档在弹窗里选，保存直接落盘。 */
  const [ipVersionDialogOpen, setIpVersionDialogOpen] = useState(false)
  /** 弹窗里的草稿值，开窗时灌入当前落盘值，保存才写回，取消不碰主窗。 */
  const [ipVersionDraft, setIpVersionDraft] = useState<'auto' | 'ipv4-first' | 'ipv4-only'>(status.ipVersionPolicy ?? 'auto')
  /** TCP 那栏的填写提示：这格只收「主机:端口」，填了带 scheme 的地址就提示去「直连地址」。 */
  const [tcpHint, setTcpHint] = useState('')
  /** TCP 直连 / 局域网 / IPv4 / IPv6 各自的回环检测结果（同一套判据）。 */
  const [tcpProbe, setTcpProbe] = useState<ProbeState>({ state: 'idle' })
  const [lanProbe, setLanProbe] = useState<ProbeState>({ state: 'idle' })
  const [ipv4Probe, setIpv4Probe] = useState<ProbeState>({ state: 'idle' })
  const [ipv6Probe, setIpv6Probe] = useState<ProbeState>({ state: 'idle' })
  /** 宿主识别到的公网 IPv4（`/api/relay/public-ip`），空串 = 没识别到。 */
  const [detectedIpv4, setDetectedIpv4] = useState('')
  /** 用户「添加地址」自己加进来的局域网候选（网卡没扫到时用）。 */
  const [extraLan, setExtraLan] = useState<string[]>([])
  /** 用户自己加进来的 IPv4 候选（运营商给的不是网卡上挂着的那条时用）。 */
  const [extraIpv4, setExtraIpv4] = useState<string[]>([])
  /** 添加地址弹窗：lan / ipv6 / ipv4 / null。 */
  const [addOpen, setAddOpen] = useState<'lan' | 'ipv6' | 'ipv4' | null>(null)
  const [addDraft, setAddDraft] = useState('')
  const [addError, setAddError] = useState('')
  /**
   * 局域网地址（`preferredLanAddress`）：**可手填**，不再只让用户从检测到的那几条里挑。
   * 机器有好几块网卡、想直接敲一条地址时用得上；填错了拦在保存那儿（见 `unknownLan`）。
   */
  const [preferredLan, setPreferredLan] = useState('')
  /** 这一次开窗里用户动过局域网地址那一栏没有：动过就不再拿地址库去盖。 */
  const [lanHint, setLanHint] = useState('')
  /** 「选择局域网地址」弹窗开着没有。 */
  const [lanPickerOpen, setLanPickerOpen] = useState(false)
  /** 子弹窗的落焦目标：清单让焦点落在容器上，别一开窗就圈住第一行。 */
  const lanPickerRef = useRef<HTMLDivElement | null>(null)
  /** 这一次开窗里用户动过手填那两栏没有：动过就不再拿地址库去盖。 */
  const editedIpv6Ref = useRef(false)
  const editedIpv4Ref = useRef(false)
  const editedTcpRef = useRef(false)
  const editedPreferredRef = useRef(false)

  /** 能用的局域网地址（与宿主 `advertisedCandidates` 同口径：有私网就只带私网）。 */
  const pickableAddresses = addressBook ? (addressBook.lan.length > 0 ? addressBook.lan : addressBook.public) : []
  /** 内置 Tailscale 节点的访问地址：有 MagicDNS 域名就显示域名（一串给人看的地址），否则退回 IP URL。 */
  const tailscale = status.tailscale ?? null
  const tailscaleAddress = tailscale && tailscale.running && tailscale.dnsName
    ? `http://${tailscale.dnsName}:${tailscale.port || 48945}`
    : (tailscale?.url || '')

  /**
   * 能进「手机优先用这条」的地址 = 宿主自己扫出来的那两份（局域网 + 公网）。
   *
   * 这一栏在宿主那边只做一件事：把候选往前排（`orderCandidates` 按地址匹配，匹配不上原样
   * 返回），**不新增地址**。`public` 末尾缀着用户手填的公网 IPv4（`interface: 'manual'`），
   * 宿主的分栏候选里没有它，所以这里一并剔掉 —— 不然「添加地址」放行了、保存才被 400 拒掉。
   */
  const preferredCandidates = (addressBook ? [...addressBook.lan, ...addressBook.public] : [])
    .filter((item) => item.interface !== 'manual')
    .map((item) => item.address)

  /** 局域网那栏只认裸 IPv4：`主机:端口` / `http://主机:端口` 都归成主机部分。 */
  function bareLanAddress(value: string): string {
    const host = value.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/:\d{1,5}$/, '')
    return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) ? host : ''
  }

  // 只在开窗那一刻灌一次当前值：status 每 3 秒换一个对象，
  // 把它当依赖会让正在敲的字被轮询覆盖掉。
  useEffect(() => {
    if (!open) return
    setIpVersionPolicy(status.ipVersionPolicy ?? 'auto')
    setIpVersionDraft(status.ipVersionPolicy ?? 'auto')
    setQuicPilotEnabled(status.quicPilotEnabled === true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 见上：只认 open
  }, [open])

  // 主窗关掉时把子弹窗一起收掉：下次开窗不能带着上一轮的清单挡在主窗前面。
  useEffect(() => {
    if (open) return
    setLanPickerOpen(false)
    setIpVersionDialogOpen(false)
  }, [open])

  // 地址库是开窗之后才取回来的（App 那边是异步的），所以手填的两条单独跟它走：
  // 没动过就一直按地址库回显（关窗后重开也回到落盘的那份），动过就一律以输入框为准，
  // 免得用户正在敲的字被后来补上的地址库冲掉。
  useEffect(() => {
    if (!open) {
      editedIpv6Ref.current = false
      editedIpv4Ref.current = false
      editedTcpRef.current = false
      editedPreferredRef.current = false
      setLanHint('')
      setTcpHint('')
      setTcpProbe({ state: 'idle' })
      setLanProbe({ state: 'idle' })
      setIpv4Probe({ state: 'idle' })
      setIpv6Probe({ state: 'idle' })
      setExtraLan([])
      setExtraIpv4([])
      setAddOpen(null)
      setAddDraft('')
      setAddError('')
      return
    }
    // 探测到的 IPv6 全球单播先填进框里，别让这栏空着像没识别到；有手填过的以手填为准。
    // 只是显示，`submit` 那边会把「还是这条探测地址」当成没改，不偷偷落成手填。
    if (!editedIpv6Ref.current) {
      setManualIpv6Url(addressBook?.manualIpv6 || addressBook?.ipv6?.[0]?.url || '')
    }
    if (!editedIpv4Ref.current) setManualIpv4Url(addressBook?.manualIpv4 ?? '')
    if (!editedTcpRef.current) setManualTcpUrl(addressBook?.manualTcp ?? '')
    if (!editedPreferredRef.current) {
      const candidates = addressBook ? (addressBook.lan.length > 0 ? addressBook.lan : addressBook.public) : []
      setPreferredLan((addressBook?.preferred || '').trim() || (candidates[0]?.address ?? ''))
    }
    // 只认 open 与地址库：`pickableAddresses` 每次渲染都是新数组，拿它当依赖会让这个 effect 每帧跑。
  }, [open, addressBook])

  // 公网 IPv4 自动识别：开页问一次宿主，识别不到就只留网卡候选 + 手填，不挡别的栏。
  // 宿主那边有缓存（成功 5 分钟、失败 1 分钟），所以反复开关这一页不会反复打外网。
  useEffect(() => {
    if (!open) return undefined
    let alive = true
    publicIp()
      .then((res) => { if (alive && typeof res.ip === 'string') setDetectedIpv4(res.ip) })
      .catch(() => { /* 识别不出来就当没有，界面照常可填 */ })
    return () => { alive = false }
  }, [open])

  const canSave = busy === ''

  /** 直连那两条按宿主口径去掉尾部斜杠：它拼出来的是一条候选 URL，多一个 `/` 就多一条重复项。 */
  const trimUrl = (value: string) => value.trim().replace(/\/+$/, '')

  /** 回环探测：把地址打到「本机插件」上，只有 service=dsh-mobile-plugin 且 instanceId 一致才算通。 */
  async function probeLoop(target: string, setter: (next: ProbeState) => void) {
    const url = trimUrl(target)
    if (!url) { setter({ state: 'fail' }); return }
    setter({ state: 'checking' })
    try {
      const hit = await probeDirect(url)
      if (hit && typeof hit.ms === 'number' && hit.service === 'dsh-mobile-plugin') {
        setter({ state: hit.instanceId && hit.instanceId === status.instanceId ? 'ok' : 'other' })
      } else {
        setter({ state: 'fail' })
      }
    } catch {
      setter({ state: 'fail' })
    }
  }

  /** 局域网那栏存的是裸地址（如 192.168.1.20），探测前补成可拨的 URL。 */
  function lanProbeTarget(value: string): string {
    const v = value.trim()
    if (!v) return ''
    if (/^https?:\/\//i.test(v)) return v
    const entry = pickableAddresses.find((item) => item.address === v)
    if (entry?.url) return entry.url
    if (/^\[?[0-9a-fA-F:.]+\]?:\d+$/.test(v)) return `http://${v}`
    return `http://${v}:${status.lan.port}`
  }

  /**
   * 一颗「检测」的结论（回环命中本机 / 连得上不是本机 / 连不上）。
   *
   * 渲染成行内的一段小字，放在标题那一行里：它另起一行会把整页撑出几道空档，而结论本身
   * 只有几个字（2026-11-23 用户要求）。
   */
  function probeNote(probe: ProbeState) {
    if (probe.state === 'idle') return null
    const text = probe.state === 'checking'
      ? t('panel.relay.detecting')
      : probe.state === 'ok'
        ? t('panel.address.detectLoopOk')
        : probe.state === 'other'
          ? t('panel.address.detectLoopOther')
          : t('panel.address.detectLoopFail')
    const tone = probe.state === 'ok' ? 'text-success' : probe.state === 'checking' ? 'text-foreground-muted' : 'text-warning'
    return <span className={`text-xs ${tone}`}>{text}</span>
  }

  /** 「添加地址」：校验形状后并入候选（IPv6 / IPv4 直接写进各自那一格）。 */
  function submitAdd() {
    const value = addDraft.trim().replace(/\/+$/, '')
    // 公网 IPv4 只收字面量（可带 scheme、端口与反代路径）：域名归「直连」那格，别在这里混。
    const ipv4Shape = /^(?:https?:\/\/)?(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?:\/[^\s]*)?$/i.test(value)
    if (addOpen === 'ipv4') {
      if (!ipv4Shape) { setAddError(t('panel.address.addInvalid')); return }
      editedIpv4Ref.current = true
      setManualIpv4Url(value)
      setExtraIpv4((prev) => (prev.includes(value) ? prev : [...prev, value]))
      setAddOpen(null)
      setAddDraft('')
      setAddError('')
      return
    }
    if (addOpen === 'lan') {
      // 与宿主 `addressSlotProblem` 同一判据：网卡上根本没有的地址（Tailscale / 运营商大内网
      // 那种 100.64/10、或者随手敲的一条）存进去也不生效，宿主会整次拒掉保存。候选为空
      // （端口没监听 / 局域网关）时宿主不拦，这里也不拦。
      const address = bareLanAddress(value)
      if (!address || (preferredCandidates.length > 0 && !preferredCandidates.includes(address))) {
        setAddError(t('panel.address.lanUnknown'))
        return
      }
      setExtraLan((prev) => (prev.includes(address) ? prev : [...prev, address]))
      editedPreferredRef.current = true
      setPreferredLan(address)
      setAddOpen(null)
      setAddDraft('')
      setAddError('')
      return
    }
    if (!/^(?:https?:\/\/[^\s]+|[^\s/:?#]+:\d+)$/i.test(value)) { setAddError(t('panel.address.addInvalid')); return }
    if (addOpen === 'ipv6') {
      editedIpv6Ref.current = true
      setManualIpv6Url(value)
    }
    setAddOpen(null)
    setAddDraft('')
    setAddError('')
  }

  function submit() {
    if (!canSave) return
    // TCP 那格只收「主机:端口」的明文目标：填了带 scheme 的地址（尤其 https://）就别偷偷当明文存，
    // 当场提示去「直连地址」那栏，并拦下这次保存。
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(manualTcpUrl.trim())) {
      setTcpHint(t('panel.address.tcpSchemeHint'))
      return
    }
    const patch: ConfigPatch & { quicPilotEnabled?: boolean } = {}
    // 出站协议族：跟落盘的现值比，真的变了才带，别每次都触发一轮隧道重建。
    if (ipVersionPolicy !== (status.ipVersionPolicy ?? 'auto')) patch.ipVersionPolicy = ipVersionPolicy
    // QUIC 试点：只在开关真的翻过时带字段，没动就别每次保存都触发一轮下发。
    if (quicPilotEnabled !== (status.quicPilotEnabled === true)) patch.quicPilotEnabled = quicPilotEnabled
    const ipv6 = trimUrl(manualIpv6Url)
    // 基线是「真落盘过的手填」或「探测到的那条」：用户没动过、框里还是探测地址时不算改，
    // 免得保存一次就把当前探测结果钉成手填（IPv6 前缀会变，钉死了反而多一条陈旧候选）。
    const ipv6Baseline = trimUrl(addressBook?.manualIpv6 || addressBook?.ipv6?.[0]?.url || '')
    if (ipv6 !== ipv6Baseline) patch.manualIpv6Url = ipv6
    // 公网 IPv4：同样只在真的变了才带上（空串 = 清掉这条）。
    const ipv4 = trimUrl(manualIpv4Url)
    if (ipv4 !== trimUrl(addressBook?.manualIpv4 ?? '')) patch.manualIpv4Url = ipv4
    // TCP 直连目标是 `主机:端口`（可带 http:// 前缀），空串合法（= 清掉这一条）。格式由宿主的
    // `tcpDirectTarget` 判，这里只去尾部斜杠，免得同一条存成两种写法。
    const tcp = trimUrl(manualTcpUrl)
    if (tcp !== trimUrl(addressBook?.manualTcp ?? '')) patch.manualTcpUrl = tcp
    // 局域网地址：空串是合法值（= 不指定优先哪条）。填了一个本机根本没有的地址就当场拦下 ——
    // 宿主只按「候选里有没有这条」排序，敲错等于白填，界面不能装作存上了。
    const wantedLan = preferredLan.trim()
    if (editedPreferredRef.current && wantedLan !== (addressBook?.preferred ?? '').trim()) {
      if (wantedLan && !pickableAddresses.some((item) => item.address === wantedLan) && !extraLan.includes(wantedLan)) {
        setLanHint(t('panel.address.lanUnknown'))
        return
      }
      patch.preferredLanAddress = wantedLan
    }
    onSave(patch)
  }

  /**
   * IPv4 那栏的候选：网卡上的公网 IPv4、宿主识别到的出口地址、用户自己加的。
   *
   * 出口地址按当前局域网端口拼成 URL —— 家庭宽带多半要自己把端口映射出去，所以这里给的
   * 是一条候选而不是「已经可用」的承诺，点「检测」才知道通不通。
   */
  const ipv4Options: ComboOption[] = (() => {
    const list: ComboOption[] = []
    for (const item of addressBook?.public ?? []) {
      if (!list.some((option) => option.value === item.url)) list.push({ value: item.url, label: item.interface ? `${item.url} · ${item.interface}` : item.url })
    }
    if (detectedIpv4) {
      const url = `http://${detectedIpv4}:${status.lan.port}`
      const label = `${url} · ${t('panel.address.ipv4Auto')}`
      const hit = list.findIndex((option) => option.value === url)
      if (hit >= 0) list[hit] = { value: url, label }
      else list.unshift({ value: url, label })
    }
    for (const url of extraIpv4) {
      if (!list.some((option) => option.value === url)) list.push({ value: url, label: url })
    }
    return list
  })()

  if (!open) return null

  return (
    <>
      {/* 网络配置铺在首页（2026-11-23 用户要求）：同一套字段与控制台组件，不再单开一页、
          也没有「关闭返回」。字段的初始化仍挂 `open`（首页为真、离开首页为假），离开再回来自动复位。 */}
      {/* 公告刘海贴在卡片上沿：卡片内层 overflow-hidden，所以交给外面这层 relative 定位。 */}
      <div className="relative">
        <div className="absolute start-1/2 top-0 z-10 min-w-[30rem] max-w-[80%] -translate-x-1/2 rounded-b-2xl border-x border-b border-border-muted bg-background px-8 py-1 text-center text-sm font-semibold text-foreground-muted">
          {t('panel.notice.text')}
        </div>
        <Card frame="solid">
            <div className="flex flex-col gap-5 px-4 pb-4 pt-8">
              {/* 自定义网络：用户自己填地址的那一组。 */}
              <span className="text-sm font-medium text-foreground-strong">{t('panel.network.customTitle')}</span>
              <div className="grid grid-cols-1 items-start gap-x-8 gap-y-4 lg:grid-cols-2">
                  {/* 局域网地址：下拉直接选（不手填），网卡取不到时可「添加地址」；可点「检测」回环验证。 */}
                  <Field>
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <FieldLabel htmlFor="relay-preferred-lan">{t('panel.address.lan')}</FieldLabel>
                        {probeNote(lanProbe)}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => { setAddDraft(''); setAddError(''); setAddOpen('lan') }}>
                          {t('panel.address.add')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!canSave || lanProbe.state === 'checking'}
                          onClick={() => probeLoop(lanProbeTarget(preferredLan), setLanProbe)}
                        >
                          {t(lanProbe.state === 'checking' ? 'panel.relay.detecting' : 'panel.relay.detect')}
                        </Button>
                      </div>
                    </div>
                    <AddressCombo
                      id="relay-preferred-lan"
                      value={preferredLan}
                      placeholder={t('panel.address.lanPlaceholder')}
                      ariaLabel={t('panel.address.lan')}
                      readOnly
                      options={[
                        ...pickableAddresses.map((item) => ({ value: item.address, label: item.url })),
                        ...extraLan.map((address) => ({ value: address, label: address })),
                      ]}
                      emptyText={t('panel.address.empty')}
                      onChange={(value) => {
                        editedPreferredRef.current = true
                        setLanHint('')
                        setPreferredLan(value)
                      }}
                    />
                    {lanHint ? <p className="text-xs text-error">{lanHint}</p> : null}
                    {addressError ? (
                      <p className="text-xs text-error">
                        {t('panel.address.loadFailed')}
                        <Button variant="ghost" size="sm" onClick={onRetryAddresses}>{t('panel.address.retry')}</Button>
                      </p>
                    ) : null}
                  </Field>

                  <Field>
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <FieldLabel htmlFor="relay-manual-ipv4">{t('panel.address.ipv4Url')}</FieldLabel>
                        {probeNote(ipv4Probe)}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => { setAddDraft(''); setAddError(''); setAddOpen('ipv4') }}>
                          {t('panel.address.add')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!canSave || ipv4Probe.state === 'checking'}
                          onClick={() => probeLoop(manualIpv4Url, setIpv4Probe)}
                        >
                          {t(ipv4Probe.state === 'checking' ? 'panel.relay.detecting' : 'panel.relay.detect')}
                        </Button>
                      </div>
                    </div>
                    {/* 与局域网、IPv6 同一套：候选点箭头挑，手写的走「添加地址」。 */}
                    <AddressCombo
                      id="relay-manual-ipv4"
                      value={manualIpv4Url}
                      placeholder={t('panel.address.ipv4Placeholder')}
                      ariaLabel={t('panel.address.ipv4Url')}
                      readOnly
                      options={ipv4Options}
                      emptyText={t('panel.address.empty')}
                      onChange={(value) => {
                        editedIpv4Ref.current = true
                        setManualIpv4Url(value)
                        setIpv4Probe({ state: 'idle' })
                      }}
                    />
                    {/^http:\/\//i.test(trimUrl(manualIpv4Url)) ? (
                      <p className="text-xs text-warning">{t('panel.address.plainHttpWarn')}</p>
                    ) : null}
                  </Field>

                  <Field>
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <FieldLabel htmlFor="relay-manual-ipv6">{t('panel.address.ipv6Url')}</FieldLabel>
                        {probeNote(ipv6Probe)}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => { setAddDraft(''); setAddError(''); setAddOpen('ipv6') }}>
                          {t('panel.address.add')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!canSave || ipv6Probe.state === 'checking'}
                          onClick={() => probeLoop(manualIpv6Url, setIpv6Probe)}
                        >
                          {t(ipv6Probe.state === 'checking' ? 'panel.relay.detecting' : 'panel.relay.detect')}
                        </Button>
                      </div>
                    </div>
                    {/* 探测到的 IPv6 挂成候选：点箭头挑一条，不能手敲；没有时用「添加地址」。 */}
                    <AddressCombo
                      id="relay-manual-ipv6"
                      value={manualIpv6Url}
                      placeholder={t('panel.address.ipv6Placeholder')}
                      ariaLabel={t('panel.address.ipv6Url')}
                      readOnly
                      options={(addressBook?.ipv6 ?? []).map((item) => ({
                        value: item.url,
                        label: item.interface ? `${item.url} · ${item.interface}` : item.url,
                      }))}
                      emptyText={t('panel.address.empty')}
                      onChange={(value) => {
                        editedIpv6Ref.current = true
                        setManualIpv6Url(value)
                        setIpv6Probe({ state: 'idle' })
                      }}
                    />
                  </Field>

                  <Field>
                    {/* TCP 直连：手机用裸 TCP 拨的目标（iOS 经本机回环绕 ATS、安卓直连）。
                        与上面的直连地址是两条独立入口，互不覆盖。 */}
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <FieldLabel htmlFor="relay-manual-tcp">{t('panel.address.tcp')}</FieldLabel>
                        {probeNote(tcpProbe)}
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!canSave || tcpProbe.state === 'checking'}
                        onClick={() => probeLoop(manualTcpUrl, setTcpProbe)}
                      >
                        {t(tcpProbe.state === 'checking' ? 'panel.relay.detecting' : 'panel.relay.detect')}
                      </Button>
                    </div>
                    <Input
                      inputProps={{ id: 'relay-manual-tcp', className: 'font-mono' }}
                      value={manualTcpUrl}
                      placeholder={t('panel.address.tcpPlaceholder')}
                      onChange={(event) => {
                        editedTcpRef.current = true
                        setManualTcpUrl(event.target.value)
                        setTcpProbe({ state: 'idle' })
                        // 填了带 scheme 的地址（尤其 https://）就当场提示：这格是明文通道，
                        // 要走 TLS 得填到上面的「直连」。保存时还会再拦一次。
                        setTcpHint(/^[a-z][a-z0-9+.-]*:\/\//i.test(event.target.value.trim())
                          ? t('panel.address.tcpSchemeHint')
                          : '')
                      }}
                    />
                    {tcpHint ? <p className="text-xs text-error">{tcpHint}</p> : null}
                  </Field>

                  {/* 直连输入框改成只读展示内置 Tailscale 节点的访问地址（MagicDNS 域名优先）。 */}
                  <Field>
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <FieldLabel htmlFor="relay-tailscale-address">{t('panel.tailscale.title')}</FieldLabel>
                      </div>
                    </div>
                    <div
                      id="relay-tailscale-address"
                      className="select-all break-all font-mono text-sm text-foreground-strong"
                    >
                      {tailscaleAddress || (
                        <span className="text-foreground-muted">
                          {t(tailscale?.bound ? 'panel.tailscale.disabled' : 'panel.tailscale.unbound')}
                        </span>
                      )}
                    </div>
                  </Field>

              </div>
            </div>

        <div className="flex items-center justify-end gap-2 border-t border-border-muted p-3">
            {/* QUIC 试点开关：默认关，跟着这份配置一起保存；样式沿用其它面板的 Switch。 */}
            <label className="flex items-center gap-2 text-sm text-foreground-muted">
              <span>{t('panel.network.quicPilot')}</span>
              <Switch
                size="md"
                checked={quicPilotEnabled}
                disabled={busy !== ''}
                onCheckedChange={setQuicPilotEnabled}
                aria-label={t('panel.network.quicPilot')}
              />
            </label>
            {/* 出站协议族：文字按钮带出设置弹窗，紧挨「保存配置」靠右，不占正文行。 */}
            <button
              type="button"
              className="text-sm text-foreground-muted hover:text-foreground"
              onClick={() => { setIpVersionDraft(ipVersionPolicy); setIpVersionDialogOpen(true) }}
            >
              {t('panel.network.ipVersionTitle')}
            </button>
            {/* 保存期间给一条进度，并可随时取消。 */}
            {busy === 'config' ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-foreground-muted">
                <Spinner />
                {t('panel.shell.busy')}
              </span>
            ) : null}
            <Button variant="primary" disabled={!canSave} onClick={submit}>
              {t('panel.relay.saveConfig')}
            </Button>
          </div>
        </Card>
      </div>

      {/* 局域网地址：清单放在弹窗里，几条都不影响主窗。选中即存（与配对卡同一份口径）。 */}
      <Dialog open={lanPickerOpen} onOpenChange={setLanPickerOpen}>
        <DialogContent className="w-[min(560px,92vw)]" initialFocus={lanPickerRef}>
          <DialogHeader>
            <DialogTitle>{t('panel.address.lan')}</DialogTitle>
          </DialogHeader>
          <div ref={lanPickerRef} tabIndex={-1} className="outline-none">
            <DialogBody className="max-h-[60vh] overflow-y-auto px-1 py-2">
              <AddressPicker
                align="start"
                book={addressBook}
                error={addressError}
                onRetry={onRetryAddresses}
                port={status.lan.port}
                value={addressBook?.preferred ?? ''}
                busy={busy !== ''}
                fallbackUrls={lanUrls}
                onChange={(address) => {
                  onSavePreferred(address)
                  setLanPickerOpen(false)
                }}
              />
            </DialogBody>
          </div>
          <DialogFooter className="flex justify-end">
            <Button variant="outline" onClick={() => setLanPickerOpen(false)}>
              {t('panel.common.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 添加地址：网卡扫不到局域网 / IPv6 地址时，手动补一条（保存前校验形状）。 */}
      <Dialog open={addOpen !== null} onOpenChange={(next) => { if (!next) { setAddOpen(null); setAddDraft(''); setAddError('') } }}>
        <DialogContent className="w-[min(520px,92vw)]">
          <DialogHeader>
            <DialogTitle>{addOpen === 'ipv6' ? t('panel.address.ipv6Url') : addOpen === 'ipv4' ? t('panel.address.ipv4Url') : t('panel.address.lan')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Input
              inputProps={{ className: 'font-mono' }}
              value={addDraft}
              placeholder={addOpen === 'ipv6'
                ? t('panel.address.ipv6Placeholder')
                : addOpen === 'ipv4'
                  ? t('panel.address.ipv4Placeholder')
                  : t('panel.address.lanPlaceholder')}
              onChange={(event) => { setAddDraft(event.target.value); setAddError('') }}
            />
            {addError ? <p className="mt-1 text-xs text-error">{addError}</p> : null}
          </DialogBody>
          <DialogFooter className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => { setAddOpen(null); setAddDraft(''); setAddError('') }}>
              {t('panel.common.cancel')}
            </Button>
            <Button variant="primary" onClick={submitAdd}>{t('panel.common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 出站协议族：三档在弹窗里选，保存直接落盘（走 onSave 的配置补丁，与其余字段同一条路径）。 */}
      <Dialog open={ipVersionDialogOpen} onOpenChange={setIpVersionDialogOpen}>
        <DialogContent className="w-[min(440px,92vw)]">
          <DialogHeader>
            <DialogTitle>{t('panel.network.ipVersionTitle')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <RadioGroup
              className="flex flex-col gap-3"
              value={ipVersionDraft}
              onValueChange={(next) => {
                if (next === 'auto' || next === 'ipv4-first' || next === 'ipv4-only') setIpVersionDraft(next)
              }}
            >
              <label className="flex cursor-pointer items-center gap-2">
                <Radio value="auto" />
                <span className="text-sm text-foreground">{t('panel.network.ipVersionAuto')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <Radio value="ipv4-first" />
                <span className="text-sm text-foreground">{t('panel.network.ipVersionV4First')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <Radio value="ipv4-only" />
                <span className="text-sm text-foreground">{t('panel.network.ipVersionV4Only')}</span>
              </label>
            </RadioGroup>
          </DialogBody>
          <DialogFooter className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setIpVersionDialogOpen(false)}>
              {t('panel.common.cancel')}
            </Button>
            <Button variant="primary" disabled={!canSave} onClick={() => {
              if (ipVersionDraft !== ipVersionPolicy) {
                setIpVersionPolicy(ipVersionDraft)
                onSave({ ipVersionPolicy: ipVersionDraft })
              }
              setIpVersionDialogOpen(false)
            }}>
            {t('panel.common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </>
  )
}
