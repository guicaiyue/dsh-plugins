import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createTranslator,
  KERNEL_MESSAGES,
  mergeCatalogs,
  normalizeLocale,
  type MessageCatalog,
} from '../src/locale.ts'

void test('normalizeLocale：zh / en 前缀识别，无法识别用 fallback', () => {
  assert.equal(normalizeLocale('zh'), 'zh')
  assert.equal(normalizeLocale('zh-CN'), 'zh')
  assert.equal(normalizeLocale(' ZH_TW '), 'zh')
  assert.equal(normalizeLocale('en'), 'en')
  assert.equal(normalizeLocale('en-US'), 'en')
  assert.equal(normalizeLocale('ja'), 'zh')
  assert.equal(normalizeLocale('ja', 'en'), 'en')
  assert.equal(normalizeLocale(undefined), 'zh')
  assert.equal(normalizeLocale(null), 'zh')
  assert.equal(normalizeLocale(''), 'zh')
})

void test('createTranslator：默认 zh，中英可切换，未知 key 返回 key 本身', () => {
  const translator = createTranslator()
  assert.equal(translator.locale, 'zh')
  assert.equal(translator.t('common.ok'), '确定')
  assert.equal(translator.t('common.ok', { locale: 'en-US' }), 'OK')
  assert.equal(translator.t('page.plugin-updater.title'), '插件更新')
  assert.equal(translator.t('page.plugin-updater.title', { locale: 'en' }), 'Plugin updates')
  assert.equal(translator.t('no.such.key'), 'no.such.key')
  assert.equal(translator.has('common.ok'), true)
  assert.equal(translator.has('no.such.key'), false)
  assert.ok(translator.keys().includes('page.design-system.title'))
})

void test('共享表中的 cockpit.page 标题都有中英版本', () => {
  const expected = [
    ['page.archify-projects.title', '架构建模', 'Archify'],
    ['page.context-domains.title', '全局技能与插件', 'Global skills and plugins'],
    ['page.context-domains-presets.title', '会话技能名单', 'Session skill lists'],
    ['page.context-domains-agents.title', 'Preset', 'Presets'],
    ['page.credentials-vaultwarden.title', '凭证库', 'Credential vault'],
    ['page.design-system.title', '设计系统', 'Design system'],
    ['page.dsh-horon.title', 'Horon 记忆', 'Horon Memory'],
    ['page.gitnexus-watch.title', 'GitNexus 索引', 'GitNexus index'],
    ['page.notification-center.title', '通知中心', 'Notification center'],
    ['page.horon-graph.title', 'Horon 图谱', 'Horon graph'],
    ['page.horon-maintenance.title', 'Horon 维护', 'Horon maintenance'],
    ['page.horon-settings.title', 'Horon 配置', 'Horon settings'],
    ['page.horon-review.title', '审核', 'Review'],
    ['page.horon-dissection.title', '解剖', 'Dissection'],
    ['page.plugin-updater.title', '插件更新', 'Plugin updates'],
  ] as const
  const translator = createTranslator()
  assert.deepEqual(
    translator.keys().filter((key) => /^page\..+\.title$/.test(key)).sort(),
    expected.map(([key]) => key).sort(),
  )
  for (const [key, zh, en] of expected) {
    assert.equal(translator.t(key), zh, `${key} zh`)
    assert.equal(translator.t(key, { locale: 'en' }), en, `${key} en`)
  }
})

void test('占位符插值：{name} 替换，缺的占位符原样保留；数字转字符串', () => {
  const translator = createTranslator()
  assert.equal(translator.t('common.count', { params: { count: 3 } }), '共 3 项')
  assert.equal(translator.t('common.count', { locale: 'en', params: { count: 3 } }), '3 items')
  assert.equal(translator.t('common.count'), '共 {count} 项')
  assert.equal(translator.t('common.count', { params: { other: 1 } }), '共 {count} 项')
})

void test('mergeCatalogs：后者覆盖前者、不改原表、可扩展新 key', () => {
  const extra: MessageCatalog = {
    'common.ok': { zh: '好的', en: 'Fine' },
    'page.custom.title': { zh: '自定义页', en: 'Custom page' },
  }
  const merged = mergeCatalogs(KERNEL_MESSAGES, extra)
  const translator = createTranslator({ catalog: merged })
  assert.equal(translator.t('common.ok'), '好的')
  assert.equal(translator.t('common.ok', { locale: 'en' }), 'Fine')
  assert.equal(translator.t('page.custom.title', { locale: 'en' }), 'Custom page')
  // 原表不被改动
  assert.equal(KERNEL_MESSAGES['common.ok']?.zh, '确定')
  assert.equal(translator.t('common.cancel'), '取消')
  assert.ok(Object.isFrozen(merged))
})

void test('空译文回落到另一语言；初始 locale 无法识别时用 fallbackLocale', () => {
  const catalog: MessageCatalog = {
    'x': { zh: '', en: 'English only' },
    'y': { zh: '', en: '' },
  }
  const fallbackOther = createTranslator({ catalog, locale: 'zh' })
  assert.equal(fallbackOther.t('x'), 'English only')
  assert.equal(fallbackOther.t('y'), 'y')

  const unknown = createTranslator({ locale: 'ja', fallbackLocale: 'en' })
  assert.equal(unknown.locale, 'en')
  assert.equal(unknown.t('common.ok'), 'OK')
})
