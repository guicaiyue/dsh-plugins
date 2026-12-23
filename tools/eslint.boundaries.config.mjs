// 共享的 monorepo 边界检查，由根脚本 `pnpm run lint:boundaries` 调用。
// 包内 lint（如 archify 的 eslint.config.js）不在这里，保持各包技术栈自洽。
import nx from '@nx/eslint-plugin'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      // 只有真正的构建产物才排除：archify 的 lib/ 是 tsdown 产物（包内 .gitignore 已忽略）。
      // 其它包的 lib/ 是手写的宿主源码，必须进边界检查，不能再用 `**/lib/**` 一刀切。
      'packages/dsh-archify-projects/lib/**',
      '**/coverage/**',
      '**/.nx/**',
      '**/.open-design/**',
      '**/skills/**',
      // apps/mobile 的原生工程目录（Kotlin/Swift/XML 等，无 JS 源码）；runtime:build 生成的 JS 资产
      // 落在 android/app/src/main/assets/runtime/，属于构建产物，不入边界检查。apps 源码仍然全量检查。
      'apps/mobile/android/**',
      'apps/mobile/ios/**',
    ],
  },
  ...nx.configs['flat/base'],
  {
    files: [
      'packages/**/*.{js,mjs,cjs,jsx,ts,tsx}',
      'apps/**/*.{js,mjs,cjs,jsx,ts,tsx}',
      'modules/**/*.{js,mjs,cjs,jsx,ts,tsx}',
      'libs/**/*.{js,mjs,cjs,jsx,ts,tsx}',
    ],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    // 这里只做模块边界，不跑 react 规则；注册插件是为了让 app 源码里
    // `// eslint-disable-next-line react-hooks/exhaustive-deps`（给 app 自身 lint 用）
    // 能解析到规则，而不是被 ESLint 当作「Definition for rule not found」报错。
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: false,
          allow: [
            // 两个兼容入口（packages/dsh-mobile-plugin/scripts/lib/*.mjs）按设计用相对路径
            // re-export packages/devtools（type:shared）。旧 `**/lib/**` 把它们一起藏起来了；
            // 排除收窄后它们进入检查，这里只放行这两个精确的 import 串，文件本身仍被检查。
            // 改成包名导入留给后续工作包（不在 K2 地界）。
            '^\\.\\./\\.\\./\\.\\./devtools/src/repo-root\\.mjs$',
            '^\\.\\./\\.\\./\\.\\./devtools/src/version-bump\\.mjs$',
          ],
          // 依赖方向（每条都只允许 type:shared）：
          // - type:app   应用 / 合包外壳（含 packages/dsh-harness）：只声明依赖，不 import 模块；
          //              模块装配靠补丁行（cordis.patch.yml），不在代码里静态引用。
          // - type:plugin 插件包：保持可独立安装，不依赖别的插件包或模块。
          // - type:module 业务模块：只依赖共享件，模块之间不许互相 import。
          // - type:shared 共享件：只依赖共享件，不许反向依赖 module 或 plugin。
          // 运行时不能用 workspace:*（DSH 市场按 git 子目录安装），所以共享包必须是可发布的独立 npm 包。
          depConstraints: [
            {
              sourceTag: 'type:app',
              onlyDependOnLibsWithTags: ['type:shared'],
            },
            {
              sourceTag: 'type:plugin',
              onlyDependOnLibsWithTags: ['type:shared'],
            },
            {
              sourceTag: 'type:module',
              onlyDependOnLibsWithTags: ['type:shared'],
            },
            {
              sourceTag: 'type:shared',
              onlyDependOnLibsWithTags: ['type:shared'],
            },
          ],
        },
      ],
    },
  },
]
