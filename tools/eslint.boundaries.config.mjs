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
      '**/lib/**',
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
          allow: [],
          // 插件包之间互不依赖（保持可独立安装）；共享包将来用 type:shared 标记。
          // 应用（apps/*）只能依赖共享包，不能反向依赖插件包或其它应用。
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
              sourceTag: 'type:shared',
              onlyDependOnLibsWithTags: ['type:shared'],
            },
          ],
        },
      ],
    },
  },
]
