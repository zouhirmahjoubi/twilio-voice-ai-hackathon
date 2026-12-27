# Devpost submission draft: Call Relay

Status: **draft, not submitted.** Two things must be true before this goes in: a real call has to have been placed on a real Twilio number, and the demo video has to exist. The text below says plainly what is not true yet, and those lines come out only when they stop being true.

Track: **Track 1, The Voice AI Agent.**

Links:
- Repo: https://github.com/zouhirmahjoubi/twilio-voice-ai-hackathon
- Browser demo: https://zouhirmahjoubi.github.io/twilio-voice-ai-hackathon/
- Phone number: none yet. No number has been bought and no account funded, so there is no line for a judge to dial. This is the gap between this draft and a valid entry.

---

## Inspiration

A small restaurant takes bookings by phone and nothing else. An agent that can book a table online stops at that door: there is no form, no API, no button. The last mile of a lot of real work is a phone call, and agents cannot make one.

The second thing that started this: I am a teacher in Morocco, and the businesses an agent would want to call here are in Darija, French, or both. Most voice agent demos are in English. So the question was not only whether an agent could hold a phone conversation, but whether it could do it here.

## What it does

An agent posts a structured request:

```json
{
  "to": "+14155550123",
  "objective": "book_table",
  "language": "ar",
  "business": { "name": "Chez Amine" },
  "details": { "party_size": 2, "date": "2027-01-02", "time": "20:00", "name": "Zouhir" }
}
```

Call Relay places a real call, holds the conversation out loud with whoever answers, and returns:

```json
{
  "outcome": "confirmed",
  "success": true,
  "confirmation": {
    "reference": "4471",
    "date": "2027-01-02",
    "time": "20:00",
    "party_size": 2,
    "name": "زهير"
  },
  "summary": "تم تأكيد حجز طاولة لشخصين يوم السبت ٢ يناير على الساعة الثامنة مساءً باسم زهير، رقم التأكيد ٤٤٧١.",
  "transcript": ["..."],
  "cost": { "total_usd": 0.1356 }
}
```

The point is the last field of that object: a **confirmation reference**. An agent does not need a transcript, it needs something it can put in a calendar event and quote back to the person it works for. `4471` is that thing.

A person can also dial the number and talk to the same agent, which is how you see the voice working without writing a line of code.

## How I built it

Twilio Conversation Relay does the telephony, speech to text, text to speech, turn detection and the media path. This service does the thinking: it receives transcripts over a WebSocket and sends back text.

The interesting parts are not the model call. They are:

**Turn discipline.** Callers talk over agents, and a second utterance can arrive while the first is still being answered. Turns are queued through a promise chain so two replies can never interleave and the transcript stays in the order things were said. Tests assert that no two consecutive turns have the same speaker.

**Barge-in.** When the caller interrupts, an AbortController kills the model stream and the partial line is recorded as an interrupted agent turn. The next utterance continues with that in history.

**Latency.** The greeting is spoken by TwiML, before the WebSocket even opens, so the first thing a person hears is not waiting on a model. If the model has not produced a token in 900 ms, the agent says "One moment." History is trimmed to eight turns so the prompt does not grow through the call.

**Two routes to a result.** The model can call a `finish_call` tool during the call. If it never does, a second pass reads the transcript and extracts the same shape. The tool call wins where they disagree, because it was written while the person was still on the line. Both end in one normaliser, so the API contract does not move.

**Honesty in the result.** `success` is derived from `outcome`, never read from the model, so a model that says "success: true" about a refusal cannot produce a success. And a `confirmed` booking with no time and no reference is downgraded to `incomplete`, because that combination is a hallucination far more often than a booking.

**Languages.** `language` is part of the request and changes the TwiML voice and transcription language, the greeting, the prompt and the language of the result. Arabic gets Google `ar-XA`, French gets `fr-FR`.

**The browser demo** is not a mock of the product. It imports the same session, agent, prompts and result modules and runs them in the page against the visitor's own model key, so a judge can hold the whole call with no Twilio account and no server.

Smaller decisions: no Twilio SDK (TwiML as a string, one `fetch` to the REST API, HMAC-SHA1 for signature validation), two dependencies total, answering machine detection before the relay starts, and `X-Twilio-Signature` checked on the WebSocket handshake so a stranger who learns the URL cannot open a session.

