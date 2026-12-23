// 漏项探测：到源码里搜对外标识，和 identifiers.json 对照。
// 只读，不改任何文件。用法：node probe-gaps.mjs <worktree-root>
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] ?? '.')
const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tools/contract-guard/identifiers.json'), 'utf8'),
)
const values = new Set([...manifest.immutable, ...manifest.mutable].map((e) => e.value))
const immutableValues = new Set(manifest.immutable.map((e) => e.value))
const listed = (v) => values.has(v)
const listedImmutable = (v) => immutableValues.has(v)

const fileLines = new Map()
function lineOf(rel, line) {
  const abs = path.join(ROOT, rel)
  if (!fs.existsSync(abs)) return null
  if (!fileLines.has(rel)) fileLines.set(rel, fs.readFileSync(abs, 'utf8').split(/\r?\n/))
  return fileLines.get(rel)[line - 1] ?? null
}
function candidate(label, rel, line, needle, category) {
  const text = lineOf(rel, line)
  const found = text !== null && text.includes(needle)
  console.log(
    `${listed(label) ? 'LISTED' : 'NOT-LISTED'}  ${label}  [${category}]  @ ${rel}:${line}  ${found ? '源码行命中' : '源码行未命中!'}`,
  )
  if (!found && text !== null) console.log(`    实际行: ${text.trim().slice(0, 160)}`)
  return { label, rel, line, found, listed: listed(label) }
}

console.log('=== 1) HTTP 路由前缀（8 个插件包）===')
for (const [label, rel, line, needle] of [
  ['/api/left-panel/state', 'packages/dsh-leftpanel/index.js', 36, '/api/left-panel/state'],
  ['/context-domains/api', 'packages/dsh-context-domains/lib/http.js', 15, '/context-domains/api'],
  ['/dsh-horon', 'packages/dsh-horon/index.js', 34, '/dsh-horon'],
  ['/dsh-archify-projects', 'packages/dsh-archify-projects/src/shared/protocol.ts', 19, '/dsh-archify-projects'],
  ['/api/credentials-vaultwarden', 'packages/dsh-credentials-vaultwarden/lib/http.js', 24, '/api/credentials-vaultwarden'],
  ['/api/plugin-updater/state', 'packages/dsh-plugin-updater/lib/http.js', 3, '/api/plugin-updater/state'],
]) candidate(label, rel, line, needle, 'http-route')

console.log('\n=== 2) 已知数据位置（8 个插件包）===')
for (const [label, rel, line, needle] of [
  ['$DSH_HOME/left-panel.json', 'packages/dsh-leftpanel/index.js', 128, 'left-panel.json'],
  ['$DSH_HOME/context-domains/', 'packages/dsh-context-domains/lib/paths.js', 13, 'context-domains'],
  ['$DSH_HOME/dsh-archify-projects/', 'packages/dsh-archify-projects/src/host/config.ts', 61, 'dsh-archify-projects'],
  ['~/.horon/', 'packages/dsh-horon/paths.js', 18, '.horon'],
  ['$DSH_HOME/state/credentials-vaultwarden/', 'packages/dsh-credentials-vaultwarden/lib/config.js', 104, 'credentials-vaultwarden'],
]) candidate(label, rel, line, needle, 'data-path')

console.log('\n=== 3) 清单外的持久化/路径候选（重点漏项）===')
const gaps = [
  candidate('horon:theme', 'packages/dsh-horon/web/theme.js', 9, 'horon:theme', 'localstorage-key'),
  candidate('archify-theme', 'packages/dsh-archify-projects/skills/archify/assets/template.html', 26, 'archify-theme', 'localstorage-key (生成物)'),
  candidate('archify-motion', 'packages/dsh-archify-projects/skills/archify/assets/template.html', 7136, 'archify-motion', 'localstorage-key (生成物)'),
  candidate('archify-rail-collapsed', 'packages/dsh-archify-projects/skills/archify/assets/template.html', 9386, 'archify-rail-collapsed', 'localstorage-key (生成物)'),
  candidate('archify-rail-placement', 'packages/dsh-archify-projects/skills/archify/assets/template.html', 9387, 'archify-rail-placement', 'localstorage-key (生成物)'),
  candidate('$DSH_HOME/.credentials.yaml', 'packages/dsh-credentials-vaultwarden/lib/config.js', 109, '.credentials.yaml', 'data-path (legacy 只读)'),
  candidate('docs/horon', 'packages/dsh-horon/project.js', 11, 'docs/horon', 'user-repo data dir'),
  candidate('~/horon', 'packages/dsh-horon/harness.js', 44, "'horon'", 'boundary: 上游仓库默认位置'),
  candidate('~/horon', 'packages/dsh-horon/local.js', 70, "'horon'", 'boundary: 上游仓库默认位置'),
  candidate('$DSH_HOME/skills', 'packages/dsh-context-domains/lib/skills.js', 16, "'skills'", 'boundary: DSH skill 根'),
  candidate('~/.agents/skills', 'packages/dsh-context-domains/lib/skills.js', 17, "'skills'", 'boundary: agent skill 根'),
]
const realGaps = gaps.filter((g) => !g.listed && g.found)
console.log(`\n清单外且源码命中的候选: ${realGaps.length} 个`)
for (const g of realGaps) console.log(`  - ${g.label} @ ${g.rel}:${g.line}`)

