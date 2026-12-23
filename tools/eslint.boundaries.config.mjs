// 共享的 monorepo 边界检查，由根脚本 `pnpm run lint:boundaries` 调用。
// 包内 lint（如 archify 的 eslint.config.js）不在这里，保持各包技术栈自洽。
import nx from '@nx/eslint-plugin'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

// 旧八个插件包 + 手机宿主插件（packages/dsh-*，tag type:plugin）。模块不许依赖它们。
// 为什么不用 Nx depConstraints 就够了：`@nx/enforce-module-boundaries` 只有先把 import
// 解析成工作区项目才走 depConstraints；旧插件包没被别的包声明成依赖、也没有 tsconfig
// paths，按包名 import 会落到「未知外部包」分支被静默放过（K2 独立检查 6.6 实测 exit 0）。
// 所以这里用显式包名清单 + `packages/dsh-*` 相对路径补上「模块不许依赖旧插件」这条边界。
const OLD_PLUGIN_PACKAGES = [
  'dsh-cockpit',
  '@xirizhi/dsh-leftpanel',
  'dsh-design-system',
  'dsh-context-domains',
  'dsh-horon',
  '@xirizhi/dsh-plugin-updater',
  '@xirizhi/dsh-credentials-vaultwarden',
  'dsh-archify-projects',
  '@xirizhi/dsh-mobile-plugin',
]
const OLD_PLUGIN_MESSAGE =
  'modules 不能依赖旧插件包（type:plugin）；模块只许依赖 type:shared 的共享件（libs/* 或 @dsh-harness/*）。'

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      // 只有真正的构建产物才排除：archify 的 lib/ 是 tsdown 产物（包内 .gitignore 已忽略）。
      // 其它包的 lib/ 是手写的宿主源码，必须进边界检查，不能再用 `**/lib/**` 一刀切。
      'packages/dsh-archify-projects/lib/**',
      // 装配包的构建产物（K6：tsdown 写 lib/ 与 dist/；源码在 src/ 与 modules/，照扫）
      'packages/dsh-harness/lib/**',
      'packages/dsh-harness/dist/**',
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
  {
    // 模块层面的「不许依赖旧插件包」：包名（含子路径）与相对/绝对路径指向 packages/dsh-* 都拦。
    // 共享库（libs/*，如 @dsh-harness/lib-b、@dsh-mobile/devtools）不在禁列，仍可按包名引用。
    files: ['modules/**/*.{js,mjs,cjs,jsx,ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: OLD_PLUGIN_PACKAGES.map((name) => ({
            name,
            message: OLD_PLUGIN_MESSAGE,
          })),
          patterns: [
            {
              group: OLD_PLUGIN_PACKAGES.map((name) => `${name}/**`),
              message: OLD_PLUGIN_MESSAGE,
            },
            {
              group: ['**/packages/dsh-*', '**/packages/dsh-*/**'],
              message: OLD_PLUGIN_MESSAGE,
            },
          ],
        },
      ],
    },
  },
]
