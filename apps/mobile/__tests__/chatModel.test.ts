import { ApiError } from '../src/api/client';
import {
  INSIGHT_TITLES,
  JOB_STATUS_LABELS,
  SOURCE_KIND_LABELS,
  asRecord,
  changeLabelOf,
  changePreviewText,
  formatTime,
  goalPhaseLabel,
  isRetryableOutboxError,
  jobCancellable,
  jobStatusLabel,
  liveStepLabel,
  messageText,
  normalizeImageMediaType,
  oldestSeqOf,
  questionReplyOf,
  queueItemText,
  readActionCards,
  readGoal,
  saveBodyErrorText,
  stepKey,
  stepStateLabel,
  stopSummaryIsEmpty,
  stringField,
  turnProcessOf,
} from '../src/screens/chat/chatModel';
import type { MessageItem, TurnStep } from '../src/types/api';

function message(fields: Partial<MessageItem> = {}): MessageItem {
  return { id: 'm1', role: 'assistant', text: '', ...fields };
}

describe('turnProcessOf', () => {
  test('缺少或非对象 turnProcess 时返回 null', () => {
    expect(turnProcessOf(message())).toBe(null);
    expect(turnProcessOf(message({ turnProcess: null }))).toBe(null);
    expect(turnProcessOf(message({ turnProcess: 'x' }))).toBe(null);
  });

  test('过滤非法步骤并按 count/stepsTruncated 计算 hasMoreOlder', () => {
    const steps = [
      { kind: 'think', seq: 1 },
      null,
      'bad',
      { noKind: true },
      { kind: 'tool', callId: 'c1', name: 'bash', state: 'ok' },
    ];
    const result = turnProcessOf(
      message({ turnProcess: { steps, count: 5, stepsTruncated: false } }),
    );
    expect(result).not.toBe(null);
    expect(result?.steps.map(step => step.kind)).toEqual(['think', 'tool']);
    expect(result?.count).toBe(5);
    expect(result?.hasMoreOlder).toBe(true);
  });

  test('count 缺省回退到步骤数，stepsTruncated 强制 hasMoreOlder', () => {
    const steps: TurnStep[] = [{ kind: 'tool' }, { kind: 'think' }];
    expect(turnProcessOf(message({ turnProcess: { steps } }))).toEqual({
      steps,
      count: 2,
      hasMoreOlder: false,
    });
    expect(
      turnProcessOf(message({ turnProcess: { steps, stepsTruncated: true } })),
    ).toEqual({ steps, count: 2, hasMoreOlder: true });
  });

  test('无步骤且 count <= 0 时返回 null；只有 count > 0 也算有过程', () => {
    expect(turnProcessOf(message({ turnProcess: { steps: [] } }))).toBe(null);
    expect(
      turnProcessOf(message({ turnProcess: { steps: [], count: 0 } })),
    ).toBe(null);
    expect(
      turnProcessOf(message({ turnProcess: { steps: [], count: 3 } })),
    ).toEqual({ steps: [], count: 3, hasMoreOlder: true });
    expect(
      turnProcessOf(message({ turnProcess: { steps: [], count: NaN } })),
    ).toBe(null);
  });
});

describe('stepKey', () => {
  test('拼接全部字段，缺省为空串但保留 0', () => {
    expect(
      stepKey({
        kind: 'tool',
        callId: 'c1',
        index: 0,
        seq: 5,
        resultSeq: 6,
        name: 'bash',
      }),
    ).toBe('tool|c1|0|5|6|bash');
    expect(stepKey({ kind: 'think' })).toBe('think|||||');
    expect(stepKey({ kind: 'tool', callId: '', name: '' })).toBe('tool|||||');
  });
});

describe('stepStateLabel', () => {
  test('已知状态映射为中文', () => {
    expect(stepStateLabel('running')).toBe('运行中');
    expect(stepStateLabel('ok')).toBe('完成');
    expect(stepStateLabel('error')).toBe('失败');
    expect(stepStateLabel('stopped')).toBe('已停止');
  });

  test('未知状态原样返回，空值返回空串', () => {
    expect(stepStateLabel('queued')).toBe('queued');
    expect(stepStateLabel(undefined)).toBe('');
    expect(stepStateLabel('')).toBe('');
  });
});

