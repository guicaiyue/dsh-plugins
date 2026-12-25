// 共享的 monorepo 边界检查，由根脚本 `pnpm run lint:boundaries` 调用。
// 包内 lint（如 archify 的 eslint.config.js）不在这里，保持各包技术栈自洽。
import nx from '@nx/eslint-plugin'
import tseslint from 'typescript-eslint'

// 八个旧插件包与手机宿主插件都已删除/移出（M4）；packages/ 下只剩装配包 dsh-harness。
// 模块不许依赖 packages/dsh-*（装配包）。
// 为什么不用 Nx depConstraints 就够了：`@nx/enforce-module-boundaries` 只有先把 import
// 解析成工作区项目才走 depConstraints；旧插件包没被别的包声明成依赖、也没有 tsconfig
// paths，按包名 import 会落到「未知外部包」分支被静默放过（K2 独立检查 6.6 实测 exit 0）。
// 所以这里用 `packages/dsh-*` 路径模式补上「模块不许依赖装配包」这条边界。
const MODULE_IMPORT_MESSAGE =
  'modules 不能依赖 packages/dsh-*（装配包）；模块只许依赖 type:shared 的共享件（libs/* 或 @dsh-harness/*）。'

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      // 只有真正的构建产物才排除；包里手写的 lib/ 是宿主源码，必须进边界检查，
      // 不能用 `**/lib/**` 一刀切（旧 archify 包的 tsdown lib/ 已随包删除）。
      // 装配包的构建产物（K6：tsdown 写 lib/ 与 dist/；源码在 src/ 与 modules/，照扫）
      'packages/dsh-harness/lib/**',
      'packages/dsh-harness/dist/**',
      '**/coverage/**',
      '**/.nx/**',
      '**/.open-design/**',
      '**/skills/**',
    ],
  },
  ...nx.configs['flat/base'],
  {
    files: [
      'packages/**/*.{js,mjs,cjs,jsx,ts,tsx}',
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
    // 这里只做模块边界，不跑 react 规则。
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: false,
          allow: [],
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
  {
    // 模块层面的「不许依赖旧插件包」：包名（含子路径）与相对/绝对路径指向 packages/dsh-* 都拦。
    // 共享库（libs/*，如 @dsh-harness/lib-b）不在禁列，仍可按包名引用。
    files: ['modules/**/*.{js,mjs,cjs,jsx,ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [],
          patterns: [
            {
              group: ['**/packages/dsh-*', '**/packages/dsh-*/**'],
              message: MODULE_IMPORT_MESSAGE,
            },
          ],
        },
      ],
    },
  },
]
