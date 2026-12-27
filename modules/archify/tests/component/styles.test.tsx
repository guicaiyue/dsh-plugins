// @vitest-environment jsdom
/**
 * 页面样式注入与「共享 skin 已删除」的守卫测试。
 *
 * 迁移后 `.dap-*` 不再自造一套按钮/徽标/卡片/输入/弹窗外观：本文件确认注入的样式表里
 *   - 没有裸色值（全部走角色变量）；
 *   - 没有覆盖 `.ds-*` 共享控件的规则；
 *   - 运行中状态点的脉冲在 `prefers-reduced-motion: reduce` 下关掉；
 *   - `installStyles()` 只挂一份 `<style data-plugin="dsh-archify-projects">`，卸载时摘掉。
 */

import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import { Chip, Dot } from '../../src/client/components.js'
import { PAGE_CSS, installStyles } from '../../src/client/styles.js'

afterEach(() => {
  for (const node of document.querySelectorAll('style[data-plugin="dsh-archify-projects"]')) {
    node.remove()
  }
})

describe('PAGE_CSS', () => {
  test('不写裸色值（hex / rgb / hsl）；颜色全部来自角色变量或 transparent', () => {
    const withoutComments = PAGE_CSS.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(withoutComments).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(withoutComments).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\(/)
    expect(withoutComments).toContain('var(--bg)')
    expect(withoutComments).toContain('var(--text)')
    expect(withoutComments).toContain('var(--border)')
  })

  test('不覆盖共享 .ds-* 控件，也不重定义角色/阶梯变量', () => {
    const withoutComments = PAGE_CSS.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(withoutComments).not.toMatch(/\.ds-[a-z0-9_-]+/)
    // 只有组件自定义属性（--ds-card-pad、--dot-bg）可以被业务侧设值；角色变量不在页面定义
    // 只在声明开头匹配自定义属性（排除 `.dap-tabitem--child::before` 这类类名片段）
    const defined = [...withoutComments.matchAll(/(?:^|[\s;{])(--[a-z0-9-]+)\s*:/g)].map((m) => m[1])
    const allowed = new Set(['--ds-card-pad', '--dot-bg'])
    expect(defined.filter((name) => !allowed.has(name ?? ''))).toEqual([])
  })

  test('字号与圆角只用阶梯变量（--fs-* / --r-*）', () => {
    const withoutComments = PAGE_CSS.replace(/\/\*[\s\S]*?\*\//g, '')
    const fs = [...withoutComments.matchAll(/font-size:\s*([^;]+);/g)].map((m) => (m[1] ?? '').trim())
    expect(fs.length).toBeGreaterThan(0)
    expect(fs.filter((value) => !value.startsWith('var(--fs-'))).toEqual([])
    const radius = [...withoutComments.matchAll(/border-radius:\s*([^;]+);/g)].map((m) =>
      (m[1] ?? '').trim(),
    )
    expect(radius.length).toBeGreaterThan(0)
    expect(radius.filter((value) => !value.startsWith('var(--r-'))).toEqual([])
  })

  test('没有把整行拉宽到 ≥200px 的固定宽度（width / min-width / flex-basis）', () => {
    const withoutComments = PAGE_CSS.replace(/\/\*[\s\S]*?\*\//g, '')
    const declarations = [...withoutComments.matchAll(/(?:^|[;{])\s*(width|min-width|flex-basis)\s*:\s*([^;}]+)/g)]
    const offenders = declarations.filter((m) => {
      const value = (m[2] ?? '').trim()
      const px = /^(\d+)px$/.exec(value)
      return px !== null && Number(px[1]) >= 200
    })
    expect(offenders.map((m) => m[0])).toEqual([])
  })

  test('运行中状态点的脉冲在 reduced motion 下关掉', () => {
    expect(PAGE_CSS).toContain('@keyframes dap-pulse')
    expect(PAGE_CSS).toContain('.dap-dot--run { --dot-bg: var(--dot-running); animation: dap-pulse')
    expect(PAGE_CSS).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.dap-dot--run \{ animation: none; \}\s*\}/,
    )
  })
})

describe('installStyles', () => {
  test('只挂一份带 data-plugin 的 style，卸载时摘掉', () => {
    const dispose = installStyles()
    const styles = document.querySelectorAll('style[data-plugin="dsh-archify-projects"]')
    expect(styles.length).toBe(1)
    expect(styles[0]?.textContent).toBe(PAGE_CSS)
    dispose()
    expect(document.querySelectorAll('style[data-plugin="dsh-archify-projects"]').length).toBe(0)
  })
})

describe('状态点', () => {
  test('走 kit 的 .ds-status-dot；运行中加 dap-dot--run，其余用 tone 修饰', () => {
    const { container } = render(
      <span>
        <Dot tone="ok" />
        <Dot tone="warn" />
        <Dot tone="err" />
        <Dot tone="run" />
      </span>,
    )
    const dots = [...container.querySelectorAll('.ds-status-dot')]
    expect(dots.map((dot) => dot.className)).toEqual([
      'ds-status-dot ds-status-dot--ok',
      'ds-status-dot ds-status-dot--warn',
      'ds-status-dot ds-status-dot--danger',
      'ds-status-dot dap-dot--run',
    ])
    expect(dots.every((dot) => dot.getAttribute('aria-hidden') === 'true')).toBe(true)
  })
})

describe('Chip', () => {
  test('迁移为共享 Badge（.ds-badge），dot 用状态点而不是自造圆点', () => {
    const { container } = render(
      <span>
        <Chip tone="accent">3 概念</Chip>
        <Chip tone="warn" dot>
          dirty
        </Chip>
      </span>,
    )
    expect(screen.getByText('3 概念').className).toBe('ds-badge ds-badge--accent')
    const dotted = screen.getByText('dirty')
    expect(dotted.className).toBe('ds-badge ds-badge--warn')
    const dot = dotted.querySelector('.ds-status-dot')
    expect(dot?.className).toBe('ds-status-dot dap-chipdot')
  })
})