describe('readGoal', () => {
  test('无 goal 或 id/objective 皆空时返回 null', () => {
    expect(readGoal({})).toBe(null);
    expect(readGoal({ goal: null })).toBe(null);
    expect(readGoal({ goal: 'bad' })).toBe(null);
    expect(readGoal({ goal: { id: '', objective: '' } })).toBe(null);
    expect(readGoal({ goal: { id: 123, objective: 456 } })).toBe(null);
  });

  test('支持外层直接字段与 inner.goal 嵌套，默认 phase active、revision 0', () => {
    expect(readGoal({ goal: { id: 'g1', objective: '修 bug' } })).toEqual({
      id: 'g1',
      revision: 0,
      objective: '修 bug',
      phase: 'active',
      createdAt: undefined,
      updatedAt: undefined,
      roundsStarted: undefined,
    });
    expect(
      readGoal({
        goal: {
          createdAt: 100,
          updatedAt: 200,
          roundsStarted: 4,
          revision: 2,
          goal: {
            id: 'g2',
            objective: '写文档',
            phase: 'paused',
            revision: 3,
            createdAt: 111,
            updatedAt: 222,
            roundsStarted: 9,
          },
        },
      }),
    ).toEqual({
      id: 'g2',
      revision: 3,
      objective: '写文档',
      phase: 'paused',
      createdAt: 100,
      updatedAt: 200,
      roundsStarted: 4,
    });
  });

  test('phase 为空串时回退 active', () => {
    expect(
      readGoal({ goal: { id: 'g3', objective: 'x', phase: '' } })?.phase,
    ).toBe('active');
  });
});

describe('readActionCards', () => {
  test('缺省、空 proposals 时返回 null', () => {
    expect(readActionCards({})).toBe(null);
    expect(readActionCards({ actionCards: null })).toBe(null);
    expect(readActionCards({ actionCards: { proposals: {} } })).toBe(null);
    expect(readActionCards({ actionCards: { proposals: [] } })).toBe(null);
  });

  test('规范化 proposals 与 decisions，跳过无效项', () => {
    const view = readActionCards({
      actionCards: {
        proposals: {
          k1: {
            cardId: 'c1',
            turn: 2,
            action: 'apply',
            title: '应用补丁',
            brief: '简要',
            details: { path: 'a' },
          },
          k2: {
            v2: 1,
            action: 'open',
            title: '',
          },
          skipEmpty: { action: '', title: '' },
          skipBad: null,
          skipPrimitive: 'x',
        },
        decisions: {
          d1: {
            cardId: 'c1',
            action: 'apply',
            phase: 'done',
            data: { ok: true },
          },
          d2: { phase: 'dismissed' },
          skipNoPhase: { cardId: 'c1', action: 'apply', phase: '' },
          skipBad: null,
        },
      },
    });
    expect(view).toEqual({
      proposals: {
        c1: {
          cardId: 'c1',
          turn: 2,
          action: 'apply',
          title: '应用补丁',
          brief: '简要',
          details: { path: 'a' },
        },
        k2: {
          cardId: 'k2',
          turn: 0,
          action: 'open',
          title: '',
          brief: '',
          details: {},
        },
      },
      decisions: {
        c1: {
          cardId: 'c1',
          action: 'apply',
          phase: 'done',
          data: { ok: true },
        },
        d2: {
          cardId: 'd2',
          action: '',
          phase: 'dismissed',
          data: {},
        },
      },
    });
  });

  test('cardId 为空串时回退 map key；非对象 details/data 归为空对象', () => {
    const view = readActionCards({
      actionCards: {
        proposals: {
          key1: {
            cardId: '',
            title: 'T',
            turn: 'x',
            brief: 1,
            details: ['bad'],
          },
        },
        decisions: {
          key2: { cardId: '', phase: 'shown', data: 'bad' },
        },
      },
    });
    expect(view).toEqual({
      proposals: {
        key1: {
          cardId: 'key1',
          turn: 0,
          action: '',
          title: 'T',
          brief: '',
          details: {},
        },
      },
      decisions: {
        key2: {
          cardId: 'key2',
          action: '',
          phase: 'shown',
          data: {},
        },
      },
    });
  });
});

