/**
 * 内嵌 Tailscale 节点（Tailscale 线路）的管理弹窗。
 *
 * 入口是「连接状态」卡里 Tailscale 那一行右侧的「管理」。这扇窗只做三件事：
 *   1. 把节点此刻的状态摆出来（state / hostname / ip4 / dnsName / url，以及错误）；
 *   2. 首次入网时接收一次 auth key；key 只留在组件 state 里，提交成功后立刻清掉，关窗也清；
 *   3. 已入网后断开 / 重新连接（不用再填 key），需要换绑时也可以再提交一把新 key。
 *
 * 它自己按 2 秒一轮刷新（与 TailcatDialog 同节奏）：开窗期间节点可能自己上线或报错。
 * 动作成功后立刻用回包里的状态覆盖，不等下一轮。
 */
import { Button } from '@appica/ui-react/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@appica/ui-react/dialog'
import { Input } from '@appica/ui-react/input'
import { Spinner } from '@appica/ui-react/spinner'
import { useCallback, useEffect, useState } from 'react'

import {
  errorText,
  replyErrorText,
  tailscaleConnect,
  tailscaleDisconnect,
  tailscaleMessageText,
  tailscaleStatus,
  type TailscaleReply,
  type TailscaleStatus,
  type TailscaleView,
} from '../lib/api.ts'
import { pageVisible } from '../lib/embed-visibility.ts'
import { t } from '../lib/i18n/index.ts'
import { useNotify } from '../lib/notify.ts'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 动作之后通知外层刷新一次 `/api/relay/status`（右上角那颗连接卡也跟着变）。 */
  onChanged?: () => void
}

/** 宿主状态里的 state 字段 → 一行字的键。 */
function stateTextKey(state: TailscaleStatus['state']): string {
  if (state === 'starting') return 'panel.tailscale.starting'
  if (state === 'running') return 'panel.tailscale.running'
  if (state === 'error') return 'panel.tailscale.error'
  return 'panel.tailscale.stopped'
}

