// 生成器产出的文件内容模板。
//
// 形状对齐已有的两个示例模块 modules/shell、modules/memory：
//   module.json / project.json / tsconfig.json / src/host/index.ts / src/client/*.tsx / README.md
// 以及本工作包新加的：AGENTS.md 与 node --test 测试。
// 改模板 = 改「以后新模块长什么样」，改完跑 `pnpm -s nx run tools:test`。
import { infoPath, rowId, rowName } from './naming.mjs'

const json = (value) => `${JSON.stringify(value, null, 2)}\n`

/** 清单：单一真源，字段见 tools/harness-manifest/module.schema.json。 */
export function renderModuleManifest({ id, name, description, label, order, component, exportName }) {
  return json({
    $schema: '../../tools/harness-manifest/module.schema.json',
    id,
    name,
    description,
    hostRows: [
      {
        subpath: id,
        id: rowId(id),
        entry: 'src/host/index.ts',
        config: {},
      },
    ],
    pages: [
      {
        key: rowId(id),
        label,
        order,
        component,
        export: exportName,
      },
    ],
    client: {
      slot: 'cockpit.page',
      inject: ['slots'],
    },
  })
}

/** 宿主行入口：声明行名 + inject，在 apply 里注册一条匿名只读路由。 */
export function renderHostEntry({ id }) {
  const row = rowId(id)
  const name = rowName(id)
  const route = infoPath(id)
  return `/**
 * dsh-harness/${id} — ${id} 模块的宿主行（生成器 add-module 的骨架）。
 *
 * 与 modules/shell、modules/memory 同形：最小职责是注册一条匿名只读路由，
 * 证明这一行真的被 Loader 加载并激活。真实宿主逻辑（数据目录、设置、读写）在 M2 迁入，
 * 副作用一律包在 ctx.effect 里，不要写在模块顶层。
 */
export const name = '${row}'

/** 需要 webServer 才能注册路由；loader 不需要 inject（V1 结论：ctx.get('loader') 随时可读）。 */
export const inject = ['webServer']

/** 这一行自己的匿名信息路由（演练与隔离装配验证用）。 */
export const INFO_PATH = '${route}'

interface ResponseLike {
  writeHead(status: number, headers: Record<string, string>): void
  end(body?: string): void
}

interface CtxLike {
  readonly webServer: { register(route: unknown): () => void }
  effect(fn: () => (() => void) | void, label?: string): unknown
}

export function apply(ctx: CtxLike): void {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: INFO_PATH,
        auth: 'anonymous',
        handler: (_request: unknown, response: ResponseLike) => {
          response.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          response.end(
            JSON.stringify({
              ok: true,
              module: '${id}',
              rowId: '${row}',
              rowName: '${name}',
            }),
          )
        },
      }),
    '${row}: info route',
  )
}
`
}

/**
 * 页面组件：最小 HTML + 一个 useState（顺带验证没把第二份 React 打进产物）。
 *
 * 不带行内样式字面量：`tools/design` 的设计门禁扫 `modules/<id>/src/client/**`
 * （规则 `no-inline-style-literal`），行内写死尺寸/颜色会让新模块一出生就红。
 * 需要留白或字号时用 class + 设计阶梯变量（`--sp-*` / `--fs-*`，见 libs/ui 的
 * ui-spec），不要写 `style={{ padding: '24px 28px' }}` 这种字面量。
 */
export function renderPageComponent({ moduleId, pageKey, componentName, title }) {
  const marker = `${moduleId}:${pageKey}`
  return `import { useState } from 'react'

/**
 * ${title}（生成器产出的页面骨架）。
 *
 * data-harness-page 的值是「模块 id:页面 key」：**模块自己的测试**按它找根元素（同模块多页也不会撞）。
 * 示例模块 modules/shell、modules/memory 是单页，用的是模块 id（data-harness-page="shell"）；
 * K13 的 Playwright 页面套件不看这个属性（它用 page-catalog.mjs 里的选择器，且只装八个旧包）。
 */
export function ${componentName}() {
  const [count, setCount] = useState(0)
  return (
    <section data-harness-page="${marker}">
      <h2>${title}</h2>
      <p data-harness-mark="${marker}">
        页面 key <code>${pageKey}</code> 已登记到 <code>cockpit.page</code>；真实内容在 M2 迁入。
      </p>
      <button type="button" data-harness-counter="${marker}" onClick={() => setCount((value) => value + 1)}>
        点击计数：{count}
      </button>
    </section>
  )
}
`
}

