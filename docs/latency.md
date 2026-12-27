# Latency: what we measure, and what we cannot

An honest number beats a claim. This page says what this project measures, how, and where the measurement stops.

## What the code measures

Every turn records the time from the caller's turn ending to the first token of the agent's reply (`first_token_ms`), and the result carries the p50 and p90 across the call (`result.latency`). `GET /api/status` reports the median across recent calls.

These are the numbers the product reports about itself, taken from the same code path a real call uses.

## What we have measured

| Where | Model | First token |
| --- | --- | --- |
| The browser demo on the live page, three runs | `qwen/qwen3.8-27b` on Groq, `reasoningEffort: low` | 180–400 ms |
| `openai/gpt-oss-20b` on Groq | same prompt | ended the call immediately with `finish_call` (3 of 3 runs); unusable for this task |
| `gpt-oss-120b` on Groq | same prompt | wrote both sides of the dialogue; unusable without the prompt's "say only your own line" rule holding |

Those runs are from this project's own browser demo, on a residential connection, with the model's free tier. They are a starting point, not a benchmark: no confidence intervals, no load, one model per row.

## The public comparison

The ranked list this build follows cites a benchmark range of **4.25 s to 10.12 s** per turn across voice agent configurations (arXiv 2604.04847, as cited in that list). That figure is quoted, not reproduced here: this project has not run that benchmark, and putting our 180–400 ms next to it would compare a model's first token with a whole turn.

What would make the comparison fair, and is not done:

- **Total turn latency**, which includes speech-to-text, the model, text-to-speech and the PSTN leg. Only the model leg is measured here.
- **Barge-in latency**: how long it takes the agent to stop when the caller interrupts. The code aborts the stream on `interrupt`; the delay is not measured.
- **Real phone conditions**: jitter, packet loss and a noisy room. None of that exists in the browser demo.

## What this build cannot measure

The phone leg needs a funded Twilio account. Until one exists, every number on this page is from the browser demo, and the honest statement is: the model leg is fast, the rest is unmeasured.

The README says the same thing in one line, because a latency claim without its method is the kind of number that sounds good and means nothing.
