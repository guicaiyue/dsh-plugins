#!/usr/bin/env node
/**
 * 本地联调用的 Mock 宿主（不是生产服务）：
 *  - 只服务 Tailscale 明文直连（旧协议 v2 配对 / E2EE 信封分支已删除）：
 *    请求按明文 JSON / 明文二进制分片读取，响应、文件与 SSE 都发明文；
 *  - 提供 /status、/sessions、/workspaces、/session/new、/session/messages、/session/send、
 *    /session/stream、/approval/respond、/question/respond；
 *  - 发送 /approval 或 /question 可测试审批/提问卡；其余文本会流式回一段模拟回复。
 *
 * 用法：node packages/test-fixtures/mock-host.cjs [port] [--lan] [--plain] [--host HOST] [--port PORT]
 * 默认只监听 127.0.0.1:51887（Android 模拟器仍可通过 10.0.2.2 访问宿主机 loopback）；
 * 真机局域网联调需显式 `--lan`（等价 `--host 0.0.0.0`）或 `--host <地址>`。
 * `--plain` / `--tailscale` 仍被接受（兼容旧测试脚本），但明文已是唯一模式。
 * 这是仅用于本地开发/测试的 Mock 宿主：不用于生产；显式 `--production` 会拒绝启动。
 */
/* eslint-env node, es2021 */

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const {
  readModelOptionRows,
} = require('./mock-routes/model-options.cjs');

function parseMockPort(raw, label) {
  const text = String(raw);
  if (!/^\d+$/.test(text)) {
    console.error(`[mock] 非法端口（${label}）：${text}`);
    process.exit(1);
  }
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    console.error(`[mock] 端口需在 1..65535（${label}）：${text}`);
    process.exit(1);
  }
  return value;
}

function parseMockOptions(argv) {
  const options = {
    port: parseMockPort(process.env.PORT || '51887', 'PORT'),
    host: '127.0.0.1',
    production: false,
    help: false,
  };
  let positionalPortUsed = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--lan') {
      options.host = '0.0.0.0';
      continue;
    }
    if (arg === '--production') {
      options.production = true;
      continue;
    }
    if (arg === '--plain' || arg === '--tailscale') {
      // 明文已是唯一模式；保留参数兼容旧脚本。
      continue;
    }
    if (arg === '--host' || arg === '--port') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        console.error(`[mock] ${arg} 需要一个参数`);
        process.exit(1);
      }
      index += 1;
      if (arg === '--host') {
        options.host = value.trim();
      } else {
        options.port = parseMockPort(value, '--port');
      }
      continue;
    }
    if (arg.startsWith('--host=')) {
      const value = arg.slice('--host='.length).trim();
      if (!value) {
        console.error('[mock] --host 不能为空');
        process.exit(1);
      }
      options.host = value;
      continue;
    }
    if (arg.startsWith('--port=')) {
      options.port = parseMockPort(arg.slice('--port='.length), '--port');
      continue;
    }
    if (/^\d+$/.test(arg) && !positionalPortUsed) {
      options.port = parseMockPort(arg, 'port');
      positionalPortUsed = true;
      continue;
    }
    console.error(`[mock] 不认识的参数：${arg}`);
    console.error(
      '用法：node packages/test-fixtures/mock-host.cjs [port] [--lan] [--plain] [--host HOST] [--port PORT] [--production]',
    );
    process.exit(1);
  }
  if (!options.host) {
    console.error('[mock] 监听地址不能为空');
    process.exit(1);
  }
  return options;
}

const cli = parseMockOptions(process.argv.slice(2));
if (cli.help) {
  console.log(
    '用法：node packages/test-fixtures/mock-host.cjs [port] [--lan] [--plain] [--host HOST] [--port PORT] [--production]',
  );
  console.log(
    '默认监听 127.0.0.1；Android 模拟器请用 10.0.2.2 访问宿主机 loopback；--lan 显式开放局域网。',
  );
  console.log(
    '--plain（别名 --tailscale）：兼容旧脚本的开关；Mock 宿主固定为 Tailscale 明文模式。',
  );
  process.exit(0);
}
if (cli.production || process.env.DSH_MOCK_HOST_PRODUCTION === '1') {
  console.error(
    '[mock] 拒绝启动：这是仅用于开发/测试的 Mock 宿主（--production / DSH_MOCK_HOST_PRODUCTION=1）。',
  );
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  process.stdout.write(
    '[mock] 警告：NODE_ENV=production，但这是仅用于本地开发/测试的 Mock 宿主，切勿用于生产或暴露到公网。\n',
  );
}

const PORT = cli.port;
const HOST = cli.host;
const IS_LOOPBACK_HOST =
  HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1' || HOST === '[::1]';
if (!IS_LOOPBACK_HOST) {
  process.stdout.write(
    `[mock] 警告：监听 ${HOST}:${PORT} 会对局域网/其他设备开放；仅用于受信任的本地联调。\n`,
  );
}
const INSTANCE_ID = 'a1b2c3d4';
let seq = 0;
let turn = 1;
let messageSeq = 0;
const sessions = new Map();
const streams = new Map();
const eventSinks = new Set();
const pending = new Map();
const mockFailedOnce = new Set();
let pendingRpc = 0;
let sessionCounter = 1;
let eventSeq = 0;
let queueCounter = 0;
const pinnedIds = new Set();
const archivedIds = new Set();
const workspaces = new Map([
  [
    'w-1',
    {
      workspaceId: 'w-1',
      title: 'Mock 工作区',
      path: '/mock/workspace',
      git: { isRepo: true, root: '/mock/workspace', branch: 'main' },
    },
  ],
  ['w-2', { workspaceId: 'w-2', title: 'Mock 文档', path: '/mock/docs' }],
]);
let workspaceCounter = 2;
const mockDirectories = new Map([
  ['/', ['mock']],
  ['/mock', ['workspace', 'docs', 'new-project']],
  ['/mock/workspace', ['src', 'tests']],
  ['/mock/docs', []],
  ['/mock/new-project', []],
]);
const MOCK_ATTACHMENT_ID = 'att-mock-1';
const MOCK_IMAGE_BASE64 =
  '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';
let currentModel = {
  provider: 'mock',
  model: 'mock-pro',
  reasoningEffort: 'medium',
};

const now = () => Date.now();

function makeSession(id, title) {
  const session = {
    sessionId: id,
    title,
    running: false,
    cwd: '/mock/workspace',
    lastMessage: null,
    messages: [],
    queue: [],
    scheduled: false,
    teamEnabled: false,
    workspaceId: 'w-1',
  };
  sessions.set(id, session);
  return session;
}

const mockProcessSteps = Array.from({ length: 28 }, (_, index) => {
  if (index === 24) {
    return {
      kind: 'think',
      index: 0,
      seq: 20,
      state: 'ok',
      summary: '先阅读项目结构与相关文档',
    };
  }
  if (index === 25) {
    return {
      kind: 'tool',
      callId: 'call-step-1',
      name: 'Read',
      seq: 21,
      resultSeq: 22,
      state: 'ok',
      summary: '读取 README.md',
    };
  }
  if (index === 26) {
    return {
      kind: 'tool',
      callId: 'call-step-2',
      name: 'Bash',
      seq: 23,
      resultSeq: 24,
      state: 'error',
      summary: '运行单元测试',
    };
  }
  if (index === 27) {
    return {
      kind: 'tool',
      callId: 'call-step-3',
      name: 'Grep',
      seq: 25,
      state: 'running',
      summary: '搜索步骤实现',
    };
  }
  return {
    kind: 'tool',
    callId: `call-old-${index}`,
    name: 'Shell',
    seq: 30 + index,
    resultSeq: 60 + index,
    state: 'ok',
    summary: `历史步骤 ${index + 1}：巡检仓库`,
  };
});

const mockStepDetails = new Map([
  [
    'call-step-1',
    {
      kind: 'tool',
      name: 'Read',
      state: 'ok',
      argsRaw: '{"path":"README.md","offset":1,"limit":120}',
      output: '# AI-HUB\n\n这是 Mock 宿主返回的 Read 工具输出。',
    },
  ],
  [
    'call-step-2',
    {
      kind: 'tool',
      name: 'Bash',
      state: 'error',
      argsRaw: '{"command":"npm test"}',
      output: 'FAIL __tests__/mock-host.integration.test.js\nError: expected 1 to be 2',
      diffs: [{ path: 'app/README.md', additions: 5, deletions: 1 }],
    },
  ],
  [
    'call-step-3',
    {
      kind: 'tool',
      name: 'Grep',
      state: 'running',
      argsRaw: '{"pattern":"turnProcess"}',
      output: 'app/src/screens/ChatScreen.tsx:120: turnProcess',
      truncated: true,
    },
  ],
]);

const mockUnread = new Map([
  [
    's-history',
    {
      completed: true,
      lastTurn: {
        turn: 3,
        endedAt: Date.now() - 90 * 1000,
        status: 'completed',
        readAt: null,
      },
    },
  ],
]);

const defaultSession = makeSession('s-1', 'Mock 会话');
defaultSession.messages.push({
  id: 'm-0',
  role: 'assistant',
  text: 'Mock 宿主已连接。发送 /approval 或 /question 可以测试审批/提问卡。',
  blocks: [
    {
      type: 'text',
      text: 'Mock 宿主已连接。发送 /approval 或 /question 可以测试审批/提问卡。',
    },
  ],
  seq: 0,
  time: now(),
});
defaultSession.messages.push({
  id: 'm-img',
  role: 'assistant',
  text: '这张 mock 图片用来验证附件下载与渲染；下面的工具块可以展开/收起。',
  blocks: [
    {
      type: 'text',
      text: '这张 mock 图片用来验证附件下载与渲染；下面的工具块可以展开/收起。',
    },
    {
      type: 'tool-call',
      callId: 'call-mock-1',
      name: 'Bash',
      argsRaw: '{"command":"echo hello"}',
      state: 'done',
      output: 'hello',
    },
  ],
  images: [
    {
      attachmentId: MOCK_ATTACHMENT_ID,
      mediaType: 'image/png',
      width: 320,
      height: 180,
      name: 'mock.png',
    },
  ],
  seq: 1,
  time: now(),
});
defaultSession.messages.push({
  id: 'm-image-only-block',
  role: 'user',
  text: '',
  blocks: [
    {
      type: 'image',
      attachmentId: MOCK_ATTACHMENT_ID,
      mediaType: 'image/png',
      width: 320,
      height: 180,
    },
  ],
  images: [
    {
      attachmentId: MOCK_ATTACHMENT_ID,
      mediaType: 'image/png',
      width: 320,
      height: 180,
      name: 'mock.png',
    },
  ],
  seq: 2,
  time: now(),
});
defaultSession.messages.push({
  id: 'm-md',
  role: 'assistant',
  text: [
    '## 富文本渲染',
    '',
    '支持 **粗体**、*斜体*、`行内代码` 与 [链接](https://example.com)。',
    '',
    '- 列表项一',
    '- 列表项二',
    '',
    '```ts',
    'const answer = 42;',
    '```',
    '',
    '> 引用：Mock 宿主生成',
    '',
    '![Mock 内联图](dsh-local-image:img-mock-1?w=160&h=100)',
  ].join('\n'),
  seq: 3,
  time: now(),
  presentedFiles: [
    {
      path: '/mock/workspace/README.md',
      description: '项目说明',
    },
    {
      path: '/mock/workspace/artifacts/release-notes.md',
      description: '发布说明草稿',
    },
    {
      path: '/mock/workspace/secret/keys.txt',
      description: '受保护文件',
    },
    {
      path: '/mock/workspace/missing-report.pdf',
      description: '已被移走的报告',
    },
  ],
});
defaultSession.messages.push({
  id: 'm-artifacts-turn2',
  role: 'assistant',
  text: '这一轮的产物包含一张截图、一个二进制包、一个空文件与一份说明。',
  turn: 2,
  seq: 3.5,
  time: now(),
  presentedFiles: [
    {
      path: '/mock/workspace/artifacts/screenshot.png',
      description: '界面截图',
    },
    {
      path: '/mock/workspace/artifacts/release.bin',
      description: '发布二进制包',
    },
    {
      path: '/mock/workspace/artifacts/empty.txt',
      description: '空备注文件',
    },
    {
      path: '/mock/workspace/artifacts/turn2-notes.md',
      description: '第二轮说明',
    },
  ],
});
defaultSession.messages.push({
  id: 'm-process-opener',
  role: 'user',
  text: '请梳理这一轮的过程步骤',
  turn: 1,
  seq: 4,
  time: now(),
  turnProcess: {
    count: 28,
    steps: mockProcessSteps.slice(-24),
    stepsTruncated: true,
    startSeq: 4,
    endSeq: 30,
  },
});

