// 生成物：与 routes.js 的 MOBILE_ROUTES 同步；修改真源后重新生成。
'use strict';
export type MobileRouteAuth = 'anonymous' | 'guarded';
export interface MobileRoute {
  path: string;
  auth: MobileRouteAuth;
}
export declare const API_PREFIX: string;
export declare const MOBILE_ROUTES: readonly MobileRoute[];
export declare const MOBILE_ROUTE_PATHS: readonly string[];
export declare const PUBLIC_MOBILE_ROUTE_PATHS: readonly string[];
export declare function isRegisteredRoute(path: string): boolean;
