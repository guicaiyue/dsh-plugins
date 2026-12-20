// Workspace, directory listing, file operations, references and upload types.

export interface WorkspaceRow {
  workspaceId: string;
  name?: string;
  title?: string;
  path?: string;
  git?: { isRepo?: boolean; root?: string; branch?: string };
  [key: string]: unknown;
}

export interface WorkspacesBody {
  ok: true;
  items?: WorkspaceRow[];
  hasMore?: boolean;
  generatedAt?: number;
  revision?: string;
  emptyConfirmed?: boolean;
  unchanged?: boolean;
  stale?: boolean;
}

export interface DirectoryCrumb {
  name: string;
  path: string;
  hidden?: boolean;
}

export interface DirectoryEntry {
  name: string;
  path: string;
  hidden?: boolean;
  kind?: string;
  [key: string]: unknown;
}

export interface DirectoryListing {
  path: string;
  home?: string;
  crumbs?: DirectoryCrumb[];
  entries?: DirectoryEntry[];
  truncated?: boolean;
}

export interface DirectoryListingBody {
  ok: true;
  listing: DirectoryListing;
}

/** 文件浏览器一条列表行（`/directory/listing`）：文件夹无 size/modified，文件两者都有。 */
export interface FileListingEntry {
  name: string;
  path: string;
  hidden: boolean;
  kind: 'folder' | 'file';
  size?: number;
  modified?: number;
}

export interface FileListing {
  path: string;
  home: string;
  crumbs: DirectoryCrumb[];
  entries: FileListingEntry[];
  truncated: boolean;
}

export interface FileListingResponse {
  ok: true;
  listing: FileListing;
}

/** 与 `FileListingResponse` 同形；方法签名沿用目录列表的命名。 */
export type DirectoryListingResponse = FileListingResponse;

export interface FileStatResponse {
  ok: true;
  size: number;
}

export interface FileCreateResponse {
  ok: true;
  path: string;
  created: boolean;
  overwritten: boolean;
  bytes: number;
}

export interface FileDeleteResponse {
  ok: true;
  path: string;
  deleted: boolean;
}

export interface FileRenameResponse {
  ok: true;
  path: string;
  from: string;
  renamed: boolean;
}

export interface ProjectWritesResponse {
  ok: true;
  path: string;
  paused: boolean;
}

/** `/session/local-image` 的正文内联图片响应（base64 明文 JSON，加密信封内）。 */
export interface LocalImageResponse {
  ok: true;
  mediaType: string;
  data: string;
  width?: number;
  height?: number;
}

/** 「@ 引用」文件/目录候选（GET /file-references）。 */
export type FileReferenceKind = 'file' | 'directory';

export interface FileReferenceItem {
  path: string;
  kind: FileReferenceKind;
}

export interface FileReferencesResponse {
  ok: true;
  items: FileReferenceItem[];
}

/**
 * 「@ 引用」会话候选（GET /session-references）。`mention` 是宿主的规范写法
 * （`@[label](dsh-session:…)`），客户端必须原样发送，不能拿 label 重建。
 */
export interface SessionReferenceItem {
  sessionId: string;
  label: string;
  mention: string;
  cwd?: string;
  createdAt: number;
}

export interface SessionReferencesResponse {
  ok: true;
  items: SessionReferenceItem[];
}

export interface DirectoryRoot {
  name: string;
  path: string;
  hidden?: boolean;
}

export interface DirectoryRootsBody {
  ok: true;
  roots: DirectoryRoot[];
}

export interface CreateWorkspaceBody {
  ok: true;
  workspace: WorkspaceRow;
  created?: boolean;
}

export interface RenameWorkspaceBody {
  ok: true;
  workspace: WorkspaceRow;
}

export interface DeleteWorkspaceBody {
  ok: true;
  deleted?: boolean;
}

export interface UploadBeginInput {
  name: string;
  size?: number;
  destPath?: string;
  sessionId?: string;
}

export interface UploadBeginBody {
  ok: true;
  uploadId: string;
  chunkSize: number;
  maxChunkSize: number;
  receivedBytes?: number;
}

export interface UploadChunkBody {
  ok: true;
  received: number;
  receivedBytes: number;
}

export interface UploadFinishBody {
  ok: true;
  uploadId: string;
  path: string;
  name: string;
  bytes: number;
}

export interface UploadAbortBody {
  ok: true;
}

export interface SessionFileBytesBody {
  bytes: Uint8Array;
  contentType?: string;
  size?: number;
}
