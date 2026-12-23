// 根级 ESLint 两件事：
//   1. tools/eslint.boundaries.config.mjs —— 模块边界（原有）
//   2. tools/eslint.types.config.mjs      —— 新包 / 共享目录的类型感知规则（M1）
// 各包自己的 lint 规则仍在包内配置。
import boundaries from './tools/eslint.boundaries.config.mjs'
import types from './tools/eslint.types.config.mjs'

export default [...boundaries, ...types]
