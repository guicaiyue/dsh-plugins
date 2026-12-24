// 旧开关迁移提示的页面文案：zh / en 两套、未知原因码退回宿主 reason、语言按 <html lang>。
import assert from 'node:assert/strict'
import test from 'node:test'
import { legacyLangOf, legacyNoteText } from '../src/client/legacy-copy.ts'

const DESIGN = {
  provider: 'dsh-design-system',
  code: 'legacy-design-system-without-row',
  reason: '宿主中文兜底：驾驶舱不会被自动关闭',
  target: 'harness-shell',
}

test('legacyNoteText：中文默认文案说清「驾驶舱不会被自动关闭」', () => {
  const text = legacyNoteText(DESIGN, 'zh')
  assert.match(text, /没有独立行/)
  assert.match(text, /harness-shell/)
  assert.match(text, /驾驶舱不会被自动关闭/)
})

test('legacyNoteText：英文文案（同一原因码）', () => {
  const text = legacyNoteText(DESIGN, 'en')
  assert.match(text, /no row of its own/)
  assert.match(text, /NOT turned off/)
  assert.doesNotMatch(text, /驾驶舱/)
})

test('legacyNoteText：占位符填 provider/target，未知原因码退回宿主 reason', () => {
  const unresolved = {
    provider: 'dsh-horon',
    code: 'legacy-unresolved',
    reason: '宿主中文兜底',
    target: 'harness-memory',
  }
  assert.match(legacyNoteText(unresolved, 'zh'), /dsh-horon/)
  assert.match(legacyNoteText(unresolved, 'zh'), /harness-memory/)
  assert.match(legacyNoteText(unresolved, 'en'), /dsh-horon/)
  assert.equal(
    legacyNoteText({ provider: 'x', code: 'brand-new-code', reason: '宿主中文兜底' }, 'zh'),
    '宿主中文兜底',
  )
  assert.equal(legacyNoteText({ provider: 'x', reason: '只有 reason' }, 'en'), '只有 reason')
})

test('legacyLangOf：<html lang> 以 en 开头走英文，其余（含取不到）走中文', () => {
  assert.equal(legacyLangOf({ documentElement: { lang: 'en-US' } }), 'en')
  assert.equal(legacyLangOf({ documentElement: { lang: 'EN' } }), 'en')
  assert.equal(legacyLangOf({ documentElement: { lang: 'zh-CN' } }), 'zh')
  assert.equal(legacyLangOf({ documentElement: { lang: '' } }), 'zh')
  assert.equal(legacyLangOf({ documentElement: null }), 'zh')
  assert.equal(legacyLangOf({}), 'zh')
})
