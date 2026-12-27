const readline = require('node:readline');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line)
  if (!Object.hasOwn(request, 'id')) return
  const result = request.method === 'initialize'
    ? { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'probe', version: '1' } }
    : request.method === 'tools/list'
      ? { tools: ['Lookup', 'Hidden'].map(name => ({ name, inputSchema: { type: 'object' } })) }
      : {}
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n')
})
