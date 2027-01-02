// @vitest-environment jsdom
/**
 * 成品预览的主题联动测试（jsdom + RTL）。
 *
 * 三件事分开钉：
 *   1. `readHostAppearance` / `artifactThemeCss` 纯函数：宿主明暗与设计怎么读、角色变量怎么映射
 *      到模板变量、异常值（`;` `{}`）怎么丢；
 *   2. `syncPreviewTheme`：新模板有 `Archify.theme.apply` 就走它，旧产物没有就只改 `data-theme`；
 *      注入的 `<style data-dsh-preview-theme>` 只增一份、内容随宿主变化、带 `data-dsh-host-design`；
 *      不碰产物自带的 `data-preset`；
 *   3. 页面里真的 `<iframe>`：load 后主题进入 iframe；宿主切暗色 / 换设计时由 MutationObserver
 *      直接更新 iframe 内的 `data-theme` 与变量样式，不换 `src`、不重载预览。
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { StudioPage } from '../../src/client/page.js'
import { DICT } from '../../src/client/locale.js'
import {
  artifactThemeCss,
  readHostAppearance,
  syncPreviewTheme,
} from '../../src/client/preview-theme.js'
import { ROUTES } from '../../src/shared/protocol.js'
import { createProject, emptyGitSnapshot, type Project } from '../../src/shared/types.js'

const t = (key: string, vars?: Record<string, string | number>): string => {
  const template = DICT.zh[key] ?? key
  if (vars === undefined) return template
  return Object.entries(vars).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    template,
  )
}

const NOW = '2026-11-06T12:00:00.000Z'

function makeProject(): Project {
  const base = createProject({
    id: 'prj_1',
    name: '演示仓库',
    repoPath: '/work/demo',
    now: NOW,
    git: {
      ...emptyGitSnapshot(NOW),
      isRepo: true,
      branch: 'main',
      dirty: false,
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    },
  })
  return {
    ...base,
    concepts: [
      {
        id: 'cpt_a',
        name: '台账',
        summary: '唯一真相',
        evidence: ['src/store.ts'],
        tags: [],
        updatedAt: NOW,
      },
    ],
    diagrams: {
      ...base.diagrams,
      structure: {
        ...base.diagrams.structure,
        status: 'ready',
        htmlPath: 'prj_1/.archify/s/a.html',
        generatedAt: NOW,
        branch: 'main',
        tree: { staged: 0, unstaged: 0, untracked: 0 },
      },
      domain: { ...base.diagrams.domain, status: 'idle' },
    },
  }
}

/** 装 fetch 桩（只读两个 GET：projects / settings）。 */
function stubFetch(project: Project): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === ROUTES.projects) {
        return {
          status: 200,
          json: async () => ({ ok: true, value: { projects: [project], workspacePath: '/ws' } }),
        } as unknown as Response
      }
      return {
        status: 200,
        json: async () => ({ ok: false, error: { code: 'not-found', message: '没有这个接口' } }),
      } as unknown as Response
    }),
  )
}

/** 造一个真实挂在文档里的 iframe（jsdom 会给出同源 about:blank 的 contentDocument）。 */
function mountFrame(): HTMLIFrameElement {
  const frame = document.createElement('iframe')
  document.body.appendChild(frame)
  return frame
}

/** 造一个带角色变量的宿主根，模拟 `.dap-page.dsh-ds` 的 computed style。 */
function mountHost(vars: Record<string, string>): HTMLDivElement {
  const host = document.createElement('div')
  host.className = 'dsh-ds'
  for (const [name, value] of Object.entries(vars)) host.style.setProperty(name, value)
  document.body.appendChild(host)
  return host
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  document.body.removeAttribute('data-ds-dark-theme')
  document.documentElement.removeAttribute('data-ds-design')
})

describe('宿主外观读取', () => {
  test('body[data-ds-dark-theme] → dark；html[data-ds-design] → 设计 id，缺省 stone', () => {
    expect(readHostAppearance()).toEqual({ mode: 'light', design: 'stone' })
    document.body.setAttribute('data-ds-dark-theme', '')
    document.documentElement.setAttribute('data-ds-design', 'paper')
    expect(readHostAppearance()).toEqual({ mode: 'dark', design: 'paper' })
  })
})

