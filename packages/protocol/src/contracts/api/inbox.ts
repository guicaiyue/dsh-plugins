// Inbox status, clear and auto-clear types.

export interface InboxStatusBody {
  ok: true;
  root: string;
  files: number;
  bytes: number;
  deletableFiles: number;
  deletableBytes: number;
  stagingFiles: number;
  stagingBytes: number;
  oldestAt: number | null;
  keepHours: number;
  autoClear: boolean;
}

export interface InboxClearBody {
  ok: true;
  deletedFiles: number;
  freedBytes: number;
  failedFiles: number;
  keepMs: number;
  [key: string]: unknown;
}

export interface InboxAutoBody {
  ok: true;
  autoClear: boolean;
}
