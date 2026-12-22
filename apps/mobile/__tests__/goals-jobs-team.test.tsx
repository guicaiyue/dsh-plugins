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

jest.mock('react-native/Libraries/Pressability/PressabilityDebug', () => ({
  __esModule: true,
  PressabilityDebugView: () => null,
  useIsEnabled: () => false,
  isEnabled: () => false,
}));

jest.mock('react-native-keychain', () => ({
  __esModule: true,
  getGenericPassword: jest.fn(async () => false),
  setGenericPassword: jest.fn(async () => true),
  resetGenericPassword: jest.fn(async () => true),
  ACCESSIBLE: {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
  },
}));

jest.mock('../src/i18n', () => {
  const actual = jest.requireActual('../src/i18n');
  return {
    ...actual,
    useI18n: () => ({
      locale: 'en',
      t: (key: string, params?: Record<string, string | number>) =>
        actual.translate('en', key, params),
      setLocale: async () => undefined,
    }),
  };
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ApiError, MobileClient } from '../src/api/client';
import { translate, type TranslateFn } from '../src/i18n';
import { ThemeProvider } from '../src/theme';
import type { MobileSession } from '../src/types/session';
import type { GoalHistoryItem, JobFollowFrame, MessageItem, SubagentEntry } from '../src/types/api';
import {
  applyJobFollowFrame,
  chatRowsOf,
  displayableMessages,
  goalActionErrorText,
  initialJobFollowState,
  isChatBubbleItem,
  isGoalConflict,
  jobFollowErrorText,
  jobFollowOutputText,
  jobFollowReconnectDelay,
  jobFollowShouldReconnect,
  jobFollowTerminal,
  planModeErrorText,
  readPlanMode,
  readTurnError,
  turnErrorNotices,
} from '../src/screens/chat/chatModel';
import { GoalCreateModal } from '../src/screens/components/goal/GoalCreateModal';
import { PlanModeSwitch } from '../src/screens/components/goal/PlanModeSwitch';
import {
  loadTeamSnapshot,
  readAgentTeam,
  subagentContinuable,
  subagentUnavailableReason,
  teamToggleErrorText,
  toggleTeamMode,
  type TeamSnapshot,
} from '../src/screens/components/team/teamModel';
import { TeamPanelView } from '../src/screens/components/team/TeamPanel';
import { JobFollowView } from '../src/screens/chat/modals/JobFollowModal';
import { TurnErrorNotice } from '../src/screens/chat/modals/TurnErrorNotice';
import { GoalHistoryCard } from '../src/screens/GoalHistoryScreen';

interface NodeHttpRequest {
  destroy: () => void;
  on: (event: 'error', cb: (error: Error) => void) => void;
}
interface NodeHttpResponse {
  statusCode?: number;
  on: <T>(event: string, cb: (arg: T) => void) => void;
}
interface NodeHttpModule {
  get: (
    url: string,
    options: { headers: Record<string, string> },
    cb: (response: NodeHttpResponse) => void,
  ) => NodeHttpRequest;
}
const http: NodeHttpModule = require('node:http');
const historyDerive: {
  deriveMessages: (
    events: unknown[],
    sessionId: string,
    lookback: null,
    projection: string,
  ) => unknown[];
// eslint-disable-next-line @nx/enforce-module-boundaries -- 集成测试要逐字比对插件宿主端的 history-derive（插件仅桌面端运行），按 packages/test-fixtures 里既有做法显式豁免
} = require('../../../packages/dsh-mobile-plugin/lib/mobile/history-derive.js');  // 宿主搬进 packages/dsh-mobile-plugin

const testHelpers: {
  freePort: () => Promise<number>;
  startMockHost: (port: number) => Promise<{
    child: { kill: (signal?: string) => void };
    baseUrl: string;
  }>;
  tailscaleSession: (baseUrl: string) => MobileSession;
} = require('@dsh-mobile/test-fixtures/mobile-test-helpers.cjs');

jest.setTimeout(30000);

const enT: TranslateFn = (key, params) => translate('en', key, params);

function collectSse(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; frames: JobFollowFrame[] }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      request.destroy();
      reject(new Error('SSE timeout'));
    }, 5000);
    const request = http.get(url, { headers }, response => {
      let raw = '';
      response.on('data', (chunk: { toString: (encoding: string) => string }) => {
        raw += chunk.toString('utf8');
      });
      response.on('end', () => {
        clearTimeout(timer);
        const frames = raw
          .split('\n\n')
          .filter(block => block.startsWith('data: '))
          .map(block => JSON.parse(block.slice('data: '.length)) as JobFollowFrame);
        resolve({ status: response.statusCode ?? 0, frames });
      });
    });
    request.on('error', (error: Error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

class FakeXHR {
  static instances: FakeXHR[] = [];
  readyState = 0;
  status = 0;
  responseText = '';
  method = '';
  url = '';
  headers: Record<string, string> = {};
  onreadystatechange: (() => void) | null = null;
  onprogress: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;

  constructor() {
    FakeXHR.instances.push(this);
  }

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(key: string, value: string) {
    this.headers[key] = value;
  }

  send() {}

  abort() {
    this.onabort?.();
  }

  push(text: string, status = 200) {
    this.status = status;
    this.responseText += text;
    this.readyState = 3;
    this.onreadystatechange?.();
    this.onprogress?.();
  }

  end(status = 200) {
    this.status = status;
    this.readyState = 4;
    this.onreadystatechange?.();
  }
}

function sseFrame(frame: unknown): string {
  return `data: ${JSON.stringify(frame)}\n\n`;
}

function baseJob(id = 'j-1') {
  return {
    id,
    kind: 'bash',
    label: 'Build job',
    status: 'running',
    startedAt: 1,
  };
}

describe('T7 goal / plan mode / job follow / team helpers', () => {
  test('readPlanMode parses projection and defaults pending to false', () => {
    expect(readPlanMode({})).toBe(null);
    expect(readPlanMode({ planMode: { active: 'yes' } })).toBe(null);
    expect(readPlanMode({ planMode: { active: true } })).toEqual({
      active: true,
      pending: false,
    });
    expect(readPlanMode({ planMode: { active: false, pending: true } })).toEqual({
      active: false,
      pending: true,
    });
  });

  test('plan mode error mapping distinguishes unavailable / rejected / busy', () => {
    expect(
      planModeErrorText(new ApiError(503, 'plan-unavailable', 'raw'), enT),
    ).toBe('This host or preset does not support plan mode');
    expect(
      planModeErrorText(new ApiError(409, 'plan-command-failed', 'nope'), enT),
    ).toBe('nope');
    expect(
      planModeErrorText(new ApiError(400, 'session-agent-busy', 'busy'), enT),
    ).toBe('Session is busy; try toggling plan mode later');
    expect(planModeErrorText(new Error('boom'), enT)).toBe('boom');
  });

  test('goal action errors and CAS conflicts are mapped explicitly', () => {
    const stale = new ApiError(409, 'GOAL_STALE_REVISION', 'stale');
    const exists = new ApiError(409, 'GOAL_ALREADY_EXISTS', 'exists');
    const missing = new ApiError(404, 'GOAL_NOT_FOUND', 'missing');
    expect(isGoalConflict(stale)).toBe(true);
    expect(isGoalConflict(exists)).toBe(true);
    expect(isGoalConflict(missing)).toBe(false);
    expect(goalActionErrorText(stale, enT)).toContain('updated elsewhere');
    expect(goalActionErrorText(exists, enT)).toContain('already has an active goal');
    expect(goalActionErrorText(missing, enT)).toBe('This session has no goal');
    expect(goalActionErrorText(new Error('raw'), enT)).toBe('raw');
  });

  test('job follow frames accumulate output, lossy gaps, terminal and error', () => {
    let state = initialJobFollowState(0);
    expect(state.opened).toBe(false);
    expect(jobFollowShouldReconnect(state)).toBe(true);

    state = applyJobFollowFrame(state, {
      type: 'opened',
      sessionId: 's-1',
      jobId: 'j-1',
      job: baseJob(),
      from: 0,
    });
    expect(state.opened).toBe(true);
    expect(state.status).toBe('running');
    expect(state.next).toBe(0);

    state = applyJobFollowFrame(state, {
      type: 'output',
      sessionId: 's-1',
      jobId: 'j-1',
      chunks: [
        { at: 1, text: 'line-1\n', channel: 'stdout' },
        { at: 2, text: 'line-2\n', channel: 'stderr', gapBefore: true },
      ],
      next: 14,
      lossy: true,
    });
    expect(state.next).toBe(14);
    expect(state.lossy).toBe(true);
    expect(jobFollowOutputText(state, '[gap]')).toBe(
      'line-1\n[gap]\nline-2\n',
    );

    state = applyJobFollowFrame(state, {
      type: 'status',
      sessionId: 's-1',
      jobId: 'j-1',
      job: { ...baseJob(), status: 'completed' },
    });
    expect(state.terminal).toBe(true);
    expect(jobFollowTerminal('completed')).toBe(true);
    expect(jobFollowTerminal('running')).toBe(false);
    expect(jobFollowShouldReconnect(state)).toBe(false);
    expect(jobFollowReconnectDelay(1)).toBe(1200);
    expect(jobFollowReconnectDelay(99)).toBe(5000);

    const errored = applyJobFollowFrame(initialJobFollowState(3), {
      type: 'error',
      sessionId: 's-1',
      jobId: 'j-1',
      error: { code: 'jobs-unavailable', message: 'down' },
    });
    expect(errored.error).toEqual({ code: 'jobs-unavailable', message: 'down' });
    expect(jobFollowShouldReconnect(errored)).toBe(false);
    expect(jobFollowErrorText(errored.error!, enT)).toBe(
      'The host has no job control service.',
    );
    expect(
      jobFollowErrorText({ code: 'job-not-found' }, enT),
    ).toBe('Job not found; it may have been cleaned up.');
    expect(
      jobFollowErrorText({ code: 'jobs_failed', message: 'bad' }, enT),
    ).toBe('Failed to read job process stream.');
  });

  test('goal create/complete events and structural rows never render as chat bubbles', () => {
    const events = [
      {
        type: 'goal/change',
        seq: 4,
        time: 1797712086870,
        data: {
          kind: 'goal/change',
          version: 1,
          operation: 'create',
          goal: {
            id: 'goal-1',
            revision: 1,
            objective: 'Manual test goal',
            phase: 'active',
            maxGoalRounds: 256,
          },
          roundsStarted: 0,
          createdAt: 1797712086870,
          updatedAt: 1797712086870,
        },
      },
      {
        type: 'turn/start',
        seq: 5,
        time: 1797712086888,
        data: { turn: 1 },
      },
      {
        type: 'turn/end',
        seq: 6,
        time: 1797712086894,
        data: {
          turn: 1,
          reason: {
            kind: 'error',
            error: { message: 'cwd unavailable', code: 'UNKNOWN' },
          },
        },
      },
      {
        type: 'goal/change',
        seq: 10,
        time: 1797712107812,
        data: {
          kind: 'goal/change',
          version: 1,
          operation: 'complete',
          goal: {
            id: 'goal-1',
            revision: 2,
            objective: 'Manual test goal',
            phase: 'complete',
            maxGoalRounds: 256,
          },
          roundsStarted: 0,
          createdAt: 1797712086870,
          updatedAt: 1797712107812,
        },
      },
    ];
    const derived = historyDerive.deriveMessages(
      events,
      's-goal-goal-events',
      null,
      '',
    ) as MessageItem[];
    // 宿主目前把 goal/change 直接忽略、turn/end 折成结构化行；结构化行不带 role。
    expect(derived.some(item => item.role === 'operation')).toBe(false);
    expect(displayableMessages(derived)).toEqual([]);
    const derivedRows = chatRowsOf(derived, [], enT);
    expect(derivedRows).toHaveLength(1);
    expect(derivedRows[0]).toMatchObject({
      type: 'turnError',
      notice: {
        id: 'turn-1',
        message: 'cwd unavailable',
        code: 'UNKNOWN',
        turn: 1,
      },
    });
    expect(derivedRows.some(row => row.type === 'message')).toBe(false);
    expect(turnErrorNotices(derived, enT).map(item => item.message)).toEqual([
      'cwd unavailable',
    ]);
    expect(readTurnError({ id: 'x', role: 'assistant', text: 'ok' }, enT)).toBe(
      null,
    );

    const mixed = [
      {
        id: 'turn-1',
        kind: 'turn-error',
        message: 'cwd unavailable',
        seq: 6,
      },
      { id: 'goal-op', role: 'operation', text: '', seq: 7 },
      { id: 'goal-op-2', role: 'Operation', text: '[Non-text content]', seq: 8 },
      { id: 'cmd-1', kind: 'command', name: 'plan', status: 'done', text: 'Plan mode on.', seq: 9 },
      { id: 'u-1', role: 'user', text: 'continue', seq: 10 },
      { id: 'a-1', role: 'assistant', text: 'done', seq: 11 },
    ] as unknown as MessageItem[];
    const visible = displayableMessages(mixed);
    expect(visible.map(item => item.id)).toEqual(['u-1', 'a-1']);
    expect(visible.every(item => isChatBubbleItem(item))).toBe(true);
    expect(visible.some(item => item.role !== 'user' && item.role !== 'assistant')).toBe(false);
    expect(visible.some(item => item.text === '[Non-text content]')).toBe(false);

    const mixedRows = chatRowsOf(mixed, [], enT);
    expect(mixedRows.filter(row => row.type === 'turnError')).toHaveLength(1);
    const errorRow = mixedRows.find(row => row.type === 'turnError');
    expect(errorRow && errorRow.type === 'turnError' ? errorRow.notice.message : '').toBe(
      'cwd unavailable',
    );
    expect(
      mixedRows
        .filter(row => row.type === 'message')
        .map(row => row.key),
    ).toEqual(['u-1', 'a-1']);
    expect(
      mixedRows.some(
        row => row.type === 'message' && row.item.text === '[Non-text content]',
      ),
    ).toBe(false);
  });

  test('team model reads projection tasks and classifies members', () => {
    const projection = readAgentTeam({
      agentTeam: {
        enabled: true,
        tasks: [
          {
            id: 't1',
            subject: 'Audit UI',
            status: 'in_progress',
            ownerName: 'reviewer',
            blockedBy: ['t0'],
            ready: false,
          },
          { id: 't2', description: 'Ship release', status: 'completed', ready: true },
        ],
      },
    });
    expect(projection.enabled).toBe(true);
    expect(projection.tasks).toHaveLength(2);
    expect(projection.tasks[0]).toMatchObject({
      id: 't1',
      label: 'Audit UI',
      status: 'in_progress',
      owner: 'reviewer',
      blockedBy: ['t0'],
      ready: false,
    });
    expect(projection.tasks[1].label).toBe('Ship release');
    expect(readAgentTeam({}).projectionPresent).toBe(false);

    const continuable: SubagentEntry = {
      kind: 'child',
      id: 'a',
      mode: 'continuable',
      targetAvailable: true,
    };
    const oneShot: SubagentEntry = {
      kind: 'child',
      id: 'b',
      mode: 'one-shot',
      targetAvailable: false,
    };
    const diagnostic: SubagentEntry = {
      kind: 'diagnostic',
      id: 'c',
      reason: 'unsupported',
    };
    expect(subagentContinuable(continuable)).toBe(true);
    expect(subagentContinuable(oneShot)).toBe(false);
    expect(subagentUnavailableReason(continuable)).toBe(null);
    expect(subagentUnavailableReason(oneShot)).toBe('targetUnavailable');
    expect(subagentUnavailableReason(diagnostic)).toBe('diagnostic');
    expect(
      teamToggleErrorText(
        new ApiError(400, 'TEAM_LEAD_REQUIRED', 'TEAM_LEAD_REQUIRED'),
        enT,
      ),
    ).toBe('Only the root session can toggle team mode');
    expect(
      teamToggleErrorText(new ApiError(503, 'host-unavailable', 'x'), enT),
    ).toBe('No team service is available on this computer');
  });
});

describe('T7 UI components (SSR)', () => {
  const render = (element: React.ReactElement) =>
    renderToStaticMarkup(<ThemeProvider>{element}</ThemeProvider>);

  test('GoalCreateModal renders fields, busy and error copy', () => {
    const html = render(
      <GoalCreateModal
        visible
        objective="Ship T7"
        maxRoundsText=""
        error="Objective cannot be empty"
        busy
        onChangeObjective={() => undefined}
        onChangeMaxRounds={() => undefined}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain('New goal');
    expect(html).toContain('Objective');
    expect(html).toContain('Max rounds (optional)');
    expect(html).toContain('Objective cannot be empty');
    expect(html).toContain('Creating…');
  });

  test('PlanModeSwitch renders pending, error and unavailable states', () => {
    const pending = render(
      <PlanModeSwitch
        active={false}
        pending
        available
        busy={false}
        error={null}
        onToggle={() => undefined}
      />,
    );
    expect(pending).toContain('Plan mode');
    expect(pending).toContain('Pending: on');

    const pendingOff = render(
      <PlanModeSwitch
        active
        pending
        available
        error="Plan mode command was rejected"
        onToggle={() => undefined}
      />,
    );
    expect(pendingOff).toContain('Pending: off');
    expect(pendingOff).toContain('Plan mode command was rejected');

    const unavailable = render(
      <PlanModeSwitch
        active={false}
        pending={false}
        available={false}
        onToggle={() => undefined}
      />,
    );
    expect(unavailable).toContain('Unavailable');
    expect(unavailable).toContain('Plan mode is not available');
  });

  test('TeamPanelView renders empty state, members/tasks and plugin-unavailable', () => {
    const empty: TeamSnapshot = {
      enabled: false,
      tasks: [],
      projectionPresent: true,
      failure: null,
      entries: [],
      parentAvailable: true,
      rootAvailable: null,
      statsError: null,
      subagentsError: null,
      pluginUnavailable: false,
    };
    const emptyHtml = render(
      <TeamPanelView
        snapshot={empty}
        loading={false}
        unavailable={false}
        busy={false}
        error={null}
        notice={null}
        onRefresh={() => undefined}
        onToggle={() => undefined}
        onDismissNotice={() => undefined}
      />,
    );
    expect(emptyHtml).toContain('Agent team');
    expect(emptyHtml).toContain('Enable team mode');
    expect(emptyHtml).toContain('No team members yet');
    expect(emptyHtml).toContain('No team tasks yet');

    const populated: TeamSnapshot = {
      ...empty,
      enabled: true,
      entries: [
        {
          kind: 'child',
          id: 'sa-1',
          label: 'reviewer',
          mode: 'continuable',
          activity: 'running',
          targetAvailable: true,
        },
        {
          kind: 'child',
          id: 'sa-2',
          label: 'tester',
          mode: 'one-shot',
          activity: 'inactive',
          targetAvailable: false,
        },
      ],
      tasks: [
        {
          id: 't1',
          label: 'Audit UI',
          status: 'in_progress',
          owner: 'reviewer',
          ready: true,
        },
      ],
    };
    const populatedHtml = render(
      <TeamPanelView
        snapshot={populated}
        loading={false}
        unavailable={false}
        busy={false}
        error={null}
        notice="Team mode enabled"
        onRefresh={() => undefined}
        onToggle={() => undefined}
        onDismissNotice={() => undefined}
      />,
    );
    expect(populatedHtml).toContain('Disable team mode');
    expect(populatedHtml).toContain('reviewer');
    expect(populatedHtml).toContain('Not continuable');
    expect(populatedHtml).toContain('Audit UI');
    expect(populatedHtml).toContain('Owner reviewer');

    const unavailableHtml = render(
      <TeamPanelView
        snapshot={{ ...empty, pluginUnavailable: true }}
        loading={false}
        unavailable
        busy={false}
        error={null}
        notice={null}
        onRefresh={() => undefined}
        onToggle={() => undefined}
        onDismissNotice={() => undefined}
      />,
    );
    expect(unavailableHtml).toContain('Team plugin not loaded');
    expect(unavailableHtml).toContain('team plugin not loaded');
  });

  test('JobFollowView renders output, lossy gap, terminal and error', () => {
    let state = initialJobFollowState(0);
    state = applyJobFollowFrame(state, {
      type: 'opened',
      sessionId: 's-1',
      jobId: 'j-1',
      job: baseJob(),
      from: 0,
    });
    state = applyJobFollowFrame(state, {
      type: 'output',
      sessionId: 's-1',
      jobId: 'j-1',
      chunks: [
        { at: 1, text: 'hello output\n', channel: 'stdout' },
        { at: 2, text: 'after gap\n', channel: 'stdout', gapBefore: true },
      ],
      next: 20,
      lossy: true,
    });
    const liveHtml = render(
      <JobFollowView
        state={state}
        connected
        reconnect={null}
        reconnectExhausted={false}
        cancelBusy={false}
        cancelError={null}
        cancellable
        onCancel={() => undefined}
        onReconnect={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(liveHtml).toContain('Connected');
    expect(liveHtml).toContain('hello output');
    expect(liveHtml).toContain('after gap');
    expect(liveHtml).toContain('[earlier output missing]');
    expect(liveHtml).toContain('Some earlier output was evicted');
    expect(liveHtml).toContain('Cancel job');
    expect(liveHtml).toContain('Job running (running)');

    const terminal = applyJobFollowFrame(state, {
      type: 'status',
      sessionId: 's-1',
      jobId: 'j-1',
      job: { ...baseJob(), status: 'completed' },
    });
    const terminalHtml = render(
      <JobFollowView
        state={terminal}
        connected={false}
        reconnect={null}
        reconnectExhausted={false}
        cancelBusy={false}
        cancelError={null}
        cancellable={false}
        onCancel={() => undefined}
        onReconnect={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(terminalHtml).toContain('Job ended (completed)');
    expect(terminalHtml).not.toContain('Cancel job');

    const errored = applyJobFollowFrame(terminal, {
      type: 'error',
      sessionId: 's-1',
      jobId: 'j-1',
      error: { code: 'jobs_failed', message: 'stream broke' },
    });
    const errorHtml = render(
      <JobFollowView
        state={errored}
        connected={false}
        reconnect={{ attempt: 2, from: 20 }}
        reconnectExhausted={false}
        cancelBusy={false}
        cancelError="cancel failed"
        cancellable={false}
        onCancel={() => undefined}
        onReconnect={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(errorHtml).toContain('Failed to read job process stream.');
    expect(errorHtml).toContain('cancel failed');
  });

  test('TurnErrorNotice renders visible error card without non-text fallback', () => {
    const html = render(
      <TurnErrorNotice
        notice={{
          id: 'turn-1',
          message: 'zifei API error (401): invalid key',
          code: 'AUTH',
          turn: 1,
          seq: 20,
        }}
      />,
    );
    expect(html).toContain('Turn failed');
    expect(html).toContain('zifei API error (401): invalid key');
    expect(html).toContain('AUTH');
    expect(html).toContain('Turn 1');
    expect(html).not.toContain('[Non-text content]');
    expect(html).not.toContain('Operation');

    const fallbackHtml = render(
      <TurnErrorNotice
        notice={{
          id: 'turn-2',
          message: translate('en', 'chat.turnError.fallback'),
        }}
      />,
    );
    expect(fallbackHtml).toContain('The host returned no error details');
  });

  test('GoalHistoryCard renders snapshot and clear items', () => {
    const snapshot: GoalHistoryItem = {
      seq: 20,
      time: 1766000100000,
      operation: 'edit',
      goal: {
        id: 'goal-1',
        revision: 2,
        objective: 'Ship goal history',
        phase: 'active',
        maxGoalRounds: 12,
      },
      roundsStarted: 1,
      createdAt: 1766000000000,
      updatedAt: 1766000100000,
    };
    const snapshotHtml = render(<GoalHistoryCard item={snapshot} />);
    expect(snapshotHtml).toContain('Edit');
    expect(snapshotHtml).toContain('Ship goal history');
    expect(snapshotHtml).toContain('Revision 2');
    expect(snapshotHtml).toContain('Rounds 1');
    expect(snapshotHtml).toContain('Limit 12');

    const clear: GoalHistoryItem = {
      seq: 30,
      time: 1766000200000,
      operation: 'clear',
      cleared: { id: 'goal-1', revision: 2 },
      clearedAt: 1766000200000,
    };
    const clearHtml = render(<GoalHistoryCard item={clear} />);
    expect(clearHtml).toContain('Clear');
    expect(clearHtml).toContain('Cleared goal goal-1 (revision 2)');
  });
});

describe('T7 client ↔ mock-host integration', () => {
  let host: { child: { kill: (signal?: string) => void }; baseUrl: string } | null =
    null;
  let client: MobileClient;

  beforeAll(async () => {
    const port = await testHelpers.freePort();
    host = await testHelpers.startMockHost(port);
    client = new MobileClient(testHelpers.tailscaleSession(host.baseUrl));
  });

  afterAll(() => {
    if (host) {
      host.child.kill('SIGTERM');
    }
  });

  test('goals create/complete/history and CAS conflict mapping', async () => {
    await expect(
      client.completeGoal('s-1', { id: 'goal-1', revision: 99 }),
    ).rejects.toMatchObject({ status: 409, code: 'GOAL_STALE_REVISION' });

    const completed = await client.completeGoal('s-1', {
      id: 'goal-1',
      revision: 1,
    });
    expect(completed).toMatchObject({ ok: true, phase: 'complete' });

    const created = await client.createGoal('s-1', 'T7 goal', 7);
    expect(created.ok).toBe(true);
    expect(created.ref.revision).toBe(1);

    await expect(client.createGoal('s-1', 'duplicate')).rejects.toMatchObject({
      status: 409,
      code: 'GOAL_ALREADY_EXISTS',
    });

    const first = await client.goalHistory('s-1', { limit: 2 });
    expect(first.items.map(item => item.seq)).toEqual([30, 20]);
    expect(first.hasMore).toBe(true);
    expect(first.nextBeforeSeq).toBe(20);
    const second = await client.goalHistory('s-1', {
      beforeSeq: first.nextBeforeSeq ?? undefined,
      limit: 2,
    });
    expect(second.items.map(item => item.seq)).toEqual([10]);
    expect(second.hasMore).toBe(false);
    expect(second.nextBeforeSeq).toBe(null);
  });

  test('plan mode toggle, pending/error handling', async () => {
    const on = await client.setPlanMode('s-1', true);
    expect(on).toEqual({ ok: true, active: true, pending: false });
    const off = await client.setPlanMode('s-1', false);
    expect(off).toEqual({ ok: true, active: false, pending: false });

    await expect(client.setPlanMode('s-missing', true)).rejects.toMatchObject({
      status: 404,
      code: 'session-not-found',
    });
    expect(
      planModeErrorText(new ApiError(503, 'plan-unavailable', 'missing'), enT),
    ).toBe('This host or preset does not support plan mode');
  });

  test('jobs follow SSE frames, from resume, start unsupported and cancel', async () => {
    const built = client.buildJobsFollowRequest('job-mock-bg-1', {
      sessionId: 's-1',
      from: 0,
    });
    const collected = await collectSse(built.url, built.headers);
    expect(collected.status).toBe(200);
    expect(collected.frames.map(frame => frame.type)).toEqual([
      'opened',
      'output',
      'status',
    ]);
    const opened = collected.frames[0] as { job?: { id: string }; from?: number };
    expect(opened.job?.id).toBe('job-mock-bg-1');
    expect(opened.from).toBe(0);
    const output = collected.frames[1] as {
      chunks?: Array<{ text: string }>;
      next?: number;
    };
    expect(output.chunks?.[0].text).toContain('job-mock-bg-1');
    expect(output.next).toBeGreaterThan(0);

    const resumed = await collectSse(
      client.buildJobsFollowRequest('job-mock-bg-1', {
        sessionId: 's-1',
        from: output.next ?? 0,
      }).url,
      built.headers,
    );
    const resumedOpened = resumed.frames[0] as { from?: number };
    expect(resumedOpened.from).toBe(output.next);

    const missing = await collectSse(
      client.buildJobsFollowRequest('missing-job', { sessionId: 's-1' }).url,
      built.headers,
    );
    expect(missing.status).toBe(404);

    const started = await client.jobsStart('s-1');
    expect(started).toMatchObject({ ok: false, supported: false });

    const cancelled = await client.jobCancel('s-1', 'job-mock-bg-1');
    expect(cancelled).toEqual({ ok: true, id: 'job-mock-bg-1', outcome: 'killed' });
  });

  test('team snapshot combines stats + subagents and team-mode switch', async () => {
    const snapshot = await loadTeamSnapshot(client, 's-1', enT);
    expect(snapshot.enabled).toBe(false);
    expect(snapshot.tasks).toEqual([]);
    expect(snapshot.entries.length).toBeGreaterThan(0);
    expect(snapshot.pluginUnavailable).toBe(false);
    expect(snapshot.statsError).toBe(null);
    expect(snapshot.subagentsError).toBe(null);

    const enabled = await toggleTeamMode(client, 's-1', true);
    expect(enabled).toBe(true);
    const stats = await client.sessionStats('s-1');
    expect((stats.projections.agentTeam as { enabled?: boolean }).enabled).toBe(
      true,
    );

    const disabled = await toggleTeamMode(client, 's-1', false);
    expect(disabled).toBe(false);
    const statsAfter = await client.sessionStats('s-1');
    expect(
      (statsAfter.projections.agentTeam as { enabled?: boolean }).enabled,
    ).toBe(false);
  });

  test('team empty state and plugin-unavailable handling with fake client', async () => {
    const empty = await loadTeamSnapshot(
      {
        sessionStats: async () => ({
          ok: true as const,
          projections: { agentTeam: { enabled: false, tasks: [] } },
        }),
        subagents: async () => ({
          ok: true as const,
          entries: [],
          parentAvailable: true,
        }),
      },
      's-empty',
      enT,
    );
    expect(empty.entries).toEqual([]);
    expect(empty.tasks).toEqual([]);
    expect(empty.pluginUnavailable).toBe(false);

    const unavailable = await loadTeamSnapshot(
      {
        sessionStats: async () => {
          throw new ApiError(503, 'host-unavailable', 'no team');
        },
        subagents: async () => {
          throw new ApiError(503, 'host-unavailable', 'no team');
        },
      },
      's-missing',
      enT,
    );
    expect(unavailable.pluginUnavailable).toBe(true);
    expect(unavailable.statsError).toContain('Failed to load team state');
    expect(unavailable.subagentsError).toContain('Failed to load team members');
  });

  test('client.jobsFollow drives frames, abort and error close via XHR', async () => {
    const original = (globalThis as Record<string, unknown>).XMLHttpRequest;
    (globalThis as Record<string, unknown>).XMLHttpRequest = FakeXHR;
    FakeXHR.instances = [];
    try {
      const frames: JobFollowFrame[] = [];
      const closes: string[] = [];
      const subscription = client.jobsFollow('job-1', {
        sessionId: 's-1',
        from: 4,
        onFrame: frame => frames.push(frame),
        onClose: reason => closes.push(reason),
      });
      const xhr = FakeXHR.instances[0];
      expect(xhr.url).toContain('/api/mobile/v1/jobs/follow');
      expect(xhr.url).toContain('jobId=job-1');
      expect(xhr.url).toContain('sessionId=s-1');
      expect(xhr.url).toContain('from=4');

      xhr.push(
        sseFrame({
          type: 'opened',
          sessionId: 's-1',
          jobId: 'job-1',
          job: baseJob(),
          from: 4,
        }),
      );
      xhr.push(
        sseFrame({
          type: 'output',
          sessionId: 's-1',
          jobId: 'job-1',
          chunks: [{ at: 1, text: 'abc', channel: 'stdout' }],
          next: 7,
        }),
      );
      xhr.end();
      await subscription.done;
      expect(frames.map(frame => frame.type)).toEqual(['opened', 'output']);
      expect(closes).toEqual(['end']);

      const abortFrames: JobFollowFrame[] = [];
      const abortCloses: string[] = [];
      const second = client.jobsFollow('job-2', {
        sessionId: 's-1',
        onFrame: frame => abortFrames.push(frame),
        onClose: reason => abortCloses.push(reason),
      });
      second.close();
      await second.done;
      expect(abortCloses).toEqual(['abort']);

      const errorCloses: string[] = [];
      const third = client.jobsFollow('job-3', {
        sessionId: 's-1',
        onClose: reason => errorCloses.push(reason),
      });
      FakeXHR.instances[FakeXHR.instances.length - 1].end(500);
      await third.done;
      expect(errorCloses).toEqual(['error']);
    } finally {
      (globalThis as Record<string, unknown>).XMLHttpRequest = original;
    }
  });
});