describe('角色变量映射', () => {
  test('把宿主角色变量映射成模板变量；空值与注入字符丢弃', () => {
    const vars: Record<string, string> = {
      '--bg': 'rgb(250, 249, 247)',
      '--bg-elev': 'rgb(255, 255, 255)',
      '--border': 'rgb(228, 224, 217)',
      '--text': 'rgb(30, 29, 27)',
      '--accent': 'rgb(217, 96, 26)',
      '--bg-menu': 'rgb(255, 255, 255)',
      '--text-3': 'rgb(120, 116, 110);} body{display:none',
    }
    const css = artifactThemeCss('dark', (name) => vars[name] ?? '')
    expect(css).toContain('html[data-theme="dark"] { ')
    expect(css).toContain('html[data-theme="dark"][data-preset] { ')
    expect(css).toContain('--bg: rgb(250, 249, 247);')
    expect(css).toContain('--mask: rgb(250, 249, 247);')
    expect(css).toContain('--panel: rgb(255, 255, 255);')
    expect(css).toContain('--panel-border: rgb(228, 224, 217);')
    expect(css).toContain('--grid: rgb(228, 224, 217);')
    expect(css).toContain('--text: rgb(30, 29, 27);')
    expect(css).toContain('--toolbar-bg: rgb(255, 255, 255);')
    expect(css).toContain('--arrow-emphasis: rgb(217, 96, 26);')
    // 带 `;` / `{}` 的异常值不进样式表（--text-3 的映射全丢）
    expect(css).not.toContain('display:none')
    expect(css).not.toContain('--text-dim')
  })

  test('一个变量都读不到时返回空串（不注入空规则）', () => {
    expect(artifactThemeCss('light', () => '')).toBe('')
  })
})

describe('syncPreviewTheme', () => {
  test('新模板：走 Archify.theme.apply，注入角色变量，保留 data-preset', () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    document.documentElement.setAttribute('data-ds-design', 'paper')
    const host = mountHost({
      '--bg': 'rgb(27, 25, 22)',
      '--bg-elev': 'rgb(38, 35, 31)',
      '--text': 'rgb(240, 237, 232)',
      '--accent': 'rgb(232, 140, 70)',
    })
    const frame = mountFrame()
    const doc = frame.contentDocument as Document
    doc.documentElement.setAttribute('data-preset', 'classic')
    const apply = vi.fn((mode: string) => {
      doc.documentElement.setAttribute('data-theme', mode)
    })
    ;(frame.contentWindow as unknown as { Archify?: unknown }).Archify = { theme: { apply } }

    syncPreviewTheme(frame, host)

    expect(apply).toHaveBeenCalledWith('dark')
    expect(doc.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(doc.documentElement.getAttribute('data-preset')).toBe('classic')
    const style = doc.head.querySelector('style[data-dsh-preview-theme]')
    expect(style).toBeTruthy()
    expect(style?.getAttribute('data-dsh-host-design')).toBe('paper')
    expect(style?.textContent).toContain('html[data-theme="dark"] { ')
    expect(style?.textContent).toContain('--bg: rgb(27, 25, 22);')
    expect(style?.textContent).toContain('--panel: rgb(38, 35, 31);')
    expect(doc.head.querySelectorAll('style[data-dsh-preview-theme]').length).toBe(1)
  })

  test('旧产物没有 apply：只改 data-theme；重复同步只更新同一份 style，不堆叠', () => {
    const host = mountHost({ '--bg': 'rgb(250, 249, 247)' })
    const frame = mountFrame()
    const doc = frame.contentDocument as Document
    doc.documentElement.setAttribute('data-theme', 'dark')

    syncPreviewTheme(frame, host)
    expect(doc.documentElement.getAttribute('data-theme')).toBe('light')
    expect(doc.head.querySelector('style[data-dsh-preview-theme]')?.textContent).toContain(
      'html[data-theme="light"] { ',
    )

    document.body.setAttribute('data-ds-dark-theme', '')
    host.style.setProperty('--bg', 'rgb(27, 25, 22)')
    syncPreviewTheme(frame, host)
    expect(doc.documentElement.getAttribute('data-theme')).toBe('dark')
    const styles = doc.head.querySelectorAll('style[data-dsh-preview-theme]')
    expect(styles.length).toBe(1)
    expect(styles[0]?.textContent).toContain('--bg: rgb(27, 25, 22);')
    expect(styles[0]?.textContent).toContain('html[data-theme="dark"] { ')
    expect(styles[0]?.textContent).not.toContain('rgb(250, 249, 247)')
  })

  test('宿主根为 null：仍然同步明暗，但不注入变量规则', () => {
    const frame = mountFrame()
    syncPreviewTheme(frame, null)
    const doc = frame.contentDocument as Document
    expect(doc.documentElement.getAttribute('data-theme')).toBe('light')
    expect(doc.head.querySelector('style[data-dsh-preview-theme]')?.textContent).toBe('')
  })
})

