import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const pkg = process.argv[2]
const importEntry = (rel) => import(pathToFileURL(path.join(pkg, ...rel.split('/'))).href)
const out = []
const check = (name, ok, detail) => { out.push({ name, ok: Boolean(ok), detail: String(detail ?? '') }) }

const memory = await importEntry('lib/modules/memory/memory.js')
const memoryRoot = path.join(pkg, 'lib/modules/memory/assets')
const dirs = memory.moduleDirCandidates()
const memoryEntries = ['console_api.py','graph.py','horon.lock.json','requirements.lock.txt','env.example','tag_plugins','horon-project','web','locale']
check('memory 候选 0/1 里没有任何资产（不回落源码树）', memoryEntries.every((rel) => !fs.existsSync(path.join(dirs[0], rel)) && !fs.existsSync(path.join(dirs[1], rel))), JSON.stringify(dirs))
check('memory 候选 2 = 安装包 assets 且存在', dirs[2] === memoryRoot && fs.existsSync(memoryRoot), JSON.stringify(dirs))
for (const rel of memoryEntries) {
  const p = memory.moduleFile(rel)
  check(`memory ${rel} → 安装包内且存在`, p === path.join(memoryRoot, rel) && fs.existsSync(p), p)
}
// 每个实际资产文件都在安装包内、且都可读
const allAssets = fs.readdirSync(path.join(pkg, 'lib/modules'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => {
    const root = path.join(pkg, 'lib/modules', d.name, 'assets')
    if (!fs.existsSync(root)) return []
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const abs = path.join(dir, e.name)
      return e.isDirectory() ? walk(abs) : [abs]
    })
    return walk(root)
  })
check('安装包内每个资产文件都可读且路径在包内', allAssets.length === 129 && allAssets.every((p) => p.startsWith(pkg + path.sep) && fs.statSync(p).size >= 0), `count=${allAssets.length}`)

const archify = await importEntry('lib/modules/archify/archify.js')
const aCands = archify.bundledSkillRootCandidates()
check('archify 候选 0/1 不存在', !fs.existsSync(aCands[0]) && !fs.existsSync(aCands[1]), JSON.stringify(aCands))
const skillRoot = archify.resolveBundledSkillRoot()
check('archify 解析到安装包 assets/skills', skillRoot === path.join(pkg, 'lib/modules/archify/assets/skills'), String(skillRoot))
const skillDir = await archify.resolveArchifySkillDir(null)
check('archify skill 目录在安装包内', skillDir === path.join(pkg, 'lib/modules/archify/assets/skills/archify') && fs.existsSync(path.join(skillDir, 'SKILL.md')), String(skillDir))

const shell = await importEntry('lib/modules/shell/shell.js')
const sCands = shell.skillCandidates()
check('shell 候选 0/1 不存在', !fs.existsSync(sCands[0]) && !fs.existsSync(sCands[1]), JSON.stringify(sCands))
const skillFile = shell.resolveSkillFile()
check('shell dsh-design 解析到安装包内', skillFile === path.join(pkg, 'lib/modules/shell/assets/skills/dsh-design/SKILL.md') && fs.existsSync(skillFile), String(skillFile))

// context-domains 的版本读法：从安装包内 context.js 向上找最近 package.json
const contextFile = path.join(pkg, 'lib/modules/context-domains/context.js')
let cur = path.dirname(contextFile), nearest = null
for (;;) { if (fs.existsSync(path.join(cur, 'package.json'))) { nearest = cur; break } const parent = path.dirname(cur); if (parent === cur) break; cur = parent }
const version = nearest === null ? null : JSON.parse(fs.readFileSync(path.join(nearest, 'package.json'), 'utf8')).version
check('context-domains 最近 package.json = 安装包根且 version=0.1.0', nearest === pkg && version === '0.1.0', JSON.stringify({ nearest, version }))

// 无 package.json 的极端路径：把 lib 复制到孤立目录，导入仍成功（readVersion 报 0.0.0，不抛）
const orphan = path.join(path.dirname(pkg), 'orphan-nopkgjson')
fs.rmSync(orphan, { recursive: true, force: true })
fs.cpSync(path.join(pkg, 'lib'), path.join(orphan, 'lib'), { recursive: true })
let orphanOk = false, orphanError = ''
try {
  const mod = await import(pathToFileURL(path.join(orphan, 'lib/modules/context-domains/context.js')).href)
  orphanOk = typeof mod.name === 'string'
} catch (e) { orphanError = String(e) }
check('安装包外无 package.json 时 context.js 仍能加载（版本回落不抛）', orphanOk, orphanError || 'loaded')

console.log(JSON.stringify(out, null, 1))
const bad = out.filter((x) => !x.ok)
console.log(`\n结果：${out.length - bad.length} PASS / ${bad.length} FAIL`)
process.exit(bad.length === 0 ? 0 : 1)
