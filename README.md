# Call Relay — a phone API for AI agents

An agent sends a structured request:

```json
{
  "to": "+14155550123",
  "objective": "book_table",
  "business": { "name": "Chez Amine" },
  "details": { "party_size": 2, "date": "2027-01-02", "time": "20:00", "name": "Zouhir" }
}
```

Call Relay makes a real phone call, holds the conversation out loud with whoever answers, and returns:

```json
{
  "call_id": "call_9f2c1d7a4b6e8a30",
  "status": "completed",
  "outcome": "confirmed",
  "success": true,
  "confirmation": {
    "reference": "R-4471",
    "date": "2027-01-02",
    "time": "20:00",
    "party_size": 2,
    "name": "Zouhir"
  },
  "summary": "Confirmed 2 people at 8 pm on Saturday, January 2, reference R-4471.",
  "transcript": [ ... ],
  "duration_seconds": 96,
  "cost": { "total_usd": 0.1356 }
}
```

Plenty of small businesses take bookings only by phone. An agent that can book online stops there; this gives it a phone.

Built for the **Twilio Voice AI Hackathon** on **Twilio Conversation Relay**, Track 1 (The Voice AI Agent).

## If you have five minutes

Read these five things in this order. Everything else is detail.

1. **[The result object](#the-result-object)** — what an agent gets back, and why `evidence` and `audit` are in it.
2. **[The arrangement is read back](#manners-on-the-line)** — the one behaviour that makes a voice agent safe to leave alone.
3. **[Three sub-plans](#three-sub-plans-chosen-in-the-first-five-seconds)** — a person, a menu and a machine need three different calls.
4. **[One objective, several numbers](#one-objective-several-numbers)** — "call five plumbers until one says yes", with a ranking at the end.
5. **[What is a stub](#what-is-a-stub)** and **[docs/audit.md](docs/audit.md)** — what is proven, what is written but unrun, and what the docs claim.

The three-minute demo shot list is [docs/demo-script.md](docs/demo-script.md). The write-up is [docs/devpost-submission.md](docs/devpost-submission.md).

## Try the conversation in your browser

**https://zouhirmahjoubi.github.io/twilio-voice-ai-hackathon/**

A static page: you play the restaurant, the agent calls you, and the structured result appears at the end. It runs the same session engine, prompts and result extraction as the phone line, in your browser, against a model key you paste in (defaults to Groq, free tier). No Twilio account, no server, nothing to install. The phone leg is separate and needs a funded Twilio account, described below.

---

## Status: no real call has been placed yet

Read this before you trust anything below.

**No real call has been placed with this code.** No Twilio number has been bought, no account has been funded, and no call has reached a phone. Every run so far used a scripted stand-in model (`LLM_PROVIDER=mock`) and a fake Conversation Relay client (`scripts/fake-relay.mjs`). The screenshots and the sample result above come from that scripted run, not from a live line.

What that means, concretely:

| Piece | State |
| --- | --- |
| TwiML webhooks, WebSocket relay, signature validation | Written and exercised by tests |
| Turn loop, barge-in, silence handling, hang-up | Written and exercised by tests |
| Model integration (OpenAI-compatible `/chat/completions`, streaming, tool calls) | Exercised in the browser demo against Groq `qwen/qwen3.8-27b`, and the same modules run on the server |
| Outbound dial through Twilio's REST API | Written, **never run** — no account or number |
| Answering machine detection path | Written, **never run** |
| Inbound demo line | Written, **never run** |
| Result extraction and the structured result object | Exercised against the scripted model, and in the browser demo against a real model |
| Arabic and French | Voice and transcription settings checked against Twilio's voice table; Arabic conversation exercised in the browser demo against a real model; the phone leg untested like the rest |
| The pages (`/`, `/r/<id>`) | Rendered and checked visually |

The scripted model produces a fixed conversation. It is a test double, not a language model. The screenshots of `/r/<id>` come from that scripted run; the browser demo is the one that talks to a real model.

On the model: `openai/gpt-oss-20b` on Groq ended the call immediately with `finish_call` on the first turn, three times out of three, at any reasoning effort; `openai/gpt-oss-120b` worked but wrote both sides of the dialogue in one message; `qwen/qwen3.8-27b` held a clean three-turn conversation at 180–400 ms to first token, so that is the default in the browser demo. Model choice is a text field, not a hardcode.

## Languages: English, French, and Arabic as far as Twilio allows

`language` is `en`, `fr`, `ar`, or `auto`. With `auto` the request asks the recogniser for `transcriptionLanguage="multi"`, so it classifies each utterance and tags every prompt with the language it heard; the session answers in that language and switches the voice mid-call to the one declared for it. A tag there is no voice for (Spanish, say) changes nothing, and the call stays in the language it was in. `auto` costs nothing extra and needs no second number.

Ask for a language in the request:

```json
{ "to": "+2126...", "objective": "book_table", "language": "ar", "details": { ... } }
```

`language` is `en` (default), `fr` or `ar`. Anything else is refused with a list of what is supported. The language changes four things: the voice and transcription language in the TwiML, the greeting, the agent's instructions, and the language the result is written in.

### What Twilio actually offers, checked 2026-12-27

| | Arabic | French |
| --- | --- | --- |
| Voices in Twilio's voice table | Google `ar-XA` (Modern Standard, Chirp3-HD and Standard) and Amazon Polly `ar-AE` (Gulf) | Google, Polly and ElevenLabs `fr-FR` voices |
| Moroccan Darija voice | **None listed.** Twilio's table has Modern Standard and Gulf only; no Darija voice appears for Google, Polly or ElevenLabs either. | n/a |

So the honest statement, and the one the page and this README make:

- **An Arabic call is spoken in Modern Standard Arabic (fusha), not Darija.** It uses Google's `ar-XA-Chirp3-HD-Aoede` voice. A Moroccan understands it; it is not how anyone talks.
- **Darija speech is transcribed approximately.** Conversation Relay transcribes `ar-XA`; a caller speaking Darija is understood well enough to be answered, but the transcript will be rough and occasional words will come out wrong.
- **The agent understands Darija and answers in simple MSA.** Replying in Darija text through an MSA voice would be mispronounced, which is worse than plain MSA.
- French has no such caveat: `fr-FR`, standard voices, normal behaviour.

If Twilio adds an `ar-MA` voice, it is a one-line change in `src/languages.js`.

### What the result keeps

Arabic stays Arabic. A business name, a caller's name and a confirmation reference come back in the script they were spoken in: `زهير` stays `زهير`, `R-٤٤٧١` keeps its Arabic-Indic digits. The extraction prompt forbids transliteration in either direction, and the tests check it. Dates and times are returned as `YYYY-MM-DD` and `HH:MM` regardless of the language, so the agent consuming the result gets one format.

Times and dates spoken to the model are localized: Arabic gets words ("الثامنة مساءً") rather than `20:00`, because an MSA voice reading a numeral is where "eight pm" turns into "eight colon zero zero".

### A note on free tiers

Groq's free tier allows about 7,000 input tokens per minute for `qwen/qwen3.8-27b`, and one full three-turn call uses roughly half of that. Two calls in the same minute will hit the limit; the page says so and asks you to wait a minute. That is the free tier, not the code.

## How it works

```
agent                Call Relay                          Twilio                    business
  |  POST /api/calls      |                                  |                          |
  |---------------------->| create job                       |                          |
  |                       |---- Calls.json (REST) ---------->|                          |
  |                       |                                  |---- PSTN call ---------->|
  |                       |<--- GET /voice/outbound ---------|                          |
  |                       |---- TwiML <Connect><ConversationRelay> -->|                |
  |                       |<=========== WebSocket (wss) =====|  audio <-> text          |
  |                       |   setup / prompt / interrupt     |                          |
  |                       |   text tokens -> speech          |                          |
  |                       |                                  |                          |
  |                       | finish_call tool or transcript extraction                   |
  |<--- structured result |                                  |                          |
```

- Twilio does telephony, speech-to-text and text-to-speech. This service does the thinking.
- The model is any OpenAI-compatible chat completions endpoint: OpenAI, OpenRouter, Groq, Together, a local vLLM or Ollama.
- The result comes from two places: a `finish_call` tool the model calls while the person is still on the line, and, if that never happens, a second pass that reads the transcript. The tool call wins where they disagree, because it was written during the call.

More detail, including why the loop is built this way and a sequence diagram of one turn: [docs/architecture.md](docs/architecture.md). The three-minute demo shot list is [docs/demo-script.md](docs/demo-script.md), and [docs/latency.md](docs/latency.md) says what this build measures, what it has measured, and what it cannot measure without a funded account.

## Run it

`LOG_FORMAT=json` switches the logs to one JSON line per event, keyed by `call_id`, `call_sid` and `session_id`, with the Conversation Relay error code when there is one. Debugging a phone call without a timeline is guesswork; this is the timeline.


Requirements: Node 20.12 or newer. Nothing else.

```bash
git clone https://github.com/zouhirmahjoubi/twilio-voice-ai-hackathon
cd twilio-voice-ai-hackathon
npm install
cp .env.example .env      # then fill it in
npm start
```

### The browser demo, locally

```bash
npm start          # then open http://localhost:8080/demo
```

Or open `index.html` through any static server. It needs no server code: the page imports the same modules from `src/`.

### With no account and no key (what has actually been run here)

```bash
LLM_PROVIDER=mock npm start
```

Then, in another terminal, drive a fake call through the real WebSocket and read the result:

```bash
node scripts/fake-relay.mjs --base http://localhost:8080
```

Or run a whole outbound conversation with no phone line at all:

```bash
LLM_PROVIDER=mock npm run simulate
```

Both write a normal structured result. `npm test` runs 166 tests, including a full relay conversation over a real WebSocket.

### With a real number

1. **Twilio account with Conversation Relay enabled.** Console → Voice → Settings → Privacy & Security → accept the Predictive and Generative AI/ML Features Addendum. Conversation Relay is not available on trial accounts, so the account needs funds.
2. **Buy a number with voice.** One US local number is $1.15/month.
3. **Make it reachable.** Twilio needs a public `https` URL for TwiML and a `wss` URL for the relay. A tunnel is fine for development:

   ```bash
   ngrok http 8080
   ```

   Put the `https://…` URL in `PUBLIC_BASE_URL`. The WebSocket URL is derived from it (`https` → `wss`, path `/ws`).
4. **Fill `.env`**: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `PUBLIC_BASE_URL`, `LLM_API_KEY`.
5. **Point the number at the app**: the number's Voice configuration → *A call comes in* → `https://your-host/voice/inbound`.
6. **Call your number** to talk to the demo line. **Or** `POST /api/calls` to make the service call a business.

Outbound calls need nothing configured on the number beyond owning it: the app passes the TwiML URL in the REST call.

A checklist with the exact console fields is in [docs/running-a-real-call.md](docs/running-a-real-call.md).

## Calling it as an agent

### What is in this API

Twenty things live under this heading. They are listed here so you can jump to the one you care about, in rough order of how much they matter:

| | |
| --- | --- |
| [The result object](#the-result-object) | fields, evidence, audit, badge |
| [Manners on the line](#manners-on-the-line) | read-back, never invent, hold ceiling, silence |
| [Three sub-plans](#three-sub-plans-chosen-in-the-first-five-seconds) | person, menu, machine |
| [One objective, several numbers](#one-objective-several-numbers) | chains, ranking, reliability |
| [Intent in, plan out](#intent-in-plan-out) | `must_ask`, the plan endpoint |
| [Recipes](#recipes-an-obvious-first-move) | six named calls |
| [The Morocco profile](#the-morocco-profile) | French on the line, Arabic in the answer |
| [Money stays with the caller](#money-stays-with-the-caller) | `max_price`, `needs_approval` |
| [Ask, do not just accept](#ask-do-not-just-accept) | negotiation, asking for the right person |
| [Three things that stop a bill](#three-things-that-stop-a-bill-a-double-call-or-a-loop) | kill switch, spend cap, duplicates |
| [What is kept](#what-is-kept-and-for-how-long) | delete, retention, consent line |
| [The published contract](#the-result-is-a-published-contract) | JSON Schema, `result_language` |
| [MCP client](#use-it-from-an-mcp-client) | `place_call` as a tool |
| [The console](#the-console) | a number, a live transcript, a result |
| [Tone and pronunciation](#tone-and-pronunciation) | terse, warm, formal; say it right |
| [Concurrency](#concurrency) · [Webhooks](#webhooks) · [Two guards before any dial](#two-guards-before-any-dial) · [Asking the requester mid-call](#asking-the-requester-mid-call) · [Which numbers answer](#which-numbers-actually-answer) | the rest |



`POST /api/calls`

| Field | Required | Notes |
| --- | --- | --- |
| `to` | yes | E.164. Anything else is rejected before a call is placed. |
| `objective` | yes | `book_table` or `ask_question`. |
| `business.name` | no | Used for the greeting and the extraction prompt. |
| `details.party_size` | `book_table` | Positive integer. |
| `details.date` | `book_table` | `YYYY-MM-DD`. |
| `details.time` | `book_table` | 24-hour `HH:MM`. |
| `details.name` | `book_table` | The name to book under. |
| `details.question` | `ask_question` | What to ask. |
| `details.notes` | no | Anything the caller should know or say. |
| `constraints.accept_alternative_time` | no | Default `true`. `false` means do not take a different time. |
| `constraints.earliest_time` / `latest_time` | no | `HH:MM` bounds for an alternative. |
| `callback_url` | no | POSTed the finished result when the call ends. |
| `wait` | no | `true` holds the HTTP request until the call finishes (max 180s). |
| `metadata` | no | Echoed back untouched. |

```bash
# Fire and forget: 202 with a call_id
curl -X POST https://your-host/api/calls \
  -H 'content-type: application/json' \
  -d '{"to":"+14155550123","objective":"book_table","details":{"party_size":2,"date":"2027-01-02","time":"20:00","name":"Zouhir"}}'

# Wait for the answer
curl -X POST 'https://your-host/api/calls?wait=1&timeout=150' \
  -H 'content-type: application/json' \
  -d '{"to":"+14155550123","objective":"book_table","details":{"party_size":2,"date":"2027-01-02","time":"20:00","name":"Zouhir"}}'
```

Other endpoints:

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/api/calls/:id` | Job status, request, result and transcript. `?wait=1` long-polls. |
| `GET` | `/api/calls/:id/result` | Just the result. `409` while the call is still running. |
| `POST` | `/api/calls/:id/context` | Put a note in front of the model on a live call without saying it out loud, for example "the shop closes at six, do not offer later". |
| `GET` | `/api/calls` | Recent calls. |
| `GET` | `/r/:id` | Human-readable page for one call. |
| `GET` | `/app` | The console: a number, an objective, the live transcript and the result forming. |
| `GET` | `/live` | Calls in flight, and recent ones. |
| `GET` | `/live/:id` | One call as it happens: turns, fields collected, elapsed time, running cost, and a take-over button. |
| `POST` | `/api/calls/:id/takeover` | Tells a live agent that a person wants to speak. The audio bridge itself needs Twilio conference minutes, which this build does not buy. |
| `GET` | `/api/reliability` | Per number: calls, answered, success rate, last called. |
| `GET` | `/api/schema` | The published result schema and its version. |
| `GET` | `/api/recipes` | The six named call recipes, with their stop rules. |
| `POST` | `/api/plan` | Intent in, plan out: the opening line, the prompt, the stop condition and the result schema. No call, no cost. |
| `POST` | `/api/chains` | One objective, several numbers: calls them in order and stops at the first complete result. |
| `GET` | `/api/chains/:id` | Chain status, one row per target, and the winning result. |
| `GET` | `/api/chains/:id/table.csv` | The chain as a spreadsheet: one row per number called. |
| `GET` | `/api/table.csv` | Every recent call as one CSV row: target, outcome, fields, minutes, cost, recording. |
| `POST` | `/api/kill-switch` | `{enabled: false}` stops every new call; `true` allows them again. |
| `GET` | `/api/usage` | Calls, minutes and estimated dollars today, against `DAILY_SPEND_CAP_USD`. |
| `DELETE` | `/api/calls/:id` | Delete one call: transcript, result and any local recording. |
| `POST` | `/api/maintenance/purge` | Purge calls past `RETENTION_DAYS` (default 30; 0 keeps forever). |
| `GET` | `/status` | Public status page: uptime, calls today, median response, last five outcomes, no transcripts. |
| `GET` | `/api/status` | The same numbers as JSON. |
| `GET` | `/healthz` | Runtime: Twilio configured or not, model, public URL. |

Set `API_KEY` to require `Authorization: Bearer <key>` on `/api/*`.

### Asking the requester mid-call

Give the request a `requester.url` and the agent gets an `ask_requester` tool it can use during the call, before it agrees to anything the request did not specify:

```json
{ "requester": { "url": "https://your-agent.example/answer" } }
```

The agent POSTs `{call_id, question}` with a five second timeout, and speaks the answer back. If the endpoint cannot be reached it says it will check with the requester rather than agreeing on its own. This is the fix for the classic voice-booking failure: an agent that agrees to a slot the person it works for cannot make.

`POST /api/calls/:id/retry` dials the same number again with the same request, as a new call linked by `retry_of`.

### Concurrency

`MAX_CONCURRENT_CALLS` (default 4) caps simultaneous calls. Past that, a request comes back `202` with `status: "queued"` and a queue position, and starts when a slot frees. Twilio answers a burst with error 64109 and drops the call; this turns that into a wait.

### One objective, several numbers

"Find me a plumber who can come today" is really "call five plumbers until one says yes". Send the numbers with one objective:

```bash
curl -X POST http://localhost:3000/api/chains \
  -H 'content-type: application/json' \
  -d '{
    "targets": [{"to": "+14155550123", "label": "Amine Plumbing"}, {"to": "+14155550124", "label": "Fes Fix"}],
    "objective": "ask_question",
    "details": {"question": "Can you come out today?"},
    "must_have": ["available_today"]
  }'
```

The first number is dialled straight away. When that call finishes, the chain checks the result: if `success` is true and every field in `must_have` is present, the chain stops and that call becomes `winner_call_id`. Otherwise it dials the next number, up to ten. Each call is an ordinary call with its own request and its own result, so a chain costs exactly what its calls cost. `?dry_run=1` plans the chain without dialling, which is how it runs here.

Add `compare_by: "time"` (or `"price"`) and the chain answers the question the caller actually has: `GET /api/chains/:id` returns `comparison` with every target ranked, a `best` pick and a sentence saying why it won. A call that did not succeed never wins, and one without a time or price sinks to the bottom rather than being ranked on a guess.

`GET /api/chains/:id/table.csv` gives the chain as a spreadsheet. `GET /api/table.csv` gives every recent call the same way: target, outcome, fields, minutes, estimated cost, recording link.

### Manners on the line

A phone call is mostly awkward moments. These are handled in code, not left to the prompt:

- **Hold has a ceiling.** Hold music and "please wait" announcements are recognised in English, French and Arabic. The agent says it will hold, and after `HOLD_MAX_SECONDS` (default 120) it gives up and reports `budget_hit: "hold_timeout"`. Hold time is where minutes quietly burn.
- **The agent can choose silence.** A `stay_silent` tool lets the model say nothing when a pause would let the person finish. Agents that must fill every silence talk over people.
- **A quiet line gets one nudge.** After twelve seconds of silence the agent asks "Are you still there?", and if there is still nothing it ends the call as `silence`.
- **Goodbyes end the call.** A closing line in any of the three languages ends the call instead of looping "bye", "bye", "bye".
- **Nothing is invented.** Before a line is accepted, its prices, clock times and availability statements are checked against what the person said and what the request already contained. A claim that appears nowhere is corrected out loud ("Sorry, let me not guess on that") and listed in `result.guardrails`. It catches numbers and availability statements, not paraphrase.
- **The result is audited before it leaves.** Every field is checked against the transcript: a reference nobody said is removed rather than softened, and a confirmed booking whose date or time nothing supports loses `success`. The result carries `audit: {checked, blanked, hallucination_rate}`, so a caller can watch that rate instead of trusting it. With no transcript there is nothing to check, and the audit says so instead of guessing.
- **The arrangement is read back before it is agreed.** When the model reports a settled booking, the agent says "Let me read that back: January 2nd, 8 pm, 2, Zouhir. Have I got that right?" and waits. A yes closes the call; a correction ("no, make it four people") keeps it going and the read-back happens again. Turn it off with `READ_BACK_BEFORE_AGREE=false` or `read_back: false` on the request.

### Tone and pronunciation

A garage and a dental clinic do not want the same voice, and the first sentence is where a robocall gives itself away.

```json
{ "tone": "terse", "pronounce": { "Chez Amine": "shay ah-meen" } }
```

- `tone` is `terse`, `warm` (default) or `formal`. Each is one rule in the prompt: sentence length, pleasantries, contractions. Nothing else changes.
- `pronounce` maps a word to how it is said. The prompt tells the model to use the spoken form, and every line this service speaks itself is substituted before it reaches the voice. Text the model streams is not substituted, because a word can split across tokens. Conversation Relay has no pronunciation dictionary parameter (checked 2026-12-27), so this is the honest way to do it.

### Intent in, plan out

The caller sends intent, not prose. `POST /api/plan` shows exactly what that intent becomes before anything is dialled:

```json
{
  "to": "+14155550123",
  "objective": "book_table",
  "business": { "name": "Chez Amine" },
  "details": { "party_size": 2, "date": "2027-01-02", "time": "20:00", "name": "Zouhir" },
  "must_ask": ["Is there a dress code?", "Is there a deposit?"],
  "tone": "terse"
}
```

The answer carries four things that otherwise drift apart: `opening` (what it says first), `systemPrompt` (what it thinks with, including the questions it must bring back), `stopCondition` (when the call is over) and `extractionSchema` (the shape of the result). They are compiled in one place, `src/plan.js`, and the live agent uses that same plan, so the preview cannot describe a call the agent would not make. No call is placed and nothing is spent.

`must_ask` takes up to eight questions. They go into the prompt as a section the agent has to work through in conversation, not as a checklist it reads out.

### Three things that stop a bill, a double call, or a loop

Checked in this order, before anything is dialled, each with a plain reason:

1. **Kill switch.** `POST /api/kill-switch {"enabled": false}` and no new call is placed; `CALLS_ENABLED=false` does the same at startup. Calls already in flight are not cut off, because cutting a live call to a stranger mid-sentence is its own harm.
2. **Spend cap.** `DAILY_SPEND_CAP_USD` (default 0, no cap) is checked against today's estimated spend. Past it, a request gets `402 spend_cap_reached` with the numbers. `force: true` overrides it deliberately. `GET /api/usage` shows calls, minutes, estimated dollars and what is left.
3. **Duplicates.** The same number and the same objective inside `DUPLICATE_WINDOW_MINUTES` (default 10) is refused with `409 duplicate_call` and the earlier call id. Agent retries are normal; ringing a business twice in four minutes is the most visible bug this product can have. `allow_duplicate: true` says you mean it.

`Idempotency-Key` on `POST /api/calls` is the other half: the same key twice returns the first call with `idempotent_replay: true` instead of dialling again. The estimates come from the calls this process still remembers, which is honest for a demo service and not a substitute for Twilio's own usage API.

### Money stays with the caller

A request can carry a ceiling:

```json
{ "constraints": { "max_price": { "amount": 20, "currency": "USD" } } }
```

When the person on the phone names a price above it, the agent does not agree, does not haggle and does not convert: it says "I need to confirm that amount with the person I am calling for. I will call you back.", ends the call, and returns `outcome: "needs_approval"` with `approval_required: {price, limit, reason, quote}`. The caller decides, then calls again. A price in a different currency from the limit also stops the call, because a quiet conversion is exactly the kind of mistake this exists to prevent. With no ceiling set, nothing changes.

### What is kept, and for how long

This service records strangers' conversations, so retention is a feature, not an afterthought.

- `DELETE /api/calls/:id` removes one call: transcript, structured result and any local recording file.
- `RETENTION_DAYS` (default 30, `0` keeps forever) purges older calls; `POST /api/maintenance/purge` runs it on demand.
- `recording_notice: true` on a request (or `RECORDING_NOTICE_DEFAULT=true`) adds one sentence to the opening: "This call is transcribed by an AI assistant", in the language being spoken.

Twilio's own audio recording is off in this build (`Record: "false"`), so what is purged is the transcript and the result, not audio Twilio never made.

### Three sub-plans, chosen in the first five seconds

Three things answer a business number, and one prompt that tries to handle all three is mediocre at all three. The first thing said picks a sub-plan, and the result carries which one ran (`branch`):

| What answered | How it is recognised | What the agent does |
| --- | --- | --- |
| A person | anything that is not a menu or a machine | talks normally, reads the arrangement back, finishes on a settled result |
| A menu (IVR) | "press one", "for reservations", "appuyez sur", "اضغط" | listens to the whole prompt, presses one digit at a time with `press_digits`, and reports `ivr_dead_end` if it loops or has no useful option |
| A voicemail | Twilio's answering machine detection, or "leave a message after the beep" | says it reached a voicemail and will call back, hangs up, reports `voicemail`; it never leaves a booking |

Recognition covers English, French and Arabic phrasing. Twilio's machine detection is the first signal; the words are the fallback when it is off or wrong.

### Use it from an MCP client

`mcp/server.mjs` is a Model Context Protocol server, so Claude Desktop, Cursor or anything that speaks MCP can place a call as a tool with no glue code:

```json
{
  "mcpServers": {
    "call-relay": {
      "command": "node",
      "args": ["/absolute/path/to/mcp/server.mjs"],
      "env": { "CALL_RELAY_URL": "http://localhost:8080", "CALL_RELAY_API_KEY": "your key if API_KEY is set" }
    }
  }
}
```

Three tools: `place_call` (the same body as `POST /api/calls`, plus `dry_run`), `get_call` and `get_result`. It is a thin client of the HTTP API on purpose: the API stays the one place where a call is placed, checked and billed. Nothing is placed until a client asks for it, and with `dry_run: true` nothing is placed at all.

### Ask, do not just accept

An assistant that books the first thing offered is a phone tree with better manners. `negotiation` asks the questions that make the answer useful, and `details.ask_for` asks for the person who can actually answer:

```json
{ "negotiation": { "cheapest_slot": true, "cancellation_policy": true, "written_confirmation": false },
  "details": { "ask_for": "service manager" } }
```

`negotiation: true` turns on the defaults (cheapest slot, cancellation policy). The prompt gets the rules, and afterwards the transcript is checked: `result.negotiation` lists what was `wanted`, what the agent actually `asked`, and what it `missing`. A rule in a prompt is a hope; a check on the transcript is a fact. Asking only for a person does not silently turn the other rules on.

### Recipes: an obvious first move

A caller who knows what they want should not have to compose a prompt. `recipe` fills in the objective, the questions worth asking and the stop rule; anything the caller sends wins:

| Recipe | What it is for |
| --- | --- |
| `opening_hours` | today and this week, including holiday or Ramadan exceptions |
| `price_quote` | the price, and what it does and does not include |
| `book_slot` | a table or an appointment on a given day |
| `cancel_booking` | cancel it, and ask whether anything is owed |
| `chase_delivery` | where the order is and when it will arrive |
| `availability` | can you do this on the day I need, without booking it |

```json
{ "recipe": "price_quote", "to": "+14155550123", "business": { "name": "Garage Atlas" } }
```

`GET /api/recipes` lists them. The recipe's stop rule becomes the plan's `stopCondition`, so the preview and the call agree. An unknown recipe is refused rather than silently ignored.

### The result is a published contract

`schema/voice-call-result.schema.json` is the JSON Schema for what a call returns, versioned and served at `GET /api/schema`. `src/schema.js` validates against it with no dependency, and two invariants the schema cannot express are checked in code: `success` is true only when the outcome is `confirmed`, and a time is `HH:MM`.

It is written down rather than described because a typed result is the whole promise: a client should be able to generate its types from this file and trust them.

`result_language` asks for the summary in the caller's language even when the call ran in French or Arabic, which is the difference between an API that works across borders and one that works in one.

### Which numbers actually answer

After a few dozen calls the store knows something no directory does: this garage picks up, that clinic never does. `GET /api/reliability` reports, per number, how many calls it got, how many were answered and how many produced a usable result, with `answer_rate` and `success_rate`.

`prefer_reliable: true` on a chain reorders the targets: numbers that answered before go first, numbers with no history keep their order in the middle, and numbers that never answered go last. It is a score from what happened, not a rating of the business, and it only covers the calls this process still remembers.

### The console

`/app` is the page for a person rather than an agent. It is served by this service, not by the static demo page on GitHub Pages: open it where the service runs (`http://localhost:8080/app`), because a static host has no `/api/calls` to talk to. The page itself is a plain HTML form over the API, so it is also a working example of one.

What it does: type a number, pick a recipe or an objective, press **Plan it** to see the opening line, the stop condition and the result fields before anything is dialled, then **Place the call (dry run)** to create the call and watch the turns arrive while the result fills in field by field. Every value on it comes from the same API an agent uses, so it is a window on the product rather than a mock of it.

The dry-run button creates a real call job and dials nothing, which is what makes it safe to press here: no number has been bought.

### The Morocco profile

`profile: "morocco"` is one line for the home market: French on the line, Darija understood, the answer written in Arabic. It sets `language: "fr"` and `result_language: "ar"` unless the caller says otherwise, and it puts four rules in the prompt: understand Darija, answer a Darija greeting briefly in the same register, answer Arabic speech in simple Modern Standard Arabic, and write the summary in Arabic.

The caveat is not buried: **there is no Darija voice on Twilio.** The agent understands Darija and speaks French or Modern Standard Arabic, and a Darija answer is transcribed approximately. The profile says so in its own `caveat` field and the README says so here.

### Two guards before any dial

- **Do-not-call list.** `POST /api/suppression {number, reason}`, `DELETE /api/suppression/:number`, `GET /api/suppression`. A suppressed number is refused with `403 suppressed` before anything is dialled. Pass `force: true` to override, deliberately.
- **Calling hours.** Give `business.timezone` (IANA, for example `Africa/Casablanca`) or set `DEFAULT_CALL_TIMEZONE`, and calls outside `CALL_WINDOW_START` to `CALL_WINDOW_END` (default 08:00 to 21:00) are refused with `409 outside_calling_hours` and the next opening. With no timezone known the guard stays out of the way rather than guessing, because guessing wrong means calling a stranger at night. There is no area-code lookup.

### Webhooks

Give a request a `callback_url` and it gets one POST when the call ends, instead of polling:

```json
{ "event": "call.completed", "call_id": "call_…", "occurred_at": "…", "result": { … } }
```

The body is signed with HMAC-SHA256 in `x-callrelay-signature` (`sha256=…`), using `callback_secret` from the request or `CALLBACK_SECRET` from the environment. The event is `call.completed` when `success` is true and `call.failed` otherwise, and it sits in `x-callrelay-event`. Network errors and 5xx are retried three times with backoff; a 4xx is not retried. The delivery outcome is stored on the call.

Not built yet: the finer events (`call.started`, `call.field_filled`).

### The result object

| Field | Meaning |
| --- | --- |
| `outcome` | `confirmed`, `alternative_offered`, `declined`, `no_answer`, `voicemail`, `wrong_number`, `failed`, `incomplete` |
| `success` | `true` only when `outcome` is `confirmed`. Derived, never read from the model. |
| `confirmation` | `reference`, `date`, `time`, `party_size`, `name`, `notes` — `null` where the call never produced it |
| `alternatives` | Times the business offered instead, when the exact request was unavailable |
| `summary` | One sentence, English |
| `confidence` | The extractor's own confidence in the outcome |
| `transcript` | `{role: "agent"|"person", text, at}` in the order things were said |
| `cost` | Duration and an estimate from published list prices |
| `evidence` | For every extracted field: the sentence it came from, the turn, who said it, and a confidence (0.9 when the business said it, 0.8 when the contract checked it against the request, 0.3 when nothing backs it) |
| `needs_human_check` | The fields whose confidence fell below 0.6, so an agent knows what to re-ask instead of trusting everything flat |
| `contract` | The result checked against the request. An error here clears `success`: a booking for four when two were asked for cannot pass as success |
| `budget_hit` | Which budget stopped the call, if one did |
| `retry` | When the person said to call back, and what they said, so a dead end becomes a scheduled retry |
| `contradictions` | Fields where the in-call tool call and the post-call extraction disagreed, with both values. Two independent reads disagreeing is a signal, not noise to average |
| `latency` | Time to first token, p50 and p90, measured per turn |

A `confirmed` booking with no time and no reference is downgraded to `incomplete` before it reaches you. A model that says "success" about a refusal cannot turn it into a booking.

## The other direction: a person can call it

Dialling the number reaches the same agent. It explains what the line does and can take a booking request out loud: number, party size, day, time, name, read back to confirm. By default it files the request and tells the caller the request is queued; set `ALLOW_INBOUND_OUTBOUND=true` to let it dial immediately (that spends money per call).

## What is a stub

The short version is [docs/audit.md](docs/audit.md): what is documented, what is checked, and what is still unproven. This list is the detail.

- **The mock model.** `LLM_PROVIDER=mock` is a scripted double for offline tests. Never demo or record with it.
- **The server's real-model path** has not been exercised from this service: every test here runs the scripted double. The browser demo on the live page has run `qwen/qwen3.8-27b` on Groq (that is where the 180–400 ms figure in [docs/latency.md](docs/latency.md) comes from), but that path calls the provider from the browser, not from this code.
- **No call has been placed.** See the status table above.
- **The store is one JSON file** in `data/`. Fine for a demo, not for concurrency.
- **Chains live in memory.** A restart forgets which chain a call belongs to; the calls themselves survive in `data/calls.json`.
- **`ask_question`** shares the whole pipeline with `book_table` but its extraction prompt is the booking one; treat its output as rougher.
- **The retention purge runs on demand** (`POST /api/maintenance/purge`), not on a timer: there is no scheduler in this build.
- **The MCP server** passes the API key through and adds no authority of its own; it is only as safe as the HTTP API behind it.
- **`/api/reliability` and `/api/usage`** count only the calls this process still remembers, which is honest for a demo and not an accounting system.

## What it costs to make it real

Published list prices, checked 2026-12-27 ([Conversation Relay](https://www.twilio.com/en-us/products/conversational-ai/pricing), [voice](https://www.twilio.com/en-us/voice/pricing/us)):

| Item | Price |
| --- | --- |
| Conversation Relay | $0.07 / minute |
| Outbound call, US local | $0.0140 / minute |
| Inbound call, US local | $0.0085 / minute |
| US local number | $1.15 / month |
| Model tokens (gpt-4o-mini rates) | about $0.002 for a two-minute call |

A two-minute outbound booking call is roughly **$0.17** all in. The trial account does not cover it: Conversation Relay is not available on trial accounts, so the account has to be funded. The hackathon offers a $25 promo code, requestable until January 22, 2027.

## Tests

```bash
npm test
```

166 tests, no network, no account, including 13 golden transcripts:

- request validation (E.164, missing booking details, unsupported objective)
- `success` derived from `outcome`, not from the model
- a `confirmed` result with nothing to confirm is downgraded
- Twilio signature round trip and tamper rejection
- a full conversation over a real WebSocket, ending in a structured result
- a call where nobody speaks reports `no_answer`
- the greeting is not repeated when TwiML already spoke it
- TwiML for a known call id, a hangup for an unknown one
- the API says "Twilio is not configured" instead of pretending
- turn detection: a partial transcript never reaches the agent
- the result contract: a booking for four when two were asked for fails, a changed time passes only when alternatives were allowed
- a recorded call replays to the same result with no model and no phone
- the scripted restaurant offers, refuses, plays a voicemail, runs an IVR and hangs up on robots
- money, percentages, acronyms and emails are written the way they are spoken
- every Conversation Relay error code maps to a decision (retry, queue, do not retry)
- the TwiML carries turn detection, backchannel filtering, echo filtering and the call's speech hints
- a chain dials the next number only when the last result was incomplete, and stops at the first complete one
- the CSV table escapes commas, quotes and newlines
- a price the person never mentioned is caught, and one they said in words is not
- the arrangement is read back in spoken form, a yes closes the call, a correction does not
- a model that invents a price is corrected out loud and the result carries the claim
- a tone reaches the prompt, and an unknown tone is refused
- the pronunciation dictionary is validated and replaces whole words only
- one plan carries the opening, the prompt, the stop condition and the schema, and the plan endpoint places no call
- an invented reference is removed, a spoken one is kept, and a confirmed booking without a supported time is downgraded
- an auto call asks for multi-language recognition, answers in the language it hears, and does not switch twice for the same language
- every result carries a badge: duration, estimated cost, p50 first-token time
- an idempotency key makes one call, a duplicate inside the window is refused, the kill switch stops new calls, and a call past the daily cap is refused with the numbers
- a price above the caller's ceiling ends the call with nothing agreed and the amount returned for a decision
- a call can be deleted, calls past the window are purged with their recordings, and the notice line appears in all three languages when asked
- every log event is one JSON line with the call id, session id and relay error code
- the status report counts today, takes the median response and shows the last five outcomes without a transcript
- thirteen golden transcripts, one per outcome that matters, fail loudly if the result pipeline drifts
- a menu, a person and a voicemail are told apart in three languages, and a voicemail ends the call instead of leaving a booking
- the MCP server introduces itself, lists its three tools, and places a dry-run call through the real API
- a negotiation policy reaches the prompt, and the transcript is checked for what was actually asked
- a chain can rank its calls by time or price, and a failed call never wins
- a recipe fills what the caller left out, and its stop rule reaches the plan
- a real result keeps the published schema, and a broken one is told exactly what is wrong
- reliability counts answered calls, and a chain can dial the numbers that answer first
- the console page renders its form and its live panels, and points at the real endpoints
- the Morocco profile sets French on the line and Arabic in the answer, and never claims a Darija voice

### Running a call without a phone or a model

```bash
npm run scripted-call                      # a scripted restaurant, rules and all
npm run scripted-call -- --scenario full    # fully booked, offers another time
npm run scripted-call -- --scenario angry   # refuses and hangs up

RECORD_CALLS=1 npm start                    # save every call under data/recordings
npm run replay -- data/recordings/call_x.json
```

`scripts/replay.mjs` feeds a recorded conversation back through the same session, agent and extraction code and exits non-zero when the result or the transcript has changed. That is how a prompt or extraction change gets checked against a conversation that already happened, for nothing.

## Layout

```
src/
  server.js            entry point
  app.js               routes, wiring, result fan-out
  config.js            environment, one place
  llm.js               streaming chat completions client
  mock-llm.js          scripted stand-in, tests only
  twiml.js             TwiML for Conversation Relay
  signature.js         X-Twilio-Signature validation
  dialer.js            outbound call via Twilio REST
  store.js             call jobs, mirrored to one JSON file
  result.js            request validation, result normalisation
  pricing.js           cost estimate
  contract.js          the request/result contract, checked both ways
  counterparty.js      a scripted restaurant with rules, for dry runs
  recording.js         record a call, replay it with no phone and no model
  relay/
    attach.js          WebSocket endpoint, handshake, dispatch
    session.js         one conversation: turns, barge-in, silence, finish
    twilio-sink.js     sends relay messages to Twilio
  agents/
    outbound.js        the agent that phones a business
    inbound.js         the demo line
    prompts.js         every prompt, in the clear
    tools.js           tool schemas
  views/pages.js       the two HTML pages
scripts/
  fake-relay.mjs       a fake Conversation Relay, for local testing
  replay.mjs           replay a recorded call, exits non-zero on a difference
  scripted-call.mjs    one whole call against a scripted restaurant
  simulate-call.mjs    a whole call with a model playing the restaurant
  render-preview.mjs   static HTML of the pages, for docs
test/
```

## Hackathon

- Event: [Twilio Voice AI Hackathon](https://twilio.devpost.com/), "Build AI agents people actually want to talk to"
- Track: 1, The Voice AI Agent
- Submission deadline: **January 25, 2027, 5:00 PM PST** = January 26, 2027, 01:00 UTC = 01:00 in Casablanca
- Full rule summary: [docs/rules-summary.md](docs/rules-summary.md)
- Judging: technological implementation, design, potential impact, innovation, presentation, equally weighted

### The first-stage check, on purpose

Most hackathons filter on a few mechanical things before anyone reads the code. Each of these is done deliberately, and checked:

- **Public repository**, with the MIT licence GitHub detects as MIT (the About panel says so).
- **English** everywhere: README, code comments, UI, API messages.
- **Testing instructions that work with no account and no network**: `npm test`, 166 tests, no key, no phone.
- **A description and topics on the repo** that say what it is and what it uses, rather than what the build plan was.
- **The required API is central**: Twilio Conversation Relay is the voice path, not a wrapper around something else.

The one gate this cannot pass without money is a phone number that answers. Everything else on the list is done.

Still to do before submitting: a real call, a demo video under three minutes, the Devpost write-up, and keeping the line up until February 16, 2027.

## Licence

MIT. See [LICENSE](LICENSE).
