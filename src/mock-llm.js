// Scripted stand-in for a real model. It exists so the repo can be cloned and
// tested with no API key and no cost. It is not an LLM: every reply is canned.
// Never use LLM_PROVIDER=mock for a real call or a demo recording.

const OUTBOUND_MARK = '[agent:outbound]';
const INBOUND_MARK = '[agent:inbound]';
const EXTRACT_MARK = '[agent:extract]';
const BUSINESS_MARK = '[agent:business-sim]';

export function createMockLLM(cfg = {}) {
  const usage = { prompt_tokens: 0, completion_tokens: 0 };

  async function stream({ messages, onToken }) {
    const reply = scriptedReply(messages);
    const text = reply.text ?? '';
    for (const chunk of text.match(/\S+\s*/g) ?? []) {
      onToken?.(chunk);
      await tick();
    }
    usage.prompt_tokens += estimateTokens(messages);
    usage.completion_tokens += estimateTokens([{ content: text }]);
    return { text, toolCalls: reply.toolCalls ?? [], usage: { ...usage } };
  }

  async function complete({ messages }) {
    const reply = scriptedReply(messages);
    usage.prompt_tokens += estimateTokens(messages);
    usage.completion_tokens += estimateTokens([{ content: reply.text ?? '' }]);
    return { text: reply.text ?? '', toolCalls: reply.toolCalls ?? [], usage: { ...usage } };
  }

  return { provider: 'mock', model: 'mock-scripted', complete, stream, usage };
}

function scriptedReply(messages) {
  const system = messages.find((m) => m.role === 'system')?.content ?? '';
  const turns = messages.filter((m) => m.role === 'assistant').length;

  if (system.includes(EXTRACT_MARK)) {
    return {
      text: JSON.stringify({
        outcome: 'confirmed',
        success: true,
        confirmation: {
          reference: 'R 4 4 7 1',
          date: '2027-01-02',
          time: '20:00',
          party_size: 2,
          name: 'Zouhir',
        },
        alternatives: [],
        summary: 'Booked a table for two at eight pm; the restaurant gave reference R4471.',
        confidence: 0.9,
        notes: 'Scripted mock extraction.',
      }),
    };
  }

  if (system.includes(BUSINESS_MARK)) {
    const replies = [
      'Chez Amine, good evening.',
      'Two people, Friday at eight? That works. And the name?',
      'Table for two, Friday eight pm, under Zouhir. Your reference is R four four seven one. See you Friday.',
    ];
    return { text: replies[Math.min(turns, replies.length - 1)] };
  }

  if (system.includes(OUTBOUND_MARK)) {
    // The greeting is already one assistant turn, so the first caller turn is turns === 1.
    const step = turns - 1;
    if (step <= 0) {
      return { text: 'Hi. I would like to book a table for two on Friday at eight pm, under the name Zouhir.' };
    }
    if (step === 1) {
      return { text: 'Zouhir. Z O U H I R. Could you confirm the time, and is there a reference?' };
    }
    return {
      // No goodbye: the session reads the arrangement back and closes the call.
      text: 'Perfect, thank you very much.',
      toolCalls: [
        {
          id: 'mock_finish',
          name: 'finish_call',
          arguments: JSON.stringify({
            outcome: 'confirmed',
            reference: 'R 4 4 7 1',
            date: '2027-01-02',
            time: '20:00',
            party_size: 2,
            name: 'Zouhir',
            notes: 'Scripted mock conversation.',
          }),
        },
      ],
    };
  }

  if (system.includes(INBOUND_MARK)) {
    if (turns === 0) {
      return { text: 'Hi, this is the Call Relay demo line. Tell me a business to call and what you need, and I will bring back the answer.' };
    }
    if (turns === 1) {
      return { text: 'Got it. What is the phone number, how many people, and what day and time?' };
    }
    return {
      text: 'Thanks. I have logged that request; it will show up on the results page.',
      toolCalls: [
        {
          id: 'mock_request',
          name: 'request_call',
          arguments: JSON.stringify({ to: '+15551230000', party_size: 2, time: '20:00', name: 'Zouhir' }),
        },
      ],
    };
  }

  return { text: 'Okay.' };
}

function estimateTokens(messages) {
  return Math.ceil(
    messages.reduce((sum, m) => sum + String(m.content ?? '').length, 0) / 4,
  );
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
