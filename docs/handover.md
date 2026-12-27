# Handover: where this stands and what to do next

Written 2026-12-27 at the end of the build. `main` is the state; this branch adds nothing but this document. Read this before touching anything.

## What runs today

- **166 tests, no network, no account.** `npm test`. Everything below that says "tested" means one of these.
- **A live browser demo**: https://zouhirmahjoubi.github.io/twilio-voice-ai-hackathon/ (GitHub Pages, branch `main`, path `/`). You play the business, the agent calls you, the structured result appears. It runs the same session, agent, prompts and result modules as the phone line, in the page, against a model key the visitor pastes in (defaults to Groq, free tier). The key is held in the page and sent only to the provider; it is never stored or committed.
- **The service itself**: `npm start` runs the Express app — webhooks, the relay WebSocket, the agent API, the console at `/app`, the status page at `/status`, the result pages at `/r/:id`.
- **Everything else in the API** is exercised by tests: chains with ranking, recipes, the Morocco profile, negotiation policy, the approval gate, hold detection, branching, the audit, guardrails, retention, the kill switch and spend cap, idempotency, structured logs, the published schema, and the MCP server.

## What is a stub

Say these the same way when talking to anyone:

1. **The phone leg.** No Twilio number, no funded account, no call has ever reached a phone. Every phone behaviour (outbound dial through the REST API, answering machine detection, TwiML fetch, relay WebSocket against real Twilio, the inbound demo line, hold detection on a real line) is written and tested against a fake relay, and unrun against Twilio.
2. **The server's real-model path.** The provider client is complete and tested against a scripted double. The browser demo's Groq runs are real evidence, but from a different code path (the page calls the provider directly).
3. **Total turn latency.** Only the model's first token is measured. Speech-to-text, text-to-speech and the PSTN leg are not. `docs/latency.md` says what exists and what does not.
4. **Darija.** No Darija voice exists on Twilio. The agent understands Darija and speaks French or Modern Standard Arabic.
5. **Small ones**: the retention purge runs on demand, not on a timer; chains and the concurrency queue live in memory; usage and reliability count only the calls the process remembers; `ask_question` shares the booking extraction prompt.

## Unverified, and how to verify each

| Claim | How to check it |
| --- | --- |
| TwiML is accepted by Twilio | Buy a number, point `PUBLIC_BASE_URL` at a tunnel, place one call, read the Twilio debugger |
| The relay WebSocket connects and stays up | Same call: watch `[relay]` lines in the log, then `GET /live` |
| Answering machine detection fires before speech | Call a voicemail you own; the result should say `outcome: voicemail` with no conversation |
| Inbound demo line works | Dial the number, answer the agent's question, watch `/api/calls` |
| Hold detection on a real queue | Call a business with a queue; the result should carry `budget_hit: hold_timeout` after `HOLD_MAX_SECONDS` |
| Signature validation does not reject Twilio | Leave `VALIDATE_TWILIO_SIGNATURE=true`; a rejected handshake logs `bad X-Twilio-Signature` |
| Total latency | Add timing around the relay's prompt receipt and the TTS start; the model leg is already measured |

## The exact next step

1. Fund the Twilio account. The trial does not cover Conversation Relay. The hackathon's $25 promo code is requestable until 22 January 2027.
2. Buy one US local number with voice ($1.15/month) and accept the AI/ML addendum.
3. Start the service somewhere Twilio can reach: `ngrok http 8080` or a Cloudflare tunnel for a test, then set `PUBLIC_BASE_URL` to the https URL.
4. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `LLM_PROVIDER=openai`, `LLM_API_KEY` (Groq works), `LLM_BASE_URL=https://api.groq.com/openai/v1`, `LLM_MODEL=qwen/qwen3.8-27b`, `LLM_REASONING_EFFORT=low`.
5. Place one dry call first: `POST /api/calls?dry_run=1`, then `POST /voice/outbound?call_id=<id>` from the same host to see the TwiML. Then place a real one to your own phone.
6. Only after a call works: record the demo following `docs/demo-script.md`, then update the status table in `README.md`, the honest-limits section in `docs/devpost-submission.md`, and `docs/audit.md`. All three currently say "no real call has been placed", and all three must stop saying it in the same commit that makes it true.

## The honest cost of making it real

Published list prices, checked 2026-12-27 (Conversation Relay and voice pricing pages):

| Item | Price | Notes |
| --- | --- | --- |
| US local number | $1.15 / month | one number is enough for the demo |
| Conversation Relay | $0.07 / minute | the speech stack; not available on trial accounts |
| Outbound voice, US local | $0.0140 / minute | |
| Inbound voice, US local | $0.0085 / minute | for the "dial the demo line" path |
| Model tokens | about $0.002 per two-minute call | Groq free tier is roughly one call a minute; a paid key removes the wait |
| **A two-minute booking call** | **≈ $0.17** | |

Twilio's minimum top-up has been $20 in the past. I have not verified the current minimum, so treat it as unknown until you see the funding screen.

**Cheapest path to a working demo**: the $25 promo code (if granted) covers the funding and roughly 140 two-minute calls; one number for a month is $1.15; the tunnel is free on ngrok or Cloudflare; the model can stay on Groq's free tier if you accept one call a minute. So the cash floor is about **$1.15 plus whatever Twilio requires to fund the account**, and the demo is one working call away after that.

**Cheapest path without any money**: the live browser demo already exists and needs nothing. It is not a phone call, and the README says so in the first screen.

## Where things live

- `README.md` — the product, the honest status table, the API, the costs, the tests.
- `docs/audit.md` — what is documented, what was checked, what is still unproven.
- `docs/demo-script.md` — the three-minute shot list.
- `docs/devpost-submission.md` — the write-up, with its honest-limits section.
- `docs/architecture.md` — the shape, the decisions, a sequence diagram of one turn.
- `docs/latency.md` — the measurements and their limits.
- `docs/running-a-real-call.md` — the checklist for the first live call.
- `schema/voice-call-result.schema.json` — the published result contract.
- `mcp/server.mjs` — the MCP server, if a client wants to call this as a tool.

## Credentials

None are committed. `.env.example` holds placeholders only. `.env` and `data/` are gitignored. Nothing in this repository or its history contains a Twilio SID or token, a model key, or a GitHub token; the demo asks the visitor for their own model key and keeps it in the page.
