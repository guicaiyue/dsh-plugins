// 浏览器侧构建：DSH 只认一个浏览器模块（dsh-harness/client），页面各拆成一个
// `client.<名字>.js` 按需块。照 M0 V3 的结论，tsdown 开箱产物不符合 DSH 的加载约定，
// 所以这里自带三件事（都放在 renderChunk 里：只有那里拿得到 imports/dynamicImports）：
//   1. 块名 `client.[name].js`，且与入口同目录；
//   2. 把 rolldown 的同步块引用改写成 `require.async(...)`；
//   3. 给每个产物套 `window.__ModuleLoader__.load({id, chunk?, deps?, factory})` 壳。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'
import { RolldownMagicString } from 'rolldown'

const pkgDir = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(pkgDir, '../..')
const modulesRoot = path.join(rootDir, 'modules')

const PLUGIN_ID = 'dsh-harness'
const ENTRY_FILE = 'client.js'

/**
 * 宿主模块表（baseline externals）—— 与 packages/dsh-archify-projects/tsdown.config.ts 同源。
 * 这些模块由宿主提供，打进去就是第二份 React（实测后果：页面整块白屏 / Invalid hook call）。
 */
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

/** 与 dsh-client-modules 的 CLIENT_CHUNK_FILE 同形：DSH 只服务这种块文件名。 */
const CLIENT_CHUNK_FILE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/

/**
 * rolldown 把源码里的 `import()` 拆成块后，在 CJS 产物里写成
 * `Promise.resolve().then(() => require("./client.<名字>.js"))`。
 * DSH 的模块表对未注册块的同步 require 直接抛错，按需加载必须走 `require.async`。
 */
const CJS_LAZY_CHUNK_IMPORT =
  /Promise\.resolve\(\)\.then\(\(\) => require\("(\.\/client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js)"\)\)/g