export function TailscaleDialog({ open, onOpenChange, onChanged }: Props) {
  const notify = useNotify()
  const [view, setView] = useState<TailscaleView | null>(null)
  const [loadError, setLoadError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  // auth key 只活在这两个 state 里：不落盘、不回显，提交成功或关窗即清空。
  const [authKey, setAuthKey] = useState('')
  const [rekey, setRekey] = useState('')

  const load = useCallback(async () => {
    try {
      setView(await tailscaleStatus())
      setLoadError('')
    } catch (err) {
      setLoadError(errorText(err))
    }
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const tick = () => {
      if (!pageVisible()) return
      void load()
    }
    tick()
    const timer = window.setInterval(tick, 2000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [open, load])

  // 关窗时清掉两把 key（以及上一次动作留下的提示），下一次开窗重新开始。
  useEffect(() => {
    if (open) return
    setAuthKey('')
    setRekey('')
    setNote('')
    setLoadError('')
  }, [open])

  const run = useCallback(
    async (
      label: string,
      action: () => Promise<TailscaleReply>,
      doneKey: string,
      clearSecrets: () => void,
    ) => {
      setBusy(label)
      setNote('')
      try {
        const reply = await action()
        setView({ ok: reply.ok !== false, status: reply.status ?? null })
        if (reply.ok === false) {
          const message = replyErrorText(reply, t('panel.tailscale.connectFailed'))
          setNote(message)
          notify('error', message)
        } else {
          clearSecrets()
          setNote(t(doneKey))
          notify('soft', t(doneKey))
          onChanged?.()
        }
      } catch (err) {
        const message = errorText(err)
        setNote(message)
        notify('error', message)
      } finally {
        setBusy('')
      }
    },
    [notify, onChanged],
  )

  const submitKey = () => {
    const key = authKey.trim()
    if (!key) return
    void run('connect', () => tailscaleConnect(key), 'panel.tailscale.connectToast', () => setAuthKey(''))
  }

  const submitRekey = () => {
    const key = rekey.trim()
    if (!key) return
    void run('rekey', () => tailscaleConnect(key), 'panel.tailscale.rekeyToast', () => setRekey(''))
  }

  const connect = () =>
    void run('connect', () => tailscaleConnect(), 'panel.tailscale.connectToast', () => {
      setAuthKey('')
      setRekey('')
    })

  const disconnect = () =>
    void run('disconnect', () => tailscaleDisconnect(), 'panel.tailscale.disconnectToast', () => {
      setAuthKey('')
      setRekey('')
    })

  const status = view?.status ?? null
  const errorDetail = status ? tailscaleMessageText(status.error) : ''

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('panel.tailscale.title')}</DialogTitle>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-3">
          <p className="text-xs leading-5 text-foreground-muted">{t('panel.tailscale.hint')}</p>

          {loadError ? <p className="text-xs text-error">{loadError}</p> : null}

          {view === null ? (
            <div className="flex items-center gap-2 py-2 text-sm text-foreground-muted">
              <Spinner />
              {t('panel.tailscale.waitingKey')}
            </div>
          ) : status === null || !status.available ? (
            <p className="text-sm text-foreground-muted">{t('panel.tailscale.unavailable')}</p>
          ) : (
            <>
              <p className="text-xs leading-5 text-foreground-muted">{t('panel.tailscale.help')}</p>

              <div className="flex flex-col">
                <div className="flex items-baseline justify-between gap-4 border-b border-border-muted py-2">
                  <span className="shrink-0 text-sm text-foreground-muted">{t('panel.tailscale.stateLabel')}</span>
                  <span className="min-w-0 text-right text-sm break-all">{t(stateTextKey(status.state))}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-b border-border-muted py-2">
                  <span className="shrink-0 text-sm text-foreground-muted">{t('panel.tailscale.hostnameLabel')}</span>
                  <span className="min-w-0 text-right font-mono text-xs break-all text-foreground-strong">
                    {status.hostname || t('panel.tailscale.none')}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-b border-border-muted py-2">
                  <span className="shrink-0 text-sm text-foreground-muted">{t('panel.tailscale.ip4Label')}</span>
                  <span className="min-w-0 text-right font-mono text-xs break-all text-foreground-strong">
                    {status.ip4 || t('panel.tailscale.none')}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-b border-border-muted py-2">
                  <span className="shrink-0 text-sm text-foreground-muted">{t('panel.tailscale.dnsNameLabel')}</span>
                  <span className="min-w-0 text-right font-mono text-xs break-all text-foreground-strong">
                    {status.dnsName || t('panel.tailscale.none')}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-b border-border-muted py-2">
                  <span className="shrink-0 text-sm text-foreground-muted">{t('panel.tailscale.urlLabel')}</span>
                  <span className="min-w-0 text-right font-mono text-xs break-all text-foreground-strong">
                    {status.url || t('panel.tailscale.none')}
                  </span>
                </div>
                {status.error || status.state === 'error' ? (
                  <div className="flex items-baseline justify-between gap-4 border-b border-border-muted py-2">
                    <span className="shrink-0 text-sm text-foreground-muted">{t('panel.tailscale.errorLabel')}</span>
                    <span className="min-w-0 text-right text-xs break-all text-error">
                      {errorDetail || t('panel.tailscale.error')}
                    </span>
                  </div>
                ) : null}
              </div>

              {!status.bound ? (
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs text-foreground-muted" htmlFor="tailscale-auth-key">
                    {t('panel.tailscale.authKeyLabel')}
                  </label>
                  <Input
                    id="tailscale-auth-key"
                    type="password"
                    value={authKey}
                    placeholder={t('panel.tailscale.authKeyPlaceholder')}
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={busy !== ''}
                    onChange={(event) => setAuthKey(event.target.value)}
                  />
                  <div className="flex justify-end gap-2">
                    {status.enabled || status.running ? (
                      <Button variant="outline" disabled={busy !== ''} onClick={disconnect}>
                        {t('panel.tailscale.disconnect')}
                      </Button>
                    ) : null}
                    <Button
                      disabled={busy !== '' || authKey.trim() === ''}
                      onClick={submitKey}
                    >
                      {t('panel.tailscale.connect')}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex justify-end gap-2">
                    {status.enabled || status.running ? (
                      <Button variant="outline" disabled={busy !== ''} onClick={disconnect}>
                        {t('panel.tailscale.disconnect')}
                      </Button>
                    ) : (
                      <Button disabled={busy !== ''} onClick={connect}>
                        {t('panel.tailscale.connect')}
                      </Button>
                    )}
                  </div>
                  <div className="flex flex-col gap-1.5 border-t border-border-muted pt-3">
                    <label className="text-xs text-foreground-muted" htmlFor="tailscale-rekey">
                      {t('panel.tailscale.rekeyLabel')}
                    </label>
                    <Input
                      id="tailscale-rekey"
                      type="password"
                      value={rekey}
                      placeholder={t('panel.tailscale.rekeyPlaceholder')}
                      autoComplete="off"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      disabled={busy !== ''}
                      onChange={(event) => setRekey(event.target.value)}
                    />
                    <Button
                      variant="outline"
                      disabled={busy !== '' || rekey.trim() === ''}
                      onClick={submitRekey}
                    >
                      {t('panel.tailscale.rekeyButton')}
                    </Button>
                  </div>
                </>
              )}

              {note ? <p className="text-xs text-foreground-muted">{note}</p> : null}
            </>
          )}
        </DialogBody>

        <DialogFooter className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy !== ''} onClick={() => onOpenChange(false)}>
            {t('panel.common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
