/**
 * 驾驶舱「Horon 配置」页（`cockpit.page` key `horon-settings`，order 25，标签「Horon 配置」）。
 *
 * 搬自旧包 `packages/dsh-horon/client.js` 的 `ConfigPage`（组件导出名 `SettingsPage`，
 * 对应块 `client.SettingsPage.js`）。
 *
 * 行为逐条保留：首屏 `GET /config` 填草稿（`draft` / `initial` 两份），`GET /status` 每 3 秒
 * 轮询；保存 `POST /config { config: draft }` 后显示「已保存，插件正在重载。」；还原回
 * `initial`；「准备 / 重试运行时」`POST /prepare { config: draft }`；只显示 Horon 源码的
 * 非密钥环境变量（API key 由 DSH 原生 credentials 管，本页不碰）。配置编辑器缺失时
 * （`editable === false`）显示 `editBlocked` 提示。K13 基线按
 * `.dshhw-page:has(h3:text-is("Horon 配置"))` 找它。
 */
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { Button, SettingsGroup, StatusAlert, Text } from '@dsh-harness/ui-react'
import type { ConfigPayload, HoronKit, LocalState, OutboundState, StatusPayload } from './kit/types.ts'
import type { WorkspaceRuntime } from './kit/types.ts'
import { LocalStatus } from './kit/atoms.tsx'
import { SettingsDisclosure, SettingsInput } from './settings/fields.tsx'
import { ModelSettings } from './settings/models.tsx'

/** 本页面块自己的套件桥（字面量键，不 import 入口的值，避免拆出无 React 的公共块）。 */
function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

/** 驾驶舱「Horon 配置」页。 */
export function SettingsPage({ runtime }: { runtime?: WorkspaceRuntime } = {}): ReactElement {
  const { t, api } = kit()
  const [data, setData] = useState<ConfigPayload | undefined>(undefined)
  const [draft, setDraft] = useState<Record<string, string> | undefined>(undefined)
  const [initial, setInitial] = useState<Record<string, string> | undefined>(undefined)
  const [pageStatus, setStatus] = useState<StatusPayload | undefined>(undefined)
  const status = runtime ? runtime.status : pageStatus
  const [pending, setPending] = useState<'save' | 'prepare' | undefined>(undefined)
  const busy = pending !== undefined
  const [error, setError] = useState<string | undefined>(undefined)
  const [notice, setNotice] = useState<string | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    api<ConfigPayload>('/config')
      .then((payload) => {
        if (cancelled) return
        setData(payload)
        setDraft({ ...payload.config })
        setInitial({ ...payload.config })
      })
      .catch((caught: Error) => {
        if (!cancelled) setError(caught.message)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    if (runtime) return
    const tick = (): void => {
      api<StatusPayload>('/status')
        .then((payload) => {
          if (!cancelled) setStatus(payload)
        })
        .catch(() => {})
    }
    tick()
    const timer = setInterval(tick, 3000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [runtime !== undefined])

  const update = (patch: Record<string, string>): void =>
    setDraft((current) => ({ ...current, ...patch }))

  const save = async (): Promise<void> => {
    if (draft === undefined) return
    setPending('save')
    setError(undefined)
    setNotice(undefined)
    try {
      await api('/config', { method: 'POST', body: { config: draft } })
      setInitial({ ...draft })
      setNotice(t('saved'))
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setPending(undefined)
    }
  }

  const prepare = async (): Promise<void> => {
    setPending('prepare')
    setError(undefined)
    setNotice(undefined)
    try {
      const local = await api<LocalState>('/prepare', { method: 'POST', body: { config: draft } })
      if (runtime) runtime.update(local)
      else setStatus((current) => ({ ...(current ?? {}), local }))
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setPending(undefined)
    }
  }

  const resolved = data?.resolved ?? {}
  const defaultDataDir = resolved.dataDir ?? data?.defaultDataDir ?? ''
  const local = status?.local ?? data?.local
  return (
    <div className="dshhw-page dsh-ds" data-harness-page="memory:horon-settings">
      <header className="dshhw-settings-header">
        <div className="dshhw-settings-toolbar">
          <h3>{t('sectionTitle')}</h3>
          {draft === undefined ? null : (
            <div className="dshhw-actions">
              <Button disabled={busy || initial === undefined} onClick={() => setDraft({ ...initial })}>
                {t('reset')}
              </Button>
              <Button
                variant="primary"
                loading={pending === 'save'}
                disabled={busy || data?.editable === false}
                onClick={() => void save()}
              >
                {pending === 'save' ? t('saving') : t('save')}
              </Button>
            </div>
          )}
        </div>
        {data?.editable === false ? <StatusAlert tone="warn">{t('editBlocked')}</StatusAlert> : null}
        {notice === undefined ? null : <StatusAlert tone="ok">{notice}</StatusAlert>}
        {error === undefined ? null : <StatusAlert tone="danger">{t('error', { message: error })}</StatusAlert>}
      </header>
      {draft === undefined ? (
        error === undefined ? <Text as="div" variant="caption" muted>{t('loading')}</Text> : null
      ) : (
        <>
          <div className="dshhw-settings-runtime">
            <Text variant="caption" muted>{t('saveNote')}</Text>
            {(!runtime || !local?.ready) && <LocalStatus local={local} t={t} />}
            <Button
              loading={pending === 'prepare'}
              disabled={busy}
              onClick={() => void prepare()}
            >
              {t('localPrepare')}
            </Button>
          </div>
          <SettingsDisclosure title={t('paths')} initiallyOpen>
            <SettingsGroup description={t('pathsHint')}>
              <SettingsInput
                label={t('dataDir')}
                value={draft.dataDir}
                placeholder={defaultDataDir}
                hint={t('dataDirHint', { def: defaultDataDir })}
                onChange={(value) => update({ dataDir: value })}
              />
              <SettingsInput
                label={t('proxy')}
                value={draft.proxy}
                placeholder={data?.defaultProxy ?? ''}
                hint={t('proxyHint')}
                onChange={(value) => update({ proxy: value })}
              />
              <Text as="div" variant="caption" muted>
                {`${t('applied')}: ${resolved.dbFile ?? ''} · ${resolved.envFile ?? ''} · ${resolved.root ?? ''}`}
              </Text>
            </SettingsGroup>
          </SettingsDisclosure>
          <ModelSettings
            draft={draft}
            states={{
              embedding: status?.outbound?.embedding ?? status?.embedding ?? (data?.embedding as OutboundState | undefined),
              namer: status?.outbound?.namer,
              jev: status?.outbound?.jev,
            }}
            update={update}
            t={t}
          />
        </>
      )}
    </div>
  )
}
