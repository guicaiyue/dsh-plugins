import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'

export function reply(res, block) {
  const stop = block.type === 'tool_use' ? 'tool_use' : 'end_turn'
  const events = [
    { type: 'message_start', message: { id: 'msg-fixture', usage: { input_tokens: 11, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: block },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 3 } },
    { type: 'message_stop' },
  ]
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
}

export async function startModel(handler) {
  const errors = []
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST')
      assert.match(req.url, /\/messages$/)
      let data = ''
      for await (const part of req) {
        data += part
        assert.ok(data.length <= 8 * 1024 * 1024)
      }
      await handler(JSON.parse(data), res)
    } catch (error) {
      // Discard assertion diffs and incoming data.
      errors.push(error.message.split('\n')[0])
      if (!res.headersSent) res.writeHead(400)
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    baseURL: `http://127.0.0.1:${server.address().port}`,
    errors,
    async stop() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) },
  }
}
