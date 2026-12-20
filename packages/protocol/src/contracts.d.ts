/**
 * 协议纯契约导出面类型声明（实现见 packages/protocol/src/contracts/index.js）。
 * 覆盖 constants + errors + routes + bytes；不涉及 E2EE 运行时。
 */

export * from './constants';
export * from './errors';
export * from './bytes';
export {
  MOBILE_ROUTES,
  MOBILE_ROUTE_PATHS,
  PUBLIC_MOBILE_ROUTE_PATHS,
  isRegisteredRoute,
} from './routes';
export type { MobileRoute, MobileRouteAuth } from './routes';
