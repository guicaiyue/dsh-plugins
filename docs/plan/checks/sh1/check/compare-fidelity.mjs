// SH1 检查：搬迁保真 —— 旧包生成的 client.js 常量 vs libs/ui 生成物，逐字节比。
// 用法：CHK_WORKTREE=<sh1 worktree> node compare-fidelity.mjs
import fs from 'node:fs'
import path from 'node:path'

const WORKTREE = process.env.CHK_WORKTREE ?? '/home/xirizhi/work/worktrees/dsh-plugins/sh1'
const oldJs = fs.readFileSync(path.join(WORKTREE, 'packages/dsh-design-system/client/client.js'), 'utf8')
const newTs = fs.readFileSync(path.join(WORKTREE, 'libs/ui/src/generated/design-data.ts'), 'utf8')
const oldTpl = fs.readFileSync(path.join(WORKTREE, 'packages/dsh-design-system/src/client.js'), 'utf8')
const newGalleryCss = fs.readFileSync(path.join(WORKTREE, 'libs/ui/spec/gallery.css'), 'utf8')
const storeTs = fs.readFileSync(path.join(WORKTREE, 'libs/ui/src/store.ts'), 'utf8')

function grab(src, name) {
  // 1) 字符串常量：const NAME = "..."
  const strRe = new RegExp('(?:const|export const)\\s+' + name + '(?:: string)?\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")')
  const ms = src.match(strRe)
  if (ms) return JSON.parse(ms[1])
  // 2) 单行内联 JSON 对象：const NAME = {...}（旧包 build 把 JSON.stringify 直接嵌进去）
  //    新生成的 TypeScript 多了类型标注：export const DESIGN_META: DesignCatalog = {...}
  const line = src.split('\n').find((l) => new RegExp('(?:export )?const ' + name + '(?:\\s*:\\s*[A-Za-z][A-Za-z0-9_]*)?\\s*=\\s*\\{').test(l))
  if (!line) throw new Error('not found: ' + name)
  return JSON.parse(line.slice(line.indexOf('{')))
}

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
  if (!ok) failures += 1
}

const pairs = [
  ['DESIGN_CSS', 'DESIGN_CSS'],
  ['GALLERY', 'GALLERY_HTML'],
  ['META', 'DESIGN_META'],
  ['HOST_TOKENS', 'HOST_TOKENS'],
]
for (const [oldName, newName] of pairs) {
  const a = grab(oldJs, oldName)
  const b = grab(newTs, newName)
  const sa = typeof a === 'string' ? a : JSON.stringify(a)
  const sb = typeof b === 'string' ? b : JSON.stringify(b)
  check(`${oldName} ≡ ${newName}（逐字节）`, sa === sb, `oldChars=${sa.length} newChars=${sb.length} oldBytes=${Buffer.byteLength(sa)} newBytes=${Buffer.byteLength(sb)}`)
}

const oldGallery = oldTpl.match(/const GALLERY_CSS = `([\s\S]*?)`/)
check('旧包 GALLERY_CSS ≡ libs/ui/spec/gallery.css', Boolean(oldGallery) && oldGallery[1] === newGalleryCss, oldGallery ? `oldChars=${oldGallery[1].length} newChars=${newGalleryCss.length}` : 'old not found')

const oldKey = oldTpl.match(/DESIGN_KEY = '([^']+)'/)
const newKey = storeTs.match(/DESIGN_STORAGE_KEY = '([^']+)'/)
check('存储键不变（旧包 ≡ libs/ui/store.ts）', Boolean(oldKey && newKey) && oldKey[1] === newKey[1], `old=${oldKey?.[1]} new=${newKey?.[1]}`)

// 作者侧脚本没有整份复制进 libs/ui
const oldSpec = fs.readFileSync(path.join(WORKTREE, 'packages/dsh-design-system/scripts/spec.mjs'), 'utf8')
const newBuild = fs.readFileSync(path.join(WORKTREE, 'libs/ui/scripts/build.mjs'), 'utf8')
const libsUiFiles = []
const walk = (rel) => {
  for (const entry of fs.readdirSync(path.join(WORKTREE, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) walk(p)
    else libsUiFiles.push(p)
  }
}
walk('libs/ui')
const copiedSpec = libsUiFiles.filter((f) => f.endsWith('spec.mjs') || f.endsWith('spec.ts'))
check('libs/ui 里没有复制作者侧 spec.mjs', copiedSpec.length === 0, JSON.stringify(copiedSpec))
check(
  'buildVarBlocks 的重复边界（旧 spec.mjs 有，新 build.mjs 也有；只复制了这一个生成辅助函数）',
  oldSpec.includes('export function buildVarBlocks') && newBuild.includes('function buildVarBlocks'),
  `old spec.mjs=${oldSpec.split('\n').length} 行，libs/ui build.mjs=${newBuild.split('\n').length} 行`,
)

console.log(`SUMMARY fail=${failures}`)
process.exit(failures === 0 ? 0 : 1)
