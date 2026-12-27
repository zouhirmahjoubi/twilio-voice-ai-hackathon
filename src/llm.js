import { config as defaultConfig } from './config.js';
import { createMockLLM } from './mock-llm.js';

/**
 * One interface, two implementations: a real OpenAI-compatible /chat/completions
 * endpoint, and a scripted mock for offline tests.
 *
 * Every call returns { text, toolCalls, usage } and can stream tokens through onToken.
 */
export function createLLM(cfg = defaultConfig.llm) {
  if (cfg.provider === 'mock') return createMockLLM(cfg);
  return createChatCompletions(cfg);
}

function createChatCompletions(cfg) {
  const usage = { prompt_tokens: 0, completion_tokens: 0 };

  async function request(body, { signal }) {
    if (!cfg.apiKey) {
      throw new Error(
        'No model API key. Set LLM_API_KEY (or OPENAI_API_KEY) in .env, or set LLM_PROVIDER=mock for an offline smoke test.',
      );
    }
    const timeout = AbortSignal.timeout(cfg.timeoutMs);
    const composite = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: composite,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Model request failed (${res.status}): ${detail.slice(0, 400)}`);
    }
    return res;
  }

  async function complete({ messages, tools, toolChoice, jsonMode = false, temperature, maxTokens, signal }) {
    const body = {
      model: cfg.model,
      messages,
      temperature: temperature ?? cfg.temperature,
      max_tokens: maxTokens ?? cfg.maxTokens,
      stream: false,
    };
    if (tools?.length) {
      body.tools = tools;
      if (toolChoice) body.tool_choice = toolChoice;
    }
    if (jsonMode) body.response_format = { type: 'json_object' };

    const res = await request(body, { signal });
    const data = await res.json();
    const message = data.choices?.[0]?.message ?? {};
    addUsage(usage, data.usage);
    return {
      text: message.content ?? '',
      toolCalls: normalizeToolCalls(message.tool_calls),
      usage: { ...usage },
    };
  }

  async function stream({ messages, tools, toolChoice, temperature, maxTokens, signal, onToken }) {
    const body = {
      model: cfg.model,
      messages,
      temperature: temperature ?? cfg.temperature,
      max_tokens: maxTokens ?? cfg.maxTokens,
      stream: true,
    };
    if (cfg.baseUrl.includes('api.openai.com')) body.stream_options = { include_usage: true };
    if (tools?.length) {
      body.tools = tools;
      if (toolChoice) body.tool_choice = toolChoice;
    }

    const res = await request(body, { signal });
    let text = '';
    const partial = new Map();

    for await (const event of sseEvents(res.body)) {
      const choice = event.choices?.[0];
      if (event.usage) addUsage(usage, event.usage);
      if (!choice) continue;
      const delta = choice.delta ?? {};
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        text += delta.content;
        onToken?.(delta.content);
      }
      for (const call of delta.tool_calls ?? []) {
        const slot = partial.get(call.index ?? 0) ?? { id: '', name: '', arguments: '' };
        if (call.id) slot.id = call.id;
        if (call.function?.name) slot.name += call.function.name;
        if (call.function?.arguments) slot.arguments += call.function.arguments;
        partial.set(call.index ?? 0, slot);
      }
    }

    return {
      text,
      toolCalls: normalizeToolCalls([...partial.values()]),
      usage: { ...usage },
    };
  }

  return { provider: cfg.provider, model: cfg.model, complete, stream, usage };
}

function addUsage(total, usage) {
  if (!usage) return;
  total.prompt_tokens += usage.prompt_tokens ?? 0;
  total.completion_tokens += usage.completion_tokens ?? 0;
}

function normalizeToolCalls(raw = []) {
  return (raw ?? []).map((call) => ({
    id: call.id ?? `call_${Math.random().toString(36).slice(2, 10)}`,
    name: call.function?.name ?? call.name ?? '',
    arguments: call.function?.arguments ?? call.arguments ?? '{}',
  }));
}

async function* sseEvents(body) {
  if (!body) return;
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let split;
    while ((split = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      for (const line of raw.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          yield JSON.parse(payload);
        } catch {
          // A provider sent something we cannot parse; skip it rather than kill the call.
        }
      }
    }
  }
}