## Challenges

**Models do not naturally behave like a person on a phone.** `openai/gpt-oss-20b` ended the call on the first turn with `finish_call` three times out of three. `gpt-oss-120b` wrote both sides of the dialogue in one message. Small models also drift into markdown, which text to speech reads out loud as "asterisk". The fixes were prompt discipline, stripping markup per token before it reaches TTS, and speaking only the first paragraph of a reply.

**Arabic, and the voice that does not exist.** In Twilio's voice table, Arabic is Modern Standard (Google `ar-XA`) or Gulf (Amazon Polly `ar-AE`). No Moroccan Darija voice is listed by either provider, and none appears in Twilio's documentation for ElevenLabs voices either. So the agent speaks MSA, understands Darija, and answers in MSA, because replying in Darija through an MSA voice would be mispronounced, which is worse than plain MSA. The page says this next to the language picker. Pretending otherwise would be the easiest thing in this project and the most dishonest.

**Making the result survive translation.** Arabic exposed four bugs that English never did: a past-date guard reading a parameter that did not exist, an English summary on an Arabic call, a reference spoken as "أربعة أربعة سبعة واحد" instead of 4471, and a restaurant answering with a translated name being treated as a wrong number. Each one is fixed and each one has a test.

**Testing without a phone.** No number, no funded account. So the repo has a fake Conversation Relay that opens the same WebSocket and sends the same messages, a simulator that runs a whole call with a model playing the restaurant, and 166 tests. The conversation loop is provable without a phone line.

## Accomplishments

- A structured result an agent can act on, with the confirmation reference and a guard that refuses to invent success.
- A real Arabic conversation, end to end, on a public URL: greeting, booking, confirmation, and a result whose name and summary are in Arabic.
- The whole loop testable with no Twilio account, by anyone who clones the repo.

## What I learned

The model is the easy part. The work is turn discipline, latency, and refusing to let a plausible sentence become a fact. A booking agent that reports "confirmed" when the restaurant said "we are full" is worse than no agent at all, because someone will drive there.

## What is next

- Fund an account, buy one number, make the first real calls, and record the demo on a live line.
- French through a real conversation. It is wired and tested, not yet spoken on a live run.
- A queue and a database instead of one JSON file.
- Transcript redaction and retention, because phone calls carry personal data.
- If Twilio ever ships an `ar-MA` voice, Arabic becomes Darija in one line.

## Built with

Node.js, Express, `ws`, Twilio Conversation Relay, TwiML, the Twilio REST API, Groq (`qwen/qwen3.8-27b`), GitHub Pages.

## Honest limits

- **No real call has been placed.** No Twilio number, no funded account. Every run so far used a fake relay and, for the model, either a scripted stand-in or a real model in the browser demo.
- **No Darija voice is offered.** Twilio's table lists Modern Standard and Gulf Arabic only. Arabic calls are spoken in MSA.
- **French has not been through a real conversation.** The TwiML, greeting, prompt and tests are in place; the live run is not done.
- **Free tiers rate-limit.** Groq's free tier allows about 7,000 input tokens per minute, which is roughly one full call. The page says so instead of failing quietly.
- `ask_question` shares the booking extraction prompt and is rougher than `book_table`.
- The store is one JSON file. There is a queue for concurrency and a retry endpoint, but neither survives a restart: the queue and the chains live in memory.

## Screenshots to use

1. **The Arabic call on the live URL.** The whole conversation in Arabic, with the result panel showing `زهير`, `4471`, `2027-01-02` and an Arabic summary. This is the one that cannot be faked by a competitor and it shows the product working, not a diagram.
2. **The English call on the live URL.** The same page, same flow, in the language a judge reads without effort. Put this first in the gallery; put the Arabic one second, where it lands as a surprise rather than a puzzle.
3. Optional third: **the server result page** (`/r/<id>`), which shows the transcript, the cost estimate and the raw JSON in one view. Use it only with a caption saying it came from the scripted test run, since no real call has been placed.

Do not use a screenshot of the terminal test output. It proves nothing a judge cannot read in the repo, and it spends a slot better used on the product.
