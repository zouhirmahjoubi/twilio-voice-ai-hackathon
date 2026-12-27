# Audit: what is documented, and whether it is true

Run on 2026-12-27, after thirty-seven build waves. Method: read the README, the demo script and the Devpost draft line by line against the code, the tests and the live page; fix what was wrong; write down what remains unproven.

## Fixed in this pass

| Where | Said | Truth |
| --- | --- | --- |
| README, "Calling it as an agent" | "`npm test` runs 17 tests" | 166 tests |
| README, first-stage checklist | "`npm test`, 130 tests" | 166 tests |
| docs/demo-script.md | "Three of these ran in the tests: 93 of them" | 166 tests |
| docs/devpost-submission.md | "23 tests" | 166 tests |
| docs/devpost-submission.md | "there is no queue or retry around a failed dial" | there is a concurrency queue and a retry endpoint; neither survives a restart, which is what it now says |
| README, "What is a stub" | "the real model path has never run here: no API key was available" | the server's provider path has still not run, but the browser demo has run qwen3.8-27b on Groq; the line now separates the two |
| README, "What is a stub" | (missing) | added: the retention purge is on demand, the MCP server adds no authority, usage and reliability count only remembered calls |

## Checked and true

- **No real call has been placed.** Twilio is unconfigured in every test and on the live page; the status table's three "never run" rows are still accurate.
- **The live URL works.** Re-checked after every wave: the page loads, offers three languages, and its start button is present.
- **The tests run with no account and no network.** 166 tests, `LLM_PROVIDER=mock`, no key, no phone.
- **MIT licence, public repo, English throughout.** GitHub reports the licence as MIT; the repo description now describes the product rather than the build plan.
- **The result schema matches the results.** `src/schema.js` validates every result the tests produce, and the schema is served at `/api/schema`.
- **Twilio audio recording is off** (`Record: "false"` in the dialer), so the retention and consent text talk about transcripts, not audio.

## Documented and still unproven

These are stated as unproven wherever they appear, and this list is the short version:

1. **A real phone call.** Every phone-leg behaviour (outbound dial, answering machine detection, the inbound demo line, hold detection on a real line) is written and unexercised. Needs a funded Twilio account.
2. **A real model in the server.** The provider client is written and tested against a scripted double; the browser demo's Groq runs are the only real-model evidence, and they are not this code path.
3. **Total turn latency.** Only the model's first token is measured. Speech-to-text, text-to-speech and the PSTN leg are not.
4. **Darija.** No Darija voice exists on Twilio; the profile says so and the call runs in French or MSA.

## How this stays true

The three checks that catch a documentation lie are mechanical, so they run every wave: the test count in the README is compared with `npm test` output, the live URL is loaded in a browser after every push, and anything unverified is written as a stub in the same commit that adds it.
