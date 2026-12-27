// Published list prices, used only to estimate what a call costs.
// Sources (checked 2026-12-27):
//   https://www.twilio.com/en-us/products/conversational-ai/pricing  -> Conversation Relay $0.07/min
//   https://www.twilio.com/en-us/voice/pricing/us                    -> outbound local $0.0140/min, inbound local $0.0085/min
// Prices change. Edit these if Twilio changes them.
export const PRICING = {
  conversationRelayPerMinute: 0.07,
  outboundVoicePerMinute: 0.014,
  inboundVoicePerMinute: 0.0085,
  // Per-million token prices for the configured model; they only affect the estimate.
  llmInputPerMillion: 0.15,
  llmOutputPerMillion: 0.6,
  checkedAt: '2026-12-27',
};

export function estimateCallCost({ seconds = 0, direction = 'outbound', usage = null }) {
  const minutes = Math.max(0, seconds) / 60;
  const voiceRate = direction === 'inbound' ? PRICING.inboundVoicePerMinute : PRICING.outboundVoicePerMinute;
  const relay = round(minutes * PRICING.conversationRelayPerMinute);
  const voice = round(minutes * voiceRate);
  const llm = usage
    ? round(
        (usage.prompt_tokens / 1e6) * PRICING.llmInputPerMillion +
          (usage.completion_tokens / 1e6) * PRICING.llmOutputPerMillion,
      )
    : null;
  return {
    minutes: round(minutes),
    conversation_relay_usd: relay,
    voice_usd: voice,
    llm_usd: llm,
    total_usd: round(relay + voice + (llm ?? 0)),
    note: 'Estimate from published list prices. Your invoice may differ.',
  };
}

const round = (n) => Math.round(n * 10000) / 10000;
