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
import { createElement as h, useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { ConfigPayload, HoronKit, LocalState, OutboundState, StatusPayload } from './kit/types.ts'

/** 本页面块自己的套件桥（字面量键，不 import 入口的值，避免拆出无 React 的公共块）。 */
function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

/** 驾驶舱「Horon 配置」页。 */
export function SettingsPage(): ReactElement {
  const { t, api, LocalStatus, TextField, SelectField } = kit()
  const [data, setData] = useState<ConfigPayload | undefined>(undefined)
  const [draft, setDraft] = useState<Record<string, string> | undefined>(undefined)
  const [initial, setInitial] = useState<Record<string, string> | undefined>(undefined)
  const [status, setStatus] = useState<StatusPayload | undefined>(undefined)
  const [busy, setBusy] = useState(false)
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
  }, [])

  const update = (patch: Record<string, string>): void =>
    setDraft((current) => ({ ...current, ...patch }))

  const save = async (): Promise<void> => {
    if (draft === undefined) return
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await api('/config', { method: 'POST', body: { config: draft } })
      setInitial({ ...draft })
      setNotice(t('saved'))
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const prepare = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const local = await api<LocalState>('/prepare', { method: 'POST', body: { config: draft } })
      setStatus((current) => ({ ...(current ?? {}), local }))
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (draft === undefined) {
    return h(
      'div',
      { className: 'dshhw-page dsh-ds', 'data-harness-page': 'memory:horon-settings' },
      h('h3', null, t('sectionTitle')),
      h('div', { className: 'dshhw-note' }, error ?? t('loading')),
    )
  }

  const resolved = data?.resolved ?? {}
  const local = status?.local ?? data?.local
  // 三个模型服务的外发状态：`/status` 每 3 秒刷新；`/config` 首屏也带一份，status 还没到的时候先显示它。
  const embeddingNow = status?.outbound?.embedding ?? status?.embedding ?? (data?.embedding as OutboundState | undefined)
  const namerNow = status?.outbound?.namer
  const jevNow = status?.outbound?.jev
  const stateLine = (
    now: OutboundState | undefined,
    remoteKey: string,
    noKeyKey: string,
    offKey: string,
    baseUrl: string,
  ): string =>
    now?.mode === 'remote'
      ? now.configured === true
        ? t(remoteKey, { baseUrl })
        : t(noKeyKey)
      : t(offKey)
  const embeddingLine = stateLine(
    embeddingNow,
    'embeddingStateRemote',
    'embeddingNoKey',
    'embeddingStateOff',
    draft.HORON_EMBEDDING_BASE_URL || 'https://openrouter.ai/api/v1',
  )
  const namerLine = stateLine(
    namerNow,
    'namerStateRemote',
    'namerNoKey',
    'namerStateOff',
    draft.HORON_NAMER_BASE_URL || 'https://openrouter.ai/api/v1',
  )
  const jevLine = stateLine(
    jevNow,
    'jevStateRemote',
    'jevNoKey',
    'jevStateOff',
    draft.HORON_JEV_BASE_URL || 'https://openrouter.ai/api/alpha',
  )
  return h(
    'div',
    { className: 'dshhw-page dsh-ds', 'data-harness-page': 'memory:horon-settings' },
    h('h3', null, t('sectionTitle')),
    h(LocalStatus, { local, t }),
    h(
      'div',
      { className: 'dshhw-section' },
      h('h4', null, t('paths')),
      h('div', { className: 'dshhw-note' }, t('pathsHint')),
      h(TextField, {
        label: t('dataDir'),
        value: draft.dataDir,
        placeholder: resolved.dataDir ?? data?.defaultDataDir ?? '',
        hint: t('dataDirHint', { def: resolved.dataDir ?? data?.defaultDataDir ?? '' }),
        onChange: (value: string) => update({ dataDir: value }),
      }),
      h(TextField, {
        label: t('proxy'),
        value: draft.proxy,
        placeholder: data?.defaultProxy ?? '',
        hint: t('proxyHint'),
        onChange: (value: string) => update({ proxy: value }),
      }),
      h(
        'div',
        { className: 'dshhw-hint' },
        `${t('applied')}: ${resolved.dbFile ?? ''} · ${resolved.envFile ?? ''} · ${resolved.root ?? ''}`,
      ),
      h('h4', { style: { marginTop: '10px' } }, t('models')),
      h('div', { className: 'dshhw-note' }, t('modelsHint')),
      h(SelectField, {
        label: t('embeddingMode'),
        value: draft.embeddingMode ?? 'off',
        hint: t('embeddingModeHint'),
        options: [
          { value: 'off', label: t('embeddingOff') },
          { value: 'remote', label: t('embeddingRemote') },
        ],
        onChange: (value: string) => update({ embeddingMode: value }),
      }),
      embeddingLine === undefined ? null : h('div', { className: 'dshhw-hint' }, embeddingLine),
      embeddingNow?.degraded === true && embeddingNow.lastError
        ? h('div', { className: 'dshhw-warn' }, t('embeddingDegraded', { message: embeddingNow.lastError }))
        : null,
      h(SelectField, {
        label: t('namerMode'),
        value: draft.namerMode ?? 'off',
        hint: t('namerModeHint'),
        options: [
          { value: 'off', label: t('namerOff') },
          { value: 'remote', label: t('namerRemote') },
        ],
        onChange: (value: string) => update({ namerMode: value }),
      }),
      h('div', { className: 'dshhw-hint' }, namerLine),
      namerNow?.degraded === true && namerNow.lastError
        ? h('div', { className: 'dshhw-warn' }, t('namerDegraded', { message: namerNow.lastError }))
        : null,
      h(SelectField, {
        label: t('jevMode'),
        value: draft.jevMode ?? 'off',
        hint: t('jevModeHint'),
        options: [
          { value: 'off', label: t('jevOff') },
          { value: 'remote', label: t('jevRemote') },
        ],
        onChange: (value: string) => update({ jevMode: value }),
      }),
      h('div', { className: 'dshhw-hint' }, jevLine),
      jevNow?.degraded === true && jevNow.lastError
        ? h('div', { className: 'dshhw-warn' }, t('jevDegraded', { message: jevNow.lastError }))
        : null,
      h(TextField, {
        label: t('envEmbeddingBase'),
        value: draft.HORON_EMBEDDING_BASE_URL,
        placeholder: 'https://openrouter.ai/api/v1',
        onChange: (value: string) => update({ HORON_EMBEDDING_BASE_URL: value }),
      }),
      h(TextField, {
        label: t('envEmbeddingModel'),
        value: draft.HORON_EMBEDDING_MODEL,
        placeholder: 'qwen/qwen3-embedding-8b',
        hint: t('embeddingHint'),
        onChange: (value: string) => update({ HORON_EMBEDDING_MODEL: value }),
      }),
      h(TextField, {
        label: t('envEmbeddingDimensions'),
        value: draft.HORON_EMBEDDING_DIMENSIONS,
        placeholder: '1024',
        onChange: (value: string) => update({ HORON_EMBEDDING_DIMENSIONS: value }),
      }),
      h(TextField, {
        label: t('envNamerBase'),
        value: draft.HORON_NAMER_BASE_URL,
        placeholder: 'https://openrouter.ai/api/v1',
        onChange: (value: string) => update({ HORON_NAMER_BASE_URL: value }),
      }),
      h(TextField, {
        label: t('envNamerModel'),
        value: draft.HORON_NAMER_MODEL,
        placeholder: 'openai/gpt-6-luna',
        onChange: (value: string) => update({ HORON_NAMER_MODEL: value }),
      }),
      h(TextField, {
        label: t('envJevBase'),
        value: draft.HORON_JEV_BASE_URL,
        placeholder: 'https://openrouter.ai/api/alpha',
        onChange: (value: string) => update({ HORON_JEV_BASE_URL: value }),
      }),
      h(TextField, {
        label: t('envJevModel'),
        value: draft.HORON_JEV_MODEL,
        placeholder: 'perplexity/pplx-decider-v1.2',
        onChange: (value: string) => update({ HORON_JEV_MODEL: value }),
      }),
      h('div', { className: 'dshhw-note' }, t('saveNote')),
      h(
        'div',
        { className: 'dshhw-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'ds-btn ds-btn--primary',
            disabled: busy || data?.editable === false,
            onClick: () => {
              void save()
            },
          },
          busy ? t('saving') : t('save'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'ds-btn',
            disabled: busy || initial === undefined,
            onClick: () => setDraft({ ...initial }),
          },
          t('reset'),
        ),
        h('span', { className: 'dshhw-spacer' }),
        h(
          'button',
          {
            type: 'button',
            className: 'ds-btn',
            disabled: busy,
            onClick: () => {
              void prepare()
            },
          },
          busy ? t('saving') : t('localPrepare'),
        ),
      ),
      data?.editable === false ? h('div', { className: 'dshhw-warn' }, t('editBlocked')) : null,
      notice === undefined ? null : h('div', { className: 'dshhw-ok' }, notice),
      error === undefined ? null : h('div', { className: 'dshhw-error' }, t('error', { message: error })),
    ),
  )
}