describe('isRetryableOutboxError', () => {
  test('408/429/5xx/status 0 可重试', () => {
    expect(isRetryableOutboxError(new ApiError(408, 'timeout', 'x'))).toBe(true);
    expect(isRetryableOutboxError(new ApiError(429, 'rate', 'x'))).toBe(true);
    expect(isRetryableOutboxError(new ApiError(500, 'srv', 'x'))).toBe(true);
    expect(isRetryableOutboxError(new ApiError(503, 'srv', 'x'))).toBe(true);
    expect(isRetryableOutboxError(new ApiError(0, 'net', 'x'))).toBe(true);
  });

  test('4xx（除 408/429）不可重试', () => {
    expect(isRetryableOutboxError(new ApiError(400, 'bad', 'x'))).toBe(false);
    expect(isRetryableOutboxError(new ApiError(401, 'auth', 'x'))).toBe(false);
    expect(isRetryableOutboxError(new ApiError(404, 'gone', 'x'))).toBe(false);
    expect(isRetryableOutboxError(new ApiError(499, 'edge', 'x'))).toBe(false);
  });

  test('非 ApiError 视为可重试', () => {
    expect(isRetryableOutboxError(new Error('network'))).toBe(true);
    expect(isRetryableOutboxError('offline')).toBe(true);
    expect(isRetryableOutboxError(null)).toBe(true);
  });
});

describe('messageText', () => {
  test('优先返回 item.text', () => {
    expect(messageText(message({ text: '你好' }))).toBe('你好');
  });

  test('无 text 时拼接 text 类型 blocks，忽略其他块', () => {
    expect(
      messageText(
        message({
          blocks: [
            { type: 'text', text: 'a' },
            { type: 'tool', name: 'x' },
            { type: 'text', text: 1 as unknown as string },
            { type: 'text', text: 'b' },
          ],
        }),
      ),
    ).toBe('ab');
  });

  test('只有图片时给出图片占位，其余给出非文本占位', () => {
    expect(
      messageText(message({ images: [{ mediaType: 'image/png' }, {}] })),
    ).toBe('[图片 ×2]');
    expect(messageText(message({ blocks: [{ type: 'image' }] }))).toBe(
      '[非文本内容]',
    );
    expect(messageText(message())).toBe('[非文本内容]');
  });
});

describe('stringField', () => {
  test('仅返回非空字符串', () => {
    const record: Record<string, unknown> = {
      a: 'x',
      empty: '',
      num: 1,
      nul: null,
      obj: {},
    };
    expect(stringField(record, 'a')).toBe('x');
    expect(stringField(record, 'empty')).toBe(undefined);
    expect(stringField(record, 'num')).toBe(undefined);
    expect(stringField(record, 'nul')).toBe(undefined);
    expect(stringField(record, 'missing')).toBe(undefined);
  });
});

describe('questionReplyOf', () => {
  test('缺失或非对象返回 null', () => {
    expect(questionReplyOf(message())).toBe(null);
    expect(questionReplyOf(message({ questionReply: null }))).toBe(null);
    expect(questionReplyOf(message({ questionReply: 'x' }))).toBe(null);
  });

  test('保留 questions/answers 数组，非法数组归为空数组', () => {
    const questions = [{ id: 'q1', question: '继续吗？' }];
    const answers = [{ id: 'q1', selected: ['是'], custom: '好' }];
    expect(
      questionReplyOf(message({ questionReply: { questions, answers } })),
    ).toEqual({ questions, answers });
    expect(
      questionReplyOf(
        message({ questionReply: { questions: 'bad', answers: null } }),
      ),
    ).toEqual({ questions: [], answers: [] });
    expect(questionReplyOf(message({ questionReply: {} }))).toEqual({
      questions: [],
      answers: [],
    });
  });
});

describe('oldestSeqOf', () => {
  test('取最小数字 seq，忽略非数字，空数组返回 null', () => {
    expect(oldestSeqOf([])).toBe(null);
    expect(
      oldestSeqOf([
        message({ seq: 10 }),
        message({ seq: '3' as unknown as number }),
        message({ seq: 4 }),
        message({ seq: 7 }),
      ]),
    ).toBe(4);
    expect(oldestSeqOf([message({ seq: 0 }), message({ seq: 5 })])).toBe(0);
    expect(oldestSeqOf([message(), message()])).toBe(null);
  });
});