/** 模块的 tsconfig：继承 tsconfig.harness.json，开 JSX 与 DOM 类型。与 modules/shell 一致。 */
export function renderTsconfig() {
  return json({
    extends: '../../tsconfig.harness.json',
    compilerOptions: {
      jsx: 'react-jsx',
      types: [],
      lib: ['ES2022', 'DOM', 'DOM.Iterable'],
    },
    include: ['src/**/*.ts', 'src/**/*.tsx'],
  })
}

/** 模块的 Nx 项目：tags 写 type:module，targets 给 lint:design / typecheck / test / verify。 */
export function renderProjectJson({ id }) {
  return json({
    name: `mod-${id}`,
    $schema: '../../node_modules/nx/schemas/project-schema.json',
    projectType: 'library',
    sourceRoot: `modules/${id}`,
    tags: ['type:module', 'stack:typescript'],
    targets: {
      // 设计门禁：与 libs/ui、modules/shell 同形，只扫本项目的浏览器代码
      // （modules/<id>/src/client/**）。放在项目上而不是只靠根 `lint:design`，
      // 是为了让 CI 的 `nx affected -t lint:design` 能只跑改到的项目。
      'lint:design': {
        executor: 'nx:run-commands',
        options: {
          command: 'node ../../tools/design/cli.mjs lint --project . --fail',
          cwd: '{projectRoot}',
        },
      },
      typecheck: {
        executor: 'nx:run-commands',
        options: {
          command: `tsc -p modules/${id}/tsconfig.json`,
          cwd: '{workspaceRoot}',
        },
        cache: true,
        inputs: [
          '{projectRoot}/**/*',
          '{workspaceRoot}/tsconfig.harness.json',
          '{workspaceRoot}/tsconfig.base.json',
        ],
      },
      test: {
        executor: 'nx:run-commands',
        options: {
          command: `node --test modules/${id}/test`,
          cwd: '{workspaceRoot}',
        },
        cache: true,
        inputs: [
          '{projectRoot}/**/*',
          '{workspaceRoot}/packages/dsh-harness/cordis.patch.yml',
          '{workspaceRoot}/packages/dsh-harness/package.json',
          '{workspaceRoot}/packages/dsh-harness/src/generated/modules.ts',
        ],
      },
      verify: {
        executor: 'nx:noop',
        dependsOn: ['typecheck', 'test'],
        cache: false,
      },
    },
  })
}

/** 模块 README（与 modules/shell/README.md 同形）。 */
export function renderModuleReadme({ id, name, description, label, component, exportName }) {
  const route = infoPath(id)
  return `# modules/${id}（${name}）

${description}

- 清单：\`module.json\`（单一真源，字段见 \`tools/harness-manifest/module.schema.json\`）
- 宿主入口：\`src/host/index.ts\`（行 id \`${rowId(id)}\` / 行名 \`${rowName(id)}\`，匿名信息路由 \`${route}\`）
- 页面组件：\`${component}\`（导出 \`${exportName}\`，标签「${label}」，\`cockpit.page\` key \`${rowId(id)}\`）
- 测试：\`test/*.test.mjs\`（\`node --test\`，不需要启动 DSH）
- Nx：\`project.json\`（项目名 \`mod-${id}\`，\`type:module\`，只能依赖 \`type:shared\`）

## 怎么改

\`\`\`bash
# 改 module.json 后重生成装配产物（cordis.patch.yml / exports+files / src/generated/modules.ts）
pnpm -s nx run dsh-harness:manifest:write
# 只跑这个模块：类型检查 + 测试
pnpm -s nx run mod-${id}:verify
# 加页面
pnpm nx g tools:add-page ${id} <page-id>
\`\`\`
`
}

