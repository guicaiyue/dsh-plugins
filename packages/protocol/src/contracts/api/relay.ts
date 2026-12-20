// Relay configuration, addresses, diagnostics and probe types.

export interface RelayConfigView {
  enabled: boolean;
  relayUrl?: string;
  relayUrls?: string[];
  name?: string;
  lanEnabled?: boolean;
  lanDiscoveryEnabled?: boolean;
  lanPort?: number;
  lanPortFixed?: boolean;
  pairingPolicy?: string;
  ipVersionPolicy?: string;
  preferredLanAddress?: string;
  manualLanUrl?: string;
  manualIpv6Url?: string;
  manualTcpUrl?: string;
  registerSecretSet?: boolean;
  [key: string]: unknown;
}

export interface RelayAddressesView {
  port: number | null;
  preferred?: string;
  adjusted?: boolean;
  lan: string[];
  public: string[];
  ipv6: string[];
  manual?: string;
  manualIpv6?: string;
  manualTcp?: string;
  [key: string]: unknown;
}

export interface RelayConfigBody {
  ok: true;
  config: RelayConfigView;
  addresses: RelayAddressesView;
}

export interface RelayFault {
  at: number;
  kind: string;
  message: string;
  fatal?: boolean;
}

export interface RelayDiagnosticsBody {
  ok: true;
  faults: {
    installed: boolean;
    faults: RelayFault[];
    total?: number;
    stats?: Record<string, unknown> | null;
  };
  apply?: Record<string, unknown> | null;
  addresses: RelayAddressesView;
  port: {
    requested?: number | null;
    inUse?: number | null;
    adjusted?: boolean;
  };
  tunnel?: Record<string, unknown> | null;
  host: {
    plugin?: string;
    platform?: string;
    arch?: string;
    osVersion?: string;
    webPort?: number | null;
  };
  relay: { enabled: boolean };
  sidecar: {
    state?: string;
    restarts?: number;
    restartedAt?: number;
    restartError?: string | null;
  };
  mirror?: {
    pushedAt?: number;
    ok?: boolean | null;
    error?: string | null;
  };
  [key: string]: unknown;
}

export interface RelayPortCheckBody {
  ok: true;
  port: number | null;
  available: boolean;
  ours?: boolean;
  listening?: boolean;
  currentPort?: number;
  reason?: string;
}

export interface RelayProbeResult {
  url: string;
  ms: number;
  [key: string]: unknown;
}

export interface RelayProbeBody {
  ok: true;
  results: RelayProbeResult[];
}

export interface RelayActionBody {
  ok: true;
  started: true;
}
