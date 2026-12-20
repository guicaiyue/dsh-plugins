/**
 * 两类已适配操作卡（enable_official_plugin / create_personalized_page）的 mock 契约测试。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');

jest.setTimeout(30000);

describe('action card kinds mock integration', () => {
  let child;
  let client;

  beforeAll(async () => {
    const port = await freePort();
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

  test('exposes plugin and personalized-page proposals with a failed plugin decision', async () => {
    const stats = await client.sessionStats('s-1');
    const cards = stats.projections.actionCards;
    expect(cards.proposals['card-2']).toMatchObject({
      action: 'enable_official_plugin',
      title: '启用 GitHub 连接器',
      details: { name: 'dsh-connector-github' },
    });
    expect(cards.proposals['card-3']).toMatchObject({
      action: 'create_personalized_page',
      details: { slot: 'sidebar-right' },
    });
    expect(cards.decisions['card-2']).toMatchObject({
      phase: 'failed',
      data: {
        errorCode: 'build-blocked',
        pendingBuilds: ['sharp', '@parcel/watcher'],
      },
    });
  });

  test('approves pending install scripts on the plugin card', async () => {
    const approved = await client.actionCardAct('s-1', 'card-2', 'approve');
    expect(approved).toMatchObject({
      ok: true,
      accepted: true,
      result: {
        status: 'settled',
        decision: {
          cardId: 'card-2',
          action: 'enable_official_plugin',
          phase: 'enabled',
        },
      },
    });
    const stats = await client.sessionStats('s-1');
    expect(stats.projections.actionCards.decisions['card-2'].phase).toBe(
      'enabled',
    );
  });

  test('validates create payload and supports create/undo/restore for the page card', async () => {
    await expect(
      client.actionCardAct('s-1', 'card-3', 'create', {}),
    ).rejects.toMatchObject({ status: 400, code: 'invalid-location' });
    await expect(
      client.actionCardAct('s-1', 'card-3', 'create', { slot: 'bogus' }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid-location' });

    const created = await client.actionCardAct('s-1', 'card-3', 'create', {
      slot: 'sidebar-right',
      customLocation: '放到右侧栏顶部',
    });
    expect(created).toMatchObject({
      ok: true,
      accepted: true,
      result: {
        status: 'settled',
        decision: {
          cardId: 'card-3',
          action: 'create_personalized_page',
          phase: 'installed',
          data: {
            slot: 'sidebar-right',
            customLocation: '放到右侧栏顶部',
          },
        },
      },
    });

    const undone = await client.actionCardAct('s-1', 'card-3', 'undo');
    expect(undone.result).toMatchObject({
      status: 'settled',
      decision: { phase: 'removed' },
    });

    const restored = await client.actionCardAct('s-1', 'card-3', 'restore');
    expect(restored.result).toMatchObject({
      status: 'settled',
      decision: { phase: 'installed' },
    });

    const stats = await client.sessionStats('s-1');
    expect(stats.projections.actionCards.decisions['card-3'].phase).toBe(
      'installed',
    );
  });
});
