// 宿主侧构建：根行 src/index.ts → lib/index.js；每个模块行入口 → lib/modules/<id>/<subpath>.js。
// 入口表来自 modules/*/module.json（单一真源），不手写模块列表。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'

const pkgDir = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(pkgDir, '../..')
const modulesRoot = path.join(rootDir, 'modules')

function readModules() {
  return fs
    .readdirSync(modulesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((dir) => fs.existsSync(path.join(modulesRoot, dir, 'module.json')))
    .sort()
    .map((dir) => ({ dir, manifest: JSON.parse(fs.readFileSync(path.join(modulesRoot, dir, 'module.json'), 'utf8')) }))
}

const entries = { index: path.join(pkgDir, 'src/index.ts') }
for (const { dir, manifest } of readModules()) {
  for (const row of manifest.hostRows ?? []) {
    const entryFile = row.entry ?? 'src/host/index.ts'
    entries[`modules/${manifest.id}/${row.subpath}`] = path.join(modulesRoot, dir, entryFile)
  }
}

export default defineConfig({
  entry: entries,
  outDir: path.join(pkgDir, 'lib'),
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  sourcemap: true,
  minify: false,
  // 构建脚本先清掉 lib/ 与 dist/；两份配置都写自己的目录，这里不再 clean，避免互相清掉。
  clean: false,
  dts: false,
  outExtensions: () => ({ js: '.js' }),
  outputOptions: {
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
  },
})
