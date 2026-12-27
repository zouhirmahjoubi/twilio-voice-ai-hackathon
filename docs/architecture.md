# Architecture and the decisions behind it

## The shape

```
POST /api/calls
   |
   v
 store: job {id, request, status, transcript, result}
   |
   | Twilio REST: Calls.json {To, From, Url=/voice/outbound?call_id=…, StatusCallback}
   v
business answers
   |
   | Twilio GETs /voice/outbound?call_id=…
   |   - AnsweredBy starts with "machine" -> short line, hang up, outcome voicemail
   |   - otherwise -> TwiML: <Connect action=/voice/relay-action><ConversationRelay url=wss://…/ws>
   v
WebSocket /ws
   |
   setup      -> find the job by customParameters.call_id, build the agent, say the greeting
   prompt     -> a caller turn: model streams tokens back as `text` messages
   interrupt  -> abort the model stream, keep what was said
   dtmf       -> noted in the transcript
   error      -> noted, call continues
   close      -> finish(): extract the result, store it, answer any waiting request
   |
   v
GET /api/calls/:id  or  the callback_url  or  /r/:id
```


## One turn, in sequence

Timings are the ones the code measures (`result.latency`), not a target.

```mermaid
sequenceDiagram
    autonumber
    participant P as Person on the phone
    participant T as Twilio Conversation Relay
    participant S as CallSession (this service)
    participant M as Model

    P->>T: "Two at eight on Friday? Yes, that works."
    T->>S: prompt {voicePrompt, last: true, lang}
    Note over S: turn queued (never two at once),<br/>language heard, guardrails armed
    S->>M: system prompt + last 8 turns
    M-->>S: first token (~180–400 ms on qwen3.8-27b)
    S->>T: text tokens {token, last: false, lang?}
    T-->>P: speech (TTS, interruptible)
    M-->>S: finish_call {time, date, party_size, name}
    S->>T: "Let me read that back: January 2nd, 8 pm, 2, Zouhir. Have I got that right?"
    T-->>P: read-back
    P->>T: "Yes, that's right."
    T->>S: prompt
    Note over S: read-back confirmed
    S->>T: "Thank you. Goodbye."
    S->>S: extract → audit → result {outcome, confirmation, evidence, badge}
    S-->>S: GET /api/calls/:id, callback_url, /r/:id
```

## Decisions

**Twilio does voice, we do thinking.** Conversation Relay owns speech-to-text, text-to-speech, turn detection and the media path. The service only receives transcripts and sends text. That keeps the interesting code in one place and means the voice stack can change (ElevenLabs, Google, Amazon) without touching the agent.

**The greeting comes from TwiML, not from the model.** `welcomeGreeting` is spoken the moment the call connects, before the WebSocket is even open. The first thing a person hears is not delayed by a model round trip. The session seeds that line into its message history so the model knows what it already said.

**One turn at a time, queued.** Callers speak over the agent, and a second `prompt` can arrive while the first is still being answered. `CallSession.onPrompt` appends to a promise chain rather than running turns concurrently, so replies cannot interleave and the transcript stays in the order things were said. Tests assert that no two turns in a row have the same speaker.

**Barge-in aborts the model.** On `interrupt`, the in-flight request is aborted with an AbortController and the tokens already spoken are recorded as an interrupted agent turn. The caller's next utterance continues the conversation with that partial turn in history.

**A filler line if the model is slow.** After 900ms with no first token, the agent says "One moment." A silent line reads as a dropped call. It is one short sentence, sent as a normal interruptible token.

**Silence is our problem, not Twilio's.** Conversation Relay sends no `prompt` when nobody speaks, so `speechTimeout` never fires. The session runs its own 12-second timer: one "Are you still there?", then hang up.

**Two ways to a structured result.** The model can call `finish_call` with the outcome while the person is still on the line. If the call ends without that (dropped line, model went quiet, tool call failed), a second pass reads the transcript and returns JSON. The tool call wins where they disagree. Both paths end in `normalizeResult`, so the shape an agent sees never changes.

**Success is computed, never claimed.** `success` is `outcome === 'confirmed'`. A model that says "success: true" about a refusal cannot produce a success. A `confirmed` result with no time and no reference is downgraded to `incomplete`, because that combination is a hallucination far more often than a real booking.

**Reject bad requests before dialling.** `to` must be E.164; booking details must be present. A wrong number dials a stranger, so validation happens before any money is spent.

**Verify Twilio's signature on the WebSocket.** The handshake carries `X-Twilio-Signature`. It is checked with the account auth token, timing-safe, and a mismatch is refused with 403. Without it, anyone who learns the URL can open a session.

**Answering machine detection before the conversation.** With `MachineDetection: Enable`, Twilio tells us whether a person or a machine answered before it fetches the TwiML. A machine gets a short line and a hang-up; the result says `voicemail` instead of a confused conversation with a recording.

**No SDK.** TwiML is built as a string, the outbound call is one `fetch` to the REST API, and the signature is HMAC-SHA1 with `node:crypto`. Two dependencies total (`express`, `ws`). Fewer moving parts to break in front of judges, and the whole thing reads in one sitting.

**Transport-agnostic session.** `CallSession` talks to a sink, not to a socket. `TwilioSink` sends relay JSON over the WebSocket; the simulator and the tests use a memory sink. The same turn logic runs in all three, which is why the tests can prove the conversation loop without a phone.

## What would change at real scale

- The JSON file store becomes a database, and jobs move to a queue with retries.
- Calls get idempotency keys so a retried request does not dial twice.
- Long-poll waits move to webhooks or server-sent events.
- Transcripts get redaction and a retention policy: phone calls carry personal data.
- Per-tenant rate limits and number pools.
