// K4 检查·探测：内核共享文案表是否真的与各包现有页面 label 对齐
// 对照对象：KERNEL_MESSAGES 的 10 条 page.<key>.title
// 提取方式：从各包源码/locale 里找页面注册处的 label 键，再在同一个包里解析那个键的中英文值。
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.env.K4_ROOT ?? ''
if (ROOT === '') {
  console.error('K4_ROOT 未设置：请由 run-check.sh 传入工作树绝对路径')
  process.exit(2)
}
const { KERNEL_MESSAGES } = await import(pathToFileURL(join(ROOT, 'libs/kernel/src/locale.ts')).href)

interface Site {
  readonly page: string
  readonly file: string
  readonly labelKey: string | null
  readonly hardcoded?: string
}

const SITES: readonly Site[] = [
  { page: 'archify-projects', file: 'packages/dsh-archify-projects/dist/client.js', labelKey: 'panel.title' },
  { page: 'context-domains', file: 'packages/dsh-context-domains/client.js', labelKey: null, hardcoded: '技能' },
  { page: 'context-domains-presets', file: 'packages/dsh-context-domains/client.js', labelKey: null, hardcoded: '技能预设' },
  { page: 'credentials-vaultwarden', file: 'packages/dsh-credentials-vaultwarden/locale', labelKey: 'nav' },
  { page: 'design-system', file: 'packages/dsh-design-system/client/client.js', labelKey: 'nav' },
  { page: 'dsh-horon', file: 'packages/dsh-horon/locale', labelKey: 'nav' },
  { page: 'horon-graph', file: 'packages/dsh-horon/client.js', labelKey: 'graphNav' },
  { page: 'horon-maintenance', file: 'packages/dsh-horon/client.js', labelKey: 'maintNav' },
  { page: 'horon-settings', file: 'packages/dsh-horon/client.js', labelKey: 'sectionTitle' },
  { page: 'plugin-updater', file: 'packages/dsh-plugin-updater/locale', labelKey: 'title' },
]

async function fromLocaleDir(dir: string, key: string): Promise<{ zh?: string; en?: string }> {
  const out: { zh?: string; en?: string } = {}
  for (const [locale, file] of [['zh', 'zh.json'], ['en', 'en.json']] as const) {
    try {
      const json = JSON.parse(await readFile(join(ROOT, dir, file), 'utf8')) as Record<string, unknown>
      const flat = (obj: unknown, prefix = ''): Record<string, unknown> => {
        if (obj === null || typeof obj !== 'object') return { [prefix.slice(0, -1)]: obj }
        const acc: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          if (v !== null && typeof v === 'object') Object.assign(acc, flat(v, `${prefix}${k}.`))
          else acc[prefix + k] = v
        }
        return acc
      }
      const all = flat(json)
      const value = all[key] ?? all[`meta.${key}`]
      if (typeof value === 'string') out[locale] = value
    } catch {
      /* 该语言没有这个文件 */
    }
  }
  return out
}

async function fromInline(file: string, key: string): Promise<string[]> {
  const text = await readFile(join(ROOT, file), 'utf8')
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`(?<![\\w$.'"-])${escaped}:\\s*'((?:[^'\\\\]|\\\\.)*)'`, 'g'),
    new RegExp(`"${escaped}":\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'g'),
  ]
  const found: string[] = []
  for (const re of patterns) {
    for (const match of text.matchAll(re)) found.push(match[1]!.replace(/\\'/g, "'"))
  }
  return found
}

console.log('页面 key | 各包现有 zh | 各包现有 en | 内核 zh | 内核 en | 判定')
console.log('---|---|---|---|---|---')
const problems: string[] = []
for (const site of SITES) {
  const kernel = KERNEL_MESSAGES[`page.${site.page}.title`]
  let actualZh: string | undefined
  let actualEn: string | undefined
  let how = ''
  if (site.labelKey === null) {
    actualZh = site.hardcoded
    how = '注册处硬编码'
  } else if (site.file.endsWith('locale')) {
    const got = await fromLocaleDir(site.file, site.labelKey)
    actualZh = got.zh
    actualEn = got.en
    how = 'locale/*.json'
  } else {
    const found = await fromInline(site.file, site.labelKey)
    actualZh = found[0]
    actualEn = found.find((v) => /^[\x20-\x7e]*$/.test(v) && v !== found[0])
    how = `内联字典（命中 ${found.length} 处）`
  }
  const zhOk = actualZh === kernel?.zh
  const enVerdict = actualEn === undefined ? 'en 缺失（内核自己补的）' : actualEn === kernel?.en ? 'ok' : '不一致'
  if (!zhOk) problems.push(`${site.page} zh：包内 ${JSON.stringify(actualZh)} ≠ 内核 ${JSON.stringify(kernel?.zh)}`)
  if (enVerdict === '不一致') problems.push(`${site.page} en：包内 ${JSON.stringify(actualEn)} ≠ 内核 ${JSON.stringify(kernel?.en)}`)
  console.log(
    `page.${site.page}.title | ${JSON.stringify(actualZh)} | ${JSON.stringify(actualEn)} | ${JSON.stringify(kernel?.zh)} | ${JSON.stringify(kernel?.en)} | zh:${zhOk ? 'ok' : '不一致'} en:${enVerdict}（${how}）`,
  )
}

console.log('\n===== 结论 =====')
if (problems.length === 0) console.log('10 条 page 标题与包内现有 label 完全对齐')
else for (const p of problems) console.log(`偏差：${p}`)

const pageKeys = Object.keys(KERNEL_MESSAGES).filter((k) => k.startsWith('page.'))
const commonKeys = Object.keys(KERNEL_MESSAGES).filter((k) => k.startsWith('common.'))
console.log(`\n内核表：page.* ${pageKeys.length} 条、common.* ${commonKeys.length} 条、合计 ${Object.keys(KERNEL_MESSAGES).length} 条`)

// 只有「包内 zh 与内核 zh 不一致」才算硬失败；en 的偏差只记录（有些包本来就没有 en）
const zhMismatch = problems.filter((p) => p.includes(' zh：'))
process.exitCode = zhMismatch.length === 0 ? 0 : 1
if (zhMismatch.length > 0) console.log(`\nzh 不一致 ${zhMismatch.length} 条（硬失败）`)
