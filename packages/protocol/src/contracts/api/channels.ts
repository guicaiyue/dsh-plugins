// Model channel list/save/discover types.

export interface ChannelModel {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  vision?: boolean;
  [key: string]: unknown;
}

export interface ModelChannel {
  id: string;
  name: string;
  source: 'external' | 'custom' | string;
  active?: boolean;
  protocol?: string;
  baseUrl?: string;
  models: ChannelModel[];
  importable?: boolean;
  [key: string]: unknown;
}

export interface ChannelsBody {
  ok: true;
  channels: ModelChannel[];
  revision?: string;
}

export interface ChannelSaveBody {
  ok: true;
  channel: ModelChannel;
}

export interface ChannelDiscoverBody {
  ok: true;
  baseUrl: string;
  models: ChannelModel[];
}

export interface ChannelDeleteBody {
  ok: true;
}
