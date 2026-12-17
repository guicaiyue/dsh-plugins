// 共享的 monorepo 边界检查，由根脚本 `pnpm run lint:boundaries` 调用。
// 包内 lint（如 archify 的 eslint.config.js）不在这里，保持各包技术栈自洽。
import nx from '@nx/eslint-plugin'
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
    ],
  },
  ...nx.configs['flat/base'],
  {
    files: ['packages/**/*.{js,mjs,cjs,jsx,ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    },
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: false,
          allow: [],
          // 插件包之间互不依赖（保持可独立安装）；共享包将来用 type:shared 标记。
          // 运行时不能用 workspace:*（DSH 市场按 git 子目录安装），所以共享包必须是可发布的独立 npm 包。
          depConstraints: [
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
