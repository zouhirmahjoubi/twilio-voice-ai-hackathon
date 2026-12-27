import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';

import { createApp } from '../src/app.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createStore } from '../src/store.js';
import { config as baseConfig } from '../src/config.js';

const quiet = { log() {}, warn() {}, error() {} };
const root = path.resolve(import.meta.dirname, '..');

async function bootApi() {
  const store = createStore({ dataDir: null });
  const config = {
    ...baseConfig,
    dataDir: null,
    publicBaseUrl: 'http://localhost:9999',
    wsUrl: 'ws://localhost:9999/ws',
    apiKey: '',
    twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
  };
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { port, store, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** Speak JSON-RPC to the MCP server over stdio and collect its answers. */
function mcpSession(env) {
  const child = spawn(process.execPath, [path.join(root, 'mcp', 'server.mjs')], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const answers = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      answers.set(message.id, message);
    }
  });
  let nextId = 1;
  return {
    send(method, params) {
      const id = nextId++;
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      return id;
    },
    async wait(id, timeoutMs = 4000) {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        if (answers.has(id)) return answers.get(id);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`no answer for ${id}`);
    },
    close() {
      child.kill();
    },
  };
}

test('the MCP server introduces itself and lists its tools', async () => {
  const mcp = mcpSession({ CALL_RELAY_URL: 'http://127.0.0.1:1' });
  try {
    const init = await mcp.wait(mcp.send('initialize', { protocolVersion: '2024-11-05' }));
    assert.equal(init.result.serverInfo.name, 'call-relay');
    assert.deepEqual(init.result.capabilities, { tools: {} });

    const list = await mcp.wait(mcp.send('tools/list'));
    assert.deepEqual(list.result.tools.map((tool) => tool.name), ['place_call', 'get_call', 'get_result']);
    const place = list.result.tools[0];
    assert.deepEqual(place.inputSchema.required, ['to', 'objective', 'details']);
    assert.match(place.description, /funded Twilio account/);
  } finally {
    mcp.close();
  }
});

test('place_call reaches the API, and get_call reads it back', async () => {
  const api = await bootApi();
  const mcp = mcpSession({ CALL_RELAY_URL: `http://127.0.0.1:${api.port}` });
  try {
    await mcp.wait(mcp.send('initialize', {}));
    const placed = await mcp.wait(
      mcp.send('tools/call', {
        name: 'place_call',
        arguments: {
          to: '+14155550123',
          objective: 'book_table',
          business: { name: 'Chez Amine' },
          details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
          dry_run: true,
        },
      }),
    );
    const payload = JSON.parse(placed.result.content[0].text);
    assert.ok(payload.call_id, 'a call id comes back');
    assert.equal(payload.dry_run, true);
    assert.match(payload.detail, /No call placed/);

    const read = await mcp.wait(mcp.send('tools/call', { name: 'get_call', arguments: { call_id: payload.call_id } }));
    const call = JSON.parse(read.result.content[0].text);
    assert.equal(call.request.to, '+14155550123');

    const missing = await mcp.wait(mcp.send('tools/call', { name: 'get_call', arguments: { call_id: 'call_nope' } }));
    assert.equal(missing.result.isError, true);
    assert.match(JSON.parse(missing.result.content[0].text).error, /not_found|Not found/i);
  } finally {
    mcp.close();
    await api.close();
  }
});

test('an unknown method is answered with an error, not silence', async () => {
  const mcp = mcpSession({ CALL_RELAY_URL: 'http://127.0.0.1:1' });
  try {
    const answer = await mcp.wait(mcp.send('nonsense/method'));
    assert.equal(answer.error.code, -32601);
  } finally {
    mcp.close();
  }
});
