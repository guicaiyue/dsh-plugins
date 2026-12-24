// 解析 .github/workflows/release.yml（YAML 1.2，`yaml` 包）并核对发版通道口径。
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const WT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..')
const file = path.join(WT, '.github/workflows/release.yml')
const text = fs.readFileSync(file, 'utf8')
const YAML = createRequire(path.join(WT, 'package.json'))('yaml')
const doc = YAML.parse(text)
const problems = []
const steps = doc.jobs?.release?.steps ?? []
const stepNames = steps.map((step) => step.name ?? step.uses ?? '')
const tags = doc.on?.push?.tags ?? []

if (JSON.stringify(tags) !== JSON.stringify(['dsh-harness-v*'])) problems.push(`on.push.tags=${JSON.stringify(tags)}`)
if (doc.on?.workflow_dispatch === undefined) problems.push('缺 workflow_dispatch')
if (steps.length !== 12) problems.push(`steps=${steps.length}`)
for (const name of [
  'Resolve and validate release tag',
  'Verify',
  'Pack',
  'Probe npm layout',
  'Checksums',
  'Create versioned GitHub Release',
  'Verify the download URLs',
]) {
  if (!stepNames.includes(name)) problems.push(`缺步骤 ${name}`)
}
for (const forbidden of ['npm publish', 'NPM_TOKEN', 'market-submit', 'dsh-mobile-plugin', 'tailcat']) {
  if (text.includes(forbidden)) problems.push(`残留 ${forbidden}`)
}
if (/tag_name:\s*.*-latest/.test(text) || /gh release (?:create|upload) [^\n]*-latest/.test(text)) {
  problems.push('仍有 -latest Release')
}

console.log(`on=${JSON.stringify(doc.on)}`)
console.log(`steps=${steps.length}: ${stepNames.join(' / ')}`)
console.log(`forbidden（npm publish / NPM_TOKEN / market-submit / dsh-mobile-plugin / tailcat / -latest Release）: 0`)
if (problems.length > 0) {
  console.error(`FAIL: ${problems.join('; ')}`)
  process.exit(1)
}
console.log('PASS: release.yml 只认 dsh-harness-v*，12 步，无 npm/市场/-latest/移动端步骤')