console.log('\n=== 4) localStorage 键全量搜索（packages/ 排除 test/docs/node_modules/dist）===')
const skip = new Set(['node_modules', 'test', 'tests', 'docs', 'dist', '.git', 'coverage'])
const exts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.html'])
const files = []
;(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (skip.has(entry.name)) continue
      walk(abs)
    } else if (exts.has(path.extname(entry.name))) files.push(abs)
  }
})(path.join(ROOT, 'packages'))
const keyHits = new Map()
for (const abs of files) {
  const rel = path.relative(ROOT, abs).split(path.sep).join('/')
  fs.readFileSync(abs, 'utf8')
    .split(/\r?\n/)
    .forEach((line, index) => {
      for (const m of line.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(\s*['"]([^'"]+)['"]/g)) {
        if (!keyHits.has(m[1])) keyHits.set(m[1], [])
        keyHits.get(m[1]).push(`${rel}:${index + 1}`)
      }
      for (const m of line.matchAll(/(?:var|const|let)\s+(\w*(?:KEY|STORAGE)\w*)\s*=\s*['"]([^'"]+)['"]/g)) {
        if (!/^(archify-|horon:|dsh-|dsh-mobile)/.test(m[2])) continue
        if (!keyHits.has(m[2])) keyHits.set(m[2], [])
        keyHits.get(m[2]).push(`${rel}:${index + 1}`)
      }
    })
}
for (const key of [...keyHits.keys()].sort()) {
  const hits = keyHits.get(key)
  console.log(`${listed(key) ? 'LISTED' : 'NOT-LISTED'}  ${JSON.stringify(key)}  ${hits.length} 处  例: ${hits[0]}`)
}

console.log('\n=== 5) skill 名（packages/**/SKILL.md frontmatter）===')
;(function findSkills(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue
      findSkills(abs)
    } else if (entry.name === 'SKILL.md') {
      const rel = path.relative(ROOT, abs).split(path.sep).join('/')
      const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/)
      const nameLine = lines.findIndex((l) => /^name:\s*/.test(l))
      const name = nameLine >= 0 ? lines[nameLine].replace(/^name:\s*/, '').trim() : '<无 name>'
      console.log(`${listed(name) ? 'LISTED' : 'NOT-LISTED'}  ${name}  @ ${rel}:${nameLine + 1}`)
    }
  }
})(path.join(ROOT, 'packages'))

console.log('\n=== 6) cockpit.page / sidebar 面板（8 个插件包）===')
for (const [key, rel, line] of [
  ['design-system', 'packages/dsh-design-system/src/client.js', 305],
  ['context-domains', 'packages/dsh-context-domains/client.js', 1817],
  ['context-domains-presets', 'packages/dsh-context-domains/client.js', 1829],
  ['dsh-horon', 'packages/dsh-horon/client.js', 22],
  ['horon-graph', 'packages/dsh-horon/client.js', 3132],
  ['horon-settings', 'packages/dsh-horon/client.js', 3146],
  ['horon-maintenance', 'packages/dsh-horon/client.js', 3160],
  ['plugin-updater', 'packages/dsh-plugin-updater/client/client.js', 735],
  ['credentials-vaultwarden', 'packages/dsh-credentials-vaultwarden/client/client.js', 22],
  ['archify-projects', 'packages/dsh-archify-projects/src/client/entry.tsx', 17],
  ['cockpit', 'packages/dsh-cockpit/client.js', 26, "'cockpit'"],
]) candidate(key, rel, line, key, 'cockpit-page-key / sidebar-panel-id')

console.log('\n=== 7) 移动插件（要搬走，单独一组，不在清单内）===')
for (const [label, rel, line, needle] of [
  ['/api/mobile/v1', 'packages/dsh-mobile-plugin/scripts/lib/mobile-route-table.mjs', 13, '/api/mobile/v1'],
  ['/api/relay', 'packages/dsh-mobile-plugin/lib/mobile/third-party-extensions.js', 105, '/api/relay'],
  ['$DSH_HOME/relay.json', 'packages/remote-engine/shared/paths.cjs', 21, 'relay.json'],
  ['$DSH_HOME/storages/mobile-plugin/remote-computers.json', 'packages/remote-engine/store.cjs', 23, 'remote-computers.json'],
  ['dsh-mobile-plugin.feedback.deviceId', 'packages/dsh-mobile-plugin/lib/client.js', 187, 'dsh-mobile-plugin.feedback.deviceId'],
  ['settings.section id mobile', 'packages/dsh-mobile-plugin/lib/client.js', 3158, "'mobile'"],
  ['dsh-mobile-kb skill', 'packages/dsh-mobile-plugin/config/agent-presets/standard/skills/dsh-mobile-kb/SKILL.md', 2, 'dsh-mobile-kb'],
  ['skill-authoring skill', 'packages/dsh-mobile-plugin/config/agent-presets/standard/skills/skill-authoring/SKILL.md', 2, 'skill-authoring'],
  ['preset standard', 'packages/dsh-mobile-plugin/config/agent-presets/standard/preset.yml', 1, 'name: Standard'],
]) {
  const text = lineOf(rel, line)
  console.log(`${text !== null && text.includes(needle) ? 'FOUND' : 'MISSING'}  ${label}  @ ${rel}:${line}`)
}

console.log('\n=== 8) 允许变组里列出的种类 ===')
for (const entry of manifest.mutable) console.log(`  ${entry.kind}: ${entry.value} @ ${entry.source.file}:${entry.source.line}`)

console.log('\nprobe-gaps: 完成（漏项是本探测的发现，不导致脚本非 0）')