const historySession = makeSession('s-history', '长会话（历史分页）');
for (let index = 0; index < 70; index += 1) {
  historySession.messages.push({
    id: `h-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    text:
      index === 67
        ? `历史消息 ${index + 1}\n\n![历史内联图](dsh-local-image:img-mock-1?w=160&h=100)`
        : `历史消息 ${index + 1}`,
    seq: index,
    time: now(),
  });
}

messageSeq = 4;
seq = 70;

function readBody(req) {
  return new Promise(resolve => {
    const chunks = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function sendSealed(res, auth, payload) {
  // 唯一模式：Tailscale 明文 JSON 响应（不再套协议 v2 信封）。
  return sendJson(res, 200, payload);
}

function headerOf(req, name) {
  const headers = req && req.headers;
  if (!headers || typeof headers !== 'object') {
    return '';
  }
  const target = name.toLowerCase();
  for (const [key, raw] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) {
      continue;
    }
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' ? value : '';
  }
  return '';
}

function authenticate(req, url, rawBody) {
  const at = url.indexOf('?');
  const reqPath = at >= 0 ? url.slice(0, at) : url;
  const query = at >= 0 ? url.slice(at) : '';
  const method = String(req.method || 'GET').toUpperCase();
  if (headerOf(req, 'x-dsh-wire').trim().toLowerCase() === 'bin') {
    // Tailscale 直连：v3 上传分片就是裸明文二进制，直接挂到 req.rawBody。
    req.rawBody = rawBody;
    return {
      plain: true,
      method,
      path: reqPath,
      query,
      body: undefined,
      rawBody,
    };
  }
  let body;
  if (rawBody.length > 0) {
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw Object.assign(new Error('bad json'), {
        status: 400,
        code: 'bad-request',
      });
    }
  }
  return {
    plain: true,
    method,
    path: reqPath,
    query,
    body,
    rawBody: undefined,
  };
}

function broadcast(sessionId, payload) {
  const set = streams.get(sessionId);
  if (!set) {
    return;
  }
  for (const sink of set) {
    sink.send(payload);
  }
}

function queueText(item) {
  const content = item && item.message && Array.isArray(item.message.content)
    ? item.message.content
    : [];
  return content
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('');
}

function queueImages(item) {
  const content = item && item.message && Array.isArray(item.message.content)
    ? item.message.content
    : [];
  return content
    .filter(block => block && block.type === 'image' && typeof block.data === 'string')
    .map(block => ({
      mediaType: block.mediaType,
      data: block.data,
      ...(block.name ? { name: block.name } : {}),
    }));
}

function broadcastQueue(session) {
  broadcast(session.sessionId, {
    type: 'session/queue',
    sessionId: session.sessionId,
    items: session.queue,
  });
}

function broadcastDevice(payload) {
  eventSeq += 1;
  for (const sink of eventSinks) {
    sink.send({ type: 'device/event', version: 1, payload });
  }
}

function signalListChanged() {
  broadcastDevice({
    type: 'device/list-changed',
    revision: `mock-rev-${eventSeq}`,
    at: now(),
  });
}

function pushMessage(session, role, text, images) {
  seq += 1;
  messageSeq += 1;
  const message = {
    id: `m-${messageSeq}`,
    role,
    text,
    seq,
    time: now(),
    ...(Array.isArray(images) && images.length > 0 ? { images } : {}),
  };
  session.messages.push(message);
  return message;
}

function appendAssistantMessage(session, text) {
  const message = pushMessage(session, 'assistant', text);
  broadcast(session.sessionId, {
    type: 'assistant/message',
    seq: message.seq,
    time: message.time,
    data: {
      turn,
      message: {
        id: message.id,
        role: 'assistant',
        content: [{ type: 'text', text }],
      },
    },
  });
  broadcast(session.sessionId, {
    type: 'turn/end',
    seq: message.seq,
    time: now(),
    data: { turn, reason: { kind: 'completed' } },
  });
  signalListChanged();
}

function streamReply(session, text) {
  const preview = text || '[图片]';
  const reply = `收到：「${preview.slice(0, 80)}」。这是 Mock 宿主的流式回复，用来验证 SSE 加密帧、草稿拼接与收尾刷新。`;
  const chunks = [];
  for (let i = 0; i < reply.length; i += 6) {
    chunks.push(reply.slice(i, i + 6));
  }
  session.running = true;
  signalListChanged();
  const currentTurn = ++turn;
  broadcast(session.sessionId, {
    type: 'session/live-steps',
    sessionId: session.sessionId,
    full: true,
    turn: currentTurn,
    steps: [
      {
        key: `mock-${currentTurn}`,
        step: { kind: 'think', summary: 'Mock 正在生成回复', state: 'running' },
      },
    ],
  });
  broadcast(session.sessionId, {
    type: 'session/jobs',
    sessionId: session.sessionId,
    jobs: [
      {
        id: `job-mock-${currentTurn}`,
        kind: 'bash',
        label: 'Mock 后台任务',
        status: 'running',
        startedAt: now(),
      },
    ],
  });
  let index = 0;
  const timer = setInterval(() => {
    if (index >= chunks.length) {
      clearInterval(timer);
      session.running = false;
      broadcast(session.sessionId, {
        type: 'session/jobs',
        sessionId: session.sessionId,
        jobs: [],
      });
      appendAssistantMessage(session, reply);
      if (session.queue.length > 0) {
        const next = session.queue.shift();
        broadcastQueue(session);
        const nextText = queueText(next);
        setTimeout(() => {
          const nextMessage = pushMessage(
            session,
            'user',
            nextText,
            queueImages(next),
          );
          signalListChanged();
          broadcast(session.sessionId, {
            type: 'user/message',
            seq: nextMessage.seq,
            time: nextMessage.time,
            data: {
              message: {
                id: nextMessage.id,
                role: 'user',
                content: [{ type: 'text', text: nextText }],
              },
            },
          });
          setTimeout(() => streamReply(session, nextText), 200);
        }, 150);
      }
      return;
    }
    broadcast(session.sessionId, {
      type: 'assistant/chunk',
      data: {
        turn: currentTurn,
        step: 1,
        chunk: { index: 0, type: 'text-delta', text: chunks[index] },
      },
    });
    index += 1;
  }, /slow/i.test(text) ? 4000 : 90);
}

function openStream(req, res, auth, session) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const sink = {
    send(payload) {
      const id =
        payload && payload.type === 'session/event' && payload.event && payload.event.seq
          ? `${session.sessionId}:${payload.event.seq}`
          : undefined;
      const lines = ['retry: 3000'];
      if (id) {
        lines.push(`id: ${id}`);
      }
      lines.push(`data: ${JSON.stringify(payload)}`, '', '');
      try {
        res.write(lines.join('\n'));
      } catch {
        // 连接已断，close 回调会清理
      }
    },
  };
  const set = streams.get(session.sessionId) || new Set();
  set.add(sink);
  streams.set(session.sessionId, set);
  sink.send({ type: 'session/heartbeat', sessionId: session.sessionId, at: now() });
  sink.send({
    type: 'session/queue',
    sessionId: session.sessionId,
    items: session.queue,
  });
  const initialJobs = mockExtras.jobsBySession.get(session.sessionId);
  if (Array.isArray(initialJobs) && initialJobs.length > 0) {
    sink.send({
      type: 'session/jobs',
      sessionId: session.sessionId,
      jobs: initialJobs.map(job => ({ ...job })),
    });
  }
  const heartbeat = setInterval(() => {
    sink.send({ type: 'session/heartbeat', sessionId: session.sessionId, at: now() });
  }, 15000);
  const cleanup = () => {
    clearInterval(heartbeat);
    set.delete(sink);
    if (set.size === 0) {
      streams.delete(session.sessionId);
    }
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
}

function openEventStream(req, res, auth) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const sink = {
    send(payload) {
      const lines = ['retry: 3000', `data: ${JSON.stringify(payload)}`, '', ''];
      try {
        res.write(lines.join('\n'));
      } catch {
        // 连接已断，close 回调会清理
      }
    },
  };
  eventSinks.add(sink);
  sink.send({
    type: 'device/event',
    version: 1,
    payload: { type: 'device/heartbeat', at: now() },
  });
  const heartbeat = setInterval(() => {
    sink.send({
      type: 'device/event',
      version: 1,
      payload: { type: 'device/heartbeat', at: now() },
    });
  }, 15000);
  const cleanup = () => {
    clearInterval(heartbeat);
    eventSinks.delete(sink);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
}

function currentModelLabel() {
  const groups = modelGroups();
  for (const group of groups) {
    if (group.id !== currentModel.provider) continue;
    const model = group.models.find(item => item.id === currentModel.model);
    if (model) return model.name;
  }
  return currentModel.model;
}

function modelGroups() {
  return [
    {
      id: 'mock',
      name: 'Mock 提供方',
      models: [
        {
          id: 'mock-pro',
          name: 'Mock Pro',
          description: '带推理档位的 mock 模型',
          badge: { text: 'Beta', tone: 'info' },
          reasoning: {
            defaultEffort: 'medium',
            efforts: [
              { id: 'low', name: '低', description: '响应更快' },
              { id: 'medium', name: '中' },
              { id: 'high', name: '高', description: '更深入的推理' },
            ],
          },
        },
        {
          id: 'mock-fast',
          name: 'Mock Fast',
          description: '无推理档位的快速模型',
        },
      ],
    },
    {
      id: 'other',
      name: '备用提供方',
      models: [{ id: 'mock-lite', name: 'Mock Lite' }],
    },
  ];
}

function sessionRow(session) {
  const unread = mockUnread.get(session.sessionId);
  return {
    sessionId: session.sessionId,
    title: session.title,
    running: session.running,
    cwd: session.cwd,
    workspaceId: session.workspaceId,
    pinned: pinnedIds.has(session.sessionId),
    scheduled: session.scheduled === true,
    ...(unread && unread.completed ? { completed: true } : {}),
    ...(unread && unread.lastTurnError ? { lastTurnError: unread.lastTurnError } : {}),
    ...(unread && unread.lastTurn ? { lastTurn: { ...unread.lastTurn } } : {}),
    updatedAt: unread && unread.lastTurn ? unread.lastTurn.endedAt : now(),
    lastMessage: session.messages.length
      ? {
          role: session.messages[session.messages.length - 1].role,
          text: session.messages[session.messages.length - 1].text.slice(0, 120),
          time: session.messages[session.messages.length - 1].time,
        }
      : null,
  };
}

function mockDirectoryListing(rawPath) {
  const path =
    typeof rawPath === 'string' && rawPath.trim() ? rawPath.trim() : '/mock';
  const children = mockDirectories.get(path);
  if (children === undefined) {
    return null;
  }
  const segments = path.split('/').filter(Boolean);
  const crumbs = [{ name: '/', path: '/', hidden: false }];
  let current = '';
  for (const segment of segments) {
    current += `/${segment}`;
    crumbs.push({ name: segment, path: current, hidden: false });
  }
  return {
    path,
    home: '/mock',
    crumbs,
    entries: children.map(name => ({
      name,
      path: path === '/' ? `/${name}` : `${path}/${name}`,
      hidden: name.startsWith('.'),
    })),
    truncated: false,
  };
}

function broadcastWorkspacesChanged() {
  broadcastDevice({
    type: 'device/workspaces-changed',
    revision: `mock-ws-${workspaceCounter}-${workspaces.size}`,
    at: now(),
  });
}

const schedules = new Map();
let scheduleCounter = 0;
let scheduleStamp = 0;
let scheduleHistoryCounter = 0;

function scheduleTimeStamp() {
  scheduleStamp += 1;
  return new Date(Date.now() + scheduleStamp).toISOString();
}

function normalizeMockScheduleTiming(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.kind !== 'string') {
    return null;
  }
  const kind = raw.kind;
  const positive = value =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;
  if (kind === 'every') {
    return positive(raw.every_seconds)
      ? { kind, every_seconds: raw.every_seconds }
      : null;
  }
  if (kind === 'after') {
    return positive(raw.after_seconds)
      ? { kind, after_seconds: raw.after_seconds }
      : null;
  }
  if (kind === 'daily') {
    const daily = raw.daily || raw;
    return typeof daily.time === 'string' && daily.time && typeof daily.time_zone === 'string' && daily.time_zone
      ? { kind, daily: { time: daily.time, time_zone: daily.time_zone } }
      : null;
  }
  if (kind === 'weekly') {
    const weekly = raw.weekly || raw;
    const days = Array.isArray(weekly.weekdays)
      ? weekly.weekdays.filter(day => Number.isInteger(day) && day >= 1 && day <= 7)
      : [];
    return typeof weekly.time === 'string' && weekly.time
      && typeof weekly.time_zone === 'string' && weekly.time_zone && days.length > 0
      ? { kind, weekly: { time: weekly.time, time_zone: weekly.time_zone, weekdays: days } }
      : null;
  }
  if (kind === 'cron') {
    const cron = raw.cron || raw;
    return typeof cron.expression === 'string' && cron.expression
      && typeof cron.time_zone === 'string' && cron.time_zone
      ? { kind, cron: { expression: cron.expression, time_zone: cron.time_zone } }
      : null;
  }
  if (kind === 'at') {
    if (typeof raw.at === 'string' && raw.at) {
      return { kind, at: raw.at };
    }
    const at = raw.at;
    if (at && typeof at === 'object' && typeof at.date === 'string' && at.date
      && typeof at.time === 'string' && at.time && typeof at.time_zone === 'string' && at.time_zone) {
      return { kind, at: { date: at.date, time: at.time, time_zone: at.time_zone } };
    }
    return null;
  }
  if (kind === 'rrule') {
    return typeof raw.rrule === 'string' && raw.rrule.trim()
      ? { kind, rrule: raw.rrule.trim() }
      : null;
  }
  return null;
}

function applyScheduleTiming(record, timing) {
  record.kind = timing.kind;
  delete record.afterSeconds;
  delete record.everySeconds;
  delete record.rrule;
  delete record.timeZone;
  delete record.time;
  delete record.weekdays;
  delete record.expression;
  let nextAt = null;
  if (timing.kind === 'after') {
    record.afterSeconds = timing.after_seconds;
    nextAt = Date.now() + timing.after_seconds * 1000;
  } else if (timing.kind === 'every') {
    record.everySeconds = timing.every_seconds;
    nextAt = Date.now() + timing.every_seconds * 1000;
  } else if (timing.kind === 'daily') {
    record.time = timing.daily.time;
    record.timeZone = timing.daily.time_zone;
    nextAt = Date.now() + 3600 * 1000;
  } else if (timing.kind === 'weekly') {
    record.time = timing.weekly.time;
    record.timeZone = timing.weekly.time_zone;
    record.weekdays = timing.weekly.weekdays;
    nextAt = Date.now() + 2 * 3600 * 1000;
  } else if (timing.kind === 'cron') {
    record.expression = timing.cron.expression;
    record.timeZone = timing.cron.time_zone;
    nextAt = Date.now() + 3600 * 1000;
  } else if (timing.kind === 'at') {
    if (typeof timing.at === 'string') {
      nextAt = Date.parse(timing.at) || Date.now() + 3600 * 1000;
    } else {
      record.time = timing.at.time;
      record.timeZone = timing.at.time_zone;
      nextAt = Date.parse(`${timing.at.date}T${timing.at.time}Z`) || Date.now() + 3600 * 1000;
    }
  } else if (timing.kind === 'rrule') {
    record.rrule = timing.rrule;
    const zoneMatch = /^DTSTART;TZID=([^:]+):/m.exec(timing.rrule);
    if (zoneMatch) {
      record.timeZone = zoneMatch[1];
    }
    nextAt = Date.now() + 3600 * 1000;
  }
  if (nextAt) {
    record.scheduledAt = new Date(nextAt).toISOString();
  }
}

function createMockSchedule(input) {
  scheduleCounter += 1;
  const record = {
    id: `sch-${scheduleCounter}`,
    title: input.title,
    prompt: input.prompt,
    state: 'active',
    status: 'active',
    createdAt: scheduleTimeStamp(),
    updatedAt: scheduleTimeStamp(),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.target ? { target: input.target } : {}),
    history: [],
  };
  applyScheduleTiming(record, input.timing);
  schedules.set(record.id, record);
  return record;
}

function publicSchedule(record) {
  const { history: _history, ...rest } = record;
  return rest;
}

function seedSchedule(record) {
  schedules.set(record.id, record);
  return record;
}

const scheduleSeedNow = Date.now();
seedSchedule({
  id: 'sch-daily',
  title: '每日构建巡检',
  prompt: '检查主分支 CI 并汇总失败原因',
  kind: 'daily',
  state: 'active',
  status: 'active',
  time: '09:00:00.000',
  timeZone: 'Asia/Shanghai',
  target: { kind: 'session', sessionId: 's-1' },
  sessionId: 's-1',
  scheduledAt: new Date(scheduleSeedNow + 2 * 3600 * 1000).toISOString(),
  createdAt: new Date(scheduleSeedNow - 86400 * 1000).toISOString(),
  updatedAt: new Date(scheduleSeedNow - 3600 * 1000).toISOString(),
  lastDelivery: {
    scheduledAt: new Date(scheduleSeedNow - 3600 * 1000).toISOString(),
    deliveredAt: new Date(scheduleSeedNow - 3500 * 1000).toISOString(),
    targetSessionId: 's-1',
  },
  history: Array.from({ length: 23 }, (_, index) => {
    const delivered = new Date(scheduleSeedNow - (index + 1) * 3600 * 1000).toISOString();
    return {
      messageId: `msg-hist-${23 - index}`,
      scheduledAt: new Date(scheduleSeedNow - (index + 1) * 3600 * 1000 - 1000).toISOString(),
      deliveredAt: delivered,
      prompt: '检查主分支 CI 并汇总失败原因',
      targetSessionId: 's-1',
    };
  }),
});
seedSchedule({
  id: 'sch-every',
  title: '每 30 分钟检查队列',
  prompt: '查看后台任务队列是否有失败项',
  kind: 'every',
  everySeconds: 1800,
  state: 'active',
  status: 'active',
  target: { kind: 'new_once' },
  scheduledAt: new Date(scheduleSeedNow + 1800 * 1000).toISOString(),
  createdAt: new Date(scheduleSeedNow - 7200 * 1000).toISOString(),
  updatedAt: new Date(scheduleSeedNow - 1800 * 1000).toISOString(),
  history: [],
});
seedSchedule({
  id: 'sch-ended',
  title: '一次性发布提醒',
  prompt: '提醒我检查发布结果',
  kind: 'at',
  state: 'inactive',
  status: 'ended',
  time: '09:00:00.000',
  timeZone: 'Asia/Shanghai',
  target: { kind: 'new' },
  scheduledAt: new Date(scheduleSeedNow - 7200 * 1000).toISOString(),
  createdAt: new Date(scheduleSeedNow - 86400 * 1000).toISOString(),
  updatedAt: new Date(scheduleSeedNow - 7200 * 1000).toISOString(),
  history: [],
});
scheduleCounter = 10;

const subagentCatalog = new Map([
  [
    's-1',
    [
      {
        kind: 'child',
        id: 'sa-1',
        mode: 'continuable',
        activity: 'running',
        hasChildren: true,
        name: 'reviewer',
        label: '代码审查子代理',
        description: '检查 PR 差异并汇总风险',
        parentSessionId: 's-1',
        path: 'review/pr-148',
        depth: 1,
        targetAvailable: true,
      },
      {
        kind: 'child',
        id: 'sa-2',
        mode: 'one-shot',
        activity: 'inactive',
        hasChildren: false,
        name: 'tester',
        label: '测试生成子代理',
        description: '一次性生成测试并汇总结果',
        parentSessionId: 's-1',
        depth: 1,
        targetAvailable: false,
      },
      {
        kind: 'child',
        id: 'sa-3',
        mode: 'continuable',
        activity: 'inactive',
        hasChildren: false,
        name: 'docs',
        label: '文档整理子代理',
        parentSessionId: 'sa-1',
        parentId: 'sa-1',
        path: 'review/pr-148/docs',
        depth: 2,
        targetAvailable: true,
      },
      {
        kind: 'diagnostic',
        id: 'sa-diag-1',
        reason: 'unsupported',
        label: '旧格式子代理记录',
        path: 'legacy/subagent',
        depth: 1,
      },
    ],
  ],
]);
const subagentPrompts = [];

const MOCK_STATS_RANGES = ['today', 'yesterday', '3d', '7d', '30d', 'all'];

function mockStatsForRange(range, nowMs = Date.now()) {
  const spans = { today: 1, yesterday: 1, '3d': 3, '7d': 7, '30d': 30, all: 60 };
  const span = spans[range] || 7;
  const endOffset = range === 'yesterday' ? 1 : 0;
  const days = [];
  for (let i = span - 1; i >= 0; i -= 1) {
    const date = new Date(nowMs - (i + endOffset) * 86400000);
    const day = date.toISOString().slice(0, 10);
    const seed = i + 1 + endOffset;
    const uncachedInputTokens = 6000 + seed * 700;
    const cacheReadTokens = 12000 + seed * 1100;
    const cacheWriteTokens = 400 + seed * 30;
    const outputTokens = 1500 + seed * 120;
    const turns = 6 + seed;
    days.push({
      day,
      uncachedInputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      requests: turns + 4,
      turns,
    });
  }
  const kpi = {
    sessions: 0,
    uncachedInputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    turns: 0,
    steps: 0,
    llmMs: 0,
    toolMs: 0,
    activeMs: 0,
    days: days.length,
  };
  for (const point of days) {
    kpi.uncachedInputTokens += point.uncachedInputTokens;
    kpi.cacheReadTokens += point.cacheReadTokens;
    kpi.cacheWriteTokens += point.cacheWriteTokens;
    kpi.outputTokens += point.outputTokens;
    kpi.turns += point.turns;
    kpi.steps += point.turns * 3;
  }
  kpi.llmMs = kpi.turns * 2400;
  kpi.toolMs = kpi.turns * 620;
  kpi.activeMs = kpi.llmMs + kpi.toolMs;
  const total =
    kpi.uncachedInputTokens +
    kpi.cacheReadTokens +
    kpi.cacheWriteTokens +
    kpi.outputTokens;
  const sessionSeeds = [
    { sessionId: 's-1', title: 'Mock 会话', workspaceName: 'mock', share: 0.55 },
    { sessionId: 's-history', title: '历史会话', workspaceName: 'mock', share: 0.3 },
    { sessionId: 's-docs', title: '文档整理', share: 0.12 },
  ];
  const sessions = sessionSeeds.map(seed => ({
    sessionId: seed.sessionId,
    title: seed.title,
    ...(seed.workspaceName ? { workspaceName: seed.workspaceName } : {}),
    billedTokens: Math.max(1, Math.round(total * seed.share)),
    turns: Math.max(1, Math.round(kpi.turns * seed.share)),
    lastAt: nowMs - (seed.sessionId === 's-1' ? 3600 : 7200) * 1000,
  }));
  kpi.sessions = sessions.length;
  const tracked = sessions.reduce((sum, row) => sum + row.billedTokens, 0);
  const modelSeeds = [
    {
      provider: 'deepseek',
      providerName: 'DeepSeek',
      model: 'deepseek-chat',
      modelName: 'DeepSeek Chat',
      share: 0.68,
    },
    {
      provider: 'anthropic',
      providerName: 'Anthropic',
      model: 'claude-sonnet',
      modelName: 'Claude Sonnet',
      share: 0.29,
    },
  ];
  const models = modelSeeds.map(seed => ({
    provider: seed.provider,
    providerName: seed.providerName,
    model: seed.model,
    modelName: seed.modelName,
    billedTokens: Math.max(1, Math.round(total * seed.share)),
    turns: Math.max(1, Math.round(kpi.turns * seed.share)),
    requests: Math.max(1, Math.round(kpi.turns * seed.share * 1.5)),
    lastAt: nowMs - 1800 * 1000,
  }));
  const heatmap = [];
  for (let offset = 363; offset >= 0; offset -= 1) {
    const day = new Date(nowMs - offset * 86400000).toISOString().slice(0, 10);
    const tokens = ((offset * 37) % 11) * 2200 + (offset % 5 === 0 ? 9000 : 0);
    heatmap.push({ day, tokens });
  }
  const base = 5000 + span * 200;
  return {
    generatedAt: nowMs,
    range,
    kpi,
    days,
    heatmap,
    composition: {
      systemTokens: base,
      toolsTokens: base + 1200,
      messageTokens: base * 3,
    },
    compositionSessionId: 's-1',
    compositionAt: nowMs - 3600 * 1000,
    untrackedBilled: Math.max(0, total - tracked),
    historyBilled: 0,
    sessions,
    models,
  };
}

function mockStatsAllRanges(nowMs = Date.now()) {
  const ranges = {};
  for (const range of MOCK_STATS_RANGES) {
    ranges[range] = mockStatsForRange(range, nowMs);
  }
  return ranges;
}

const agentPresets = new Map([
  [
    'default',
    {
      id: 'default',
      trust: 'system',
      isDefault: true,
      name: '默认',
      description: '默认编码助手预设',
    },
  ],
  [
    'review',
    {
      id: 'review',
      trust: 'system',
      isDefault: false,
      name: '代码审查',
      description: '聚焦风险、回归与测试覆盖的审查预设',
    },
  ],
  [
    'broken-one',
    {
      id: 'broken-one',
      trust: 'system',
      isDefault: false,
      name: '损坏预设',
      broken: '解析 YAML 失败',
    },
  ],
  [
    'my-preset',
    {
      id: 'my-preset',
      trust: 'user',
      isDefault: false,
      name: '我的预设',
      description: '个人自定义预设',
    },
  ],
]);
const agentPresetContents = new Map([
  ['default', '# Default Agent\n\n你是一个通用编码助手。'],
  ['review', '# Review Agent\n\n重点关注正确性、边界条件与测试覆盖。'],
  ['my-preset', '# My Preset\n\n按我的习惯回答。'],
]);

const mockGitSubjects = [
  'feat: 会话信息与团队协作开关',
  'feat: 使用统计页与六档范围',
  'feat: Agent 预设管理',
  'fix: 子代理续话投递',
  'docs: 更新功能对比清单',
  'feat: 会话移动到工作区',
  'refactor: 消息气泡操作菜单',
];
const mockGitCommits = Array.from({ length: 26 }, (_, index) => {
  const hash = (
    index.toString(16).padStart(2, '0') +
    'a1b2c300e5f60718293a4b5c6d7e8f901234567'
  ).slice(0, 40);
  return {
    hash,
    shortHash: hash.slice(0, 7),
    author: index % 2 === 0 ? 'Mock Maintainer' : 'Mock Reviewer',
    time: new Date(Date.parse('2026-12-18T04:00:00.000Z') - index * 6 * 3600 * 1000).toISOString(),
    subject: mockGitSubjects[index % mockGitSubjects.length],
    filesChanged: 1 + (index % 5),
    additions: 10 + index * 3,
    deletions: index % 4,
  };
});

function requireMockGit(res, workspaceId) {
  if (!workspaceId) {
    sendJson(res, 400, {
      ok: false,
      error: { code: 'BAD_REQUEST', message: '需要 workspaceId' },
    });
    return false;
  }
  if (!workspaces.has(workspaceId)) {
    sendJson(res, 403, {
      ok: false,
      error: { code: 'FORBIDDEN', message: '这个工作区不在这台机器上' },
    });
    return false;
  }
  if (workspaceId !== 'w-1') {
    sendJson(res, 404, {
      ok: false,
      error: { code: 'NOT_A_REPO', message: '这个项目没有 Git 仓库' },
    });
    return false;
  }
  return true;
}

const mockGitStatusState = {
  staged: [
    {
      path: 'app/src/screens/SessionInfoScreen.tsx',
      status: 'M',
      additions: 120,
      deletions: 3,
      binary: false,
      stage: 'staged',
    },
  ],
  unstaged: [
    {
      path: 'app/src/screens/StatsScreen.tsx',
      status: 'M',
      additions: 24,
      deletions: 0,
      binary: false,
      stage: 'unstaged',
    },
    {
      path: 'README.md',
      status: 'M',
      additions: 5,
      deletions: 1,
      binary: false,
      stage: 'unstaged',
    },
  ],
  untracked: [
    {
      path: 'app/docs/feature-parity/parity.md',
      status: '?',
      additions: 0,
      deletions: 0,
      binary: false,
      stage: 'untracked',
    },
  ],
  conflicted: [],
};
let mockGitAhead = 1;
let mockGitCommitCounter = 0;
let mockGitCurrentBranch = 'main';
const mockGitLocalBranches = [
  {
    name: 'main',
    upstream: 'origin/main',
    commitIndex: 0,
  },
  {
    name: 'feature/git-panel',
    upstream: null,
    commitIndex: 2,
  },
];
const mockGitPullRequests = [
  {
    number: 12,
    title: 'feat: 移动端 Git 面板',
    headBranch: 'feature/git-panel',
    baseBranch: 'main',
    state: 'open',
    draft: true,
    mergeable: true,
    author: 'xirizhi',
    updatedAt: '2026-12-18T05:20:00Z',
    url: 'https://github.com/example/dsh-mobile-plugin/pull/12',
    checks: { total: 0, passing: 0, failing: 0, pending: 0, status: 'none' },
  },
  {
    number: 9,
    title: 'fix: 历史分页边界',
    headBranch: 'fix/history-page',
    baseBranch: 'main',
    state: 'closed',
    draft: false,
    mergeable: false,
    author: 'reviewer',
    updatedAt: '2026-12-10T08:15:00Z',
    url: 'https://github.com/example/dsh-mobile-plugin/pull/9',
    checks: { total: 0, passing: 0, failing: 0, pending: 0, status: 'none' },
  },
];
const mockGitPrChecks = {
  12: [
    {
      name: 'CI / test',
      conclusion: 'success',
      detailsUrl: 'https://github.com/example/dsh-mobile-plugin/runs/1',
    },
    {
      name: 'CI / lint',
      conclusion: 'pending',
      detailsUrl: null,
    },
  ],
  9: [
    {
      name: 'CI / test',
      conclusion: 'failure',
      detailsUrl: 'https://github.com/example/dsh-mobile-plugin/runs/9',
    },
  ],
};
const mockGitPrComments = {
  12: [
    {
      author: 'reviewer',
      body: '整体看起来不错，等 lint 检查跑绿就可以合并。',
      createdAt: '2026-12-18T05:30:00Z',
      url: 'https://github.com/example/dsh-mobile-plugin/pull/12#issuecomment-1',
    },
  ],
  9: [],
};

function mockGitBranchRows() {
  const lastCommit = index => {
    const safe = Math.max(0, Math.min(index, mockGitCommits.length - 1));
    return mockGitCommits[safe] || {
      shortHash: '0000000',
      time: new Date().toISOString(),
    };
  };
  const local = mockGitLocalBranches.map(branch => {
    const current = branch.name === mockGitCurrentBranch;
    const commit = lastCommit(branch.commitIndex);
    return {
      name: branch.name,
      remote: false,
      current,
      upstream: branch.upstream,
      lastCommitShort: commit.shortHash,
      lastCommitTime: commit.time,
      ...(branch.upstream
        ? { ahead: current ? mockGitAhead : 0, behind: 0 }
        : { ahead: null, behind: null }),
    };
  });
  const remote = [
    {
      name: 'origin/main',
      remote: true,
      current: false,
      upstream: null,
      lastCommitShort: lastCommit(1).shortHash,
      lastCommitTime: lastCommit(1).time,
    },
    {
      name: 'origin/release',
      remote: true,
      current: false,
      upstream: null,
      lastCommitShort: lastCommit(3).shortHash,
      lastCommitTime: lastCommit(3).time,
    },
  ];
  return [...local, ...remote];
}

const mockInbox = {
  root: '/mock/mobile-inbox',
  files: 3,
  bytes: 3500000,
  deletableFiles: 2,
  deletableBytes: 2400000,
  stagingFiles: 1,
  stagingBytes: 120000,
  oldestAt: Date.now() - 30 * 60 * 60 * 1000,
  keepHours: 24,
  autoClear: false,
};

const mockSkillContents = {
  workspace: {
    'feature-parity': [
      '---',
      'name: feature-parity',
      'description: 维护 AI-HUB 功能对比清单与校验脚本',
      '---',
      '',
      '# feature-parity',
      '',
      '1. 在 `app/docs/feature-parity/parity.json` 登记条目与证据。',
      '2. 运行 `node scripts/check-parity.cjs` 校验条目、章节与截图。',
      '3. 更新 README 与功能对比摘要。',
    ].join('\n'),
  },
  user: {
    'code-review': [
      '---',
      'name: Code Review',
      'description: 按清单做代码评审，先列证据再下结论',
      '---',
      '',
      '# Code Review',
      '',
      '- 先读改动与测试，再给结论。',
      '- 每条问题都附文件与行号证据。',
      '- 区分已实现、部分实现与未实现。',
    ].join('\n'),
  },
};
const mockSkillTrash = [];

function mockSkillEntries() {
  const entries = [];
  for (const scope of ['workspace', 'user']) {
    for (const [name, content] of Object.entries(mockSkillContents[scope])) {
      const lines = content.split('\n');
      const titleLine = lines.find(line => line.startsWith('name:'));
      const descriptionLine = lines.find(line => line.startsWith('description:'));
      const title = titleLine ? titleLine.slice(5).trim() : name;
      const description = descriptionLine
        ? descriptionLine.slice('description:'.length).trim()
        : '';
      entries.push({
        name,
        title,
        description,
        nameMatchesDir: title === name,
        bytes: Buffer.byteLength(content, 'utf8'),
        scope,
      });
    }
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

function mockSkillRevision(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function mockSkillProblem(content) {
  if (typeof content !== 'string' || !content.trim()) {
    return { code: 'invalid-content', message: '技能正文不能为空' };
  }
  if (Buffer.byteLength(content, 'utf8') > 256 * 1024) {
    return { code: 'too-large', message: '技能正文太大（上限 256KB）' };
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match) {
    return {
      code: 'missing-frontmatter',
      message: '技能正文缺少 frontmatter（--- name / description ---）',
    };
  }
  const front = match[1];
  if (!/^name:\s*\S+/m.test(front)) {
    return { code: 'missing-name', message: 'frontmatter 里缺少 name' };
  }
  if (!/^description:\s*\S+/m.test(front)) {
    return {
      code: 'missing-description',
      message: 'frontmatter 里缺少 description',
    };
  }
  return null;
}

function mockSkillScope(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  return value === 'workspace' || value === 'user' ? value : null;
}

const mockHostSettings = {
  writable: true,
  hasDocument: true,
  namespaces: [
    {
      ns: 'model',
      value: {
        defaultModel: 'deepseek-chat',
        reasoningEffort: 'medium',
        temperature: 0.7,
        presets: {
          quick: { enabled: true, label: '快速' },
        },
      },
      applies: 'live',
      revision: 3,
      secrets: [],
      fields: [
        { key: 'defaultModel', type: 'string' },
        {
          key: 'reasoningEffort',
          type: 'enum',
          options: ['low', 'medium', 'high'],
        },
        { key: 'temperature', type: 'number', min: 0, max: 2, step: 0.1 },
        {
          key: 'presets',
          type: 'map',
          fields: [
            {
              key: 'quick',
              type: 'map',
              fields: [
                { key: 'enabled', type: 'boolean' },
                { key: 'label', type: 'string' },
              ],
            },
          ],
        },
      ],
    },
    {
      ns: 'permission',
      value: { defaultPreset: 'standard' },
      applies: 'live',
      revision: 2,
      secrets: [],
      fields: [
        {
          key: 'defaultPreset',
          type: 'enum',
          options: ['readonly', 'standard', 'trusted'],
        },
      ],
    },
    {
      ns: 'llm',
      value: { activeProvider: 'deepseek', streaming: true },
      applies: 'restart',
      revision: 1,
      secrets: [{ path: 'providers.deepseek.apiKey', set: true }],
      fields: [
        { key: 'activeProvider', type: 'string' },
        { key: 'streaming', type: 'boolean' },
      ],
    },
  ],
  providers: [
    { provider: 'deepseek', displayName: 'DeepSeek', active: true },
    { provider: 'openai', displayName: 'OpenAI', active: false },
    { provider: 'anthropic', displayName: 'Anthropic', active: false },
  ],
  revision: 'mock-llm-rev-1',
};

const mockLlmModels = {
  groups: [
    {
      provider: 'deepseek',
      displayName: 'DeepSeek',
      models: [
        { id: 'deepseek-chat', name: 'DeepSeek Chat' },
        { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
      ],
    },
    {
      provider: 'openai',
      displayName: 'OpenAI',
      models: [{ id: 'gpt-4o-mini', name: 'GPT-4o mini' }],
    },
  ],
  revision: 'mock-models-rev-1',
};

let mockDeviceProfileRevision = 1;
const mockDeviceProfile = {
  name: 'arch-desktop',
  platform: 'linux',
  workspaces: ['dsh-mobile-plugin', 'nas-ops'],
  recentTitles: ['Mock 会话', '长会话（历史分页）'],
  note: '',
  updatedAt: 1766000000000,
  revision: 'mock-profile-rev-1',
};
const mockLearningSwitches = {
  passiveEnabled: true,
  modelEnabled: false,
};

let mockSessionGoal = {
  goal: {
    id: 'goal-1',
    revision: 1,
    objective: '完成移动端功能对齐与构建验证',
    phase: 'active',
  },
  createdAt: 1766000000000,
  updatedAt: 1766000000000,
  roundsStarted: 2,
};

const mockActionCards = {
  's-1': {
    proposals: {
      'card-1': {
        cardId: 'card-1',
        turn: 1,
        action: 'agent-team',
        title: '启用 Agent 团队',
        brief: '让子代理并行处理任务，并在会话内协作。',
        details: { team: 'default', members: 3 },
      },
      'card-2': {
        cardId: 'card-2',
        turn: 2,
        action: 'enable_official_plugin',
        title: '启用 GitHub 连接器',
        brief: '安装并启用官方 GitHub 连接器，让会话可以读写仓库与 PR。',
        details: { name: 'dsh-connector-github' },
      },
      'card-3': {
        cardId: 'card-3',
        turn: 3,
        action: 'create_personalized_page',
        title: '创建每日站会看板页面',
        brief: '生成一个显示每日站会摘要的个性化页面，并放到右侧栏。',
        details: { slot: 'sidebar-right', initialContent: '每日站会摘要' },
      },
    },
    decisions: {
      'card-2': {
        cardId: 'card-2',
        action: 'enable_official_plugin',
        phase: 'failed',
        data: {
          errorCode: 'build-blocked',
          pendingBuilds: ['sharp', '@parcel/watcher'],
        },
      },
    },
  },
};

const mockPlugins = [
  {
    name: 'dsh-mobile-plugin',
    version: '0.5.197',
    icon: null,
    title: 'DSH 移动端插件',
    description: '让手机通过协议 v2 连接这台电脑的 DSH。',
    source: 'npm',
    enabled: true,
    installed: true,
    official: true,
    optional: false,
    removable: false,
    update: 'registry',
    safeUpdate: false,
    availability: 'ready',
    installTarget: { spec: 'dsh-mobile-plugin', version: '0.5.197' },
    protectedSelf: true,
    rowCount: 1,
    error: null,
  },
  {
    name: 'dsh-git-tools',
    version: '1.2.0',
    icon: null,
    title: 'Git 工具',
    description: '提供分支、提交与 Pull Request 辅助。',
    source: 'npm',
    enabled: true,
    installed: true,
    official: false,
    optional: false,
    removable: true,
    update: 'registry',
    safeUpdate: true,
    availability: 'ready',
    installTarget: { spec: 'dsh-git-tools', version: '1.3.0' },
    protectedSelf: false,
    rowCount: 2,
    error: null,
  },
  {
    name: 'dsh-notes',
    version: '0.8.1',
    icon: null,
    title: '会话笔记',
    description: '为当前会话记录摘要与待办。',
    source: 'npm',
    enabled: false,
    installed: true,
    official: false,
    optional: true,
    removable: true,
    update: null,
    safeUpdate: false,
    availability: 'ready',
    installTarget: { spec: 'dsh-notes', version: '0.8.1' },
    protectedSelf: false,
    rowCount: 1,
    error: null,
  },
];
const mockPluginTasks = new Map();

const mockChannelProtocols = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
];
let mockChannelsRevision = 1;
let mockChannelCounter = 0;
const mockChannels = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    source: 'external',
    active: true,
    models: [
      { id: 'deepseek-chat', name: 'DeepSeek Chat' },
      { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    source: 'external',
    active: false,
    models: [{ id: 'gpt-4o-mini', name: 'GPT-4o mini' }],
  },
  {
    id: 'local-gateway',
    name: '本机网关',
    source: 'custom',
    protocol: 'openai-completions',
    baseUrl: 'http://127.0.0.1:8000/v1',
    models: [{ id: 'qwen2.5', name: 'Qwen 2.5' }],
  },
];

function mockChannelModelsOf(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: '至少要有 1 个模型' };
  }
  const seen = new Set();
  const models = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') {
      return { error: '模型清单里有畸形条目' };
    }
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    if (!id) {
      return { error: '有模型没有填 id' };
    }
    if (seen.has(id)) {
      return { error: `模型 id 重复：${id}` };
    }
    seen.add(id);
    models.push({
      id,
      name:
        typeof row.name === 'string' && row.name.trim() ? row.name.trim() : id,
      ...(typeof row.contextWindow === 'number' && row.contextWindow > 0
        ? { contextWindow: Math.trunc(row.contextWindow) }
        : {}),
      ...(typeof row.maxTokens === 'number' && row.maxTokens > 0
        ? { maxTokens: Math.trunc(row.maxTokens) }
        : {}),
      ...(row.vision === true ? { vision: true } : {}),
    });
  }
  return { models };
}

function mockProfileBody() {
  return {
    ...mockDeviceProfile,
    workspaces: [...mockDeviceProfile.workspaces],
    recentTitles: [...mockDeviceProfile.recentTitles],
  };
}

function mockGitStatusPayload() {
  return {
    ok: true,
    staged: mockGitStatusState.staged.map(entry => ({ ...entry })),
    unstaged: mockGitStatusState.unstaged.map(entry => ({ ...entry })),
    untracked: mockGitStatusState.untracked.map(entry => ({ ...entry })),
    conflicted: mockGitStatusState.conflicted.map(entry => ({ ...entry })),
  };
}

function mockGitSelection(body) {
  if (body && body.all === true) {
    return { all: true, paths: [] };
  }
  const raw = body && (body.paths !== undefined ? body.paths : body.path);
  const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const paths = list
    .filter(path => typeof path === 'string')
    .map(path => path.trim())
    .filter(Boolean);
  if (paths.length === 0 || paths.some(path => path.split(/[\\/]/).includes('..'))) {
    return null;
  }
  return { all: false, paths };
}

function mockGitStage(body) {
  const selection = mockGitSelection(body);
  if (!selection) {
    return false;
  }
  const matches = entry =>
    selection.all || selection.paths.includes(entry.path);
  for (const group of ['unstaged', 'untracked']) {
    const keep = [];
    for (const entry of mockGitStatusState[group]) {
      if (!matches(entry)) {
        keep.push(entry);
        continue;
      }
      const next = {
        ...entry,
        status: group === 'untracked' ? 'A' : entry.status,
        stage: 'staged',
      };
      const existing = mockGitStatusState.staged.findIndex(
        item => item.path === entry.path,
      );
      if (existing >= 0) {
        mockGitStatusState.staged[existing] = next;
      } else {
        mockGitStatusState.staged.push(next);
      }
    }
    mockGitStatusState[group] = keep;
  }
  return true;
}

function mockGitUnstage(body) {
  const selection = mockGitSelection(body);
  if (!selection) {
    return false;
  }
  const matches = entry =>
    selection.all || selection.paths.includes(entry.path);
  const keep = [];
  for (const entry of mockGitStatusState.staged) {
    if (!matches(entry)) {
      keep.push(entry);
      continue;
    }
    const next = { ...entry, status: 'M', stage: 'unstaged' };
    if (!mockGitStatusState.unstaged.some(item => item.path === entry.path)) {
      mockGitStatusState.unstaged.push(next);
    }
  }
  mockGitStatusState.staged = keep;
  return true;
}

function mockGitDiffPayload(path, staged) {
  const binary = /\.(png|jpg|jpeg|webp|gif|zip|apk)$/i.test(path);
  if (binary) {
    return {
      ok: true,
      path,
      binary: true,
      truncated: false,
      additions: 0,
      deletions: 0,
      hunks: [],
    };
  }
  return {
    ok: true,
    path,
    binary: false,
    truncated: false,
    additions: 2,
    deletions: 1,
    hunks: [
      {
        header: `@@ -10,3 +10,4 @@ (${staged ? 'staged' : 'worktree'})`,
        lines: [
          { kind: 'context', text: '// 上下文保持不变', oldLine: 10, newLine: 10 },
          { kind: 'del', text: '旧实现（待替换）', oldLine: 11, newLine: null },
          { kind: 'add', text: `新实现：${path}`, oldLine: null, newLine: 11 },
          { kind: 'add', text: '新增分支逻辑', oldLine: null, newLine: 12 },
          { kind: 'context', text: '// 结尾上下文', oldLine: 12, newLine: 13 },
        ],
      },
    ],
  };
}

// 可选的功能路由模块：每个 `packages/test-fixtures/mock-routes/*.cjs` 导出 `handle(ctx)`，返回 true 表示已处理。
// 这样新功能（模型能力、扩展目录、后台任务等）可以各自维护 mock 路由，而不必往本文件里堆分支。
const mockRouteDir = path.join(__dirname, 'mock-routes');
const mockRouteModules = [];
try {
  for (const file of fs.readdirSync(mockRouteDir).sort()) {
    if (!file.endsWith('.cjs')) continue;
    const mod = require(path.join(mockRouteDir, file));
    if (mod && typeof mod.handle === 'function') {
      mockRouteModules.push(mod);
    }
  }
} catch (error) {
  if (!error || error.code !== 'ENOENT') {
    console.error('[mock] 加载 mock-routes 失败', error);
  }
}

const mockExtras = {
  jobsBySession: new Map([
    [
      's-1',
      [
        {
          id: 'job-mock-bg-1',
          kind: 'bash',
          label: 'Mock 后台任务 · 依赖安装',
          status: 'running',
          startedAt: 1766000000000,
          detail: 'npm install',
        },
        {
          id: 'job-mock-bg-2',
          kind: 'tool',
          label: 'Mock 已完成任务',
          status: 'completed',
          startedAt: 1765999900000,
          finishedAt: 1765999990000,
        },
      ],
    ],
  ]),
  channels: mockChannels,
  bumpChannelsRevision: () => {
    mockChannelsRevision += 1;
  },
  getSessionGoal: () => mockSessionGoal,
  setSessionGoal: next => {
    mockSessionGoal = next;
  },
  actionCards: mockActionCards,
  plugins: mockPlugins,
  pluginTasks: mockPluginTasks,
};

const MOCK_README_LINES = Array.from(
  { length: 1600 },
  (_, index) =>
    `- 第 ${index + 1} 行：Mock 交付文件用于验证会话文件加密分块下载与文本预览。`,
);
const MOCK_SESSION_FILES = new Map([
  [
    '/mock/workspace/README.md',
    `# Mock 交付文件\n\n这是 Mock 会话的 README 示例文件，用来验证 /session/file 的加密分块响应与文本预览。\n\n${MOCK_README_LINES.join('\n')}\n`,
  ],
  [
    '/mock/workspace/artifacts/release-notes.md',
    '# 发布说明草稿\n\n- 新增插件市场与连接诊断\n- 修复会话列表未读角标\n- 示例交付文件预览\n',
  ],
]);

const MOCK_SESSION_BINARY_FILES = new Map([
  [
    '/mock/workspace/artifacts/screenshot.png',
    {
      bytes: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAAA0klEQVR42u3RQQ0AIAwEwSpBCUqQyBtrvIsKElLmsgpuoo2pwoULAAuwAAuwAAuwAAMWYAEWYAEWYAEGLMACLMACLMACLMCABViABViABViAAQuwAAuwKgPvzwYYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDFmABFmDAXgAswAIswAIswAIMWIAFWIB1FzhXV+EAAxZgARZgARZgAQYswAIswAIswAIMWIAFWK91AD5coOEe47SeAAAAAElFTkSuQmCC',
        'base64',
      ),
      contentType: 'image/png',
    },
  ],
  [
    '/mock/workspace/artifacts/release.bin',
    {
      bytes: Buffer.from([0, 1, 2, 3, 4, 255, 254, 0, 16, 32, 64, 128, 0]),
      contentType: 'application/octet-stream',
    },
  ],
  [
    '/mock/workspace/artifacts/empty.txt',
    { bytes: Buffer.alloc(0), contentType: 'text/plain; charset=utf-8' },
  ],
  [
    '/mock/workspace/artifacts/turn2-notes.md',
    {
      bytes: Buffer.from(
        '# 第二轮说明\n\n这一轮新增了图片预览与二进制提示。\n',
        'utf8',
      ),
      contentType: 'text/markdown; charset=utf-8',
    },
  ],
]);

function mockSessionFileEntry(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { status: 400, code: 'bad-request', message: '需要 { sessionId, path }' };
  }
  const filePath = rawPath.trim();
  if (filePath.includes('secret')) {
    return { status: 403, code: 'outside-allowed', message: '这份文件不在本会话可读取的范围里' };
  }
  if (filePath.includes('missing')) {
    return { status: 404, code: 'missing', message: '文件已经不在这台电脑上了' };
  }
  const binary = MOCK_SESSION_BINARY_FILES.get(filePath);
  if (binary !== undefined) {
    return {
      status: 200,
      content: binary.bytes,
      contentType: binary.contentType,
    };
  }
  const content = MOCK_SESSION_FILES.get(filePath);
  if (content === undefined) {
    return { status: 404, code: 'missing', message: '文件已经不在这台电脑上了' };
  }
  return {
    status: 200,
    content,
    contentType: 'text/markdown; charset=utf-8',
  };
}

function mockCrc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function mockDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: ((date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)) & 0xffff,
    date: ((((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f)) & 0xffff,
  };
}

/** 极简 store-only zip（无压缩）用于 mock /session/archive。 */
function buildMockZip(entries) {
  const { time, date } = mockDosDateTime(new Date());
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.data;
    const crc = mockCrc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralDir, eocd]);
}

function archiveEntryName(target, taken, folder) {
  const base = path.basename(target) || 'file';
  const prefix = folder ? `${folder}/` : '';
  let name = `${prefix}${base}`;
  if (!taken.has(name)) {
    taken.add(name);
    return name;
  }
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length) || 'file';
  for (let index = 2; index < 1000; index += 1) {
    name = `${prefix}${stem} (${index})${ext}`;
    if (!taken.has(name)) {
      taken.add(name);
      return name;
    }
  }
  return `${prefix}${Date.now()}-${base}`;
}

