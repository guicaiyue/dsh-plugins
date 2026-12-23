/**
 * 驾驶舱「Horon 记忆」页（`cockpit.page` key `dsh-horon`，order 20，标签「Horon 记忆」）。
 *
 * 搬自旧包 `packages/dsh-horon/client.js` 的 `Console` 组件（旧包导出名不同的只有这一处：
 * 新页面组件导出 `ConsolePage`，对应块 `client.ConsolePage.js`）。
 *
 * 行为逐条保留：首屏拉 `GET /dsh-horon/_dsh/status` 并每 2 秒轮询；「准备 / 重试运行时」按钮
 * `POST /prepare`；状态条用共享 `LocalStatus`（就绪 / 准备中 / 失败 / 找不到 horon-src）；
 * 请求失败显示「操作失败：{message}」。K13 基线按
 * `.dshhw-page:has(h3:text-is("Horon 记忆"))` 找它 —— 根类名与 `h3` 标题是冻结面。
 * 样式由入口 `install(ctx)` 注入（旧包的 `Styles` 组件已删），本页没有模块级副作用。
 */
import { createElement as h, useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { HoronKit, LocalState, StatusPayload } from './kit/types.ts'

/** 本页面块自己的套件桥（字面量键，不 import 入口的值，避免拆出无 React 的公共块）。 */
function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

/** 驾驶舱「Horon 记忆」页。 */
export function ConsolePage(): ReactElement {
  const { t, api, LocalStatus } = kit()
  const [status, setStatus] = useState<StatusPayload | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    const tick = (): void => {
      api<StatusPayload>('/status')
        .then((payload) => {
          if (!cancelled) {
            setStatus(payload)
            setError(undefined)
          }
        })
        .catch((caught: Error) => {
          if (!cancelled) setError(caught.message)
        })
    }
    tick()
    const timer = setInterval(tick, 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  const prepare = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const local = await api<LocalState>('/prepare', { method: 'POST', body: {} })
      setStatus((current) => ({ ...(current ?? {}), local }))
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const local = status?.local
  return h(
    'div',
    { className: 'dshhw-page dsh-ds', 'data-harness-page': 'memory:dsh-horon' },
    h('h3', null, t('title')),
    h('div', { className: 'dshhw-note' }, t('localPanelNote')),
    h(LocalStatus, { local, t }),
    error === undefined ? null : h('div', { className: 'dshhw-error' }, t('error', { message: error })),
    h(
      'div',
      { className: 'dshhw-actions' },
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
  )
}
