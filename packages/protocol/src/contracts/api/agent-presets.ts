// Agent preset catalog/read types.

export interface AgentPresetRow {
  id: string;
  trust: 'system' | 'user' | string;
  isDefault: boolean;
  name?: string;
  description?: string;
  broken?: boolean | string;
  [key: string]: unknown;
}

export interface AgentPresetsBody {
  ok: true;
  presets: AgentPresetRow[];
  authorable: boolean;
  hasDocument: boolean;
  revision?: string;
}

export interface AgentPresetReadBody {
  ok: true;
  agentPreset: string;
  trust: 'system' | 'user';
  content: string;
  name?: string;
  description?: string;
}
