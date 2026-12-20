import { translate } from '../src/i18n';
import {
  loadFilesListing,
  resolveFilesRoot,
  type FilesListingClient,
} from '../src/screens/components/fileHelpers';

function makeClient(overrides: {
  cwd?: string | null;
  workspaces?: Array<Record<string, unknown>>;
  roots?: Array<{ path?: string }>;
  workspacesError?: unknown;
  rootsError?: unknown;
  sessionDetailError?: unknown;
} = {}) {
  const directoryListing = jest.fn(async (path?: string, _sessionId?: string) => ({
    ok: true as const,
    listing: {
      path: path ?? '',
      home: '/mock',
      crumbs: [],
      entries: [],
      truncated: false,
    },
  }));
  const sessionDetail = jest.fn(async () => {
    if (overrides.sessionDetailError) {
      throw overrides.sessionDetailError;
    }
    return {
      ok: true as const,
      session: {
        sessionId: 's-1',
        cwd: overrides.cwd ?? null,
      },
    };
  });
  const workspaces = jest.fn(async () => {
    if (overrides.workspacesError) {
      throw overrides.workspacesError;
    }
    return {
      ok: true as const,
      items: overrides.workspaces ?? [],
    };
  });
  const directoryRoots = jest.fn(async () => {
    if (overrides.rootsError) {
      throw overrides.rootsError;
    }
    return {
      ok: true as const,
      roots: overrides.roots ?? [],
    };
  });
  const client = {
    directoryListing,
    sessionDetail,
    workspaces,
    directoryRoots,
  };
  return {
    client: client as unknown as FilesListingClient,
    directoryListing,
    sessionDetail,
    workspaces,
    directoryRoots,
  };
}

