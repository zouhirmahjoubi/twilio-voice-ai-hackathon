# Devpost submission: Call Relay

Status: **draft, not submitted.** Two things have to be true before this goes in: a real call has been placed on a real Twilio number, and the demo video exists. Until then the honest-limits section below stays exactly as it is.

Track: **Track 1, The Voice AI Agent.**

- Repo: https://github.com/zouhirmahjoubi/twilio-voice-ai-hackathon
- Browser demo: https://zouhirmahjoubi.github.io/twilio-voice-ai-hackathon/
- Phone number: none yet. No number has been bought and no account funded, so there is no line for a judge to dial. That is the gap between this draft and a valid entry.

---

## The problem

A lot of real work still ends at a phone call. The restaurant takes bookings by phone and nothing else. The garage quotes by phone. The clinic confirms by phone. An agent that can book online stops at that door: no form, no API, no button.

And the result of a call is not a transcript. A transcript is something a person reads. An agent needs a confirmation reference it can put in a calendar event and quote back to the person it works for.

## What it does

An agent posts a request:

```json
{
  "recipe": "book_slot",
  "to": "+212653926665",
  "profile": "morocco",
  "business": { "name": "Chez Amine" },
  "details": { "party_size": 2, "date": "2027-01-02", "time": "20:00", "name": "Zouhir" },
  "constraints": { "max_price": { "amount": 200, "currency": "MAD" } }
}
```

Call Relay makes the call, holds the conversation out loud, and returns something an agent can act on:

```json
{
  "outcome": "confirmed",
  "success": true,
  "confirmation": { "reference": "R 4 4 7 1", "date": "2027-01-02", "time": "20:00", "party_size": 2, "name": "زهير" },
  "evidence": {
    "reference": { "quote": "Your reference is R four four seven one.", "speaker": "person", "confidence": 0.9 }
  },
  "audit": { "checked": 5, "blanked": [], "hallucination_rate": 0 },
  "badge": "2 m 14 s · $0.19 · p50 response 0.72 s",
  "summary": "تم تأكيد حجز طاولة لشخصين يوم السبت ٢ يناير على الساعة الثامنة مساءً باسم زهير، رقم التأكيد ٤٤٧١.",
  "transcript": ["..."]
}
```

Three fields carry the weight. `confirmation` is the answer. `evidence` is where each answer came from, so a person can check it in one glance instead of reading the call. `audit` is the check that ran before the result left: a reference nobody said is removed, not softened, and a booking whose date and time nothing supports loses `success`.

A person can also dial the number and talk to the same agent. That path exists and has not been run on a live line; it is the first thing I will do when the account is funded.

## How it works

Twilio Conversation Relay owns the telephony, speech-to-text, text-to-speech, turn detection and the media path. This service owns the thinking: it receives transcripts over a WebSocket and sends text back.

The interesting work is not the model call. It is everything that keeps a plausible sentence from becoming a fact:

**One turn at a time.** A caller can speak while the agent is still answering. Turns go through a promise chain, so two replies never interleave and the transcript stays in the order things were said.

**It reads the arrangement back.** Before agreeing, the agent says "Let me read that back: January 2nd, 8 pm, 2, Zouhir. Have I got that right?" and waits. A yes closes the call; a correction keeps it going. A mis-heard time is caught in the moment, not in the result JSON twenty minutes later.

**It refuses to invent.** Every price, clock time and availability statement in a line the model produces is checked against what the person said and what the request already contained. A claim that appears nowhere is corrected out loud, and the result carries the claim under `guardrails`.

**It audits the result.** Each field is checked against the transcript; unsupported values are removed and counted, so a caller can watch a hallucination rate instead of trusting one.

**It knows what answered.** Three things answer a business line, and one prompt that tries to handle all three is mediocre at all three. The first few seconds decide: a person, a menu, or a machine. A menu gets one keypad press at a time and reports a dead end; a voicemail gets one line and a hang-up, never a booking.

**It stops at the caller's ceiling.** With `max_price` set, a price above it does not get negotiated: the agent says it must confirm and call back, ends the call, and returns `needs_approval` with the quote.

**One objective, several numbers.** "Find me a plumber who can come today" is really "call five until one says yes". A chain dials them in order, stops at the first complete result, ranks them by time or price when asked, and can dial the numbers that answered before first.

**Languages, including the one that does not exist.** `language` changes the voice, the transcription language, the greeting, the prompt and the language of the result. `auto` asks the recogniser for every language and answers in the one it hears. A `morocco` profile puts French on the line, understands Darija, and writes the summary in Arabic.

**It is an API an agent can reach.** An MCP server exposes `place_call`, `get_call` and `get_result`, so Claude or Cursor can call it as a tool with no glue code. The result has a published JSON Schema. There is a console at `/app` where a person types a number and watches the result form field by field, and a status page that says whether it is up.