function sendMockFileBytes(res, content, contentType) {
  res.writeHead(200, {
    'content-type': contentType,
    'x-dsh-content-type': contentType,
    'x-dsh-file-size': String(content.length),
    'cache-control': 'no-store',
  });
  res.end(content);
}

const server = http.createServer(async (req, res) => {
  const url = req.url || '/';
  const at = url.indexOf('?');
  const pathname = at >= 0 ? url.slice(0, at) : url;
  const query = new URLSearchParams(at >= 0 ? url.slice(at + 1) : '');
  const rawBody = await readBody(req);

  try {
    if (pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'dsh-mobile-plugin-mock',
        version: '0.5.178',
      });
    }
    const auth = authenticate(req, url, rawBody);

    for (const mod of mockRouteModules) {
      const handled = await mod.handle({
        req,
        res,
        auth,
        plain: true,
        pathname,
        query,
        rawBody: auth.rawBody !== undefined ? auth.rawBody : rawBody,
        sendJson,
        sendSealed,
        sessions,
        broadcast,
        now,
        mockExtras,
      });
      if (handled) {
        return;
      }
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/status') {
      return sendSealed(res, auth, {
        ok: true,
        apiVersion: 'mock-v1',
        instanceId: INSTANCE_ID,
        name: 'Mock Desk',
        remoteEnabled: false,
        relayUrl: null,
        relayUrls: [],
        p2p: null,
        customRoutes: [],
        teamAvailable: true,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/sessions') {
      const wantArchived = query.get('archived') === '1';
      const items = [...sessions.values()]
        .filter(session =>
          wantArchived
            ? archivedIds.has(session.sessionId)
            : !archivedIds.has(session.sessionId),
        )
        .map(sessionRow);
      return sendSealed(res, auth, {
        ok: true,
        items,
        hasMore: false,
        revision: `mock-rev-${seq}-${sessions.size}-${archivedIds.size}-${pinnedIds.size}`,
        generatedAt: now(),
        emptyConfirmed: items.length === 0,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session') {
      const session = sessions.get(query.get('sessionId') || '');
      if (!session) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        session: {
          sessionId: session.sessionId,
          title: session.title,
          cwd: session.cwd,
          blank: false,
          lastSeq: session.messages.length
            ? session.messages[session.messages.length - 1].seq
            : 0,
        },
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/read') {
      const readBody = auth.body || {};
      const readSessionId =
        typeof readBody.sessionId === 'string' ? readBody.sessionId : '';
      if (readSessionId && sessions.has(readSessionId)) {
        const entry = mockUnread.get(readSessionId);
        if (entry) {
          mockUnread.set(readSessionId, {
            ...entry,
            completed: false,
            lastTurnError: undefined,
            lastTurn: {
              ...(entry.lastTurn || {}),
              readAt: Date.now(),
            },
          });
          signalListChanged();
        }
      }
      return sendSealed(res, auth, { ok: true, accepted: true });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/rename') {
      const body = auth.body || {};
      const session = sessions.get(body.sessionId);
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!session || !title) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 { sessionId, title }' },
        });
      }
      session.title = title;
      signalListChanged();
      return sendSealed(res, auth, {
        ok: true,
        sessionId: session.sessionId,
        title,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/fork') {
      const body = auth.body || {};
      const source = sessions.get(body.sessionId);
      if (!source) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      if (
        body.atSeq !== undefined &&
        (!Number.isSafeInteger(body.atSeq) || body.atSeq < 0)
      ) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: 'atSeq 必须是非负整数' },
        });
      }
      sessionCounter += 1;
      const id = `s-${sessionCounter}`;
      const forked = makeSession(id, `${source.title}（分支）`);
      const upTo = body.atSeq;
      forked.messages = source.messages
        .filter(
          message =>
            upTo === undefined ||
            typeof message.seq !== 'number' ||
            message.seq <= upTo,
        )
        .map(message => ({ ...message }));
      forked.workspaceId = source.workspaceId;
      forked.cwd = source.cwd;
      signalListChanged();
      return sendSealed(res, auth, { ok: true, sessionId: id });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session/search') {
      const keyword = (query.get('query') || '').trim().toLowerCase();
      if (!keyword) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '缺少 query' },
        });
      }
      if (keyword === '__search_error__') {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'search-unavailable', message: 'Mock：该宿主未开启正文检索' },
        });
      }
      const items = [];
      for (const session of sessions.values()) {
        if (session.title.toLowerCase().includes(keyword)) {
          items.push({ sessionId: session.sessionId, snippet: session.title });
          continue;
        }
        const hit = session.messages.find(message =>
          String(message.text || '').toLowerCase().includes(keyword),
        );
        if (hit) {
          const text = String(hit.text || '');
          const at = text.toLowerCase().indexOf(keyword);
          const start = Math.max(0, at - 40);
          items.push({
            sessionId: session.sessionId,
            snippet: text.slice(start, at + 120),
          });
        }
      }
      return sendSealed(res, auth, { ok: true, items, hasMore: false });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session/models') {
      return sendSealed(res, auth, {
        ok: true,
        current: currentModel,
        defaultModel: { provider: 'mock', model: 'mock-pro' },
        routable: true,
        routableProviders: ['mock', 'other'],
        groups: modelGroups(),
        options: readModelOptionRows(currentModel && currentModel.provider),
        failures: [],
        revision: 1,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/commands') {
      return sendSealed(res, auth, {
        ok: true,
        items: [
          {
            name: 'review',
            description: '审查当前改动',
            input: { hint: '可选：分支名或审查范围' },
          },
          { name: 'compact', description: '压缩当前会话上下文' },
        ],
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/select-model') {
      const body = auth.body || {};
      const groups = modelGroups();
      const group = groups.find(item => item.id === body.provider);
      const model = group && group.models.find(item => item.id === body.model);
      if (!group || !model) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'unknown-model', message: 'Mock：模型不存在' },
        });
      }
      currentModel = {
        provider: body.provider,
        model: body.model,
        ...(typeof body.reasoningEffort === 'string' && body.reasoningEffort
          ? { reasoningEffort: body.reasoningEffort }
          : {}),
      };
      return sendSealed(res, auth, { ok: true, current: currentModel });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/attachment') {
      const body = auth.body || {};
      if (!body.sessionId || !sessions.has(body.sessionId)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      if (body.attachmentId !== MOCK_ATTACHMENT_ID) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'not-found', message: 'Mock：附件不存在' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        mediaType: 'image/png',
        data: MOCK_IMAGE_BASE64,
        name: 'mock.png',
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/pin-session') {
      const sessionId = auth.body && auth.body.sessionId;
      if (!sessionId || !sessions.has(sessionId)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要已存在的 sessionId' },
        });
      }
      if (!archivedIds.has(sessionId)) pinnedIds.add(sessionId);
      signalListChanged();
      return sendSealed(res, auth, {
        ok: true,
        pinnedSessionIds: [...pinnedIds],
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/unpin-session') {
      const sessionId = auth.body && auth.body.sessionId;
      if (!sessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 sessionId' },
        });
      }
      pinnedIds.delete(sessionId);
      signalListChanged();
      return sendSealed(res, auth, {
        ok: true,
        pinnedSessionIds: [...pinnedIds],
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/archive-session') {
      const sessionId = auth.body && auth.body.sessionId;
      if (!sessionId || !sessions.has(sessionId)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要已存在的 sessionId' },
        });
      }
      archivedIds.add(sessionId);
      pinnedIds.delete(sessionId);
      signalListChanged();
      return sendSealed(res, auth, {
        ok: true,
        archivedSessionIds: [...archivedIds],
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/unarchive-session') {
      const sessionId = auth.body && auth.body.sessionId;
      if (!sessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 sessionId' },
        });
      }
      archivedIds.delete(sessionId);
      signalListChanged();
      return sendSealed(res, auth, {
        ok: true,
        archivedSessionIds: [...archivedIds],
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/clear-archived') {
      if (!auth.body || auth.body.confirm !== true) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'confirm-required', message: '需要 confirm: true' },
        });
      }
      let deleted = 0;
      for (const id of [...archivedIds]) {
        if (sessions.delete(id)) deleted += 1;
        pinnedIds.delete(id);
      }
      archivedIds.clear();
      signalListChanged();
      return sendSealed(res, auth, { ok: true, deleted });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/events/stream') {
      openEventStream(req, res, auth);
      return undefined;
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/agent-presets') {
      return sendSealed(res, auth, {
        ok: true,
        presets: [...agentPresets.values()],
        authorable: true,
        hasDocument: true,
        revision: `mock-ap-${agentPresets.size}`,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/agent-presets/read') {
      const body = auth.body || {};
      const id = typeof body.agentPreset === 'string' ? body.agentPreset.trim() : '';
      if (!id) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要预设标识' },
        });
      }
      const preset = agentPresets.get(id);
      if (!preset) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'agent-preset-not-found', message: '这台宿主没有这个 Agent 预设' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        agentPreset: id,
        trust: preset.trust === 'user' ? 'user' : 'system',
        content: agentPresetContents.get(id) || '',
        ...(preset.name ? { name: preset.name } : {}),
        ...(preset.description ? { description: preset.description } : {}),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/agent-presets/copy') {
      const body = auth.body || {};
      const from = typeof body.from === 'string' ? body.from.trim() : '';
      const id = typeof body.agentPreset === 'string' ? body.agentPreset.trim() : '';
      if (!from || !agentPresets.has(from)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'agent-preset-not-found', message: '这台宿主没有这个 Agent 预设' },
        });
      }
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'agent-preset-invalid',
            message: '预设标识不合法，或者这个标识已经被占用',
          },
        });
      }
      if (agentPresets.has(id)) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'agent-preset-invalid',
            message: '预设标识不合法，或者这个标识已经被占用',
          },
        });
      }
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
      agentPresets.set(id, {
        id,
        trust: 'user',
        isDefault: false,
        ...(name ? { name } : {}),
      });
      agentPresetContents.set(
        id,
        agentPresetContents.get(from) || `# Copied from ${from}\n`,
      );
      return sendSealed(res, auth, { ok: true, agentPreset: id });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/agent-presets/remove') {
      const body = auth.body || {};
      const id = typeof body.agentPreset === 'string' ? body.agentPreset.trim() : '';
      const preset = agentPresets.get(id);
      if (!preset) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'agent-preset-not-found', message: '这台宿主没有这个 Agent 预设' },
        });
      }
      if (preset.trust !== 'user') {
        return sendJson(res, 403, {
          ok: false,
          error: {
            code: 'agent-preset-read-only',
            message: '随附预设是安装目录的一部分，不能删除',
          },
        });
      }
      agentPresets.delete(id);
      agentPresetContents.delete(id);
      return sendSealed(res, auth, { ok: true, agentPreset: id });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/agent-presets/default') {
      const body = auth.body || {};
      const id = typeof body.agentPreset === 'string' ? body.agentPreset.trim() : '';
      const preset = agentPresets.get(id);
      if (!preset) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'agent-preset-not-found', message: '这台宿主没有这个 Agent 预设' },
        });
      }
      if (preset.broken === true || typeof preset.broken === 'string') {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'agent-preset-invalid',
            message: '这个 Agent 预设加载失败，不能设为默认',
          },
        });
      }
      for (const item of agentPresets.values()) {
        item.isDefault = item.id === id;
      }
      return sendSealed(res, auth, { ok: true, agentPreset: id });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session/step') {
      const sessionId = (query.get('sessionId') || '').trim();
      if (!sessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '缺少 sessionId' },
        });
      }
      if (!sessions.has(sessionId)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      const kind = query.get('kind') === 'think' ? 'think' : 'tool';
      if (kind === 'tool') {
        const callId = (query.get('callId') || '').trim();
        if (!callId) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: '缺少 callId' },
          });
        }
        let step = mockStepDetails.get(callId);
        if (!step && callId.startsWith('call-old-')) {
          step = {
            kind: 'tool',
            name: 'Shell',
            state: 'ok',
            argsRaw: '{"command":"git status --short"}',
            output: ' M README.md',
          };
        }
        if (!step) {
          return sendJson(res, 404, {
            ok: false,
            error: { code: 'step-not-found', message: '这一步的过程已经不在电脑上了' },
          });
        }
        return sendSealed(res, auth, { ok: true, step });
      }
      const hasIndex = query.has('index');
      const hasSeq = query.has('seq');
      if (!hasIndex || !hasSeq) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '缺少这一步的位置' },
        });
      }
      const stepIndex = Number(query.get('index'));
      return sendSealed(res, auth, {
        ok: true,
        step: {
          kind: 'think',
          state: 'ok',
          text:
            stepIndex === 0
              ? '先确认用户要看这一轮的过程步骤，再读取项目结构与相关文档；随后运行测试并搜索 turnProcess 的实现位置。'
              : `这是第 ${stepIndex} 段思考的占位正文。`,
        },
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session/turn-steps') {
      const sessionId = (query.get('sessionId') || '').trim();
      if (!sessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '缺少 sessionId' },
        });
      }
      const turnRaw = query.get('turn') || '';
      if (!/^\d+$/.test(turnRaw) || Number(turnRaw) < 1) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 sessionId 和有效的正整数 turn' },
        });
      }
      const turn = Number(turnRaw);
      if (!sessions.has(sessionId) || sessionId !== 's-1' || turn !== 1) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'turn-not-found', message: '这一轮的步骤已经不在电脑上了' },
        });
      }
      let limit = 24;
      const limitRaw = query.get('limit');
      if (limitRaw !== null && limitRaw !== '') {
        if (!/^\d+$/.test(limitRaw)) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: 'limit 必须是 1..200 的整数' },
          });
        }
        limit = Number(limitRaw);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: 'limit 必须是 1..200 的整数' },
          });
        }
      }
      let end = mockProcessSteps.length;
      const cursorRaw = query.get('cursor');
      if (cursorRaw !== null && cursorRaw !== '') {
        const match = /^mock-step-(\d+)$/.exec(cursorRaw);
        const at = match ? Number(match[1]) : -1;
        if (!match || at < 0 || at > mockProcessSteps.length) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: '游标无效' },
          });
        }
        end = at;
      }
      const start = Math.max(0, end - limit);
      const page = mockProcessSteps.slice(start, end);
      const body = {
        ok: true,
        steps: page,
        hasMore: page.length > 0 && start > 0,
        count: mockProcessSteps.length,
        bytes: JSON.stringify(page).length,
      };
      if (page.length > 0) {
        body.nextCursor = `mock-step-${start}`;
      }
      return sendSealed(res, auth, body);
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/git/status') {
      const workspaceId = (query.get('workspaceId') || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      return sendSealed(res, auth, mockGitStatusPayload());
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/git/branches') {
      const workspaceId = (query.get('workspaceId') || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      return sendSealed(res, auth, {
        ok: true,
        current: mockGitCurrentBranch,
        detached: false,
        branches: mockGitBranchRows(),
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/git/log') {
      const workspaceId = (query.get('workspaceId') || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const limitRaw = Number(query.get('limit'));
      const limit = Number.isFinite(limitRaw)
        ? Math.min(200, Math.max(1, Math.trunc(limitRaw)))
        : 30;
      const skipRaw = Number(query.get('skip'));
      const skip = Number.isFinite(skipRaw) ? Math.max(0, Math.trunc(skipRaw)) : 0;
      const commits = mockGitCommits.slice(skip, skip + limit);
      return sendSealed(res, auth, {
        ok: true,
        commits,
        hasMore: skip + limit < mockGitCommits.length,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/git/diff') {
      const workspaceId = (query.get('workspaceId') || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const path = (query.get('path') || '').trim();
      if (!path || path.includes('..')) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'PATH_OUTSIDE', message: '只接受仓库内的相对路径' },
        });
      }
      const staged =
        query.get('staged') === '1' || query.get('staged') === 'true';
      return sendSealed(res, auth, mockGitDiffPayload(path, staged));
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/git/stage') {
      const body = auth.body || {};
      const workspaceId = String(body.workspaceId || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      if (!mockGitStage(body)) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'BAD_REQUEST',
            message: '要说清楚暂存哪些文件，或者给 all',
          },
        });
      }
      return sendSealed(res, auth, { ok: true, status: mockGitStatusPayload() });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/git/unstage') {
      const body = auth.body || {};
      const workspaceId = String(body.workspaceId || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      if (!mockGitUnstage(body)) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'BAD_REQUEST',
            message: '要说清楚取消暂存哪些文件，或者给 all',
          },
        });
      }
      return sendSealed(res, auth, { ok: true, status: mockGitStatusPayload() });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/git/commit') {
      const body = auth.body || {};
      const workspaceId = String(body.workspaceId || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'EMPTY_MESSAGE', message: '先写一句提交信息' },
        });
      }
      if (mockGitStatusState.conflicted.length > 0) {
        return sendJson(res, 409, {
          ok: false,
          error: { code: 'CONFLICT', message: '还有没解决的冲突，回电脑上处理' },
        });
      }
      if (mockGitStatusState.staged.length === 0) {
        return sendJson(res, 409, {
          ok: false,
          error: { code: 'NOTHING_STAGED', message: '没有已暂存的文件' },
        });
      }
      const staged = mockGitStatusState.staged.map(entry => ({ ...entry }));
      mockGitCommitCounter += 1;
      const hash = (
        mockGitCommitCounter.toString(16).padStart(2, '0') +
        'c0ffee002468ace0123456789abcdef01234567'
      ).slice(0, 40);
      mockGitCommits.unshift({
        hash,
        shortHash: hash.slice(0, 7),
        author: 'Mock Device',
        time: new Date().toISOString(),
        subject: message.split(/\r?\n/)[0],
        filesChanged: staged.length,
        additions: staged.reduce((sum, entry) => sum + (entry.additions || 0), 0),
        deletions: staged.reduce((sum, entry) => sum + (entry.deletions || 0), 0),
      });
      mockGitStatusState.staged = [];
      mockGitAhead += 1;
      return sendSealed(res, auth, {
        ok: true,
        hash,
        shortHash: hash.slice(0, 7),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/git/push') {
      const body = auth.body || {};
      const workspaceId = String(body.workspaceId || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      mockGitAhead = 0;
      return sendSealed(res, auth, {
        ok: true,
        branch: 'main',
        detached: false,
        ahead: 0,
        behind: 0,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/git/checkout') {
      const body = auth.body || {};
      const workspaceId = String(body.workspaceId || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const branch = typeof body.branch === 'string' ? body.branch.trim() : '';
      const create = body.create === true;
      if (!branch) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'BAD_REQUEST', message: '需要分支名' },
        });
      }
      if (
        create &&
        (!/^[A-Za-z0-9._/-]+$/.test(branch) ||
          branch.includes('..') ||
          branch.startsWith('/') ||
          branch.endsWith('/'))
      ) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'BAD_REQUEST', message: '分支名不合法' },
        });
      }
      if (
        mockGitStatusState.staged.length > 0 ||
        mockGitStatusState.unstaged.length > 0 ||
        mockGitStatusState.conflicted.length > 0
      ) {
        return sendJson(res, 409, {
          ok: false,
          error: {
            code: 'DIRTY',
            message: '还有没提交的改动，先提交或回电脑上处理',
          },
        });
      }
      const existing = mockGitLocalBranches.find(item => item.name === branch);
      if (create) {
        if (existing) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'BAD_REQUEST', message: '这条分支已经存在了' },
          });
        }
        const source = mockGitLocalBranches.find(
          item => item.name === mockGitCurrentBranch,
        );
        mockGitLocalBranches.push({
          name: branch,
          upstream: null,
          commitIndex: source ? source.commitIndex : 0,
        });
      } else if (!existing) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'NOT_FOUND', message: '没有这条分支' },
        });
      }
      mockGitCurrentBranch = branch;
      return sendSealed(res, auth, {
        ok: true,
        branch,
        detached: false,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/git/prs') {
      const workspaceId = String(query.get('workspaceId') || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const rawState = String(query.get('state') || '').toLowerCase();
      const state = ['open', 'closed', 'all'].includes(rawState)
        ? rawState
        : 'open';
      const prs =
        state === 'all'
          ? mockGitPullRequests
          : mockGitPullRequests.filter(item => item.state === state);
      return sendSealed(res, auth, {
        ok: true,
        prs: prs.map(item => ({ ...item, checks: { ...item.checks } })),
      });
    }

    const mockPrNumberOf = raw => {
      const textValue = raw === undefined || raw === null ? '' : String(raw);
      if (!/^\d+$/.test(textValue.trim())) {
        return 0;
      }
      const parsed = Number(textValue);
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
    };

    if (req.method === 'GET' && pathname === '/api/mobile/v1/git/pr/checks') {
      const workspaceId = String(query.get('workspaceId') || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const number = mockPrNumberOf(query.get('number'));
      if (number === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'BAD_REQUEST', message: 'PR 号要是正整数' },
        });
      }
      if (!mockGitPullRequests.some(item => item.number === number)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'PR_NOT_FOUND', message: '找不到这条 PR' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        checks: (mockGitPrChecks[number] || []).map(item => ({ ...item })),
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/git/pr/comments') {
      const workspaceId = String(query.get('workspaceId') || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const number = mockPrNumberOf(query.get('number'));
      if (number === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'BAD_REQUEST', message: 'PR 号要是正整数' },
        });
      }
      if (!mockGitPullRequests.some(item => item.number === number)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'PR_NOT_FOUND', message: '找不到这条 PR' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        comments: (mockGitPrComments[number] || []).map(item => ({ ...item })),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/git/pr/ready') {
      const body = auth.body || {};
      const workspaceId = String(body.workspaceId || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const number = mockPrNumberOf(body.number);
      if (number === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'BAD_REQUEST', message: 'PR 号要是正整数' },
        });
      }
      const item = mockGitPullRequests.find(pr => pr.number === number);
      if (!item) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'PR_NOT_FOUND', message: '找不到这条 PR' },
        });
      }
      item.draft = false;
      return sendSealed(res, auth, {
        ok: true,
        number: item.number,
        draft: item.draft,
        state: item.state,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/git/pr/merge') {
      const body = auth.body || {};
      const workspaceId = String(body.workspaceId || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const number = mockPrNumberOf(body.number);
      if (number === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'BAD_REQUEST', message: 'PR 号要是正整数' },
        });
      }
      const method = String(body.method || '').trim().toLowerCase();
      if (method !== 'squash' && method !== 'merge') {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'BAD_REQUEST', message: '合并方式只支持 squash 或 merge' },
        });
      }
      const item = mockGitPullRequests.find(pr => pr.number === number);
      if (!item) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'PR_NOT_FOUND', message: '找不到这条 PR' },
        });
      }
      if (item.state === 'merged') {
        return sendJson(res, 409, {
          ok: false,
          error: { code: 'ALREADY_MERGED', message: '这条 PR 已经合并过了' },
        });
      }
      if (item.state !== 'open') {
        return sendJson(res, 409, {
          ok: false,
          error: {
            code: 'MERGE_NOT_ALLOWED',
            message: 'GitHub 不让合这条 PR（可能有冲突或分支保护）',
          },
        });
      }
      item.state = 'merged';
      item.mergeable = true;
      return sendSealed(res, auth, {
        ok: true,
        number: item.number,
        merged: true,
        sha: '9f3c2ab',
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/git/commit-message') {
      const body = auth.body || {};
      const workspaceId = String(body.workspaceId || '').trim();
      if (!requireMockGit(res, workspaceId)) {
        return undefined;
      }
      const provider =
        typeof body.provider === 'string' ? body.provider.trim() : '';
      const model = typeof body.model === 'string' ? body.model.trim() : '';
      if (!provider || !model) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'BAD_REQUEST', message: '需要 provider 与 model' },
        });
      }
      const group = mockLlmModels.groups.find(item => item.provider === provider);
      const found = group && group.models.some(item => item.id === model);
      if (!found) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'LLM_FAILED', message: '模型不可用，换一个模型试试' },
        });
      }
      const total =
        mockGitStatusState.staged.length +
        mockGitStatusState.unstaged.length +
        mockGitStatusState.untracked.length;
      if (total === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'NOTHING_TO_COMMIT',
            message: '工作区里没有可提交的改动，让 AI 写什么',
          },
        });
      }
      const message = `feat: update ${total} file${total === 1 ? '' : 's'}`;
      return sendSealed(res, auth, { ok: true, message });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/inbox/status') {
      return sendSealed(res, auth, {
        ok: true,
        root: mockInbox.root,
        files: mockInbox.files,
        bytes: mockInbox.bytes,
        deletableFiles: mockInbox.deletableFiles,
        deletableBytes: mockInbox.deletableBytes,
        stagingFiles: mockInbox.stagingFiles,
        stagingBytes: mockInbox.stagingBytes,
        oldestAt: mockInbox.oldestAt,
        keepHours: mockInbox.keepHours,
        autoClear: mockInbox.autoClear,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/inbox/clear') {
      const body = auth.body || {};
      if (body.confirm !== true) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'confirm-required',
            message: '清理收件文件不可恢复，请求需要带 confirm: true',
          },
        });
      }
      const deletedFiles =
        mockInbox.deletableFiles + mockInbox.stagingFiles;
      const freedBytes = mockInbox.deletableBytes + mockInbox.stagingBytes;
      mockInbox.files = Math.max(0, mockInbox.files - mockInbox.deletableFiles);
      mockInbox.bytes = Math.max(0, mockInbox.bytes - mockInbox.deletableBytes);
      mockInbox.deletableFiles = 0;
      mockInbox.deletableBytes = 0;
      mockInbox.stagingFiles = 0;
      mockInbox.stagingBytes = 0;
      if (mockInbox.files === 0) {
        mockInbox.oldestAt = null;
      }
      return sendSealed(res, auth, {
        ok: true,
        deletedFiles,
        freedBytes,
        failedFiles: 0,
        keepMs: mockInbox.keepHours * 60 * 60 * 1000,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/inbox/auto') {
      const body = auth.body || {};
      if (typeof body.enabled !== 'boolean') {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: 'enabled 必须是布尔值',
          },
        });
      }
      mockInbox.autoClear = body.enabled;
      return sendSealed(res, auth, {
        ok: true,
        autoClear: mockInbox.autoClear,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/skill/list') {
      const sessionId = (query.get('sessionId') || '').trim();
      if (sessionId && !sessions.has(sessionId)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        skills: mockSkillEntries(),
        roots: { workspace: true, user: true },
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/skill/content') {
      const name = (query.get('name') || '').trim();
      const scope = (query.get('scope') || '').trim();
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'invalid-name',
            message: '技能名不合法（小写字母、数字、连字符）',
          },
        });
      }
      if (scope !== 'workspace' && scope !== 'user') {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'invalid-scope',
            message: 'scope 只能是 workspace 或 user',
          },
        });
      }
      const content = mockSkillContents[scope][name];
      if (!content) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'not-found', message: '没有这个技能' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        name,
        scope,
        revision: mockSkillRevision(content),
        bytes: Buffer.byteLength(content, 'utf8'),
        content,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/skill/create') {
      const body = auth.body || {};
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (sessionId && !sessions.has(sessionId)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'invalid-name',
            message: '技能名不合法（小写字母、数字、连字符）',
          },
        });
      }
      const scope = mockSkillScope(body.scope, 'workspace');
      if (scope === null) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'invalid-scope',
            message: 'scope 只能是 workspace 或 user',
          },
        });
      }
      const problem = mockSkillProblem(body.content);
      if (problem) {
        return sendJson(res, 400, { ok: false, error: problem });
      }
      if (Object.prototype.hasOwnProperty.call(mockSkillContents[scope], name)) {
        return sendJson(res, 409, {
          ok: false,
          error: { code: 'name-taken', message: '同名技能已经存在' },
        });
      }
      mockSkillContents[scope][name] = body.content;
      return sendSealed(res, auth, {
        ok: true,
        name,
        scope,
        revision: mockSkillRevision(body.content),
        bytes: Buffer.byteLength(body.content, 'utf8'),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/skill/save') {
      const body = auth.body || {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const scope = mockSkillScope(body.scope, 'workspace');
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'invalid-name',
            message: '技能名不合法（小写字母、数字、连字符）',
          },
        });
      }
      if (scope === null) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'invalid-scope',
            message: 'scope 只能是 workspace 或 user',
          },
        });
      }
      const baseRevision =
        typeof body.baseRevision === 'string' ? body.baseRevision.trim() : '';
      if (!baseRevision) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'missing-base',
            message: '缺少 baseRevision（打开时的版本）',
          },
        });
      }
      const problem = mockSkillProblem(body.content);
      if (problem) {
        return sendJson(res, 400, { ok: false, error: problem });
      }
      const current = mockSkillContents[scope][name];
      if (current === undefined) {
        return sendJson(res, 404, {
          ok: false,
          error: {
            code: 'not-found',
            message: '这个技能已经不在了（可能被删了），请刷新列表',
          },
        });
      }
      const currentRevision = mockSkillRevision(current);
      if (currentRevision !== baseRevision) {
        return sendJson(res, 409, {
          ok: false,
          error: {
            code: 'revision-conflict',
            message: '这个技能在你打开之后被改过，请选择保留哪一版',
            details: {
              name,
              scope,
              baseRevision,
              currentRevision,
              base: {
                revision: baseRevision,
                content:
                  typeof body.baseContent === 'string' ? body.baseContent : null,
              },
              current: { revision: currentRevision, content: current },
              submitted: {
                revision: mockSkillRevision(body.content),
                content: body.content,
              },
            },
          },
        });
      }
      mockSkillContents[scope][name] = body.content;
      return sendSealed(res, auth, {
        ok: true,
        name,
        scope,
        revision: mockSkillRevision(body.content),
        bytes: Buffer.byteLength(body.content, 'utf8'),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/skill/delete') {
      const body = auth.body || {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const scope = mockSkillScope(body.scope, 'workspace');
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'invalid-name',
            message: '技能名不合法（小写字母、数字、连字符）',
          },
        });
      }
      if (scope === null) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'invalid-scope',
            message: 'scope 只能是 workspace 或 user',
          },
        });
      }
      const current = mockSkillContents[scope][name];
      if (current === undefined) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'not-found', message: '这个技能已经不在了' },
        });
      }
      const baseRevision =
        typeof body.baseRevision === 'string' ? body.baseRevision.trim() : '';
      if (baseRevision && mockSkillRevision(current) !== baseRevision) {
        return sendJson(res, 409, {
          ok: false,
          error: {
            code: 'revision-conflict',
            message: '这个技能在你打开之后被改过，请重启一遍再删',
            details: {
              name,
              scope,
              baseRevision,
              currentRevision: mockSkillRevision(current),
            },
          },
        });
      }
      delete mockSkillContents[scope][name];
      const trashEntry = `${scope}__${name}__${Date.now()}`;
      const titleMatch = /^name:\s*(.+)$/m.exec(current);
      const trashTitle = titleMatch ? titleMatch[1].trim() : name;
      mockSkillTrash.push({
        entry: trashEntry,
        name,
        title: trashTitle,
        scope,
        deletedAt: Date.now(),
        revision: mockSkillRevision(current),
        content: current,
      });
      return sendSealed(res, auth, {
        ok: true,
        name,
        scope,
        trashed: true,
        entry: trashEntry,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/skill/trash') {
      const items = mockSkillTrash
        .slice()
        .sort((a, b) => b.deletedAt - a.deletedAt)
        .map(item => ({
          entry: item.entry,
          name: item.name,
          title: item.title,
          scope: item.scope,
          deletedAt: item.deletedAt,
          revision: item.revision,
        }));
      return sendSealed(res, auth, { ok: true, items });
    }

    if (
      req.method === 'POST' &&
      pathname === '/api/mobile/v1/skill/trash/restore'
    ) {
      const body = auth.body || {};
      const entry = typeof body.entry === 'string' ? body.entry.trim() : '';
      const parsed =
        /^(workspace|user)__([a-z0-9]+(?:-[a-z0-9]+)*)__(\d+)(?:-.+)?$/.exec(
          entry,
        );
      if (!parsed) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'invalid-entry', message: '回收站条目名不合法' },
        });
      }
      const index = mockSkillTrash.findIndex(item => item.entry === entry);
      if (index < 0) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'not-found', message: '回收站里没有这一条' },
        });
      }
      const item = mockSkillTrash[index];
      if (
        Object.prototype.hasOwnProperty.call(
          mockSkillContents[item.scope],
          item.name,
        )
      ) {
        return sendJson(res, 409, {
          ok: false,
          error: {
            code: 'name-taken',
            message: '原位置已经有同名技能了，先处理它再还原',
          },
        });
      }
      mockSkillContents[item.scope][item.name] = item.content;
      mockSkillTrash.splice(index, 1);
      return sendSealed(res, auth, {
        ok: true,
        name: item.name,
        scope: item.scope,
        restored: true,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/host-settings') {
      return sendSealed(res, auth, {
        ok: true,
        writable: mockHostSettings.writable,
        hasDocument: mockHostSettings.hasDocument,
        namespaces: mockHostSettings.namespaces,
      });
    }

    if (
      req.method === 'POST' &&
      pathname === '/api/mobile/v1/host-settings/mutate'
    ) {
      const body = auth.body || {};
      const ns = typeof body.ns === 'string' ? body.ns.trim() : '';
      if (!ns) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 { ns, ops }' },
        });
      }
      const ops = Array.isArray(body.ops) ? body.ops : [];
      if (ops.length === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: 'ops 必须是 [{op:"set",path:[…],value}|{op:"unset",path:[…]}] 的非空数组',
          },
        });
      }
      const item = mockHostSettings.namespaces.find(entry => entry.ns === ns);
      if (!item) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: `没有这个设置项：${ns}` },
        });
      }
      if (
        typeof body.expectedRevision === 'number' &&
        body.expectedRevision !== item.revision
      ) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'settings/conflict',
            message: '设置已被别处改过，请刷新后再试',
          },
        });
      }
      const fields = Array.isArray(item.fields) ? item.fields : [];
      const base =
        item.value && typeof item.value === 'object' && !Array.isArray(item.value)
          ? JSON.parse(JSON.stringify(item.value))
          : {};
      const nextValue = { ...base };
      const unsetAtPath = (target, pathParts) => {
        if (!target || typeof target !== 'object' || Array.isArray(target)) {
          return;
        }
        if (pathParts.length === 1) {
          delete target[pathParts[0]];
          return;
        }
        unsetAtPath(target[pathParts[0]], pathParts.slice(1));
      };
      const setAtPath = (target, pathParts, value) => {
        if (pathParts.length === 1) {
          target[pathParts[0]] = value;
          return;
        }
        const head = pathParts[0];
        if (
          !target[head] ||
          typeof target[head] !== 'object' ||
          Array.isArray(target[head])
        ) {
          target[head] = {};
        }
        setAtPath(target[head], pathParts.slice(1), value);
      };
      for (const op of ops) {
        if (!op || typeof op !== 'object' || !Array.isArray(op.path)) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: 'op 需要 op 与 path' },
          });
        }
        const pathParts = op.path;
        if (
          pathParts.length === 0 ||
          pathParts.some(part => typeof part !== 'string' || !part)
        ) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: '设置路径必须是非空字符串数组' },
          });
        }
        let fieldList = fields;
        let field = null;
        for (let index = 0; index < pathParts.length; index += 1) {
          const part = pathParts[index];
          field = Array.isArray(fieldList)
            ? fieldList.find(entry => entry.key === part)
            : null;
          if (!field) {
            return sendJson(res, 400, {
              ok: false,
              error: {
                code: 'bad-request',
                message: `未知设置项：${pathParts.join('.')}`,
              },
            });
          }
          if (index < pathParts.length - 1) {
            if (field.type !== 'map' || !Array.isArray(field.fields)) {
              return sendJson(res, 400, {
                ok: false,
                error: { code: 'bad-request', message: `${part} 不是嵌套对象` },
              });
            }
            fieldList = field.fields;
          }
        }
        const key = pathParts.join('.');
        if (op.op === 'unset') {
          unsetAtPath(nextValue, pathParts);
          continue;
        }
        if (op.op !== 'set') {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: '不支持的 op 类型' },
          });
        }
        const value = op.value;
        if (field.type === 'boolean' && typeof value !== 'boolean') {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: `${key} 需要布尔值` },
          });
        }
        if (field.type === 'string' && typeof value !== 'string') {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: `${key} 需要字符串` },
          });
        }
        if (
          field.type === 'number' &&
          (typeof value !== 'number' || !Number.isFinite(value))
        ) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: `${key} 需要数字` },
          });
        }
        if (field.type === 'number') {
          if (typeof field.min === 'number' && value < field.min) {
            return sendJson(res, 400, {
              ok: false,
              error: { code: 'bad-request', message: `${key} 不能小于 ${field.min}` },
            });
          }
          if (typeof field.max === 'number' && value > field.max) {
            return sendJson(res, 400, {
              ok: false,
              error: { code: 'bad-request', message: `${key} 不能大于 ${field.max}` },
            });
          }
        }
        if (
          field.type === 'enum' &&
          (!Array.isArray(field.options) || !field.options.includes(value))
        ) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: `${key} 不在可选范围里` },
          });
        }
        setAtPath(nextValue, pathParts, value);
      }
      item.value = nextValue;
      item.revision = (item.revision || 0) + 1;
      return sendSealed(res, auth, { ok: true, namespace: { ...item } });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/llm/providers') {
      return sendSealed(res, auth, {
        ok: true,
        providers: mockHostSettings.providers,
        revision: mockHostSettings.revision,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/llm/models') {
      return sendSealed(res, auth, {
        ok: true,
        groups: mockLlmModels.groups,
        revision: mockLlmModels.revision,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/device-profile') {
      return sendSealed(res, auth, { ok: true, profile: mockProfileBody() });
    }

    if (
      req.method === 'POST' &&
      pathname === '/api/mobile/v1/device-profile/refresh'
    ) {
      mockDeviceProfile.updatedAt = Math.max(Date.now(), mockDeviceProfile.updatedAt + 1);
      mockDeviceProfileRevision += 1;
      mockDeviceProfile.revision = `mock-profile-rev-${mockDeviceProfileRevision}`;
      return sendSealed(res, auth, { ok: true, profile: mockProfileBody() });
    }

    if (
      req.method === 'POST' &&
      pathname === '/api/mobile/v1/device-profile/study'
    ) {
      const body = auth.body || {};
      if (!mockLearningSwitches.modelEnabled) {
        return sendSealed(res, auth, {
          ok: false,
          error: { code: 'learning-disabled' },
        });
      }
      if (body.channelId === 'missing') {
        return sendSealed(res, auth, {
          ok: false,
          error: { code: 'no-channel' },
        });
      }
      mockDeviceProfile.note = '这台电脑主要用于开发和测试。';
      mockDeviceProfile.updatedAt = Math.max(Date.now(), mockDeviceProfile.updatedAt + 1);
      mockDeviceProfileRevision += 1;
      mockDeviceProfile.revision = `mock-profile-rev-${mockDeviceProfileRevision}`;
      return sendSealed(res, auth, { ok: true, profile: mockProfileBody() });
    }

    if (pathname === '/api/mobile/v1/learning-switches') {
      if (req.method === 'POST') {
        const body = auth.body || {};
        if (typeof body.passiveEnabled === 'boolean') {
          mockLearningSwitches.passiveEnabled = body.passiveEnabled;
        }
        if (typeof body.modelEnabled === 'boolean') {
          mockLearningSwitches.modelEnabled = body.modelEnabled;
        }
      } else if (req.method !== 'GET') {
        return sendJson(res, 405, {
          ok: false,
          error: { code: 'method-not-allowed', message: '这条要 GET 或 POST' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        passiveEnabled: mockLearningSwitches.passiveEnabled,
        modelEnabled: mockLearningSwitches.modelEnabled,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/channels') {
      return sendSealed(res, auth, {
        ok: true,
        channels: mockChannels.map(channel => ({
          ...channel,
          models: channel.models.map(model => ({ ...model })),
        })),
        revision: `mock-channels-rev-${mockChannelsRevision}`,
      });
    }

    if (
      req.method === 'POST' &&
      pathname === '/api/mobile/v1/channels/discover'
    ) {
      const body = auth.body || {};
      const protocol =
        typeof body.protocol === 'string' ? body.protocol.trim() : '';
      if (!mockChannelProtocols.includes(protocol)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '端点类型不认识' },
        });
      }
      const rawUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
      let parsed = null;
      try {
        parsed = new URL(rawUrl);
      } catch {
        parsed = null;
      }
      if (
        !parsed ||
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        !parsed.hostname
      ) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: '地址格式不对，需要 http:// 或 https:// 开头',
          },
        });
      }
      const normalized = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      const lower = normalized.toLowerCase();
      if (lower.includes('unreachable')) {
        return sendJson(res, 422, {
          ok: false,
          error: {
            code: 'discover-failed',
            message: '连不上这个地址，请检查地址和网络',
          },
        });
      }
      let models = [
        { id: 'example-chat', name: 'Example Chat', contextWindow: 131072 },
        { id: 'example-reasoner', name: 'Example Reasoner', maxTokens: 8192 },
      ];
      if (lower.includes('anthropic')) {
        models = [
          { id: 'claude-sonnet', name: 'Claude Sonnet', contextWindow: 200000 },
          { id: 'claude-haiku', name: 'Claude Haiku' },
        ];
      } else if (lower.includes('google')) {
        models = [{ id: 'gemini-pro', name: 'Gemini Pro', vision: true }];
      }
      return sendSealed(res, auth, {
        ok: true,
        baseUrl: normalized,
        models,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/channels/save') {
      const body = auth.body || {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '渠道名称不能为空' },
        });
      }
      if (name.length > 60) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '渠道名称最多 60 字' },
        });
      }
      const protocol =
        typeof body.protocol === 'string' ? body.protocol.trim() : '';
      if (!mockChannelProtocols.includes(protocol)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '端点类型不认识' },
        });
      }
      const rawUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
      let parsed = null;
      try {
        parsed = new URL(rawUrl);
      } catch {
        parsed = null;
      }
      if (
        !parsed ||
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        !parsed.hostname
      ) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: '地址格式不对，需要 http:// 或 https:// 开头',
          },
        });
      }
      const baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      const givenId = typeof body.id === 'string' ? body.id.trim() : '';
      if (givenId !== '' && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(givenId)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '渠道 id 不合法' },
        });
      }
      const modelsResult = mockChannelModelsOf(body.models);
      if (modelsResult.error) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: modelsResult.error },
        });
      }
      const custom = mockChannels.filter(
        channel => channel.source === 'custom',
      );
      if (
        givenId !== '' &&
        !custom.some(channel => channel.id === givenId)
      ) {
        return sendJson(res, 404, {
          ok: false,
          error: {
            code: 'not-found',
            message: '这条渠道不在宿主的自建清单里',
          },
        });
      }
      let id = givenId;
      if (id === '') {
        const slug = name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40);
        let base = slug || `custom-${++mockChannelCounter}`;
        id = base;
        let suffix = 2;
        while (mockChannels.some(channel => channel.id === id)) {
          id = `${base}-${suffix}`;
          suffix += 1;
        }
      }
      const channel = {
        id,
        name,
        source: 'custom',
        protocol,
        baseUrl,
        models: modelsResult.models,
      };
      const existingIndex = mockChannels.findIndex(item => item.id === id);
      if (existingIndex >= 0) {
        mockChannels[existingIndex] = channel;
      } else {
        mockChannels.push(channel);
      }
      mockChannelsRevision += 1;
      return sendSealed(res, auth, {
        ok: true,
        channel: { ...channel, models: channel.models.map(model => ({ ...model })) },
      });
    }

    if (
      req.method === 'POST' &&
      pathname === '/api/mobile/v1/channels/delete'
    ) {
      const body = auth.body || {};
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '渠道 id 不合法' },
        });
      }
      const index = mockChannels.findIndex(
        channel => channel.id === id && channel.source === 'custom',
      );
      if (index < 0) {
        return sendJson(res, 404, {
          ok: false,
          error: {
            code: 'not-found',
            message: '这条渠道不在宿主的自建清单里',
          },
        });
      }
      mockChannels.splice(index, 1);
      mockChannelsRevision += 1;
      return sendSealed(res, auth, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/stats/overview') {
      const requested = query.get('range') || '7d';
      const range = MOCK_STATS_RANGES.includes(requested) ? requested : '7d';
      const ranges = mockStatsAllRanges();
      return sendSealed(res, auth, {
        ok: true,
        overview: ranges[range],
        ranges,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session/stats') {
      const sessionId = (query.get('sessionId') || '').trim();
      if (!sessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '缺少 sessionId' },
        });
      }
      const session = sessions.get(sessionId);
      if (!session) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      const messageCount = session.messages.length;
      return sendSealed(res, auth, {
        ok: true,
        projections: {
          ...(mockSessionGoal ? { goal: mockSessionGoal } : {}),
          ...(mockActionCards[sessionId]
            ? { actionCards: mockActionCards[sessionId] }
            : {}),
          planMode: mockExtras.planMode || { active: false },
          agentTeam: { enabled: session.teamEnabled === true },
          tokenUsage: {
            uncachedInputTokens: 1200 + messageCount * 17,
            cacheReadTokens: 8400,
            cacheWriteTokens: 600,
            outputTokens: 920 + messageCount * 9,
          },
          sessionStats: {
            turns: 4,
            steps: Math.max(12, messageCount),
            llmMs: 8450,
            toolMs: 1320,
            decodeTokens: 1840,
            decodeMs: 3300,
          },
          contextPressure: { pressureTokens: 14300, contextWindow: 36000 },
          contextBreakdown: {
            systemTokens: 1800,
            toolsTokens: 2600,
            messageTokens: 6900,
          },
        },
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/goal') {
      const body = auth.body || {};
      const sessionId =
        typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      const action = typeof body.action === 'string' ? body.action : '';
      const ref = body.ref;
      if (!sessionId || !action || !ref || typeof ref !== 'object') {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: '需要 { sessionId, action, ref }',
          },
        });
      }
      if (!sessions.get(sessionId)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      if (!mockSessionGoal) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'no-goal', message: '当前会话没有目标' },
        });
      }
      if (
        ref.id !== mockSessionGoal.goal.id ||
        ref.revision !== mockSessionGoal.goal.revision
      ) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'goal-conflict',
            message: '目标已被别处更新，请刷新后再试',
          },
        });
      }
      if (action === 'edit') {
        const objective =
          typeof body.objective === 'string' ? body.objective.trim() : '';
        if (!objective) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: 'edit 需要非空 objective' },
          });
        }
        mockSessionGoal.goal.objective = objective;
        mockSessionGoal.goal.revision += 1;
        mockSessionGoal.updatedAt = Date.now();
        return sendSealed(res, auth, {
          ok: true,
          goal: { ...mockSessionGoal.goal },
        });
      }
      if (action === 'clear') {
        mockSessionGoal = null;
        return sendSealed(res, auth, { ok: true });
      }
      if (action !== 'pause' && action !== 'resume') {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: `不支持的目标动作: ${action}`,
          },
        });
      }
      mockSessionGoal.goal.phase = action === 'pause' ? 'paused' : 'active';
      mockSessionGoal.goal.revision += 1;
      mockSessionGoal.updatedAt = Date.now();
      return sendSealed(res, auth, {
        ok: true,
        goal: { ...mockSessionGoal.goal },
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/team-mode') {
      const body = auth.body || {};
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      if (!sessionId || typeof body.enabled !== 'boolean') {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 { sessionId, enabled }' },
        });
      }
      const session = sessions.get(sessionId);
      if (!session) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      session.teamEnabled = body.enabled;
      return sendSealed(res, auth, { ok: true, enabled: body.enabled });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/subagents') {
      const sessionId = (query.get('sessionId') || '').trim();
      if (!sessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 sessionId' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        entries: subagentCatalog.get(sessionId) || [],
        parentAvailable: true,
        rootSessionId: sessionId,
        rootAvailable: true,
        capabilities: {
          images: false,
          delivery: true,
          queue: true,
          steer: true,
        },
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/subagents/prompt') {
      const body = auth.body || {};
      const parentSessionId =
        typeof body.parentSessionId === 'string' ? body.parentSessionId.trim() : '';
      const childSessionId =
        typeof body.childSessionId === 'string' ? body.childSessionId.trim() : '';
      const text = typeof body.text === 'string' ? body.text : '';
      if (!parentSessionId || !childSessionId || !text.trim()) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: '需要 { parentSessionId, childSessionId, content | text }',
          },
        });
      }
      const entries = subagentCatalog.get(parentSessionId) || [];
      const target = entries.find(entry => entry.id === childSessionId);
      if (!target) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'subagent-not-found', message: '子代理不存在' },
        });
      }
      if (target.kind !== 'child' || target.mode !== 'continuable') {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'subagent-not-continuable', message: '该子代理不支持续话' },
        });
      }
      if (target.targetAvailable === false) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'subagent-target-unavailable', message: '宿主未确认该子代理可接收续话' },
        });
      }
      const delivery = body.delivery === undefined ? 'queue' : body.delivery;
      if (delivery !== 'queue' && delivery !== 'steer') {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: "delivery 必须为 'queue' 或 'steer'" },
        });
      }
      subagentPrompts.push({
        parentSessionId,
        childSessionId,
        text,
        delivery,
        clientMessageId: body.clientMessageId || '',
      });
      target.activity = 'running';
      return sendSealed(res, auth, { ok: true, accepted: true });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/subagents/interrupt') {
      const body = auth.body || {};
      const parentSessionId =
        typeof body.parentSessionId === 'string' ? body.parentSessionId.trim() : '';
      const childSessionId =
        typeof body.childSessionId === 'string' ? body.childSessionId.trim() : '';
      if (!parentSessionId || !childSessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 { parentSessionId, childSessionId }' },
        });
      }
      const entries = subagentCatalog.get(parentSessionId) || [];
      const target = entries.find(entry => entry.id === childSessionId);
      if (!target || target.kind !== 'child') {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'subagent-not-found', message: '子代理不存在' },
        });
      }
      target.activity = 'inactive';
      return sendSealed(res, auth, { ok: true, accepted: true });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/schedule/catalog') {
      return sendSealed(res, auth, {
        ok: true,
        records: [...schedules.values()].map(publicSchedule),
        serverNow: Date.now(),
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/schedule/view') {
      const id = query.get('id') || '';
      const record = schedules.get(id);
      if (!record) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'schedule_not_found', message: '没有这条定时任务' },
        });
      }
      return sendSealed(res, auth, {
        ok: true,
        record: publicSchedule(record),
        serverNow: Date.now(),
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/schedule/history') {
      const id = query.get('id') || '';
      const record = schedules.get(id);
      if (!record) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'schedule_not_found', message: '没有这条定时任务' },
        });
      }
      const limitRaw = Number(query.get('limit'));
      const limit =
        Number.isFinite(limitRaw) && limitRaw >= 1
          ? Math.min(Math.floor(limitRaw), 100)
          : 20;
      const all = Array.isArray(record.history) ? record.history : [];
      const before = query.get('before') || '';
      let start = 0;
      if (before) {
        const index = all.findIndex(item => item.messageId === before);
        start = index >= 0 ? index + 1 : all.length;
      }
      const page = all.slice(start, start + limit);
      const nextBefore = start + limit < all.length
        ? page[page.length - 1]?.messageId
        : undefined;
      return sendSealed(res, auth, {
        ok: true,
        id: record.id,
        records: page,
        earlierRecordsUnavailable: false,
        earlierRecordsPruned: false,
        retention: { days: 30, records: 200 },
        ...(nextBefore ? { nextBefore } : {}),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/schedule/create') {
      const body = auth.body || {};
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!title) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'invalid_title', message: '标题必填' },
        });
      }
      const prompt = typeof body.prompt === 'string' ? body.prompt : '';
      if (!prompt.trim()) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'invalid_prompt', message: '指令不能为空' },
        });
      }
      const timing = normalizeMockScheduleTiming(body.timing);
      if (!timing) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'invalid_timing', message: '时间规则不合法' },
        });
      }
      let target;
      if (body.target !== undefined && body.target !== null) {
        target = body.target;
        if (!target || typeof target !== 'object' || !['session', 'new_once', 'new'].includes(target.kind)) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'invalid_target', message: '投递目标不合法' },
          });
        }
      } else if (typeof body.sessionId === 'string' && body.sessionId) {
        target = { kind: 'session', sessionId: body.sessionId };
      }
      if (target && target.kind === 'session' && !(typeof target.sessionId === 'string' && target.sessionId)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'invalid_target', message: '投递目标不合法' },
        });
      }
      const record = createMockSchedule({
        title,
        prompt,
        timing,
        target,
        sessionId: target?.sessionId || body.sessionId,
      });
      return sendSealed(res, auth, { ok: true, record: publicSchedule(record) });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/schedule/update') {
      const body = auth.body || {};
      const record = schedules.get(body.id);
      if (!record) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'schedule_not_found', message: '没有这条定时任务' },
        });
      }
      if (body.expectedUpdatedAt !== undefined) {
        const mismatch =
          body.expectedUpdatedAt === null
            ? Boolean(record.updatedAt)
            : body.expectedUpdatedAt !== record.updatedAt;
        if (mismatch) {
          return sendJson(res, 409, {
            ok: false,
            error: { code: 'schedule_conflict', message: '这条任务刚被改过，刷新后再试' },
          });
        }
      }
      const patch = body.patch || {};
      if ('title' in patch) {
        const title = typeof patch.title === 'string' ? patch.title.trim() : '';
        if (!title) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'invalid_title', message: '标题必填' },
          });
        }
        record.title = title;
      }
      if ('prompt' in patch) {
        const prompt = typeof patch.prompt === 'string' ? patch.prompt : '';
        if (!prompt.trim()) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'invalid_prompt', message: '指令不能为空' },
          });
        }
        record.prompt = prompt;
      }
      if (patch.timing !== undefined) {
        const timing = normalizeMockScheduleTiming(patch.timing);
        if (!timing) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'invalid_timing', message: '时间规则不合法' },
          });
        }
        applyScheduleTiming(record, timing);
      }
      if (patch.target !== undefined) {
        if (!patch.target || typeof patch.target !== 'object' || !['session', 'new_once', 'new'].includes(patch.target.kind)) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'invalid_target', message: '投递目标不合法' },
          });
        }
        record.target = patch.target;
        if (patch.target.kind === 'session') {
          record.sessionId = patch.target.sessionId;
        } else {
          delete record.sessionId;
        }
      }
      if (typeof patch.active === 'boolean') {
        record.state = patch.active ? 'active' : 'inactive';
        record.status = patch.active ? 'active' : 'paused';
      }
      record.updatedAt = scheduleTimeStamp();
      return sendSealed(res, auth, {
        ok: true,
        record: publicSchedule(record),
        serverNow: Date.now(),
      });
    }

    if (
      req.method === 'POST' &&
      (pathname === '/api/mobile/v1/schedule/pause' ||
        pathname === '/api/mobile/v1/schedule/resume')
    ) {
      const body = auth.body || {};
      const record = schedules.get(body.id);
      if (!record) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'schedule_not_found', message: '没有这条定时任务' },
        });
      }
      if (body.expectedUpdatedAt !== undefined) {
        const mismatch =
          body.expectedUpdatedAt === null
            ? Boolean(record.updatedAt)
            : body.expectedUpdatedAt !== record.updatedAt;
        if (mismatch) {
          return sendJson(res, 409, {
            ok: false,
            error: { code: 'schedule_conflict', message: '这条任务刚被改过，刷新后再试' },
          });
        }
      }
      const resume = pathname.endsWith('/resume');
      record.state = resume ? 'active' : 'inactive';
      record.status = resume ? 'active' : 'paused';
      if (resume) {
        const current = record.scheduledAt ? Date.parse(record.scheduledAt) : NaN;
        if (!Number.isFinite(current) || current <= Date.now()) {
          record.scheduledAt = new Date(Date.now() + 3600 * 1000).toISOString();
        }
      }
      record.updatedAt = scheduleTimeStamp();
      return sendSealed(res, auth, {
        ok: true,
        record: publicSchedule(record),
        serverNow: Date.now(),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/schedule/run') {
      const body = auth.body || {};
      const record = schedules.get(body.id);
      if (!record) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'schedule_not_found', message: '没有这条定时任务' },
        });
      }
      if (record.executionActive === true) {
        return sendSealed(res, auth, {
          ok: true,
          id: record.id,
          ran: false,
          code: 'schedule_execution_pending',
        });
      }
      const deliveredAt = new Date().toISOString();
      scheduleHistoryCounter += 1;
      const targetSessionId =
        record.target?.kind === 'session'
          ? record.target.sessionId
          : record.sessionId || 's-1';
      record.history = record.history || [];
      record.history.unshift({
        messageId: `msg-run-${scheduleHistoryCounter}`,
        scheduledAt: deliveredAt,
        deliveredAt,
        prompt: record.prompt,
        targetSessionId,
      });
      record.lastDelivery = {
        scheduledAt: deliveredAt,
        deliveredAt,
        targetSessionId,
      };
      record.updatedAt = scheduleTimeStamp();
      return sendSealed(res, auth, {
        ok: true,
        id: record.id,
        ran: true,
        record: publicSchedule(record),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/schedule/delete') {
      const body = auth.body || {};
      const record = schedules.get(body.id);
      if (!record) {
        return sendSealed(res, auth, {
          ok: true,
          id: body.id,
          deleted: false,
          code: 'schedule_not_found',
        });
      }
      if (body.expectedUpdatedAt !== undefined) {
        const mismatch =
          body.expectedUpdatedAt === null
            ? Boolean(record.updatedAt)
            : body.expectedUpdatedAt !== record.updatedAt;
        if (mismatch) {
          return sendJson(res, 409, {
            ok: false,
            error: { code: 'schedule_conflict', message: '这条任务刚被改过，刷新后再试' },
          });
        }
      }
      schedules.delete(record.id);
      return sendSealed(res, auth, { ok: true, id: record.id, deleted: true });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/workspaces') {
      return sendSealed(res, auth, {
        ok: true,
        items: [...workspaces.values()],
        hasMore: false,
        revision: `mock-ws-${workspaceCounter}-${workspaces.size}`,
        generatedAt: now(),
        emptyConfirmed: workspaces.size === 0,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/directory/roots') {
      return sendSealed(res, auth, {
        ok: true,
        roots: [{ name: '/', path: '/', hidden: false }],
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/directory/list') {
      const listing = mockDirectoryListing(query.get('path') || undefined);
      if (!listing) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'not-found', message: '目录不存在' },
        });
      }
      return sendSealed(res, auth, { ok: true, listing });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/directory/create') {
      const body = auth.body || {};
      const parent = typeof body.path === 'string' ? body.path.trim() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!parent || !name || name === '.' || name === '..' || /[\\/]/.test(name)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '文件夹名称不合法' },
        });
      }
      const children = mockDirectories.get(parent);
      if (!children) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'not-found', message: '父目录不存在' },
        });
      }
      if (children.includes(name)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'directory-picker/exists', message: '文件夹已存在' },
        });
      }
      const createdPath = parent === '/' ? `/${name}` : `${parent}/${name}`;
      children.push(name);
      mockDirectories.set(createdPath, []);
      return sendSealed(res, auth, { ok: true, path: createdPath });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/create') {
      const body = auth.body || {};
      const path = typeof body.path === 'string' ? body.path.trim() : '';
      if (!path) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '缺少 path' },
        });
      }
      const existing = [...workspaces.values()].find(item => item.path === path);
      if (existing) {
        return sendSealed(res, auth, {
          ok: true,
          workspace: existing,
          created: false,
        });
      }
      workspaceCounter += 1;
      const title = path.split('/').filter(Boolean).pop() || path;
      const workspace = {
        workspaceId: `w-${workspaceCounter}`,
        title: `Mock ${title}`,
        path,
      };
      workspaces.set(workspace.workspaceId, workspace);
      broadcastWorkspacesChanged();
      return sendSealed(res, auth, { ok: true, workspace, created: true });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/rename') {
      const body = auth.body || {};
      const workspace = workspaces.get(body.workspaceId);
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!workspace || !title) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 workspaceId 和 title' },
        });
      }
      workspace.title = title;
      broadcastWorkspacesChanged();
      return sendSealed(res, auth, { ok: true, workspace });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/delete') {
      const body = auth.body || {};
      if (!workspaces.has(body.workspaceId)) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'not-found', message: '工作区不存在' },
        });
      }
      workspaces.delete(body.workspaceId);
      broadcastWorkspacesChanged();
      return sendSealed(res, auth, { ok: true, deleted: true });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/workspace/move-session') {
      const body = auth.body || {};
      if (!body.workspaceId || !body.sessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 workspaceId 和 sessionId' },
        });
      }
      if (!workspaces.has(body.workspaceId)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'workspace-not-found', message: '工作区不存在' },
        });
      }
      const session = sessions.get(body.sessionId);
      if (!session) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      session.workspaceId = body.workspaceId;
      signalListChanged();
      return sendSealed(res, auth, {
        ok: true,
        sessionId: session.sessionId,
        workspaceId: session.workspaceId,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/new') {
      sessionCounter += 1;
      const id = `s-${sessionCounter}`;
      makeSession(id, `Mock 新会话 ${sessionCounter}`);
      signalListChanged();
      return sendSealed(res, auth, {
        ok: true,
        sessionId: id,
        cwd: '/mock/workspace',
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/queue/update') {
      const body = auth.body || {};
      const session = sessions.get(body.sessionId);
      const action = body.action;
      if (!session || !body.itemId || !action || typeof action.kind !== 'string') {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 { sessionId, itemId, action }' },
        });
      }
      const index = session.queue.findIndex(item => item.id === body.itemId);
      if (index < 0) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'queue-item-not-found', message: '排队消息不存在' },
        });
      }
      const item = session.queue[index];
      if (action.kind === 'remove') {
        session.queue.splice(index, 1);
        broadcastQueue(session);
        return sendSealed(res, auth, { ok: true });
      }
      if (action.kind === 'steer') {
        if (!session.running) {
          return sendJson(res, 409, {
            ok: false,
            error: { code: 'not-running', message: '当前没有正在运行的回合' },
          });
        }
        session.queue.splice(index, 1);
        broadcastQueue(session);
        const text = queueText(item);
        const images = queueImages(item);
        const userMessage = pushMessage(session, 'user', text, images);
        signalListChanged();
        broadcast(session.sessionId, {
          type: 'user/message',
          seq: userMessage.seq,
          time: userMessage.time,
          data: {
            message: {
              id: userMessage.id,
              role: 'user',
              content: [
                ...(text ? [{ type: 'text', text }] : []),
                ...images.map(image => ({
                  type: 'image',
                  mediaType: image.mediaType,
                  data: image.data,
                  ...(image.name ? { name: image.name } : {}),
                })),
              ],
            },
          },
        });
        return sendSealed(res, auth, { ok: true });
      }
      if (action.kind === 'edit') {
        const content = Array.isArray(action.content) ? action.content : [];
        const text = content
          .filter(block => block && block.type === 'text' && typeof block.text === 'string')
          .map(block => block.text)
          .join('');
        if (!text.trim()) {
          return sendJson(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: '排队消息不能为空' },
          });
        }
        item.message = {
          ...(item.message || {}),
          content: [{ type: 'text', text }],
        };
        broadcastQueue(session);
        return sendSealed(res, auth, { ok: true });
      }
      return sendJson(res, 400, {
        ok: false,
        error: { code: 'bad-request', message: `未知队列动作：${action.kind}` },
      });
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session/messages') {
      const sessionId = query.get('sessionId') || '';
      const session = sessions.get(sessionId);
      if (!session) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      const limitRaw = Number(query.get('limit'));
      const limit =
        Number.isFinite(limitRaw) && limitRaw > 0
          ? Math.min(Math.floor(limitRaw), 200)
          : 60;
      const beforeRaw = query.get('beforeSeq');
      const beforeSeq =
        beforeRaw !== null && /^\d+$/.test(beforeRaw)
          ? Number(beforeRaw)
          : null;
      const allMessages = session.messages;
      const eligible =
        beforeSeq === null
          ? allMessages
          : allMessages.filter(message => message.seq < beforeSeq);
      const page = eligible.slice(-limit);
      const hasMore =
        page.length > 0 && eligible.some(message => message.seq < page[0].seq);
      const oldestSeq = page.length > 0 ? page[0].seq : undefined;
      return sendSealed(res, auth, {
        ok: true,
        items: page,
        hasMore,
        lastSeq: page.length
          ? page[page.length - 1].seq
          : allMessages.length
            ? allMessages[allMessages.length - 1].seq
            : 0,
        ...(oldestSeq !== undefined ? { oldestSeq } : {}),
      });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/file') {
      const fileBody = auth.body || {};
      const fileSessionId =
        typeof fileBody.sessionId === 'string' ? fileBody.sessionId.trim() : '';
      if (!fileSessionId || !sessions.has(fileSessionId)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      const entry = mockSessionFileEntry(fileBody.path);
      if (entry.status !== 200 || entry.content === undefined) {
        return sendJson(res, entry.status || 404, {
          ok: false,
          error: { code: entry.code || 'missing', message: entry.message || '读取失败' },
        });
      }
      const content = Buffer.isBuffer(entry.content)
        ? entry.content
        : Buffer.from(entry.content, 'utf8');
      sendMockFileBytes(res, content, entry.contentType || 'text/markdown; charset=utf-8');
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session-log') {
      const logSessionId = (query.get('sessionId') || '').trim();
      if (!logSessionId) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '缺少 sessionId' },
        });
      }
      const rawDesc = query.get('includeDescendants');
      if (rawDesc !== null && rawDesc !== 'true' && rawDesc !== 'false') {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: 'includeDescendants 只接受 true 或 false' },
        });
      }
      const logSession = sessions.get(logSessionId);
      if (!logSession) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'export-failed', message: 'session not found' },
        });
      }
      const includeDesc = rawDesc !== 'false';
      const logLines = [];
      for (const [index, message] of (logSession.messages || []).entries()) {
        logLines.push(
          JSON.stringify({
            seq: index + 1,
            id: message.id || null,
            role: message.role || message.kind || 'unknown',
            text:
              typeof message.text === 'string'
                ? message.text.slice(0, 200)
                : typeof message.content === 'string'
                  ? message.content.slice(0, 200)
                  : '',
          }),
        );
      }
      while (logLines.length < 1200) {
        logLines.push(
          JSON.stringify({
            seq: logLines.length + 1,
            role: 'debug',
            text: 'mock session log padding line for multi-chunk export verification',
          }),
        );
      }
      const zipEntries = [
        {
          name: `${logSessionId}.log`,
          data: Buffer.from(`${logLines.join('\n')}\n`, 'utf8'),
        },
        {
          name: `${logSessionId}/meta.json`,
          data: Buffer.from(
            JSON.stringify(
              {
                sessionId: logSessionId,
                title: logSession.title || 'Mock 会话',
                includeDescendants: includeDesc,
                exportedAt: new Date().toISOString(),
              },
              null,
              2,
            ) + '\n',
            'utf8',
          ),
        },
      ];
      if (includeDesc) {
        zipEntries.push({
          name: `${logSessionId}/children/child-s-1.log`,
          data: Buffer.from(
            JSON.stringify({ sessionId: 'child-s-1', parent: logSessionId, role: 'subagent' }) + '\n',
            'utf8',
          ),
        });
      }
      const logZip = buildMockZip(zipEntries);
      sendMockFileBytes(res, logZip, 'application/zip');
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/archive') {
      const archiveBody = auth.body || {};
      const archiveSession =
        typeof archiveBody.sessionId === 'string'
          ? archiveBody.sessionId.trim()
          : '';
      const rawPaths = Array.isArray(archiveBody.paths) ? archiveBody.paths : null;
      if (!archiveSession || !rawPaths) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '需要 { sessionId, paths }（paths 是字符串数组）' },
        });
      }
      if (!sessions.has(archiveSession)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      const seenPaths = new Set();
      let badPath = '';
      for (const item of rawPaths) {
        if (typeof item !== 'string' || item === '') {
          badPath = item === '' ? '路径不能为空' : 'paths 里的每一项都必须是非空字符串';
          break;
        }
        seenPaths.add(item);
      }
      if (badPath) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: badPath },
        });
      }
      if (seenPaths.size === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: 'paths 是空的，没有要打包的路径' },
        });
      }
      if (seenPaths.size > 200) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: '一次最多 200 条路径' },
        });
      }
      const folders =
        archiveBody.folders &&
        typeof archiveBody.folders === 'object' &&
        !Array.isArray(archiveBody.folders)
          ? archiveBody.folders
          : {};
      const taken = new Set();
      const zipEntries = [];
      for (const filePath of seenPaths) {
        const entry = mockSessionFileEntry(filePath);
        if (entry.status !== 200 || entry.content === undefined) {
          continue;
        }
        const rawFolder =
          typeof folders[filePath] === 'string' ? folders[filePath] : '';
        const folder = rawFolder
          .split(/[/\\]+/u)
          .map(segment => segment.replace(/[\u0000-\u001f]/gu, '').trim())
          .filter(segment => segment !== '' && segment !== '.' && segment !== '..')
          .join('-')
          .slice(0, 120);
        zipEntries.push({
          name: archiveEntryName(filePath, taken, folder),
          data: Buffer.from(entry.content, 'utf8'),
        });
      }
      if (zipEntries.length === 0) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'empty-archive', message: '没有可打包的文件：这些路径现在都不在这台电脑上了' },
        });
      }
      const zip = buildMockZip(zipEntries);
      sendMockFileBytes(res, zip, 'application/zip');
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/artifacts') {
      const body = auth.body || {};
      const sessionId =
        typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      const rawPaths = Array.isArray(body.paths) ? body.paths : null;
      if (!sessionId || !rawPaths) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: '需要 { sessionId, paths }（paths 是字符串数组）',
          },
        });
      }
      const seen = new Set();
      let invalid = false;
      for (const item of rawPaths) {
        if (typeof item !== 'string' || item === '') {
          invalid = true;
          break;
        }
        seen.add(item);
      }
      if (invalid) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: 'paths 里的每一项都必须是非空字符串',
          },
        });
      }
      if (seen.size > 200) {
        return sendJson(res, 400, {
          ok: false,
          error: {
            code: 'bad-request',
            message: `一次最多 200 条路径，这次给了 ${seen.size} 条`,
          },
        });
      }
      if (!sessions.has(sessionId)) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      const items = [...seen].map(filePath => {
        if (filePath.includes('secret')) {
          return { path: filePath, status: 'denied' };
        }
        if (filePath.includes('missing')) {
          return { path: filePath, status: 'missing' };
        }
        const entry = mockSessionFileEntry(filePath);
        const size =
          entry.status === 200 && entry.content !== undefined
            ? Buffer.isBuffer(entry.content)
              ? entry.content.length
              : Buffer.byteLength(entry.content, 'utf8')
            : 512;
        return {
          path: filePath,
          status: 'ok',
          size,
          mtime: 1766000000000,
        };
      });
      return sendSealed(res, auth, { ok: true, items });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/session/send') {
      const session = sessions.get(auth.body && auth.body.sessionId);
      if (!session) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      const contentBlocks = Array.isArray(auth.body.content)
        ? auth.body.content
        : [];
      const text = contentBlocks
        .filter(block => block.type === 'text')
        .map(block => block.text)
        .join('');
      const images = contentBlocks
        .filter(block => block && block.type === 'image' && typeof block.data === 'string')
        .map(block => ({
          mediaType: block.mediaType,
          data: block.data,
          ...(block.name ? { name: block.name } : {}),
        }));
      const clientMessageId =
        typeof auth.body.clientMessageId === 'string'
          ? auth.body.clientMessageId
          : '';
      if (text.includes('failonce')) {
        const key = `${session.sessionId}:${clientMessageId}`;
        if (!mockFailedOnce.has(key)) {
          mockFailedOnce.add(key);
          return sendJson(res, 503, {
            ok: false,
            error: { code: 'mock-unavailable', message: 'Mock 临时故障' },
          });
        }
      }
      if (text.includes('badrequest')) {
        return sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: 'Mock 拒绝这条消息' },
        });
      }
      if (auth.body.mode === 'queue' && session.running) {
        queueCounter += 1;
        const itemId = `q-${queueCounter}`;
        session.queue.push({
          id: itemId,
          placement: 'queued',
          message: {
            id: itemId,
            content: contentBlocks,
          },
        });
        broadcastQueue(session);
        return sendSealed(res, auth, { ok: true, accepted: true });
      }
      const userMessage = pushMessage(session, 'user', text, images);
      if (clientMessageId) {
        userMessage.clientMessageId = clientMessageId;
      }
      signalListChanged();
      broadcast(session.sessionId, {
        type: 'user/message',
        seq: userMessage.seq,
        time: userMessage.time,
        data: {
          message: {
            id: userMessage.id,
            role: 'user',
            content: contentBlocks,
          },
        },
      });
      sendSealed(res, auth, { ok: true, accepted: true });

      if (text.trim() === '/approval') {
        const rpcId = `rpc-approval-${++pendingRpc}`;
        pending.set(rpcId, { kind: 'approval', sessionId: session.sessionId });
        broadcast(session.sessionId, {
          type: 'approval/requested',
          sessionId: session.sessionId,
          rpcId,
          approvalId: `ap-${rpcId}`,
          toolName: 'Bash',
          reason: 'Mock：需要执行一条命令',
          fact: 'echo hello',
          command: 'echo hello',
        });
      } else if (text.trim() === '/question') {
        const rpcId = `rpc-question-${++pendingRpc}`;
        pending.set(rpcId, { kind: 'question', sessionId: session.sessionId });
        broadcast(session.sessionId, {
          type: 'question/requested',
          sessionId: session.sessionId,
          rpcId,
          questions: [
            {
              id: 'q1',
              header: 'Mock 提问',
              question: '选择哪个选项？',
              options: [{ label: '选项 A' }, { label: '选项 B' }],
            },
          ],
        });
      } else {
        streamReply(session, text);
      }
      return undefined;
    }

    if (req.method === 'GET' && pathname === '/api/mobile/v1/session/stream') {
      const sessionId = query.get('sessionId') || '';
      const session = sessions.get(sessionId);
      if (!session) {
        return sendJson(res, 404, {
          ok: false,
          error: { code: 'session-not-found', message: '会话不存在' },
        });
      }
      openStream(req, res, auth, session);
      return undefined;
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/approval/respond') {
      const body = auth.body || {};
      const entry = pending.get(body.rpcId);
      if (!entry || entry.kind !== 'approval') {
        return sendJson(res, 409, {
          ok: false,
          error: { code: 'not-pending', message: '审批已完成或不存在' },
        });
      }
      pending.delete(body.rpcId);
      const session = sessions.get(entry.sessionId);
      broadcast(entry.sessionId, {
        type: 'approval/resolved',
        sessionId: entry.sessionId,
        approvalId: body.approvalId,
        outcome: body.outcome,
      });
      const text = `审批已处理：${body.outcome}`;
      if (session) {
        appendAssistantMessage(session, text);
      }
      return sendSealed(res, auth, { ok: true, accepted: true });
    }

    if (req.method === 'POST' && pathname === '/api/mobile/v1/question/respond') {
      const body = auth.body || {};
      const entry = pending.get(body.rpcId);
      if (!entry || entry.kind !== 'question') {
        return sendJson(res, 409, {
          ok: false,
          error: { code: 'not-pending', message: '提问已完成或不存在' },
        });
      }
      pending.delete(body.rpcId);
      const session = sessions.get(entry.sessionId);
      broadcast(entry.sessionId, {
        type: 'question/resolved',
        sessionId: entry.sessionId,
        questionRpcId: body.rpcId,
      });
      const answers = (body.answer && body.answer.answers) || [];
      const text = `回答已提交：${JSON.stringify(answers)}`;
      if (session) {
        appendAssistantMessage(session, text);
      }
      return sendSealed(res, auth, { ok: true, accepted: true });
    }

    return sendJson(res, 404, {
      ok: false,
      error: { code: 'not-found', message: `mock 未实现：${req.method} ${pathname}` },
    });
  } catch (error) {
    if (error && error.status) {
      const payload = {
        ok: false,
        error: {
          code: error.code || 'error',
          message: error.message,
          ...(typeof error.serverTime === 'number'
            ? { serverTime: error.serverTime }
            : {}),
        },
      };
      return sendJson(res, error.status, payload);
    }
    process.stderr.write(`[mock] error on ${req.method} ${pathname}: ${error && error.stack ? error.stack : error}\n`);
    return sendJson(res, 500, {
      ok: false,
      error: { code: 'internal', message: String(error && error.message ? error.message : error) },
    });
  }
});

server.listen(PORT, HOST, () => {
  process.stdout.write(`[mock] listening on ${HOST}:${PORT} (instance ${INSTANCE_ID})\n`);
  process.stdout.write(
    `[mock] plain mode (Tailscale): 明文 JSON / 明文文件 / 明文 v3 分片\n`,
  );
  process.stdout.write(`  baseUrl: http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}\n`);
});
