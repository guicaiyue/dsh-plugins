/**
 * SH2 检查 · 新旧选择器对照（只读）。
 *
 * 旧包 `packages/dsh-cockpit/client.js` 的 `.dwc-*` 类名与 `data-dsh-cockpit` 属性>,
 * 逐个对照新实现 `modules/shell/src/client/cockpit/**`：
 *   - 旧的类名必须全部还在（K13 baseline 的 `.dwc-root` / `.dwc-tab` / `.dwc-content` 依赖）；
 *   - `data-dsh-cockpit` 根属性还在；
 *   - 新加的类名（`dwc-missing`）与 data 属性逐条列出；
 *   - 明确记录两处「改了但不是 K13 选择器」的差异：`<style>` 的标记属性
 *     （旧 `data-dsh-cockpit` → 新 `data-dsh-harness-cockpit`）与 locale 命名空间
 *     （旧 `dsh-cockpit` → 新 `dsh-harness:cockpit`）。
 *
 * 用法：node selectors-probe.mjs <repo-root>
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const repo = process.argv[2]
if (!repo) {
  console.error('用法：node selectors-probe.mjs <repo-root>')
  process.exit(2)
}
const oldSource = fs.readFileSync(path.join(repo, 'packages/dsh-cockpit/client.js'), 'utf8')
const newDir = path.join(repo, 'modules/shell/src/client/cockpit')
const newSource = fs
  .readdirSync(newDir)
  .filter((name) => /\.(ts|tsx)$/.test(name))
  .sort()
  .map((name) => fs.readFileSync(path.join(newDir, name), 'utf8'))
  .join('\n')

const classes = (text) => [...new Set(text.match(/dwc-[a-z-]+/g) ?? [])].sort()
const attrs = (text) => [...new Set(text.match(/data-[a-z-]+/g) ?? [])].sort()
const oldClasses = classes(oldSource)
const newClasses = classes(newSource)
const missing = oldClasses.filter((name) => !newClasses.includes(name))
const added = newClasses.filter((name) => !oldClasses.includes(name))
const oldAttrs = attrs(oldSource)
const newAttrs = attrs(newSource)

console.log(`旧包 .dwc-* 类名：${oldClasses.join(', ')}`)
console.log(`新实现 .dwc-* 类名：${newClasses.join(', ')}`)
assert.deepEqual(missing, [], `新实现缺旧类名：${missing.join(', ')}`)
assert.ok(newClasses.includes('dwc-root') && newClasses.includes('dwc-tab') && newClasses.includes('dwc-content'), 'K13 的 .dwc-root/.dwc-tab/.dwc-content 必须在')
assert.ok(newSource.includes('data-dsh-cockpit'), '根属性 data-dsh-cockpit 必须在')
assert.ok(oldAttrs.every((attr) => newAttrs.includes(attr)), '旧的 data-* 属性必须在')
console.log(`PASS 旧类名全在；新加：${added.join(', ') || '(无)'}`)
console.log(`旧 data-*：${oldAttrs.join(', ')}；新 data-*：${newAttrs.join(', ')}`)

// 记录两处已变、但不属于 K13 入口选择器的东西（必须逐条能解释）。
const oldStyleAttr = /setAttribute\('data-dsh-cockpit'/.test(oldSource)
const newStyleAttr = /setAttribute\('data-dsh-harness-cockpit'/.test(newSource)
const oldLocale = /const NS = 'dsh-cockpit'/.test(oldSource)
const newLocale = /LOCALE_NAMESPACE = 'dsh-harness:cockpit'/.test(newSource)
console.log(`NOTE style 标记属性：旧 data-dsh-cockpit=${oldStyleAttr} → 新 data-dsh-harness-cockpit=${newStyleAttr}（K13 不选它；新样式仍挂在 document.head）`)
console.log(`NOTE locale 命名空间：旧 dsh-cockpit=${oldLocale} → 新 dsh-harness:cockpit=${newLocale}（不与旧包同时装时无影响）`)
console.log('PASS 选择器对照完成')
