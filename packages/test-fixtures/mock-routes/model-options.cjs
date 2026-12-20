/* eslint-env node, es2021 */
'use strict';

/**
 * Mock 模型附加选项：POST /api/mobile/v1/session/model-option，以及
 * GET /api/mobile/v1/session/models 响应里的 `options` 行。
 *
 * 对齐真实宿主 `lib/mobile/session-model-options.js`：
 *  - 行形状 {id,title,value,choices:[{id,name,description?}]}；
 *  - 选项是 provider 级设置，状态只存 mock 内存，重启后回到默认值；
 *  - 缺 sessionId/provider/optionId/value → 400 bad-request
 *    「需要 { sessionId, provider, optionId, value }」；
 *  - provider（当前 mock 支持 mock/other）或 optionId 未知 → 400「未知的模型选项」；
 *  - value 不在 choices → 400「未知的选项值」；成功回 sealed {ok:true}。
 *
 * mock-host 的 GET /session/models 通过 `readModelOptionRows(provider)` 取行，
 * 所以这里的状态与真实宿主一样跟随当前模型所在 provider。
 */

const OPTION_PROVIDERS = ['mock', 'other'];

const OPTION_ROWS = [
  {
    id: 'speed',
    title: '速度',
    defaultValue: 'standard',
    choices: [
      { id: 'standard', name: '标准', description: '标准速度' },
      { id: 'fast', name: '高速', description: '优先处理' },
    ],
  },
  {
    id: 'verbosity',
    title: '输出详略',
    defaultValue: 'default',
    choices: [
      { id: 'default', name: '模型默认', description: '使用默认输出详略' },
      { id: 'low', name: '简洁', description: '更短、更直接' },
      { id: 'high', name: '详细', description: '更充分的说明与结构' },
    ],
  },
];

// provider -> { optionId: value }
const optionState = new Map();

function stateFor(provider) {
  let state = optionState.get(provider);
  if (!state) {
    state = {};
    optionState.set(provider, state);
  }
  return state;
}

/** 当前 provider 的附加选项行；不支持的 provider 返回 []。 */
function readModelOptionRows(provider) {
  if (typeof provider !== 'string' || !OPTION_PROVIDERS.includes(provider)) {
    return [];
  }
  const state = stateFor(provider);
  return OPTION_ROWS.map(row => ({
    id: row.id,
    title: row.title,
    value:
      typeof state[row.id] === 'string' ? state[row.id] : row.defaultValue,
    choices: row.choices.map(choice => ({ ...choice })),
  }));
}

function optionRow(optionId) {
  return OPTION_ROWS.find(row => row.id === optionId) || null;
}

function sendError(ctx, message) {
  ctx.sendJson(ctx.res, 400, {
    ok: false,
    error: { code: 'bad-request', message },
  });
  return true;
}

async function handle(ctx) {
  if (
    ctx.req.method !== 'POST' ||
    ctx.pathname !== '/api/mobile/v1/session/model-option'
  ) {
    return false;
  }
  const body = ctx.auth && ctx.auth.body ? ctx.auth.body : {};
  if (
    !body ||
    typeof body.sessionId !== 'string' ||
    typeof body.provider !== 'string' ||
    !body.provider ||
    typeof body.optionId !== 'string' ||
    !body.optionId ||
    typeof body.value !== 'string' ||
    !body.value
  ) {
    return sendError(ctx, '需要 { sessionId, provider, optionId, value }');
  }
  if (!OPTION_PROVIDERS.includes(body.provider)) {
    return sendError(ctx, '未知的模型选项');
  }
  const row = optionRow(body.optionId);
  if (!row) {
    return sendError(ctx, '未知的模型选项');
  }
  if (!row.choices.some(choice => choice.id === body.value)) {
    return sendError(ctx, '未知的选项值');
  }
  stateFor(body.provider)[row.id] = body.value;
  ctx.sendSealed(ctx.res, ctx.auth, { ok: true });
  return true;
}

module.exports = {
  OPTION_PROVIDERS,
  OPTION_ROWS,
  readModelOptionRows,
  optionRow,
  handle,
};