describe('files root resolution', () => {
  test('loadFilesListing without path resolves session workspace and calls directoryListing(root, sessionId)', async () => {
    const mock = makeClient({
      cwd: null,
      workspaces: [
        { workspaceId: 'w-2', path: '/mock/docs', sessionIds: ['s-other'] },
        {
          workspaceId: 'w-1',
          path: '/mock/workspace',
          sessionIds: ['s-other', 's-1'],
        },
      ],
    });
    const result = await loadFilesListing(mock.client, { sessionId: 's-1' });
    expect(mock.sessionDetail).toHaveBeenCalledWith('s-1');
    expect(mock.workspaces).toHaveBeenCalled();
    expect(mock.directoryListing).toHaveBeenCalledTimes(1);
    expect(mock.directoryListing).toHaveBeenCalledWith('/mock/workspace', 's-1');
    expect(result.resolution).toEqual({
      path: '/mock/workspace',
      source: 'workspace-session',
    });
    expect(result.body.listing.path).toBe('/mock/workspace');
  });

  test('prefers the session cwd project directory when available', async () => {
    const mock = makeClient({
      cwd: '/mock/project',
      workspaces: [{ path: '/mock/workspace', sessionIds: ['s-1'] }],
    });
    const result = await loadFilesListing(mock.client, { sessionId: 's-1' });
    expect(mock.sessionDetail).toHaveBeenCalledWith('s-1');
    expect(mock.directoryListing).toHaveBeenCalledWith('/mock/project', 's-1');
    expect(mock.workspaces).not.toHaveBeenCalled();
    expect(result.resolution).toEqual({ path: '/mock/project', source: 'session' });
  });

  test('keeps the explicit path behavior without resolving workspaces', async () => {
    const mock = makeClient({
      workspaces: [{ path: '/mock/workspace', sessionIds: ['s-1'] }],
    });
    const result = await loadFilesListing(mock.client, {
      path: '/mock/docs',
      sessionId: 's-1',
    });
    expect(mock.sessionDetail).not.toHaveBeenCalled();
    expect(mock.workspaces).not.toHaveBeenCalled();
    expect(mock.directoryRoots).not.toHaveBeenCalled();
    expect(mock.directoryListing).toHaveBeenCalledWith('/mock/docs', 's-1');
    expect(result.resolution).toEqual({ path: '/mock/docs', source: 'requested' });
  });

  test('falls back to the first workspace path when no workspace lists the session', async () => {
    const mock = makeClient({
      cwd: null,
      workspaces: [
        { workspaceId: 'w-0', path: '' },
        { workspaceId: 'w-1', path: '/mock/workspace', sessionIds: ['other'] },
      ],
    });
    const result = await loadFilesListing(mock.client, { sessionId: 's-1' });
    expect(result.resolution).toEqual({
      path: '/mock/workspace',
      source: 'workspace-first',
    });
    expect(mock.directoryListing).toHaveBeenCalledWith('/mock/workspace', 's-1');
  });

  test('falls back to the first directory root when workspaces are empty', async () => {
    const mock = makeClient({
      cwd: null,
      workspaces: [],
      roots: [{ path: '' }, { path: '/mock' }],
    });
    const result = await loadFilesListing(mock.client, { sessionId: 's-1' });
    expect(mock.directoryRoots).toHaveBeenCalled();
    expect(result.resolution).toEqual({ path: '/mock', source: 'root-first' });
    expect(mock.directoryListing).toHaveBeenCalledWith('/mock', 's-1');
  });

  test('skips non-absolute paths and returns no root when nothing is usable', async () => {
    const mock = makeClient({
      cwd: null,
      workspaces: [{ path: 'relative/path', sessionIds: ['s-1'] }],
      roots: [{ path: 'relative-root' }],
    });
    await expect(resolveFilesRoot(mock.client, 's-1')).resolves.toEqual({
      path: null,
      source: null,
    });
  });

  test('reports a clear files-root-unavailable error when there is no workspace', async () => {
    const mock = makeClient({ cwd: null, workspaces: [], roots: [] });
    await expect(
      loadFilesListing(mock.client, { sessionId: 's-1' }),
    ).rejects.toMatchObject({ code: 'files-root-unavailable' });
    expect(mock.directoryListing).not.toHaveBeenCalled();
    expect(translate('zh-CN', 'files.root.unavailable')).toContain('工作区');
    expect(translate('en', 'files.root.unavailable')).toContain('workspace');
    expect(translate('zh-CN', 'files.root.unavailable')).not.toBe(
      'files.root.unavailable',
    );
  });

  test('ignores session detail failures and still resolves via workspaces', async () => {
    const mock = makeClient({
      sessionDetailError: new Error('session detail failed'),
      workspaces: [{ path: '/mock/workspace', sessionIds: ['s-1'] }],
    });
    const result = await loadFilesListing(mock.client, { sessionId: 's-1' });
    expect(result.resolution).toEqual({
      path: '/mock/workspace',
      source: 'workspace-session',
    });
    expect(mock.directoryListing).toHaveBeenCalledWith('/mock/workspace', 's-1');
  });

  test('surfaces the workspace API error when no root fallback is available', async () => {
    const error = Object.assign(new Error('workspace list failed'), {
      code: 'workspace-list-failed',
    });
    const mock = makeClient({
      workspacesError: error,
      roots: [],
    });
    await expect(
      loadFilesListing(mock.client, { sessionId: 's-1' }),
    ).rejects.toBe(error);
    expect(mock.directoryListing).not.toHaveBeenCalled();
  });

  test('matches a workspace via singular sessionId field as well', async () => {
    const mock = makeClient({
      cwd: null,
      workspaces: [
        { path: '/mock/docs', sessionIds: ['other'] },
        { path: '/mock/workspace', sessionId: 's-1' },
      ],
    });
    const result = await loadFilesListing(mock.client, { sessionId: 's-1' });
    expect(result.resolution).toEqual({
      path: '/mock/workspace',
      source: 'workspace-session',
    });
  });
});