/** 模块 AGENTS.md：边界、数据目录、对外标识、测试命令（生成器的模板产物）。 */
export function renderModuleAgents({ id, name, pageKeys }) {
  const row = rowId(id)
  const rowNameText = rowName(id)
  const route = infoPath(id)
  const pages = pageKeys.map((key) => `\`${key}\``).join('、')
  return `# modules/${id} —— 给接手这个模块的 agent

\`${name}\` 模块。先读 \`../../AGENTS.md\`、\`../../modules/README.md\`、\`../../skills/harness/SKILL.md\`。

## 边界

- 只许依赖 \`type:shared\`（\`libs/*\`，例如 \`@dsh-harness/kernel\`）；**不许** import 旧插件包
  （\`packages/dsh-*\`）、别的模块或应用。模块之间也不许互相 import。
- 装配不写代码：宿主行与页面只登记在 \`module.json\`，由 \`tools/harness-manifest/generate.mjs\`
  写进 \`packages/dsh-harness/cordis.patch.yml\`、\`package.json\` 的 \`exports\`/\`files\`、
  \`src/generated/modules.ts\`。**不要手改那三份产物**；改完清单跑
  \`pnpm -s nx run dsh-harness:manifest:write\`，用 \`manifest:check\` 验。
- 页面只登记到 \`cockpit.page\` 插槽（\`module.json.client.slot\`）；不要注册侧栏入口或主面板。
- 浏览器端没有自己的模块：\`dsh-harness\` 只有一个浏览器入口（包根行），页面各自拆成
  \`client.<组件文件名>.js\` 按需块。组件文件名（不含扩展名）全仓唯一，改名要连清单一起改。
- 宿主入口可重入：初始化放在 \`apply\` 里、副作用包在 \`ctx.effect\`，模块顶层只放常量。

## 数据目录

- 运行时数据写 \`$DSH_HOME/dsh-harness/modules/${id}/\`（一个模块一个子目录，不写仓库内、不写 profile）。
- 路径不要自己拼：用共享内核 \`@dsh-harness/kernel\` 的 \`resolveModuleDataDir('${id}')\`
  （见 \`libs/kernel/src/data-dir.ts\`）。骨架现在不落盘任何数据。
- 测试不许读写真实的 \`~/.dsh\`；需要目录就传显式 \`{ env, home }\` 或用 \`os.tmpdir()\` 下的临时目录。

## 对外标识（发布后不能改）

| 标识 | 值 | 在哪 |
| --- | --- | --- |
| 行 id | \`${row}\` | \`module.json\` \`hostRows[].id\`（\`cordis.patch.yml\` 里用户按它单行开关） |
| 行名 | \`${rowNameText}\` | \`module.json\` \`hostRows[].subpath\`（\`package.json\` exports 的 \`./<subpath>\`） |
| 页面 key | ${pages} | \`module.json\` \`pages[].key\`（\`cockpit.page\` 插槽 key） |
| 匿名信息路由 | \`${route}\` | \`src/host/index.ts\` 的 \`INFO_PATH\` |
| 数据目录 | \`$DSH_HOME/dsh-harness/modules/${id}/\` | \`resolveModuleDataDir('${id}')\` |

改这些就是改对外契约：M2 迁移必须保持旧值；\`pnpm agent:verify\` 里的 \`contract-guard:verify\`
会扫 \`modules/**\`（\`tools/contract-guard/identifiers.json\`）。

## 测试命令

\`\`\`bash
pnpm -s nx run mod-${id}:verify            # 类型检查 + 本模块测试（node --test，不起 DSH）
pnpm -s nx run mod-${id}:test              # 只跑测试
pnpm -s nx run dsh-harness:build           # 清单 check → tsdown 宿主/浏览器构建 → 产物检查
pnpm -s nx run dsh-harness:manifest:check  # 生成物与模块清单一致
pnpm agent:verify                          # 全仓库 7 道门禁 + 基线 10 包的测试数（含 dsh-harness）
\`\`\`

- 测试只断言「清单 ↔ 文件 ↔ 装配产物」的契约与宿主行行为，**不启动 DSH**、不连网络、不写 \`~/.dsh\`。
- 驾驶舱整包页面测试（Playwright，K13）在 \`packages/dsh-harness/tests/pages/\`，需要起隔离 DSH；
  它只装八个旧插件包（\`start-dsh.mjs\` 的 PACKAGES）、且 \`page-catalog.mjs\` 要手写条目，
  所以**新加的页面不在那套基线里**，现在也录不到；等 M2 把模块真正装进驾驶舱再一起改。
- 删掉这个模块：\`pnpm nx g tools:remove-module ${id}\`（会一并重生成装配产物）。
`
}

