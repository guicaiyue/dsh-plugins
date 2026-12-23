// 类型感知 ESLint 配置（M1 / K1）。
//
// 只覆盖合包后的新目录：packages/dsh-harness、libs、modules、tools/selftest。
// 现有八个旧包的 lint 仍由各包自己的配置负责，这里不碰它们。
//
// 规则用 typescript-eslint 的 projectService 取类型信息，因此被检查的文件必须落在
// 某个 tsconfig 的 include 里（新包各自带 tsconfig，selftest 用 tools/selftest/tsconfig.json）。
import { fileURLToPath } from 'node:url'
import tseslint from 'typescript-eslint'

const rootDir = fileURLToPath(new URL('..', import.meta.url))

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/lib/**',
      '**/coverage/**',
      '**/.nx/**',
      '**/.gitnexus/**',
      // 自检样例故意违反规则；tools/selftest 用 --no-ignore 显式触发它们。
      'tools/selftest/fixtures/**',
    ],
  },
  {
    files: [
      'packages/dsh-harness/**/*.{ts,tsx}',
      'libs/**/*.{ts,tsx}',
      'modules/**/*.{ts,tsx}',
      'tools/selftest/**/*.{ts,tsx}',
    ],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: rootDir,
      },
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
    },
  },
]
