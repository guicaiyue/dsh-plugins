/**
 * 客户端构建内联自证：用 tsdown 以 harness 的 baseline externals 打两个最小入口。
 *
 * 1) `client` 入口（import 根入口的 Dialog/Button）：产物必须
 *    - 含 ui-react 自己的代码（ds-dialog__scrim / dsh-ds），
 *    - 把 react / react/jsx-runtime / react-dom / 宿主 primitives 全部外部化（require(...)），
 *    - 不含 React 实现标记（打进第二份 React 会白屏），
 *    - 不含 UI_REACT_CSS（根入口不引 styles，页面块与入口块不共享模块）。
 * 2) `styles` 入口（只 import @dsh-harness/ui-react/styles）：产物必须
 *    - 含限域 CSS 与注入函数，
 *    - 不含任何 require("react") / require("react-dom") / 宿主 require（styles.ts 是纯字符串）。
 *
 * 失败时保留临时目录并打印路径；成功时清理。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = resolve(fileURLToPath(new URL('.', import.meta.url)))
const repoRoot = resolve(scriptDir, '../../..')
const packageRoot = resolve(scriptDir, '..')
const bin = join(repoRoot, 'node_modules/.bin/tsdown')

const BASELINE_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
]

const REACT_MARKERS = ['react.transitional.element', 'ReactCurrentDispatcher', 'REACT_ELEMENT_TYPE']

const tmp = mkdtempSync(join(tmpdir(), 'ui-react-inline-'))
const outDir = join(tmp, 'out')
const clientEntry = join(tmp, 'client-entry.tsx')
const stylesEntry = join(tmp, 'styles-entry.ts')
const configFile = join(tmp, 'tsdown.config.mjs')

writeFileSync(
  clientEntry,
  `import { Button, Dialog } from ${JSON.stringify(join(packageRoot, 'src/index.ts'))}

export function App() {
  return (
    <Dialog open title="内联检查" onClose={() => {}}>
      <Button>确认</Button>
    </Dialog>
  )
}
`,
)

writeFileSync(
  stylesEntry,
  `import { UI_REACT_CSS, UI_REACT_STYLE_ID, injectUIReactStyles } from ${JSON.stringify(join(packageRoot, 'src/styles.ts'))}

export { UI_REACT_CSS, UI_REACT_STYLE_ID, injectUIReactStyles }
`,
)

writeFileSync(
  configFile,
  `export default {
  entry: { client: ${JSON.stringify(clientEntry)}, styles: ${JSON.stringify(stylesEntry)} },
  outDir: ${JSON.stringify(outDir)},
  format: 'cjs',
  target: 'es2022',
  sourcemap: false,
  minify: false,
  clean: true,
  dts: false,
  deps: { neverBundle: ${JSON.stringify(BASELINE_EXTERNALS)} },
  inputOptions: { platform: 'browser' },
  outExtensions: () => ({ js: '.js' }),
  outputOptions: { entryFileNames: '[name].js' },
}
`,
)

const failures = []
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok  ${label}`)
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`)
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

let exitCode = 0
try {
  execFileSync(bin, ['--config', configFile, '--logLevel', 'error'], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const clientFile = join(outDir, 'client.js')
  const stylesFile = join(outDir, 'styles.js')
  check('client.js 与 styles.js 均产出', existsSync(clientFile) && existsSync(stylesFile))
  if (!existsSync(clientFile) || !existsSync(stylesFile)) throw new Error('产物缺失')

  const client = readFileSync(clientFile, 'utf8')
  const styles = readFileSync(stylesFile, 'utf8')

  console.log('client 入口（页面块）:')
  check('含 ui-react 自身代码（ds-dialog__scrim）', client.includes('ds-dialog__scrim'))
  check('Dialog portal 根带 dsh-ds', client.includes('dsh-ds'))
  check('外部化 react', /require\(["']react["']\)/.test(client))
  check('外部化 react/jsx-runtime', /require\(["']react\/jsx-runtime["']\)/.test(client))
  check('外部化 react-dom（createPortal）', /require\(["']react-dom["']\)/.test(client))
  check(
    '外部化宿主 primitives（包根，无子路径）',
    /require\(["']@deepseek-ai\/dsh-client-ui-primitives["']\)/.test(client)
      && !/@deepseek-ai\/dsh-client-ui-primitives\/(client|src\/)/.test(client),
  )
  for (const marker of REACT_MARKERS) {
    check(`不含 React 实现标记 ${marker}`, !client.includes(marker))
  }
  check('不含 UI_REACT_CSS 源码（根入口不引 styles）', !client.includes('dsh-ds-spin') && !client.includes('dsh-ui-react-styles'))

  console.log('styles 入口（只取 @dsh-harness/ui-react/styles）:')
  check('含限域 CSS（.dsh-ds .ds-drawer__scrim）', styles.includes('.dsh-ds .ds-drawer__scrim'))
  check('含动画前缀 dsh-ds-spin', styles.includes('dsh-ds-spin'))
  check('含注入函数（幂等 <style id>）', styles.includes('dsh-ui-react-styles'))
  check('不含 react require', !/require\(["']react["']\)/.test(styles))
  check('不含 react-dom require', !/require\(["']react-dom["']\)/.test(styles))
  check('不含宿主 primitives require', !/require\(["']@deepseek-ai\/dsh-client-ui-primitives["']\)/.test(styles))

  if (failures.length > 0) throw new Error(`${failures.length} 项检查失败`)
  console.log('client inline check passed')
} catch (error) {
  exitCode = 1
  console.error(`client inline check failed: ${error instanceof Error ? error.message : String(error)}`)
  console.error(`临时目录保留在：${tmp}`)
} finally {
  if (exitCode === 0) rmSync(tmp, { recursive: true, force: true })
}
process.exit(exitCode)