/** 模块清单/装配契约测试。 */
export function renderModuleTest({ id }) {
  const row = rowId(id)
  const name = rowName(id)
  return [
    `// modules/${id}/test/${id}.module.test.mjs —— 清单与装配产物的契约（node --test，不需要启动 DSH）。`,
    `// 由生成器 tools/generators/add-module 产出；改 module.json 后先跑 \`pnpm -s nx run dsh-harness:manifest:write\`。`,
    "import assert from 'node:assert/strict'",
    "import fs from 'node:fs'",
    "import path from 'node:path'",
    "import test from 'node:test'",
    "import { fileURLToPath } from 'node:url'",
    '',
    `const MODULE_ID = '${id}'`,
    "const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')",
    "const rootDir = path.resolve(moduleDir, '../..')",
    '',
    "const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')",
    'const readJson = (rel) => JSON.parse(readText(rel))',
    '',
    "test('module.json 与目录名一致，宿主行与页面都指向真实文件', () => {",
    `  const manifest = readJson('modules/' + MODULE_ID + '/module.json')`,
    '  assert.equal(manifest.id, MODULE_ID)',
    "  assert.ok(manifest.hostRows.length >= 1, 'hostRows 不能为空')",
    '  const row = manifest.hostRows[0]',
    `  assert.equal(row.id, '${row}')`,
    `  assert.equal(row.subpath, '${id}')`,
    "  assert.ok(fs.existsSync(path.join(moduleDir, row.entry ?? 'src/host/index.ts')), '宿主入口文件不存在')",
    "  assert.ok(manifest.pages.length >= 1, 'pages 里至少要有一个页面')",
    '  for (const page of manifest.pages) {',
    '    const component = path.join(moduleDir, page.component)',
    '    assert.ok(fs.existsSync(component), \'页面组件不存在：\' + page.component)',
    "    const source = fs.readFileSync(component, 'utf8')",
    "    assert.ok(source.includes('export function ' + page.export + '('), '组件缺少导出 ' + page.export)",
    "    assert.ok(source.includes('data-harness-page=\"' + MODULE_ID + ':' + page.key + '\"'), '组件缺少根元素标记')",
    '  }',
    '})',
    '',
    "test('装配产物里有这个模块的行与页面（清单改了要重生成）', () => {",
    "  const patch = readText('packages/dsh-harness/cordis.patch.yml')",
    `  assert.ok(patch.includes('- id: ${row}'), 'cordis.patch.yml 缺行 ${row}')`,
    `  assert.ok(patch.includes('name: ${name}'), 'cordis.patch.yml 缺行名 ${name}')`,
    "  const generated = readText('packages/dsh-harness/src/generated/modules.ts')",
    `  assert.ok(generated.includes('"id":"' + MODULE_ID + '"'), 'src/generated/modules.ts 缺模块 ' + MODULE_ID)`,
    "  const manifest = readJson('modules/' + MODULE_ID + '/module.json')",
    '  for (const page of manifest.pages) {',
    "    assert.ok(generated.includes('\"key\":\"' + page.key + '\"'), 'src/generated/modules.ts 缺页面 ' + page.key)",
    '  }',
    "  const harnessPkg = readJson('packages/dsh-harness/package.json')",
    `  assert.equal(harnessPkg.exports['./' + MODULE_ID], './lib/modules/' + MODULE_ID + '/${id}.js')`,
    "  assert.ok((harnessPkg.files ?? []).includes('lib'), 'package.json files 缺 lib')",
    '})',
    '',
  ].join('\n')
}