## Challenges

**Models do not behave like a person on a phone.** `openai/gpt-oss-20b` ended the call on the first turn, three times out of three. `gpt-oss-120b` wrote both sides of the dialogue in one message. Small models drift into markdown, which text-to-speech reads out loud as "asterisk". The fixes were prompt discipline, stripping markup per token before it reaches the voice, and speaking only the first paragraph of a reply.

**Arabic, and the voice that does not exist.** Twilio's table lists Modern Standard Arabic and Gulf Arabic. There is no Moroccan Darija voice from either provider, and none in the ElevenLabs documentation either. So the agent understands Darija and speaks MSA, because replying in Darija through an MSA voice would be mispronounced, which is worse than plain MSA. The page says this next to the language picker. Pretending otherwise would be the easiest thing in this project and the most dishonest.

**Making the result survive another language.** Arabic exposed four bugs English never did: a past-date guard reading a parameter that did not exist, an English summary on an Arabic call, a reference spoken as "أربعة أربعة سبعة واحد" instead of 4471, and a translated business name treated as a wrong number. Each is fixed, each has a test, and the golden-transcript suite now runs an Arabic call so it cannot come back.

**Testing without a phone.** No number, no funded account. So the repo has a fake Conversation Relay that opens the same WebSocket and sends the same messages, a simulator that runs a whole call with a model playing the restaurant, thirteen golden transcripts, and 166 tests. The conversation loop is provable without a phone line.

## Accomplishments

- A structured result an agent can act on, with the evidence behind every field and an audit that refuses to let an invented reference through.
- A real Arabic conversation end to end on a public URL: greeting, booking, confirmation, and a result whose name and summary are in Arabic.
- The whole loop testable by anyone who clones the repo: no Twilio account, no model key, no network.
- Honest about what it is not, in the README and in the product: no real call, no Darija voice, no measured end-to-end latency.

## What I learned

The model is the easy part. The work is turn discipline, latency, and refusing to let a plausible sentence become a fact. A booking agent that reports "confirmed" when the restaurant said "we are full" is worse than no agent at all, because someone will drive there.

The second lesson is that a rule in a prompt is a hope. Read-back, the never-invent check and the audit exist because the prompt will not always hold, and because a check on the transcript is a fact you can show someone.

## What is next

- Fund the account, buy one number, make the first real calls, record the demo on a live line.
- Speak French through a real conversation.
- Replace the JSON file with a database, and make the queue survive a restart.
- Measure total turn latency, including speech-to-text, text-to-speech and the phone leg, and publish it against the benchmark numbers.
- If Twilio ever ships an `ar-MA` voice, Darija becomes one line.

## Built with

Node.js, Express, `ws`, Twilio Conversation Relay, TwiML, the Twilio REST API, Groq (`qwen/qwen3.8-27b`), GitHub Pages.

## Honest limits

These are true as of the last commit, and the README says the same:

- **No real call has been placed.** No Twilio number, no funded account. Every run so far used a fake relay, and the model was either a scripted stand-in or a real model called from the browser demo.
- **No Darija voice is offered.** Twilio lists Modern Standard and Gulf Arabic only. Arabic calls are spoken in MSA, and a Darija answer is transcribed approximately.
- **The server's real-model path has not been run.** The provider client is written and tested against a scripted double; the browser demo's Groq runs are real evidence, but from a different code path.
- **Latency is only partly measured.** First-token time is measured per turn; speech-to-text, text-to-speech and the phone leg are not. The numbers that exist are in `docs/latency.md`, with their method.
- **French has not been spoken on a real phone line.** The TwiML, greeting, prompt and tests are in place.
- **Free tiers rate-limit.** Groq's free tier allows about 7,000 input tokens per minute, roughly one full call. The page says so instead of failing quietly.
- `ask_question` shares the booking extraction prompt and is rougher than `book_table`.
- The store is one JSON file. There is a concurrency queue and a retry endpoint, but neither survives a restart, and the chains live in memory.

## Screenshots to use

1. **The Arabic call on the live URL.** The whole conversation in Arabic, with the result panel showing `زهير`, the reference, the date and an Arabic summary. It shows the product working, not a diagram, and it is the thing a competitor's English demo does not have.
2. **The English call on the live URL.** The same page, in the language a judge reads without effort. First in the gallery, with the Arabic one second, where it lands as a surprise rather than a puzzle.
3. **The console at `/app`**, mid-call: the plan compiled, the transcript filling in, the result fields appearing one by one. Caption it as a dry run, because no real call has been placed.

Do not use a screenshot of terminal test output. It proves nothing a judge cannot read in the repo, and it spends a slot better used on the product.
