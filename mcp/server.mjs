#!/usr/bin/env node
/**
 * An MCP server for Call Relay.
 *
 * Model Context Protocol clients (Claude Desktop, Cursor, anything that speaks
 * MCP) get three tools with no glue code: place a call, read a call, read a
 * finished result. It is a thin client of the HTTP API, deliberately: the API
 * stays the one place where a call is actually placed, checked and billed.
 *
 *   CALL_RELAY_URL=http://localhost:8080 CALL_RELAY_API_KEY=... \
 *     node mcp/server.mjs
 *
 * Transport is stdio with one JSON-RPC object per line, which is what MCP
 * clients expect from a stdio server.
 */
import readline from 'node:readline';

const BASE = (process.env.CALL_RELAY_URL ?? 'http://localhost:8080').replace(/\/+$/, '');
const API_KEY = process.env.CALL_RELAY_API_KEY ?? '';
const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'place_call',
    description:
      'Phone a business and get a structured result back. Sends a request with an objective (book_table or ask_question), the number, the details and optional constraints; returns a call id to poll. The phone leg needs a funded Twilio account on the server.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'E.164 phone number, for example +14155550123.' },
        objective: { type: 'string', enum: ['book_table', 'ask_question'] },
        business: { type: 'object', properties: { name: { type: 'string' }, timezone: { type: 'string' } } },
        details: {
          type: 'object',
          properties: {
            party_size: { type: 'integer' },
            date: { type: 'string', description: 'YYYY-MM-DD' },
            time: { type: 'string', description: 'HH:MM, 24 hour' },
            name: { type: 'string' },
            question: { type: 'string' },
            notes: { type: 'string' },
          },
        },
        constraints: { type: 'object', description: 'latest_time, earliest_time, accept_alternative_time, max_price {amount, currency}.' },
        must_ask: { type: 'array', items: { type: 'string' }, description: 'Up to eight questions the call must answer.' },
        language: { type: 'string', enum: ['en', 'fr', 'ar', 'auto'] },
        tone: { type: 'string', enum: ['terse', 'warm', 'formal'] },
        dry_run: { type: 'boolean', description: 'Validate and plan without placing a call.' },
      },
      required: ['to', 'objective', 'details'],
    },
  },
  {
    name: 'get_call',
    description: 'Status, transcript and result for one call id.',
    inputSchema: { type: 'object', properties: { call_id: { type: 'string' } }, required: ['call_id'] },
  },
  {
    name: 'get_result',
    description: 'Just the structured result of a finished call.',
    inputSchema: { type: 'object', properties: { call_id: { type: 'string' } }, required: ['call_id'] },
  },
];

async function callApi(path, { method = 'GET', body = null } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (API_KEY) headers.authorization = `Bearer ${API_KEY}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok) {
    const error = new Error(parsed.detail ?? parsed.error ?? `HTTP ${res.status}`);
    error.payload = parsed;
    throw error;
  }
  return parsed;
}

async function runTool(name, args = {}) {
  if (name === 'place_call') {
    const { dry_run: dryRun, ...body } = args;
    return callApi(`/api/calls${dryRun ? '?dry_run=1' : ''}`, { method: 'POST', body });
  }
  if (name === 'get_call') return callApi(`/api/calls/${encodeURIComponent(args.call_id)}`);
  if (name === 'get_result') return callApi(`/api/calls/${encodeURIComponent(args.call_id)}/result`);
  throw new Error(`unknown tool: ${name}`);
}

function reply(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function replyError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

export async function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return reply(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: 'call-relay', version: '1.0.0' },
    });
  }
  if (method === 'notifications/initialized' || method === 'initialized') return undefined;
  if (method === 'tools/list') return reply(id, { tools: TOOLS });
  if (method === 'tools/call') {
    const name = params?.name;
    try {
      const result = await runTool(name, params?.arguments ?? {});
      return reply(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
    } catch (err) {
      return reply(id, {
        content: [{ type: 'text', text: JSON.stringify({ error: err.message, detail: err.payload ?? null }, null, 2) }],
        isError: true,
      });
    }
  }
  return replyError(id, -32601, `method not found: ${method}`);
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      replyError(null, -32700, 'parse error');
      return;
    }
    try {
      await handle(message);
    } catch (err) {
      replyError(message.id ?? null, -32603, err.message);
    }
  });
}
