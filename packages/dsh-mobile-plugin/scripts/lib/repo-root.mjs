/**
 * 兼容入口：实现已迁到 packages/devtools/src/repo-root.mjs（阶段 2 抽包）。
 * 根 scripts/ 与外部调用方继续按旧路径导入，行为不变。
 */
export { findRepoRoot, repoPaths } from '../../../devtools/src/repo-root.mjs';
