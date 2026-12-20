// 移动 API wire DTO 单一真源 barrel（仅类型，零运行时/零加密依赖）。
// 宿主 JS 不引入运行时依赖，以 JSDoc / docs/mobile-api-contract.md 与本目录对齐；
// App 的 apps/mobile/src/types/api/*.ts 仅 re-export 这些共享类型，本地连接态/UI 类型留在 App。

export type * from './agent-presets';
export type * from './announcements';
export type * from './artifacts';
export type * from './channels';
export type * from './chat';
export type * from './common';
export type * from './device';
export type * from './feedback';
export type * from './files';
export type * from './host-settings';
export type * from './inbox';
export type * from './jobs';
export type * from './relay';
export type * from './schedules';
export type * from './sessions';
export type * from './stats';