describe('queueItemText', () => {
  test('优先拼接 message.content 的文本块', () => {
    expect(
      queueItemText({
        id: 'q1',
        text: 'fallback',
        message: {
          content: [
            { type: 'text', text: 'hello ' },
            { type: 'image', text: 'skip' },
            { type: 'text', text: 'world' },
          ],
        },
      }),
    ).toBe('hello world');
  });

  test('无文本块时回退 item.text；都缺省返回空串', () => {
    expect(
      queueItemText({
        id: 'q2',
        text: 'fallback',
        message: { content: [{ type: 'text' }, { type: 'text', text: 5 }] },
      }),
    ).toBe('fallback');
    expect(queueItemText({ id: 'q3', text: 'plain' })).toBe('plain');
    expect(queueItemText({ id: 'q4' })).toBe('');
    expect(queueItemText({ id: 'q5', text: 42 })).toBe('');
  });

  test('content 空白字符串视为无文本', () => {
    expect(
      queueItemText({
        id: 'q6',
        text: 'fallback',
        message: { content: [{ type: 'text', text: '' }] },
      }),
    ).toBe('fallback');
  });
});

describe('normalizeImageMediaType', () => {
  test('按 mime 类型识别，大小写不敏感，jpg 归一到 jpeg', () => {
    expect(normalizeImageMediaType('image/png')).toBe('image/png');
    expect(normalizeImageMediaType('IMAGE/JPEG')).toBe('image/jpeg');
    expect(normalizeImageMediaType('image/jpg')).toBe('image/jpeg');
    expect(normalizeImageMediaType('image/webp')).toBe('image/webp');
    expect(normalizeImageMediaType('image/gif')).toBe('image/gif');
  });

  test('无法识别的 mime 时按文件名后缀回退', () => {
    expect(normalizeImageMediaType('application/octet-stream', 'A.PNG')).toBe(
      'image/png',
    );
    expect(normalizeImageMediaType(undefined, 'a.jpg')).toBe('image/jpeg');
    expect(normalizeImageMediaType('', 'a.jpeg')).toBe('image/jpeg');
    expect(normalizeImageMediaType('text/plain', 'a.webp')).toBe('image/webp');
    expect(normalizeImageMediaType(undefined, 'a.gif')).toBe('image/gif');
  });

  test('mime 优先于文件名后缀；都识别不了返回 null', () => {
    expect(normalizeImageMediaType('image/png', 'a.jpg')).toBe('image/png');
    expect(normalizeImageMediaType('image/heic', 'a.heic')).toBe(null);
    expect(normalizeImageMediaType(undefined)).toBe(null);
    expect(normalizeImageMediaType('', '')).toBe(null);
  });
});

