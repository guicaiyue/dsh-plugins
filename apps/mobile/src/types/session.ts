/** 持久化的移动会话（Tailscale 明文直连）。 */
export interface MobileSession {
  version: 1;
  /** 连接模式：固定为经宿主 Tailscale 节点明文直连，不使用配对/E2EE。 */
  authMode: 'tailscale';
  instanceId: string;
  hostName: string;
  hostPlatform?: string;
  baseUrl: string;
  backupBaseUrls: string[];
  /** 宿主时钟相对设备时钟的偏移（毫秒，`serverTime - 本地接收时刻`）。 */
  clockOffsetMs?: number;
  createdAt: number;
  updatedAt: number;
}
