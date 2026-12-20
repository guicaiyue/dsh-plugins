#!/usr/bin/env node
/**
 * 兼容入口：实现已迁到 packages/devtools/src/version-bump.mjs（阶段 2 抽包）。
 * 根 scripts/ 与外部调用方继续按旧路径导入，导出名单与行为不变。
 */
export * from '../../../devtools/src/version-bump.mjs';
