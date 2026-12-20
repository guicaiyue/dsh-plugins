/**
 * 用 packages/test-fixtures/mock-host.cjs 做对端，验证客户端新增的会话管理 / 模型 / 附件 / 设备事件流链路。
 * 不依赖模拟器，在 Node 里以 Tailscale 明文模式直连 mock-host。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const http = require('node:http');

const { MobileClient } = require('../src/api/client.ts');
const { createSseFrameDecoder } = require('../src/core/sseFrame.ts');

jest.setTimeout(30000);

function readFirstSseData(url, headers) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) {
        return;
      }
      settled = true;
      fn(value);
    };
    const timer = setTimeout(() => {
      req.destroy();
      finish(reject, new Error('SSE first frame timeout'));
    }, 5000);
    const req = http.get(url, { headers }, res => {
      let buffer = '';
      res.on('data', chunk => {
        buffer += chunk.toString('utf8');
        const match = /(?:^|\n)data: ([^\n]+)\n/.exec(buffer);
        if (match) {
          clearTimeout(timer);
          finish(resolve, { status: res.statusCode, data: match[1] });
          req.destroy();
        }
      });
    });
    req.on('error', error => {
      if (error && error.code === 'ECONNRESET') {
        return;
      }
      clearTimeout(timer);
      finish(reject, error);
    });
  });
}

function collectSseFrames(url, headers, decode, trigger, untilType, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const frames = [];
    let settled = false;
    let buffer = '';
    let triggered = false;
    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      req.destroy();
      if (error) {
        reject(error);
      } else {
        resolve(frames);
      }
    };
    const timer = setTimeout(
      () => finish(new Error(`session stream timeout; got ${frames.map(f => f.type).join(',')}`)),
      timeoutMs,
    );
    const consume = () => {
      for (;;) {
        const match = /(?:^|\n)data: ([^\n]+)\n/.exec(buffer);
        if (!match) {
          return;
        }
        buffer = buffer.slice(match.index + match[0].length);
        try {
          const frame = decode(JSON.parse(match[1]));
          frames.push(frame);
          if (frame && frame.type === untilType) {
            finish(null);
            return;
          }
        } catch (error) {
          finish(error);
          return;
        }
      }
    };
    const req = http.get(url, { headers }, res => {
      res.on('data', chunk => {
        buffer += chunk.toString('utf8');
        consume();
        if (!triggered && frames.length > 0) {
          triggered = true;
          trigger().catch(finish);
        }
      });
    });
    req.on('error', error => {
      if (error && error.code === 'ECONNRESET') {
        return;
      }
      finish(error);
    });
  });
}

describe('mock host integration', () => {
  let child;
  let client;
  let port;

  beforeAll(async () => {
    port = await freePort();
    const started = await startMockHost(port);
    child = started.child;
    const session = tailscaleSession(started.baseUrl);
    client = new MobileClient(session);
  });

  afterAll(async () => {
    if (child) {
      child.kill();
    }
  });

  test('sessions/messages/attachments/models', async () => {
    const list = await client.sessions();
    expect(list.items).toHaveLength(2);
    const mockSession = list.items.find(item => item.sessionId === 's-1');
    expect(mockSession.title).toBe('Mock 会话');
    expect(list.items.some(item => item.sessionId === 's-history')).toBe(true);

    const detail = await client.sessionDetail('s-1');
    expect(detail.session.sessionId).toBe('s-1');
    expect(detail.session.title).toBe('Mock 会话');
    await expect(client.markSessionRead('s-1')).resolves.toBeUndefined();

    const messages = await client.messages('s-1', { limit: 60 });
    expect(messages.items.length).toBeGreaterThanOrEqual(4);
    const markdown = messages.items.find(item => item.id === 'm-md');
    expect(markdown.text).toContain('## 富文本渲染');
    const withImage = messages.items.find(item => Array.isArray(item.images) && item.images.length > 0);
    expect(withImage).toBeTruthy();
    const historyPage = await client.messages('s-history', { limit: 60 });
    expect(historyPage.items).toHaveLength(60);
    expect(historyPage.hasMore).toBe(true);
    expect(historyPage.oldestSeq).toBe(10);
    const olderPage = await client.messages('s-history', {
      limit: 60,
      beforeSeq: historyPage.oldestSeq,
    });
    expect(olderPage.items).toHaveLength(10);
    expect(olderPage.hasMore).toBe(false);
    expect(olderPage.items[0].text).toBe('历史消息 1');
    const attachment = await client.attachment('s-1', 'att-mock-1');
    expect(attachment.mediaType).toBe('image/png');
    expect(attachment.data.startsWith('iVBOR')).toBe(true);
    await expect(client.attachment('s-1', 'missing')).rejects.toMatchObject({ status: 404 });

    const models = await client.sessionModels('s-1');
    expect(models.current).toMatchObject({ provider: 'mock', model: 'mock-pro' });
    expect(models.groups?.length).toBe(2);
    expect(models.groups?.[0].models[0].reasoning?.efforts?.length).toBe(3);

    await client.selectModel('s-1', {
      provider: 'mock',
      model: 'mock-pro',
      reasoningEffort: 'high',
    });
    const after = await client.sessionModels('s-1');
    expect(after.current?.reasoningEffort).toBe('high');
    await expect(
      client.selectModel('s-1', { provider: 'nope', model: 'nope' }),
    ).rejects.toMatchObject({ status: 400 });

    const commands = await client.commands('s-1');
    expect(commands.items.map(item => item.name)).toEqual(['review', 'compact']);
  });

  test('workspaces and directory picker', async () => {
    const list = await client.workspaces();
    expect(list.items).toHaveLength(2);
    const first = list.items.find(item => item.workspaceId === 'w-1');
    expect(first.title).toBe('Mock 工作区');
    expect(first.git?.isRepo).toBe(true);

    const roots = await client.directoryRoots();
    expect(roots.roots.map(root => root.path)).toEqual(['/']);

    const rootListing = await client.listDirectory('/');
    expect(rootListing.listing.entries.map(entry => entry.name)).toEqual(['mock']);
    const homeListing = await client.listDirectory();
    expect(homeListing.listing.path).toBe('/mock');
    expect(homeListing.listing.entries.map(entry => entry.name)).toContain('workspace');

    const created = await client.createDirectory('/mock', 'my-project');
    expect(created.path).toBe('/mock/my-project');
    const afterCreate = await client.listDirectory('/mock');
    expect(afterCreate.listing.entries.map(entry => entry.name)).toContain('my-project');
    await expect(client.createDirectory('/mock', 'my-project')).rejects.toMatchObject({
      code: 'directory-picker/exists',
    });
    await expect(client.createDirectory('/mock', 'a/b')).rejects.toMatchObject({
      status: 400,
    });

    const added = await client.createWorkspace('/mock/my-project');
    expect(added.created).toBe(true);
    expect(added.workspace.title).toBe('Mock my-project');
    const again = await client.createWorkspace('/mock/my-project');
    expect(again.created).toBe(false);

    const renamed = await client.renameWorkspace(added.workspace.workspaceId, '新项目');
    expect(renamed.workspace.title).toBe('新项目');
    const updated = await client.workspaces();
    expect(updated.items.find(item => item.workspaceId === added.workspace.workspaceId)?.title).toBe('新项目');

    const moved = await client.moveSessionToWorkspace('w-2', 's-1');
    expect(moved).toMatchObject({ ok: true, workspaceId: 'w-2' });
    const movedRows = await client.sessions({ fresh: true });
    expect(
      movedRows.items.find(row => row.sessionId === 's-1')?.workspaceId,
    ).toBe('w-2');
    await client.moveSessionToWorkspace('w-1', 's-1');
    await expect(
      client.moveSessionToWorkspace('missing', 's-1'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      client.moveSessionToWorkspace('w-1', 'missing'),
    ).rejects.toMatchObject({ status: 404 });
    await client.deleteWorkspace(added.workspace.workspaceId);
    const afterDelete = await client.workspaces();
    expect(afterDelete.items).toHaveLength(2);
    await expect(client.deleteWorkspace('missing')).rejects.toMatchObject({ status: 400 });
  });

  test('queue update validates payloads', async () => {
    await expect(
      client.queueUpdate('s-1', 'missing-item', { kind: 'remove' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      client.queueUpdate('missing-session', 'item', { kind: 'remove' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  test('send message with inline image attachment', async () => {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const cid = `cid-img-${Date.now()}`;
    const result = await client.sendMessage('s-1', '看这张图', cid, {
      images: [{ mediaType: 'image/png', data: png, name: 'tiny.png' }],
    });
    expect(result.ok).toBe(true);
    const snapshot = await client.messages('s-1', { limit: 60 });
    const sent = snapshot.items.find(
      item =>
        item.role === 'user' &&
        item.text === '看这张图' &&
        Array.isArray(item.images) &&
        item.images.length === 1,
    );
    expect(sent).toBeTruthy();
    expect(sent.images[0]).toMatchObject({
      mediaType: 'image/png',
      data: png,
      name: 'tiny.png',
    });

    await client.sendMessage('s-1', '', `cid-img-only-${Date.now()}`, {
      images: [{ mediaType: 'image/png', data: png, name: 'only.png' }],
    });
    const after = await client.messages('s-1', { limit: 60 });
    expect(
      after.items.some(
        item =>
          item.role === 'user' &&
          item.text === '' &&
          Array.isArray(item.images) &&
          item.images.some(image => image.name === 'only.png'),
      ),
    ).toBe(true);
    // 等两轮 Mock 流式回复结束，避免干扰后续会话流用例收集的帧。
    await new Promise(resolve => setTimeout(resolve, 1300));
  });

  test('rename/fork/pin/archive/search', async () => {
    await client.renameSession('s-1', '重命名后的会话');
    let active = await client.sessions({ fresh: true });
    expect(active.items[0].title).toBe('重命名后的会话');

    await client.pinSession('s-1');
    active = await client.sessions({ fresh: true });
    expect(active.items[0].pinned).toBe(true);
    await client.unpinSession('s-1');
    active = await client.sessions({ fresh: true });
    expect(active.items[0].pinned).toBe(false);

    const forked = await client.forkSession('s-1');
    expect(forked.sessionId).not.toBe('s-1');
    active = await client.sessions({ fresh: true });
    expect(active.items).toHaveLength(3);

    await client.archiveSession(forked.sessionId);
    active = await client.sessions({ fresh: true });
    expect(active.items.map(item => item.sessionId)).toEqual(['s-1', 's-history']);
    const archived = await client.sessions({ archived: true });
    expect(archived.items.map(item => item.sessionId)).toEqual([forked.sessionId]);

    await client.unarchiveSession(forked.sessionId);
    active = await client.sessions({ fresh: true });
    expect(active.items).toHaveLength(3);

    const found = await client.searchSessions('Mock');
    expect(found.items.length).toBeGreaterThan(0);
    expect(found.items[0].sessionId).toBe('s-1');
    await expect(client.searchSessions('__search_error__')).rejects.toMatchObject({
      code: 'search-unavailable',
    });

    await client.archiveSession(forked.sessionId);
    const cleared = await client.clearArchived();
    expect(cleared.deleted).toBe(1);
    const emptyArchived = await client.sessions({ archived: true, fresh: true });
    expect(emptyArchived.items).toHaveLength(0);

    const full = await client.messages('s-1');
    const partial = await client.forkSession('s-1', 1);
    const partialMessages = await client.messages(partial.sessionId);
    expect(partialMessages.items.length).toBeLessThan(full.items.length);
    expect(
      partialMessages.items.every(
        item => typeof item.seq !== 'number' || item.seq <= 1,
      ),
    ).toBe(true);
    await expect(client.forkSession('s-1', -1)).rejects.toMatchObject({
      status: 400,
    });
  });

  test('schedules catalog/create/update/pause/resume/run/history/delete', async () => {
    const catalog = await client.scheduleCatalog();
    expect(catalog.records.length).toBeGreaterThanOrEqual(3);
    expect(catalog.serverNow).toBeGreaterThan(0);
    const daily = catalog.records.find(record => record.id === 'sch-daily');
    expect(daily).toMatchObject({
      title: '每日构建巡检',
      kind: 'daily',
      state: 'active',
    });

    const history = await client.scheduleHistory('sch-daily', { limit: 20 });
    expect(history.records).toHaveLength(20);
    expect(history.nextBefore).toBeTruthy();
    const older = await client.scheduleHistory('sch-daily', {
      limit: 20,
      before: history.nextBefore,
    });
    expect(older.records).toHaveLength(3);
    expect(older.nextBefore).toBeUndefined();

    const created = await client.scheduleCreate({
      title: '测试定时任务',
      prompt: '执行测试指令',
      timing: { kind: 'every', every_seconds: 600 },
      target: { kind: 'new_once' },
    });
    expect(created.record).toMatchObject({
      title: '测试定时任务',
      kind: 'every',
      everySeconds: 600,
      state: 'active',
    });
    const id = created.record.id;

    const updated = await client.scheduleUpdate({
      id,
      patch: {
        title: '测试定时任务 2',
        prompt: '更新后的指令',
        timing: {
          kind: 'cron',
          cron: { expression: '0 9 * * *', time_zone: 'Asia/Shanghai' },
        },
      },
      expectedUpdatedAt: created.record.updatedAt,
    });
    expect(updated.record).toMatchObject({
      title: '测试定时任务 2',
      kind: 'cron',
      expression: '0 9 * * *',
      timeZone: 'Asia/Shanghai',
    });

    await expect(
      client.scheduleUpdate({
        id,
        patch: { title: '冲突更新' },
        expectedUpdatedAt: created.record.updatedAt,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const paused = await client.schedulePause(id, updated.record.updatedAt);
    expect(paused.record).toMatchObject({ state: 'inactive', status: 'paused' });
    const resumed = await client.scheduleResume(id, paused.record.updatedAt);
    expect(resumed.record).toMatchObject({ state: 'active', status: 'active' });

    const ran = await client.scheduleRun(id);
    expect(ran.ran).toBe(true);
    const runHistory = await client.scheduleHistory(id);
    expect(runHistory.records.length).toBeGreaterThanOrEqual(1);

    const deleted = await client.scheduleDelete(id, undefined, ran.record?.updatedAt);
    expect(deleted.deleted).toBe(true);
    const missing = await client.scheduleDelete(id);
    expect(missing.deleted).toBe(false);
  });

  test('subagents catalog/prompt/interrupt', async () => {
    const catalog = await client.subagents('s-1');
    expect(catalog.entries).toHaveLength(4);
    expect(catalog.parentAvailable).toBe(true);
    expect(catalog.capabilities).toMatchObject({ queue: true, steer: true });
    expect(catalog.entries.find(entry => entry.id === 'sa-1')).toMatchObject({
      kind: 'child',
      mode: 'continuable',
      activity: 'running',
      hasChildren: true,
    });
    expect(
      catalog.entries.find(entry => entry.id === 'sa-diag-1'),
    ).toMatchObject({ kind: 'diagnostic', reason: 'unsupported' });

    await expect(client.subagents('')).rejects.toMatchObject({ status: 400 });

    const accepted = await client.subagentPrompt({
      parentSessionId: 's-1',
      childSessionId: 'sa-3',
      text: '继续整理文档',
      delivery: 'steer',
      clientMessageId: `sub-${Date.now()}`,
    });
    expect(accepted).toMatchObject({ ok: true, accepted: true });
    const afterPrompt = await client.subagents('s-1');
    expect(
      afterPrompt.entries.find(entry => entry.id === 'sa-3')?.activity,
    ).toBe('running');

    await client.subagentInterrupt('s-1', 'sa-3');
    const afterInterrupt = await client.subagents('s-1');
    expect(
      afterInterrupt.entries.find(entry => entry.id === 'sa-3')?.activity,
    ).toBe('inactive');

    await expect(
      client.subagentPrompt({
        parentSessionId: 's-1',
        childSessionId: 'sa-2',
        text: '一次性子代理不应能续话',
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  test('session stats and team mode toggle', async () => {
    const status = await client.status();
    expect(status.teamAvailable).toBe(true);

    const stats = await client.sessionStats('s-1');
    expect(stats.projections).toMatchObject({
      agentTeam: { enabled: false },
      tokenUsage: {
        uncachedInputTokens: expect.any(Number),
        cacheReadTokens: 8400,
        outputTokens: expect.any(Number),
      },
      sessionStats: {
        turns: 4,
        steps: expect.any(Number),
        llmMs: 8450,
        toolMs: 1320,
      },
      contextPressure: { pressureTokens: 14300, contextWindow: 36000 },
      contextBreakdown: {
        systemTokens: 1800,
        toolsTokens: 2600,
        messageTokens: 6900,
      },
    });

    const enabled = await client.setSessionTeamMode('s-1', true);
    expect(enabled).toMatchObject({ ok: true, enabled: true });
    const afterEnable = await client.sessionStats('s-1');
    expect(afterEnable.projections.agentTeam).toMatchObject({ enabled: true });

    const disabled = await client.setSessionTeamMode('s-1', false);
    expect(disabled.enabled).toBe(false);
    const afterDisable = await client.sessionStats('s-1');
    expect(afterDisable.projections.agentTeam).toMatchObject({ enabled: false });

    await expect(client.sessionStats('')).rejects.toMatchObject({ status: 400 });
    await expect(client.sessionStats('s-missing')).rejects.toMatchObject({ status: 404 });
    await expect(client.setSessionTeamMode('s-1', 'yes')).rejects.toMatchObject({
      status: 400,
    });
  });

  test('session goal projection and actions', async () => {
    const first = await client.sessionStats('s-1');
    expect(first.projections.goal).toMatchObject({
      goal: {
        id: 'goal-1',
        revision: 1,
        objective: '完成移动端功能对齐与构建验证',
        phase: 'active',
      },
      createdAt: 1766000000000,
      roundsStarted: 2,
    });

    await expect(
      client.sessionGoal('s-1', 'edit', { id: 'goal-1', revision: 1 }, ''),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.sessionGoal('s-1', 'pause', { id: 'goal-1', revision: 99 }),
    ).rejects.toMatchObject({ status: 400, code: 'goal-conflict' });
    await expect(
      client.sessionGoal('s-1', 'bogus', { id: 'goal-1', revision: 1 }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });

    const paused = await client.sessionGoal('s-1', 'pause', {
      id: 'goal-1',
      revision: 1,
    });
    expect(paused).toMatchObject({
      ok: true,
      goal: { phase: 'paused', revision: 2 },
    });
    const afterPause = await client.sessionStats('s-1');
    expect(afterPause.projections.goal.goal).toMatchObject({
      phase: 'paused',
      revision: 2,
    });

    const resumed = await client.sessionGoal('s-1', 'resume', {
      id: 'goal-1',
      revision: 2,
    });
    expect(resumed).toMatchObject({
      ok: true,
      goal: { phase: 'active', revision: 3 },
    });

    const edited = await client.sessionGoal(
      's-1',
      'edit',
      { id: 'goal-1', revision: 3 },
      '完善功能对比与验证',
    );
    expect(edited).toMatchObject({
      ok: true,
      goal: { objective: '完善功能对比与验证', revision: 4 },
    });

    const cleared = await client.sessionGoal('s-1', 'clear', {
      id: 'goal-1',
      revision: 4,
    });
    expect(cleared).toEqual({ ok: true });
    const afterClear = await client.sessionStats('s-1');
    expect(afterClear.projections.goal).toBeUndefined();

    await expect(
      client.sessionGoal('s-1', 'pause', { id: 'goal-1', revision: 5 }),
    ).rejects.toMatchObject({ status: 400, code: 'no-goal' });
    await expect(
      client.sessionGoal('s-missing', 'pause', { id: 'goal-1', revision: 5 }),
    ).rejects.toMatchObject({ status: 404, code: 'session-not-found' });
  });

  test('stats overview returns all ranges and daily rollups', async () => {
    const week = await client.statsOverview('7d');
    expect(week.overview.range).toBe('7d');
    expect(week.overview.days).toHaveLength(7);
    expect(week.overview.kpi.sessions).toBe(3);
    expect(week.overview.sessions).toHaveLength(3);
    expect(week.overview.models).toHaveLength(2);
    expect(week.overview.heatmap).toHaveLength(364);
    expect(week.overview.composition).toMatchObject({
      systemTokens: expect.any(Number),
      toolsTokens: expect.any(Number),
      messageTokens: expect.any(Number),
    });
    expect(week.ranges).toMatchObject({
      today: expect.any(Object),
      yesterday: expect.any(Object),
      '3d': expect.any(Object),
      '7d': expect.any(Object),
      '30d': expect.any(Object),
      all: expect.any(Object),
    });

    const today = await client.statsOverview('today');
    expect(today.overview.range).toBe('today');
    expect(today.overview.days).toHaveLength(1);
    expect(today.overview.kpi.turns).toBeLessThan(week.overview.kpi.turns);

    const all = await client.statsOverview('all');
    expect(all.overview.range).toBe('all');
    expect(all.overview.days).toHaveLength(60);
    expect(all.overview.kpi.turns).toBeGreaterThan(week.overview.kpi.turns);

    const fallback = await client.statsOverview('bogus');
    expect(fallback.overview.range).toBe('7d');
  });

  test('agent presets list/read/copy/default/remove', async () => {
    const list = await client.agentPresets();
    expect(list).toMatchObject({ ok: true, authorable: true, hasDocument: true });
    expect(list.presets).toHaveLength(4);
    expect(list.presets.find(preset => preset.id === 'default')).toMatchObject({
      trust: 'system',
      isDefault: true,
      name: '默认',
    });
    expect(list.presets.find(preset => preset.id === 'my-preset')).toMatchObject({
      trust: 'user',
      isDefault: false,
    });
    expect(list.presets.find(preset => preset.id === 'broken-one')?.broken).toBeTruthy();

    const read = await client.readAgentPreset('default');
    expect(read).toMatchObject({
      agentPreset: 'default',
      trust: 'system',
    });
    expect(read.content).toContain('# Default Agent');
    await expect(client.readAgentPreset('missing')).rejects.toMatchObject({
      status: 404,
    });
    await expect(client.removeAgentPreset('review')).rejects.toMatchObject({
      status: 403,
    });

    const copied = await client.copyAgentPreset(
      'review',
      'review-copy',
      '审查副本',
    );
    expect(copied).toMatchObject({ ok: true, agentPreset: 'review-copy' });
    const afterCopy = await client.agentPresets();
    expect(afterCopy.presets.find(preset => preset.id === 'review-copy')).toMatchObject({
      trust: 'user',
      isDefault: false,
      name: '审查副本',
    });
    const copiedRead = await client.readAgentPreset('review-copy');
    expect(copiedRead.content).toContain('# Review Agent');
    await expect(
      client.copyAgentPreset('review', 'review-copy'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      client.copyAgentPreset('review', 'Bad Id'),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      client.setDefaultAgentPreset('broken-one'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      client.setDefaultAgentPreset('missing'),
    ).rejects.toMatchObject({ status: 404 });
    const setDefault = await client.setDefaultAgentPreset('review');
    expect(setDefault).toMatchObject({ ok: true, agentPreset: 'review' });
    const afterDefault = await client.agentPresets();
    expect(afterDefault.presets.find(preset => preset.id === 'review')?.isDefault).toBe(true);
    expect(afterDefault.presets.find(preset => preset.id === 'default')?.isDefault).toBe(false);

    const removed = await client.removeAgentPreset('review-copy');
    expect(removed).toMatchObject({ ok: true, agentPreset: 'review-copy' });
    const finalList = await client.agentPresets();
    expect(finalList.presets.some(preset => preset.id === 'review-copy')).toBe(false);
  });

  test('device event stream delivers plaintext frames', async () => {
    const built = client.buildEventStreamRequest();
    const decode = createSseFrameDecoder();
    const response = await readFirstSseData(built.url, built.headers);
    expect(response.status).toBe(200);
    const frame = decode(JSON.parse(response.data));
    expect(frame.type).toBe('device/event');
    expect(frame.payload && frame.payload.type).toBe('device/heartbeat');
  });

  test('session stream pushes direct events with commands/live steps/jobs', async () => {
    const built = client.buildSseRequest('s-1', 0);
    const decode = createSseFrameDecoder();
    const frames = await collectSseFrames(
      built.url,
      built.headers,
      decode,
      () => client.sendMessage('s-1', 'stream-check', `cid-${Date.now()}`),
      'turn/end',
    );
    const types = frames.map(frame => frame.type);
    expect(types).toContain('assistant/chunk');
    expect(types).toContain('assistant/message');
    expect(types).toContain('turn/end');
    expect(types).toContain('session/live-steps');
    expect(types).toContain('session/jobs');
    expect(types).not.toContain('session/event');
    const text = frames
      .filter(frame => frame.type === 'assistant/chunk')
      .map(frame => frame.data && frame.data.chunk && frame.data.chunk.text)
      .join('');
    expect(text).toContain('收到：');
    const assistant = frames.find(frame => frame.type === 'assistant/message');
    expect(assistant.data.message.content[0].text).toContain('stream-check');
  });
  test('turn process steps, pagination and step details', async () => {
    const messages = await client.messages('s-1', { limit: 60 });
    const opener = messages.items.find(item => item.id === 'm-process-opener');
    expect(opener).toBeTruthy();
    expect(opener.turnProcess).toMatchObject({
      count: 28,
      stepsTruncated: true,
    });
    expect(opener.turnProcess.steps).toHaveLength(24);

    const latest = await client.turnSteps('s-1', { turn: 1, limit: 24 });
    expect(latest.steps).toHaveLength(24);
    expect(latest.count).toBe(28);
    expect(latest.hasMore).toBe(true);
    expect(latest.nextCursor).toBeTruthy();
    const older = await client.turnSteps('s-1', {
      turn: 1,
      cursor: latest.nextCursor,
      limit: 24,
    });
    expect(older.steps).toHaveLength(4);
    expect(older.hasMore).toBe(false);
    expect(older.steps[0].callId).toBe('call-old-0');

    const tool = await client.sessionStep('s-1', {
      kind: 'tool',
      callId: 'call-step-1',
      seq: 21,
      resultSeq: 22,
    });
    expect(tool.step).toMatchObject({ kind: 'tool', name: 'Read', state: 'ok' });
    expect(tool.step.argsRaw).toContain('README.md');
    expect(tool.step.output).toContain('Mock 宿主');
    const failed = await client.sessionStep('s-1', {
      kind: 'tool',
      callId: 'call-step-2',
    });
    expect(failed.step.state).toBe('error');
    expect(failed.step.diffs).toHaveLength(1);
    const think = await client.sessionStep('s-1', {
      kind: 'think',
      index: 0,
      seq: 20,
    });
    expect(think.step.kind).toBe('think');
    expect(think.step.text).toContain('过程步骤');

    await expect(client.turnSteps('s-1', { turn: 0 })).rejects.toMatchObject({
      status: 400,
    });
    await expect(client.turnSteps('s-1', { turn: 2 })).rejects.toMatchObject({
      status: 404,
      code: 'turn-not-found',
    });
    await expect(
      client.sessionStep('s-1', { kind: 'tool', callId: 'missing' }),
    ).rejects.toMatchObject({ status: 404, code: 'step-not-found' });
    await expect(
      client.sessionStep('s-1', { kind: 'tool' }),
    ).rejects.toMatchObject({ status: 400 });
  });
  test('llm model catalog', async () => {
    const models = await client.llmModels();
    expect(models.groups).toHaveLength(2);
    const deepseek = models.groups.find(group => group.provider === 'deepseek');
    expect(deepseek).toMatchObject({ displayName: 'DeepSeek' });
    expect(deepseek.models.map(model => model.id)).toEqual([
      'deepseek-chat',
      'deepseek-reasoner',
    ]);
    expect(models.revision).toBe('mock-models-rev-1');
  });
  test('inbox status, auto-clear toggle and clear aged files', async () => {
    const initial = await client.inboxStatus();
    expect(initial.root).toBe('/mock/mobile-inbox');
    expect(initial.files).toBe(3);
    expect(initial.deletableFiles).toBe(2);
    expect(initial.stagingFiles).toBe(1);
    expect(initial.keepHours).toBe(24);
    expect(initial.autoClear).toBe(false);
    expect(initial.oldestAt).toBeGreaterThan(0);

    const enabled = await client.inboxAuto(true);
    expect(enabled.autoClear).toBe(true);
    expect((await client.inboxStatus()).autoClear).toBe(true);
    const disabled = await client.inboxAuto(false);
    expect(disabled.autoClear).toBe(false);
    await expect(client.inboxAuto('yes')).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });

    const cleared = await client.inboxClear();
    expect(cleared.deletedFiles).toBe(3);
    expect(cleared.freedBytes).toBe(2520000);
    expect(cleared.failedFiles).toBe(0);
    expect(cleared.keepMs).toBe(24 * 60 * 60 * 1000);

    const after = await client.inboxStatus();
    expect(after.files).toBe(1);
    expect(after.bytes).toBe(1100000);
    expect(after.deletableFiles).toBe(0);
    expect(after.deletableBytes).toBe(0);
    expect(after.stagingFiles).toBe(0);
    expect(after.stagingBytes).toBe(0);
    expect(after.oldestAt).toBeGreaterThan(0);

    const secondClear = await client.inboxClear();
    expect(secondClear.deletedFiles).toBe(0);
    expect(secondClear.freedBytes).toBe(0);
  });
  test('host settings and llm providers read-only projection', async () => {
    const settings = await client.hostSettings();
    expect(settings.writable).toBe(true);
    expect(settings.hasDocument).toBe(true);
    expect(settings.namespaces).toHaveLength(3);

    const model = settings.namespaces.find(item => item.ns === 'model');
    expect(model).toMatchObject({
      applies: 'live',
      revision: 3,
      value: {
        defaultModel: 'deepseek-chat',
        reasoningEffort: 'medium',
        temperature: 0.7,
      },
    });
    const permission = settings.namespaces.find(item => item.ns === 'permission');
    expect(permission.value).toEqual({ defaultPreset: 'standard' });
    const llm = settings.namespaces.find(item => item.ns === 'llm');
    expect(llm.applies).toBe('restart');
    expect(llm.secrets).toEqual([
      { path: 'providers.deepseek.apiKey', set: true },
    ]);

    const providers = await client.llmProviders();
    expect(providers.providers).toHaveLength(3);
    expect(providers.providers.find(item => item.provider === 'deepseek')).toMatchObject({
      displayName: 'DeepSeek',
      active: true,
    });
    expect(providers.providers.find(item => item.provider === 'openai').active).toBe(
      false,
    );
    expect(providers.revision).toBe('mock-llm-rev-1');
  });

  test('host settings mutate validates ops and updates namespace', async () => {
    const before = await client.hostSettings();
    const model = before.namespaces.find(item => item.ns === 'model');
    expect(model.fields).toHaveLength(4);
    expect(model.fields.map(field => field.key)).toEqual([
      'defaultModel',
      'reasoningEffort',
      'temperature',
      'presets',
    ]);
    expect(model.fields[3]).toMatchObject({
      type: 'map',
      fields: [{ key: 'quick', type: 'map' }],
    });
    expect(
      model.fields.find(field => field.key === 'reasoningEffort').options,
    ).toEqual(['low', 'medium', 'high']);
    const permission = before.namespaces.find(item => item.ns === 'permission');
    expect(permission.fields[0].options).toEqual([
      'readonly',
      'standard',
      'trusted',
    ]);

    await expect(client.hostSettingsMutate('model', [])).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
    await expect(
      client.hostSettingsMutate('', [
        { op: 'set', path: ['temperature'], value: 0.5 },
      ]),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.hostSettingsMutate('model', [
        { op: 'set', path: ['temperature'], value: 3 },
      ]),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.hostSettingsMutate('model', [
        { op: 'set', path: ['reasoningEffort'], value: 'extreme' },
      ]),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.hostSettingsMutate('model', [
        { op: 'set', path: ['unknownKey'], value: true },
      ]),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.hostSettingsMutate('model', [
        { op: 'set', path: ['nested', 'x'], value: 1 },
      ]),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.hostSettingsMutate(
        'model',
        [{ op: 'set', path: ['temperature'], value: 0.5 }],
        999,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'settings/conflict' });

    const changed = await client.hostSettingsMutate(
      'model',
      [
        { op: 'set', path: ['reasoningEffort'], value: 'high' },
        { op: 'set', path: ['temperature'], value: 0.3 },
      ],
      model.revision,
    );
    expect(changed.namespace).toMatchObject({
      ns: 'model',
      revision: 4,
      value: {
        defaultModel: 'deepseek-chat',
        reasoningEffort: 'high',
        temperature: 0.3,
      },
    });
    const after = await client.hostSettings();
    expect(after.namespaces.find(item => item.ns === 'model')).toMatchObject({
      revision: 4,
      value: { reasoningEffort: 'high', temperature: 0.3 },
    });

    const unset = await client.hostSettingsMutate(
      'model',
      [{ op: 'unset', path: ['temperature'] }],
      4,
    );
    expect(unset.namespace.revision).toBe(5);
    expect(unset.namespace.value.temperature).toBeUndefined();

    const llm = await client.hostSettingsMutate(
      'llm',
      [{ op: 'set', path: ['streaming'], value: false }],
      1,
    );
    expect(llm.namespace).toMatchObject({
      ns: 'llm',
      revision: 2,
      value: { activeProvider: 'deepseek', streaming: false },
    });
    await expect(
      client.hostSettingsMutate(
        'llm',
        [{ op: 'set', path: ['streaming'], value: true }],
        1,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'settings/conflict' });

    const nested = await client.hostSettingsMutate(
      'model',
      [
        { op: 'set', path: ['presets', 'quick', 'enabled'], value: false },
        { op: 'set', path: ['presets', 'quick', 'label'], value: '慢速' },
      ],
      5,
    );
    expect(nested.namespace.revision).toBe(6);
    expect(nested.namespace.value.presets).toEqual({
      quick: { enabled: false, label: '慢速' },
    });
    const nestedUnset = await client.hostSettingsMutate(
      'model',
      [{ op: 'unset', path: ['presets', 'quick', 'label'] }],
      6,
    );
    expect(nestedUnset.namespace.revision).toBe(7);
    expect(nestedUnset.namespace.value.presets.quick).toEqual({
      enabled: false,
    });
    await expect(
      client.hostSettingsMutate(
        'model',
        [{ op: 'set', path: ['presets', 'missing', 'enabled'], value: true }],
        7,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.hostSettingsMutate(
        'model',
        [{ op: 'set', path: ['temperature', 'nested'], value: 1 }],
        7,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
  });

  test('device profile refresh, study and learning switches', async () => {
    const initial = await client.deviceProfile();
    expect(initial.profile).toMatchObject({
      name: 'arch-desktop',
      platform: 'linux',
      note: '',
      revision: 'mock-profile-rev-1',
    });
    expect(initial.profile.workspaces).toContain('dsh-mobile-plugin');
    expect(initial.profile.recentTitles).toContain('Mock 会话');

    const switches = await client.learningSwitches();
    expect(switches).toMatchObject({
      ok: true,
      passiveEnabled: true,
      modelEnabled: false,
    });

    const disabled = await client.deviceProfileStudy();
    expect(disabled).toMatchObject({
      ok: false,
      error: { code: 'learning-disabled' },
    });

    const enabled = await client.setLearningSwitches({ modelEnabled: true });
    expect(enabled).toMatchObject({
      ok: true,
      passiveEnabled: true,
      modelEnabled: true,
    });

    const noChannel = await client.deviceProfileStudy({
      channelId: 'missing',
    });
    expect(noChannel).toMatchObject({
      ok: false,
      error: { code: 'no-channel' },
    });

    const studied = await client.deviceProfileStudy();
    expect(studied.ok).toBe(true);
    if (studied.ok) {
      expect(studied.profile.note).toContain('开发和测试');
      expect(studied.profile.revision).not.toBe('mock-profile-rev-1');
      expect(studied.profile.updatedAt).toBeGreaterThan(
        initial.profile.updatedAt,
      );
    }

    const off = await client.setLearningSwitches({
      passiveEnabled: false,
      modelEnabled: false,
    });
    expect(off).toMatchObject({
      ok: true,
      passiveEnabled: false,
      modelEnabled: false,
    });

    const refreshed = await client.deviceProfileRefresh();
    expect(refreshed.profile.updatedAt).toBeGreaterThan(
      studied.ok ? studied.profile.updatedAt : 0,
    );
    expect(refreshed.profile.revision).not.toBe(
      studied.ok ? studied.profile.revision : '',
    );
  });

  test('model channels list, discover, save and delete', async () => {
    const initial = await client.channels();
    expect(initial.channels).toHaveLength(3);
    expect(
      initial.channels.find(channel => channel.id === 'deepseek'),
    ).toMatchObject({ source: 'external', active: true });
    expect(
      initial.channels.find(channel => channel.id === 'local-gateway'),
    ).toMatchObject({
      source: 'custom',
      protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8000/v1',
    });
    expect(initial.revision).toBe('mock-channels-rev-1');

    const discovered = await client.channelDiscover({
      protocol: 'openai-completions',
      baseUrl: 'https://api.example.com/v1/',
    });
    expect(discovered.baseUrl).toBe('https://api.example.com/v1');
    expect(discovered.models.map(model => model.id)).toEqual([
      'example-chat',
      'example-reasoner',
    ]);
    expect(discovered.models[0].contextWindow).toBe(131072);

    const anthropic = await client.channelDiscover({
      protocol: 'anthropic-messages',
      baseUrl: 'https://anthropic.example.com',
    });
    expect(anthropic.models.map(model => model.id)).toEqual([
      'claude-sonnet',
      'claude-haiku',
    ]);
    await expect(
      client.channelDiscover({
        protocol: 'unknown-protocol',
        baseUrl: 'https://api.example.com',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.channelDiscover({
        protocol: 'openai-completions',
        baseUrl: 'ftp://api.example.com',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.channelDiscover({
        protocol: 'openai-completions',
        baseUrl: 'https://unreachable.example.com',
      }),
    ).rejects.toMatchObject({ status: 422, code: 'discover-failed' });

    const valid = {
      name: 'UI Gateway',
      protocol: 'openai-responses',
      baseUrl: 'https://api.example.com/v1',
      models: [{ id: 'model-a', name: 'Model A' }, { id: 'model-b' }],
    };
    await expect(
      client.channelSave({ ...valid, name: '' }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.channelSave({ ...valid, protocol: 'bad' }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.channelSave({ ...valid, baseUrl: 'not-a-url' }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.channelSave({ ...valid, models: [] }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.channelSave({
        ...valid,
        models: [{ id: 'model-a' }, { id: 'model-a' }],
      }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.channelSave({ ...valid, id: 'ghost-channel' }),
    ).rejects.toMatchObject({ status: 404, code: 'not-found' });

    const created = await client.channelSave(valid);
    expect(created.channel).toMatchObject({
      id: 'ui-gateway',
      name: 'UI Gateway',
      source: 'custom',
      protocol: 'openai-responses',
      baseUrl: 'https://api.example.com/v1',
    });
    expect(created.channel.models).toHaveLength(2);
    const afterCreate = await client.channels();
    expect(afterCreate.channels).toHaveLength(4);
    expect(afterCreate.revision).not.toBe(initial.revision);

    const edited = await client.channelSave({
      id: 'ui-gateway',
      name: 'UI Gateway 2',
      protocol: 'anthropic-messages',
      baseUrl: 'https://anthropic.example.com',
      models: [{ id: 'claude-sonnet' }],
    });
    expect(edited.channel).toMatchObject({
      id: 'ui-gateway',
      name: 'UI Gateway 2',
      protocol: 'anthropic-messages',
    });
    expect(edited.channel.models).toHaveLength(1);

    await client.channelDelete('ui-gateway');
    const afterDelete = await client.channels();
    expect(
      afterDelete.channels.some(channel => channel.id === 'ui-gateway'),
    ).toBe(false);
    await expect(client.channelDelete('ui-gateway')).rejects.toMatchObject({
      status: 404,
      code: 'not-found',
    });
    await expect(client.channelDelete('deepseek')).rejects.toMatchObject({
      status: 404,
      code: 'not-found',
    });
    await expect(client.channelDelete('Bad ID')).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
  });

  test('session artifacts collect presented files and batch stat', async () => {
    const messages = await client.messages('s-1', { limit: 200 });
    const paths = [];
    for (const item of messages.items) {
      if (!Array.isArray(item.presentedFiles)) continue;
      for (const file of item.presentedFiles) {
        if (!paths.includes(file.path)) paths.push(file.path);
      }
    }
    expect(paths).toHaveLength(8);

    const stats = await client.sessionArtifacts('s-1', paths);
    expect(stats.items).toHaveLength(8);
    expect(
      stats.items.find(item => item.path.endsWith('README.md')),
    ).toMatchObject({ status: 'ok', size: 151026 });
    expect(
      stats.items.find(item => item.path.endsWith('release-notes.md')),
    ).toMatchObject({ status: 'ok', size: 118 });
    const readme = stats.items.find(item => item.path.endsWith('README.md'));
    expect(readme.mtime).toBeGreaterThan(0);
    expect(
      stats.items.find(item => item.path.includes('secret')),
    ).toMatchObject({ status: 'denied' });
    expect(
      stats.items.find(item => item.path.includes('missing')),
    ).toMatchObject({ status: 'missing' });
    expect(
      stats.items.find(item => item.path.endsWith('screenshot.png')),
    ).toMatchObject({ status: 'ok', size: 267 });
    expect(
      stats.items.find(item => item.path.endsWith('release.bin')),
    ).toMatchObject({ status: 'ok', size: 13 });
    expect(
      stats.items.find(item => item.path.endsWith('empty.txt')),
    ).toMatchObject({ status: 'ok', size: 0 });
    expect(
      stats.items.find(item => item.path.endsWith('turn2-notes.md')),
    ).toMatchObject({ status: 'ok' });

    const empty = await client.sessionArtifacts('s-1', []);
    expect(empty.items).toEqual([]);
    const deduped = await client.sessionArtifacts('s-1', [
      paths[0],
      paths[0],
    ]);
    expect(deduped.items).toHaveLength(1);
    await expect(
      client.sessionArtifacts('s-1', ['']),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.sessionArtifacts('missing-session', ['/mock/x']),
    ).rejects.toMatchObject({ status: 404, code: 'session-not-found' });
  });
});