function readModules() {
  return fs
    .readdirSync(modulesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((dir) => fs.existsSync(path.join(modulesRoot, dir, 'module.json')))
    .sort()
    .map((dir) => ({ dir, manifest: JSON.parse(fs.readFileSync(path.join(modulesRoot, dir, 'module.json'), 'utf8')) }))
}

/**
 * 内存里的虚拟模块 `virtual:harness-client-pages`：把每个清单页面映射到它的组件文件，
 * 生成字面量 `import()`，让 rolldown 拆成按需块。这样 packages/dsh-harness 的源码里
 * 不出现对 modules/* 的静态 import（type:app 不 import 模块的边界规则）。
 */
function virtualPages() {
  const VIRTUAL_ID = '\0virtual:harness-client-pages'
  return {
    name: 'dsh-harness-virtual-pages',
    resolveId(id) {
      if (id === 'virtual:harness-client-pages') return VIRTUAL_ID
      return null
    },
    load(id) {
      if (id !== VIRTUAL_ID) return null
      const lines = ['export const pageLoaders = {']
      for (const { dir, manifest } of readModules()) {
        for (const page of manifest.pages ?? []) {
          const abs = path.join(modulesRoot, dir, page.component)
          lines.push(`  ${JSON.stringify(`${manifest.id}:${page.key}`)}: () => import(${JSON.stringify(abs)}),`)
        }
      }
      lines.push('}', '')
      return lines.join('\n')
    },
  }
}

/**
 * 内存里的虚拟模块 `virtual:harness-client-modules`：把每个模块的**非页面**浏览器贡献
 * （约定 `modules/<id>/src/client/install.ts` 导出 `install(ctx)`，例如驾驶舱）静态收进入口。
 *
 * 为什么必须有这条通道：一个包只能有一个浏览器入口（M0 V1），而 `type:app` 不许静态 import
 * `type:module`；清单的 `pages` 又只收「页面」（每页拆一个按需块，`bundle.test.mjs` 按它数
 * `require.async` 的次数）。驾驶舱是页面容器而不是页，所以走这个构建期虚拟模块，
 * 由入口按生成的 `MODULES` 顺序调用各模块的 `install(ctx)`。
 *
 * 只读文件系统，不 import 模块源码；没写 `src/client/install.ts` 的模块直接跳过。
 */
function virtualModuleClients() {
  const VIRTUAL_ID = '\0virtual:harness-client-modules'
  return {
    name: 'dsh-harness-virtual-clients',
    resolveId(id) {
      if (id === 'virtual:harness-client-modules') return VIRTUAL_ID
      return null
    },
    load(id) {
      if (id !== VIRTUAL_ID) return null
      const entries = readModules()
        .map(({ dir, manifest }) => ({
          id: manifest.id,
          file: path.join(modulesRoot, dir, 'src/client/install.ts'),
        }))
        .filter((entry) => typeof entry.id === 'string' && fs.existsSync(entry.file))
      const lines = entries.map((entry, index) => `import * as client${index} from ${JSON.stringify(entry.file)}`)
      lines.push('export const moduleClients = {')
      for (const [index, entry] of entries.entries()) {
        lines.push(`  ${JSON.stringify(entry.id)}: client${index},`)
      }
      lines.push('}', '')
      return lines.join('\n')
    },
  }
}

/**
 * DSH 模块加载壳 + require.async 改写。
 *
 * 守卫口径（M0 检查确认的修法）：只在「某个动态块一次都没被改写」时报错。
 * 不能拿「改写次数」和「去重后的动态块数」比 —— 同一个页面被两处 import() 引用时
 * 会有 2 个块、3 次改写，那种比较会误报并让构建失败。
 */
function dshModuleLoader() {
  return {
    name: 'dsh-module-loader',
    renderChunk(code, chunk) {
      const imports = chunk.imports ?? []
      const dynamicImports = chunk.dynamicImports ?? []
      const chunkImports = imports.filter((file) => CLIENT_CHUNK_FILE.test(file))
      const dynamicChunkImports = dynamicImports.filter((file) => CLIENT_CHUNK_FILE.test(file))

      const fields = [`id:${JSON.stringify(PLUGIN_ID)}`]
      if (chunk.fileName !== ENTRY_FILE) fields.push(`chunk:${JSON.stringify(chunk.fileName)}`)
      if (chunkImports.length > 0) fields.push(`deps:${JSON.stringify(chunkImports.map((file) => `./${file}`))}`)

      // 用 RolldownMagicString 而不是字符串拼接：rolldown 会据此合成正确的 sourcemap。
      const out = new RolldownMagicString(code)
      out.prepend(
        `window.__ModuleLoader__.load({${fields.join(',')},factory:(require)=>{`
          + 'var module={exports:{}};var exports=module.exports;'
          + 'Object.defineProperty(exports,Symbol.toStringTag,{value:"Module"});\n',
      )
      out.append('\n\treturn module.exports;\n}});\n')

      const rewrittenFiles = new Set()
      for (const match of code.matchAll(CJS_LAZY_CHUNK_IMPORT)) {
        const start = match.index ?? 0
        out.overwrite(start, start + match[0].length, `require.async(${JSON.stringify(match[1])})`)
        rewrittenFiles.add(match[1].slice(2))
      }
      const missed = dynamicChunkImports.filter((file) => !rewrittenFiles.has(file))
      if (missed.length > 0) {
        throw new Error(
          `dsh-module-loader: ${chunk.fileName} 有动态块没有被改写成 require.async：`
            + `${JSON.stringify(missed)}（动态块：${JSON.stringify(dynamicChunkImports)}，已改写：${JSON.stringify([...rewrittenFiles])}）`,
        )
      }
      return out
    },
  }
}

export default defineConfig({
  entry: { client: path.join(pkgDir, 'src/client/entry.tsx') },
  outDir: path.join(pkgDir, 'dist'),
  format: 'cjs',
  target: 'es2022',
  sourcemap: true,
  minify: false,
  clean: false,
  dts: false,
  deps: { neverBundle: BASELINE_EXTERNALS },
  inputOptions: { platform: 'browser' },
  outExtensions: () => ({ js: '.js' }),
  outputOptions: {
    entryFileNames: 'client.js',
    chunkFileNames: 'client.[name].js',
  },
  plugins: [virtualPages(), virtualModuleClients(), dshModuleLoader()],
})
