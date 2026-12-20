/**
 * 通道性格表单一真源（阶段 1 从 lib/shared/route-channels.cjs 反写）。
 *
 * 列出自动选路使用的通道顺序、失败退避阈值与建连预算；宿主经
 * scripts/sync-route-policy.mjs 转译为 lib/shared/route-channels.cjs，
 * 并同步一份到 packages/remote-engine/shared/route-channels.cjs。
 */

export interface RouteChannel {
    channel: string;
    backoffThreshold: number;
    budget: 'lan' | 'tunnel';
}

export const ROUTE_CHANNELS: RouteChannel[] = [
    { channel: 'lan', backoffThreshold: 2, budget: 'lan' },
    { channel: 'ipv6', backoffThreshold: 2, budget: 'lan' },
    { channel: 'relay', backoffThreshold: 2, budget: 'lan' },
    { channel: 'tunnel', backoffThreshold: 1, budget: 'tunnel' },
    { channel: 'p2p', backoffThreshold: 1, budget: 'tunnel' },
    { channel: 'tcp', backoffThreshold: 2, budget: 'tunnel' },
    { channel: 'cloudflare', backoffThreshold: 1, budget: 'tunnel' },
];
