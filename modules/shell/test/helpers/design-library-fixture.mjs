// modules/shell/test/helpers/design-library-fixture.mjs —— 资料库测试用小夹具（临时 home + 合成资产）。
//
// 不跑真实 974 条资产（那是 design-library.validate.test.mjs 的活），这里造 3 条可控设计，
// 让 store/HTTP/tool 的每次写入、冲突、半写、升级、导入都能在毫秒级复现。
import fs from 'node:fs/promises'
import path from 'node:path'

export const DEFAULT_SYNONYMS = [
  ['弹窗', '对话框', 'modal'],
  ['加载', '转圈'],
  ['表格', '列表'],
]

export const DEFAULT_GUIDE = '# 设计规范\n\n合成夹具里的设计规范正文（DSG3 测试用）。\n'

export const DEFAULT_LICENSE =
  'MIT License\n\nCopyright (c) 2025 philomelcc\nCopyright (c) 2026 xuekele0717\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n'

/** 造一条完整设计（默认 alpha；测试按需要覆盖字段）。 */
export function makeDesign(overrides = {}) {
  return {
    id: 'alpha',
    name: '列表卡片',
    tags: ['布局', '列表'],
    aliases: ['卡片列表'],
    summary: '纵向排列的列表卡片，适合概览',
    usage: '数据概览页',
    caution: '不要塞满屏幕',
    hint: '点卡片重播',
    inspiration: '',
    related: ['beta'],
    prompt: '实现列表卡片布局：纵向卡片列表。',
    demoHtml: '<div class="list-card">列表</div><script>window.__alpha = 1</script>',
    createdAt: 1797000000000,
    updatedAt: 1797000000000,
    ...overrides,
  }
}

/** 夹具默认三条设计。 */
export function makeDefaultDesigns() {
  return [
    makeDesign(),
    makeDesign({
      id: 'beta',
      name: '弹窗提示',
      tags: ['弹窗', '提示'],
      aliases: ['对话框'],
      summary: '居中弹窗确认操作',
      usage: '二次确认',
      caution: '不要弹太多',
      hint: '点按钮打开',
      related: ['alpha', '不存在的引用'],
      prompt: '实现居中弹窗：标题 + 说明 + 两个按钮。',
      demoHtml:
        '<div class="modal">弹窗</div><a href="https://example.com/x">外链</a>',
      createdAt: 1796990000000,
      updatedAt: 1796990000000,
    }),
    makeDesign({
      id: 'gamma',
      name: '加载转圈',
      tags: ['加载'],
      aliases: [],
      summary: '圆形加载指示器',
      usage: '等待异步结果',
      caution: '别超过两秒',
      hint: '点按钮重启',
      related: [],
      prompt: '实现加载转圈：圆环旋转。',
      demoHtml: '<div class="spinner" onclick="x()">转圈</div>',
      createdAt: 1796980000000,
      updatedAt: 1796980000000,
    }),
  ]
}

/** 索引条目 = 设计去掉 prompt/demoHtml。 */
export function metaOf(design) {
  const { prompt: _prompt, demoHtml: _demoHtml, ...meta } = design
  return meta
}

/** 把合成资产写到 assetsDir（data/index.json + data/designs/*.json + 同义词 + 规范 + 许可）。 */
export async function writeAssets(
  assetsDir,
  {
    designs = makeDefaultDesigns(),
    synonyms = DEFAULT_SYNONYMS,
    guide = DEFAULT_GUIDE,
    license = DEFAULT_LICENSE,
    provenance = undefined,
    indexOverride = undefined,
  } = {},
) {
  const dataDir = path.join(assetsDir, 'data')
  const designsDir = path.join(dataDir, 'designs')
  await fs.mkdir(designsDir, { recursive: true })
  const index = indexOverride ?? {
    version: 2,
    updatedAt: 1797000000000,
    designs: designs.map(metaOf),
  }
  await fs.writeFile(path.join(dataDir, 'index.json'), `${JSON.stringify(index)}\n`, 'utf8')
  await fs.writeFile(path.join(dataDir, 'synonyms.json'), `${JSON.stringify(synonyms)}\n`, 'utf8')
  for (const design of designs) {
    await fs.writeFile(path.join(designsDir, `${design.id}.json`), `${JSON.stringify(design)}\n`, 'utf8')
  }
  await fs.writeFile(path.join(assetsDir, 'design-guide.zh.md'), guide, 'utf8')
  await fs.writeFile(path.join(assetsDir, 'LICENSE'), license, 'utf8')
  if (provenance !== undefined) {
    await fs.writeFile(path.join(assetsDir, 'PROVENANCE.json'), `${JSON.stringify(provenance)}\n`, 'utf8')
  }
  return assetsDir
}

/** 造一个上游旧插件数据目录 `$DSH_HOME/storages/ui-design-pro/`（v2：index + designs/* + deleted.json）。 */
export async function writeLegacyStore(
  homeDir,
  { designs = [], deleted = [], v1SingleFile = false, index = undefined } = {},
) {
  const legacyDir = path.join(homeDir, 'storages', 'ui-design-pro')
  await fs.mkdir(legacyDir, { recursive: true })
  if (v1SingleFile) {
    await fs.writeFile(
      path.join(legacyDir, 'designs.json'),
      `${JSON.stringify({ version: 1, updatedAt: 1796000000000, designs })}\n`,
      'utf8',
    )
  } else {
    const designsDir = path.join(legacyDir, 'designs')
    await fs.mkdir(designsDir, { recursive: true })
    for (const design of designs) {
      await fs.writeFile(path.join(designsDir, `${design.id}.json`), `${JSON.stringify(design)}\n`, 'utf8')
    }
    const legacyIndex = index ?? {
      version: 2,
      updatedAt: 1796000000000,
      designs: designs.map(metaOf),
    }
    await fs.writeFile(path.join(legacyDir, 'index.json'), `${JSON.stringify(legacyIndex)}\n`, 'utf8')
  }
  await fs.writeFile(
    path.join(legacyDir, 'deleted.json'),
    `${JSON.stringify({ version: 1, updatedAt: 1796000000000, deleted })}\n`,
    'utf8',
  )
  return legacyDir
}

/** 读一个目录下的记录文件（`records/*.json` → Map<id, record>）。 */
export async function readRecords(homeDir) {
  const recordsDir = path.join(homeDir, 'design-library', 'records')
  const out = new Map()
  let names = []
  try {
    names = await fs.readdir(recordsDir)
  } catch {
    return out
  }
  for (const name of names.sort()) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue
    out.set(name.slice(0, -'.json'.length), JSON.parse(await fs.readFile(path.join(recordsDir, name), 'utf8')))
  }
  return out
}
