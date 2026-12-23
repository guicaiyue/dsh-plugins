/**
 * 浏览器端入口：`@dsh-harness/kernel/browser`。
 *
 * 只含不引 node 内置模块的部分：模块注册表（类型与空闲状态计算）、共享文案与自检类型。
 * 浏览器侧不碰数据目录、原子写、包内文件定位，也不碰 tracer / span 文件（那是宿主侧）。
 */
export * from './registry.ts'
export * from './locale.ts'
export * from './self-check.ts'
