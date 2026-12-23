/**
 * 浏览器端入口：`@dsh-harness/kernel/browser`。
 *
 * 只含不引 node 内置模块的部分：模块注册表（类型与空闲状态计算）与共享文案。
 * 浏览器侧不碰数据目录、原子写与包内文件定位。
 */
export * from './registry.ts'
export * from './locale.ts'