describe('错误与文案 helper', () => {
  test('changeLabelOf 按 oldText/newText 判断新增/删除/修改', () => {
    expect(changeLabelOf({ path: 'a', oldText: 'x', newText: 'y' })).toBe(
      '修改',
    );
    expect(changeLabelOf({ path: 'a', newText: 'y' })).toBe('新增');
    expect(changeLabelOf({ path: 'a', oldText: 'x' })).toBe('删除');
    expect(changeLabelOf({ path: 'a' })).toBe('修改');
  });

  test('changePreviewText 超过 400 字截断并加省略号', () => {
    const short = 'x'.repeat(400);
    expect(changePreviewText(short)).toBe(short);
    expect(changePreviewText('x'.repeat(401))).toBe(`${'x'.repeat(400)}…`);
  });

  test('stopSummaryIsEmpty 判断所有字段为空', () => {
    expect(stopSummaryIsEmpty({ did: [], saw: [] })).toBe(true);
    expect(
      stopSummaryIsEmpty({
        did: [],
        saw: [],
        unfinished: [],
        closing: '',
        outboundCount: 0,
      }),
    ).toBe(true);
    expect(stopSummaryIsEmpty({ did: ['x'], saw: [] })).toBe(false);
    expect(stopSummaryIsEmpty({ did: [], saw: ['x'] })).toBe(false);
    expect(stopSummaryIsEmpty({ did: [], saw: [], unfinished: ['x'] })).toBe(
      false,
    );
    expect(stopSummaryIsEmpty({ did: [], saw: [], closing: 'bye' })).toBe(false);
    expect(stopSummaryIsEmpty({ did: [], saw: [], outboundCount: 1 })).toBe(
      false,
    );
  });

  test('goalPhaseLabel 与 jobStatusLabel', () => {
    expect(goalPhaseLabel('active')).toBe('进行中');
    expect(goalPhaseLabel('paused')).toBe('已暂停');
    expect(goalPhaseLabel('blocked')).toBe('已阻塞');
    expect(goalPhaseLabel('complete')).toBe('已完成');
    expect(goalPhaseLabel('weird')).toBe('weird');
    expect(goalPhaseLabel('')).toBe('未知');

    expect(jobStatusLabel('running')).toBe('运行中');
    expect(jobStatusLabel('completed')).toBe('已完成');
    expect(jobStatusLabel('failed')).toBe('已失败');
    expect(jobStatusLabel('killed')).toBe('已取消');
    expect(jobStatusLabel('stopping')).toBe('停止中');
    expect(jobStatusLabel('pending')).toBe('等待中');
    expect(jobStatusLabel('unknown')).toBe('unknown');
    expect(jobStatusLabel('')).toBe('未知');
    expect(JOB_STATUS_LABELS.running).toBe('运行中');
  });

  test('jobCancellable 只允许 running/stopping/pending', () => {
    expect(jobCancellable('running')).toBe(true);
    expect(jobCancellable('stopping')).toBe(true);
    expect(jobCancellable('pending')).toBe(true);
    expect(jobCancellable('completed')).toBe(false);
    expect(jobCancellable('failed')).toBe(false);
    expect(jobCancellable('killed')).toBe(false);
  });

  test('saveBodyErrorText 映射定向错误码与回退', () => {
    expect(
      saveBodyErrorText(new ApiError(409, 'file-exists', 'ignored')),
    ).toBe('目标文件已存在，可开启「覆盖已存在文件」后重试');
    expect(saveBodyErrorText(new ApiError(400, 'no-cwd', 'ignored'))).toBe(
      '这条会话没有工作区目录，请填写绝对路径',
    );
    expect(saveBodyErrorText(new ApiError(400, 'other', '服务器说明'))).toBe(
      '服务器说明',
    );
    expect(saveBodyErrorText(new ApiError(400, 'outside-allowed', ''))).toBe(
      '保存路径不在允许的目录范围内',
    );
    expect(saveBodyErrorText(new ApiError(400, 'parent-missing', ''))).toBe(
      '目标所在目录不存在',
    );
    expect(saveBodyErrorText(new ApiError(400, 'invalid-format', ''))).toBe(
      '保存格式无效（仅支持 Markdown 或纯文本）',
    );
    expect(saveBodyErrorText(new ApiError(400, 'invalid-content', ''))).toBe(
      '消息内容无效，无法保存',
    );
    expect(saveBodyErrorText(new ApiError(400, 'mystery', ''))).toBe(
      '保存失败（mystery）',
    );
    expect(saveBodyErrorText(new Error('普通错误'))).toBe('普通错误');
    expect(saveBodyErrorText('字符串错误')).toBe('字符串错误');
  });
});

describe('杂项 helper', () => {
  test('asRecord 仅保留普通对象', () => {
    const obj = { a: 1 };
    expect(asRecord(obj)).toBe(obj);
    expect(asRecord(null)).toBe(null);
    expect(asRecord(undefined)).toBe(null);
    expect(asRecord('x')).toBe(null);
    expect(asRecord(1)).toBe(null);
    expect(asRecord([1])).toBe(null);
  });

  test('formatTime 格式化为本地 HH:MM，0/空返回空串', () => {
    expect(formatTime()).toBe('');
    expect(formatTime(0)).toBe('');
    expect(formatTime(new Date(2026, 0, 1, 9, 5).getTime())).toBe('09:05');
    expect(formatTime(new Date(2026, 0, 1, 0, 0).getTime())).toBe('00:00');
    expect(formatTime(new Date(2026, 0, 1, 23, 59).getTime())).toBe('23:59');
  });

  test('liveStepLabel 依次回退 summary/name/kind/key', () => {
    expect(
      liveStepLabel({
        key: 'k',
        step: { summary: 's', name: 'n', kind: 'tool' },
      }),
    ).toBe('s');
    expect(liveStepLabel({ key: 'k', step: { name: 'n', kind: 'tool' } })).toBe(
      'n',
    );
    expect(liveStepLabel({ key: 'k', step: { kind: 'tool' } })).toBe('tool');
    expect(liveStepLabel({ key: 'k', step: {} })).toBe('k');
    expect(liveStepLabel({ key: 'k' })).toBe('k');
  });

  test('标签常量表与类型键一致', () => {
    expect(INSIGHT_TITLES).toEqual({
      sources: '回答来源',
      changes: '本轮变更',
      summary: '本轮交代',
    });
    expect(SOURCE_KIND_LABELS).toEqual({
      web: '网页',
      search: '搜索',
      file: '文件',
    });
  });
});
