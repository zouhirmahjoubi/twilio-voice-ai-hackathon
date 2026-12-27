# Running a real call

Written for the first time this service is pointed at an actual phone. Nothing here has been done yet: as of the last commit, **no real call has been placed**.

## 1. Twilio account

1. Sign up. The trial includes free credit but **Conversation Relay is not available on trial accounts**, so the account has to be upgraded with a payment method and funds.
2. Request the hackathon's $25 promo code through the credit request form before January 22, 2027, 12:00 PM PT. Fulfilment is paused from December 23, 2026 to January 4, 2027.
3. Console → **Voice → Settings → Privacy & Security** → accept the *Predictive and Generative AI/ML Features Addendum*. Without this, Conversation Relay returns error 64110 (account opted out).

## 2. Number

Console → **Phone Numbers → Buy a number** → a US local number with **Voice** capability. $1.15/month, plus $0.0140/minute outbound and $0.0085/minute inbound.

## 3. A public URL

Twilio fetches TwiML over `https` and opens the relay over `wss`. For development:

```bash
ngrok http 8080
```

Copy the `https://…ngrok-free.app` URL into `PUBLIC_BASE_URL`. The WebSocket URL becomes `wss://…ngrok-free.app/ws` automatically.

For judging, the line has to stay up until February 16, 2027. A free tunnel will not do that; use a small always-on host and keep the process supervised.

## 4. Environment

```bash
PORT=8080
PUBLIC_BASE_URL=https://your-public-host
TWILIO_ACCOUNT_SID=AC…
TWILIO_AUTH_TOKEN=…
TWILIO_PHONE_NUMBER=+1…
VALIDATE_TWILIO_SIGNATURE=true
LLM_PROVIDER=openai
LLM_API_KEY=…
LLM_MODEL=gpt-4o-mini
API_KEY=some-long-random-string
```

`VALIDATE_TWILIO_SIGNATURE=true` only works with the real auth token. If you are testing locally with `scripts/fake-relay.mjs`, either leave `TWILIO_AUTH_TOKEN` empty or set the flag to `false`.

## 5. Point the number at the app

Console → **Phone Numbers → your number → Configure**:

- **A call comes in**: Webhook, `https://your-public-host/voice/inbound`, HTTP POST.
- **Call status changes**: `https://your-public-host/voice/status`.

Outbound calls need nothing set on the number: the app passes its own TwiML URL in the REST call.

## 6. First calls

**Talk to it yourself.** Dial the number. You should hear the demo line greeting, and it should answer questions about the service and take a booking request.

**Make it call a business.** Call your own mobile first, with the app pointed at your number:

```bash
curl -X POST https://your-public-host/api/calls?wait=1 \
  -H "authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' \
  -d '{
    "to": "+2126XXXXXXXX",
    "objective": "book_table",
    "business": { "name": "Test call" },
    "details": { "party_size": 2, "date": "2026-12-30", "time": "20:00", "name": "Zouhir" }
  }'
```

Answer, play the restaurant, and check the result matches what you said.

## 7. What to watch in the logs

| Symptom | Likely cause |
| --- | --- |
| Call connects, silence, then hangup | WebSocket never opened: wrong `PUBLIC_BASE_URL`, or a proxy that does not upgrade `wss` |
| `403` on the handshake | Signature mismatch: `TWILIO_AUTH_TOKEN` wrong, or the URL Twilio signed differs from `PUBLIC_BASE_URL` |
| Error 64110 | The AI/ML addendum was not accepted on the account |
| Error 64102 | Twilio could not reach the WebSocket URL |
| Error 64107 | A message we sent was malformed; the log line before it shows which |
| Greeting plays, then nothing | Model request failed: check `LLM_API_KEY`, `LLM_BASE_URL`, and the logged status code |
| Result `incomplete` every time | The extractor could not find a time or reference; read the transcript in `/r/<id>` |

## 8. Cost control

- One two-minute outbound call: about $0.17.
- Inbound calls on the demo line: $0.07 + $0.0085 per minute.
- Keep `ALLOW_INBOUND_OUTBOUND=false` so a stranger dialling the demo line cannot make the account place calls.
- Set `CALL_TIMEOUT_SECONDS` to cap a call that gets stuck.