describe('页面里的预览 iframe', () => {
  test('load 后主题进入 iframe；宿主切暗色与设计时由 observer 更新，不换 src', async () => {
    stubFetch(makeProject())
    const { container } = render(<StudioPage t={t} />)
    fireEvent.click(await screen.findByText('演示仓库'))

    const iframe = (await waitFor(() => {
      const found = container.querySelector('iframe')
      expect(found).toBeTruthy()
      return found as HTMLIFrameElement
    })) as HTMLIFrameElement
    const src = new URL(iframe.getAttribute('src') ?? '', 'http://localhost')
    expect(src.pathname).toBe('/dsh-archify-projects/artifact/prj_1/.archify/s/a.html')
    expect(src.searchParams.get('theme')).toBe('light')
    const srcBefore = iframe.getAttribute('src')

    // jsdom 不加载 iframe 的 http(s) 文档（contentDocument 是空壳、没有 documentElement），
    // 这里给实例挂一份同源假文档 + 假窗口，模拟真机上成品 HTML 已加载的状态。
    const fakeDoc = document.implementation.createHTMLDocument('archify-preview')
    Object.defineProperty(iframe, 'contentDocument', { value: fakeDoc, configurable: true })
    Object.defineProperty(iframe, 'contentWindow', { value: {}, configurable: true })

    // 宿主页面根就是角色变量来源（真机上由 DESIGN_CSS 提供，这里直接写内联值）
    const root = container.querySelector('[data-harness-page="archify:archify-projects"]') as HTMLElement
    root.style.setProperty('--bg', 'rgb(250, 249, 247)')
    root.style.setProperty('--text', 'rgb(30, 29, 27)')
    root.style.setProperty('--accent', 'rgb(217, 96, 26)')

    fireEvent.load(iframe)
    const frameDoc = (): Document => iframe.contentDocument as Document
    await waitFor(() => {
      const doc = frameDoc()
      expect(doc.documentElement.getAttribute('data-theme')).toBe('light')
      expect(doc.head.querySelector('style[data-dsh-preview-theme]')?.textContent).toContain(
        '--bg: rgb(250, 249, 247);',
      )
    })
    // 成品页头仍被去掉（原有行为保留）
    expect(frameDoc().head.querySelector('style[data-embedded="compact"]')).toBeTruthy()

    // 宿主切暗色 + 换设计：observer 直接改 iframe 内 DOM
    document.body.setAttribute('data-ds-dark-theme', '')
    document.documentElement.setAttribute('data-ds-design', 'mist')
    root.style.setProperty('--bg', 'rgb(27, 25, 22)')
    await waitFor(() => {
      const doc = frameDoc()
      expect(doc.documentElement.getAttribute('data-theme')).toBe('dark')
      const style = doc.head.querySelector('style[data-dsh-preview-theme]')
      expect(style?.getAttribute('data-dsh-host-design')).toBe('mist')
      expect(style?.textContent).toContain('html[data-theme="dark"] { ')
      expect(style?.textContent).toContain('--bg: rgb(27, 25, 22);')
    })
    expect(iframe.getAttribute('src')).toBe(srcBefore)
    expect(iframe.getAttribute('src')).not.toContain('embed=1')
  })
})
