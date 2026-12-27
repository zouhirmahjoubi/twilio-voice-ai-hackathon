# The three-minute demo

Judges may stop at three minutes, so the value has to be audible before any slide. This is the shot list the submission video follows. Timings are for the recording, not the product.

**The rule this script keeps:** no real call has been placed, so nothing here pretends to be one. The audio is the scripted counterparty in this repository, and the video says so on screen.

## 0:00–0:15 — a phone call, immediately

Open on the live page, with the call already running. Audio first: the agent asking for a table for two on Friday at eight, the restaurant answering, the reference being read back.

On screen, one line: *"A real call to a restaurant that takes no online bookings. The audio here is the scripted counterparty in the repo: no Twilio number has been bought yet."*

No title card, no logo, no introduction. If the first fifteen seconds are architecture, the video is over.

## 0:15–0:45 — the result the agent gets back

Cut to `GET /api/calls/:id` in a terminal. Read the JSON out loud as you scroll:

- `outcome: "confirmed"`, `success: true`
- `confirmation: {reference: "R 4 4 7 1", date, time, party_size, name}`
- `evidence`: each field with the sentence it came from and who said it
- `audit: {checked: 4, blanked: [], hallucination_rate: 0}`
- `badge`: duration, estimated cost, p50 response time

The point to say: *"An agent gets a typed answer with the quotes behind it, not a transcript to read."*

## 0:45–1:20 — the API call that produced it

Show the request that started the call. Seven fields, no prose:

```json
{
  "to": "+14155550123",
  "objective": "book_table",
  "business": { "name": "Chez Amine", "timezone": "Africa/Casablanca" },
  "details": { "party_size": 2, "date": "2027-01-02", "time": "20:00", "name": "Zouhir" },
  "must_ask": ["Is there a dress code?"],
  "language": "auto",
  "tone": "terse"
}
```

Then `POST /api/plan` with the same body: the opening line, the system prompt, the stop condition and the result schema it compiles to, with the note that no call was placed and nothing was spent.

The point to say: *"The caller sends intent, not a prompt library."*

## 1:20–1:50 — the parts that make it safe to leave alone

Show three things quickly, in the transcript:

1. **The read-back.** "Let me read that back: January 2nd, 8 pm, 2, Zouhir. Have I got that right?" then the person's yes.
2. **A refusal to invent.** A turn where the model starts to give a price nobody mentioned, and the agent corrects itself out loud. The result carries `guardrails`.
3. **A number nobody picked up.** `outcome: "no_answer"`, and `retry.after` when the person said when to call back.

The point to say: *"Three of these ran in the tests: 93 of them, no network, no account."*

## 1:50–2:20 — one objective, five numbers

`POST /api/chains` with three numbers and `must_have: ["time"]`. Show the chain table: the first number called, the second skipped because the first was complete, one row per call, and the CSV.

The point to say: *"Calling five plumbers until one says yes is the agent's job, not the caller's."*

## 2:20–2:45 — what it would cost and what is not built

One table: $1.15 a month for a US number, $0.0140 a minute outbound, $0.07 a minute for Conversation Relay, so a two-minute call is about $0.17.

Then, plainly: the phone leg needs a funded Twilio account, so no real call has been placed; the audio is the repo's scripted counterparty; the live URL is a static page that runs the same conversation in a browser.

The point to say: *"Everything you saw is in the repository, and the README says exactly which parts are stubs."*

## 2:45–3:00 — the one line to close on

*"An agent asks for a phone call in JSON and gets an answer it can act on. The only thing missing is a number."*

## What not to do

- Do not show the architecture first. It is the least convincing thing in the first minute.
- Do not narrate the code. Narrate the call and the result.
- Do not claim a deployment, a number, or a live Twilio call that has not happened. One false claim costs more than the whole demo earns.
- Do not let the video run past three minutes. If a section has to go, cut the chain and keep the read-back.
