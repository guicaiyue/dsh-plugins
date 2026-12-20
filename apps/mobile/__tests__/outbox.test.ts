jest.mock('@react-native-async-storage/async-storage', () => {
  const store: Record<string, string> = {};
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store[key] ?? null),
      setItem: jest.fn(async (key: string, value: string) => {
        store[key] = value;
      }),
      removeItem: jest.fn(async (key: string) => {
        delete store[key];
      }),
    },
  };
});

import {
  clearOutbox,
  loadOutbox,
  normalizeOutbox,
  saveOutbox,
} from '../src/storage/outboxStore';

describe('outbox store', () => {
  test('normalizes persisted entries and resumes sending as pending', () => {
    const entries = normalizeOutbox([
      {
        id: 'ob-1',
        clientMessageId: 'cid-1',
        sessionId: 's-1',
        text: 'hello',
        createdAt: 1000,
        attempts: 2,
        status: 'sending',
        images: [{ mediaType: 'image/png', data: 'abc', name: 'a.png' }],
      },
      {
        id: 'ob-2',
        clientMessageId: 'cid-2',
        sessionId: 's-1',
        text: 'failed',
        createdAt: 2000,
        attempts: 1,
        status: 'failed',
        lastError: 'boom',
      },
      { id: 'bad' },
      null,
    ]);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      id: 'ob-1',
      status: 'pending',
      attempts: 2,
      images: [{ mediaType: 'image/png', data: 'abc', name: 'a.png' }],
    });
    expect(entries[1]).toMatchObject({
      id: 'ob-2',
      status: 'failed',
      lastError: 'boom',
    });
    expect(normalizeOutbox('nope')).toEqual([]);
  });

  test('saves, loads and clears entries', async () => {
    await saveOutbox([
      {
        id: 'ob-1',
        clientMessageId: 'cid-1',
        sessionId: 's-1',
        text: 'queued',
        createdAt: 123,
        attempts: 1,
        status: 'pending',
        nextAttemptAt: 456,
      },
    ]);
    const loaded = await loadOutbox();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toMatchObject({
      text: 'queued',
      nextAttemptAt: 456,
    });
    await clearOutbox();
    await expect(loadOutbox()).resolves.toEqual([]);
  });
});
