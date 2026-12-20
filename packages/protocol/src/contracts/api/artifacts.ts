// Session artifact list types.

export interface PresentedFile {
  path: string;
  description?: string;
}

export interface SessionArtifactStat {
  path: string;
  status: 'ok' | 'missing' | 'denied' | string;
  size?: number;
  mtime?: number;
}

export interface SessionArtifactsBody {
  ok: true;
  items: SessionArtifactStat[];
}
