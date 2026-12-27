import { config as defaultConfig } from './config.js';
import { createMockLLM } from './mock-llm.js';
import { createChatCompletionsClient } from './llm-client.js';

/**
 * One interface, two implementations: a real OpenAI-compatible /chat/completions
 * endpoint, and a scripted mock for offline tests.
 *
 * Every call returns { text, toolCalls, usage } and can stream tokens through onToken.
 */
export function createLLM(cfg = defaultConfig.llm) {
  if (cfg.provider === 'mock') return createMockLLM(cfg);
  return createChatCompletionsClient(cfg);
}
