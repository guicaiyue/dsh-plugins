// Shared API response types used across domains.

export interface PendingInteraction {
  kind?: string;
  [key: string]: unknown;
}

export interface StatusBody {
  ok: true;
  apiVersion?: string;
  instanceId?: string | null;
  name?: string | null;
  remoteEnabled?: boolean;
  relayUrl?: string | null;
  relayUrls?: string[];
  /** 宿主当前时刻（毫秒），手机据此计算时钟偏移。 */
  serverTime?: number;
  /** 只来自 Tailscale 状态/用户配置的候选入口地址；不含 LAN/中转/自定义线路。 */
  tailscaleUrls?: string[];
  teamAvailable?: boolean;
  [key: string]: unknown;
}
