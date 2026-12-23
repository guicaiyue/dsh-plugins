import { useEffect, useState } from 'react'
import {
  DESIGN_CSS,
  DESIGN_META,
  GALLERY_HTML,
  PAGE_CSS,
  getDesignId,
  initDesign,
  setDesignId,
  subscribeDesign,
} from '@dsh-harness/ui'

/**
 * 驾驶舱「设计系统」页（`cockpit.page` key `design-system`，order 5）。
 *
 * 搬自旧包 `packages/dsh-design-system/src/client.js` 的 `DesignPage`：颜色角色 / 阶梯 /
 * 组件 / 三套设计四段陈列（HTML 由 `@dsh-harness/ui` 生成），外加设计切换卡片（旧包在
 * DSH 设置 → 通用 → 外观主题 里，合包后的页面拿不到设置槽位，所以放在页头）。
 *
 * 可重入（M0 V1）：组件没有模块级副作用；样式注入与设计订阅都在 effect 里，并各自清理。
 * 唯一持久化键是 `dsh-design-system:design`（对外契约，见 tools/contract-guard/identifiers.json）。
 */

/** 深浅色跟随宿主：`body[data-ds-dark-theme]`（观察属性变化，卸载时断开）。 */
function useDarkMode(): boolean {
  const [dark, setDark] = useState(
    () => typeof document !== 'undefined' && typeof document.body !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme'),
  )
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || !document.body) return undefined
    const observer = new MutationObserver(() => setDark(document.body.hasAttribute('data-ds-dark-theme')))
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    return () => observer.disconnect()
  }, [])
  return dark
}

export function DesignSystemPage() {
  const [design, setDesign] = useState(getDesignId)
  const dark = useDarkMode()

  // 首次挂载：读存储、落到 html[data-ds-design]；之后订阅切换。卸载只取消订阅，不动用户选择。
  useEffect(() => {
    setDesign(initDesign())
    return subscribeDesign(() => setDesign(getDesignId()))
  }, [])

  // 注入作用域 token + .ds-* kit + 陈列页外壳样式；卸载时整块移除（不留脏样式）。
  useEffect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-dsh-design-system', '')
    style.textContent = `${DESIGN_CSS}\n${PAGE_CSS}`
    document.head.appendChild(style)
    return () => style.remove()
  }, [])

  const designName = DESIGN_META.designs.find((candidate) => candidate.id === design)?.name ?? design

  return (
    <div className="dsh-ds dsg-root" data-dsh-design-system="" data-harness-page="shell:design-system">
      <header className="dsg-head">
        <div className="dsg-head-main">
          <h1 className="dsg-title">设计系统</h1>
          <p className="dsg-lede">
            规范定「有什么」，设计定「长什么样」。页面根元素加 <code>.dsh-ds</code> 就继承当前设计；这里陈列颜色角色、阶梯、组件与三套设计。
          </p>
          <div className="dsg-set-row">
            <div className="dsg-set-head">
              <div className="dsg-set-title">外观主题</div>
              <div className="dsg-set-desc">直接选择一套主题；选择写入 dsh-design-system:design</div>
            </div>
            <div className="dsg-set-cards" role="radiogroup" aria-label="外观主题">
              {DESIGN_META.designs.map((candidate) => {
                const selected = candidate.id === design
                const swatch = dark ? candidate.swatch.dark : candidate.swatch.light
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    className={`dsg-set-card${selected ? ' is-selected' : ''}`}
                    role="radio"
                    aria-checked={selected ? 'true' : 'false'}
                    onClick={() => setDesignId(candidate.id)}
                  >
                    <span
                      className="dsg-set-swatch"
                      aria-hidden="true"
                      style={{
                        background: `linear-gradient(135deg, ${swatch[0]} 0 58%, ${swatch[2]} 58% 100%)`,
                        borderColor: swatch[1],
                      }}
                    />
                    <span className="dsg-set-card-main">
                      <span className="dsg-set-card-name">{candidate.name}</span>
                      <span className="dsg-set-card-desc">{candidate.desc}</span>
                    </span>
                    {selected ? (
                      <span className="dsg-set-check" aria-hidden="true">
                        ✓
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        <div className="dsg-switch">
          <span className="dsg-mode">
            当前主题：{designName} · {dark ? '深色' : '浅色'} · 深浅色跟随 DSH 主题
          </span>
        </div>
      </header>
      <div className="dsg-body">
        <div dangerouslySetInnerHTML={{ __html: GALLERY_HTML }} />
      </div>
    </div>
  )
}