/** 宿主行行为测试：直接 import src/host/index.ts（Node 26 直接跑 .ts），用假 ctx 断言路由与响应。 */
export function renderHostTest({ id }) {
  const row = rowId(id)
  const name = rowName(id)
  const route = infoPath(id)
  return [
    `// modules/${id}/test/${id}.host.test.mjs —— 宿主行的行为（node --test，不需要启动 DSH）。`,
    '// 由生成器 tools/generators/add-module 产出：import 宿主入口本身（Node 26 直接跑 .ts），用假 ctx 断言。',
    "import assert from 'node:assert/strict'",
    "import path from 'node:path'",
    "import test from 'node:test'",
    "import { fileURLToPath, pathToFileURL } from 'node:url'",
    '',
    `const MODULE_ID = '${id}'`,
    "const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')",
    "const host = await import(pathToFileURL(path.join(moduleDir, 'src/host/index.ts')).href)",
    '',
    'function fakeCtx() {',
    '  const routes = []',
    '  const effects = []',
    '  return {',
    '    routes,',
    '    effects,',
    '    ctx: {',
    '      webServer: {',
    '        register(route) {',
    '          routes.push(route)',
    "          return () => {}",
    '        },',
    '      },',
    '      effect(fn, label) {',
    '        effects.push({ label, dispose: fn() })',
    "        return () => {}",
    '      },',
    '    },',
    '  }',
    '}',
    '',
    'function callHandler(route) {',
    '  const chunks = []',
    '  const response = {',
    '    status: null,',
    '    headers: null,',
    '    writeHead(status, headers) {',
    '      this.status = status',
    '      this.headers = headers',
    '    },',
    '    end(body) {',
    "      chunks.push(body ?? '')",
    '    },',
    '  }',
    "  route.handler({ method: 'GET', url: host.INFO_PATH }, response)",
    "  return { status: response.status, headers: response.headers, body: chunks.join('') }",
    '}',
    '',
    "test('宿主行声明行名、inject 与信息路由', () => {",
    `  assert.equal(host.name, '${row}')`,
    "  assert.deepEqual(host.inject, ['webServer'])",
    `  assert.equal(host.INFO_PATH, '${route}')`,
    '})',
    '',
    "test('apply 注册一条匿名只读路由，并通过 ctx.effect 可清理', () => {",
    '  const { routes, effects, ctx } = fakeCtx()',
    '  host.apply(ctx)',
    '  assert.equal(routes.length, 1)',
    '  const route = routes[0]',
    "  assert.equal(route.kind, 'exact')",
    `  assert.equal(route.path, '${route}')`,
    "  assert.equal(route.auth, 'anonymous')",
    '  assert.equal(effects.length, 1)',
    "  assert.equal(typeof effects[0].dispose, 'function')",
    '  const { status, headers, body } = callHandler(route)',
    '  assert.equal(status, 200)',
    "  assert.equal(headers['content-type'], 'application/json; charset=utf-8')",
    '  assert.deepEqual(JSON.parse(body), {',
    '    ok: true,',
    `    module: '${id}',`,
    `    rowId: '${row}',`,
    `    rowName: '${name}',`,
    '  })',
    '})',
    '',
  ].join('\n')
}

/** add-page 产出的页面测试：清单登记 + 组件文件 + 装配产物。 */
export function renderPageTest({ moduleId, pageKey, component, exportName, title }) {
  return [
    `// modules/${moduleId}/test/${pageKey}.page.test.mjs —— 页面登记与装配产物的契约（node --test）。`,
    '// 由生成器 tools/generators/add-page 产出；改 module.json 后先跑 `pnpm -s nx run dsh-harness:manifest:write`。',
    "import assert from 'node:assert/strict'",
    "import fs from 'node:fs'",
    "import path from 'node:path'",
    "import test from 'node:test'",
    "import { fileURLToPath } from 'node:url'",
    '',
    `const MODULE_ID = '${moduleId}'`,
    `const PAGE_KEY = '${pageKey}'`,
    `const COMPONENT = '${component}'`,
    `const EXPORT_NAME = '${exportName}'`,
    "const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')",
    "const rootDir = path.resolve(moduleDir, '../..')",
    '',
    "const readText = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')",
    '',
    "test('module.json 登记了这个页面，组件文件与导出对得上', () => {",
    `  const manifest = JSON.parse(readText('modules/' + MODULE_ID + '/module.json'))`,
    '  const page = manifest.pages.find((item) => item.key === PAGE_KEY)',
    "  assert.ok(page, 'module.json 缺页面 ' + PAGE_KEY)",
    '  assert.equal(page.component, COMPONENT)',
    '  assert.equal(page.export, EXPORT_NAME)',
    `  assert.equal(page.label, '${title}')`,
    "  assert.equal(typeof page.order, 'number')",
    "  const source = readText('modules/' + MODULE_ID + '/' + COMPONENT)",
    "  assert.ok(source.includes('export function ' + EXPORT_NAME + '('), '组件缺少导出 ' + EXPORT_NAME)",
    "  assert.ok(source.includes('data-harness-page=\"' + MODULE_ID + ':' + PAGE_KEY + '\"'), '组件缺少根元素标记')",
    '})',
    '',
    "test('装配产物里有这个页面（清单改了要重生成）', () => {",
    "  const generated = readText('packages/dsh-harness/src/generated/modules.ts')",
    "  assert.ok(generated.includes('\"key\":\"' + PAGE_KEY + '\"'), 'src/generated/modules.ts 缺页面 ' + PAGE_KEY)",
    "  assert.ok(generated.includes('\"component\":\"' + COMPONENT + '\"'), 'src/generated/modules.ts 缺组件路径')",
    '})',
    '',
  ].join('\n')
}
