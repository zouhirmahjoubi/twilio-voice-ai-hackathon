# Twilio Voice AI Hackathon

Working repo for an entry to the **Twilio Voice AI Hackathon** ("Build AI agents people actually want to talk to").

- Event page: https://twilio.devpost.com/
- Sponsor: Twilio. Administrator: Devpost.
- Status: idea not chosen yet. Everything below is the rule set the build has to fit.

## What the event is

An online hackathon where entrants build a real-time voice AI agent that answers a real phone call and holds a natural conversation. Twilio handles the telephony and the voice layer (speech recognition, text-to-speech, turn-taking); the entrant brings the LLM and the agent logic. Prize pool: $30,000 in cash.

## Deadline

- Event timezone: Pacific Time. **January 25, 2027, 5:00 PM PST** (UTC-8).
- Same moment in UTC: **January 26, 2027, 01:00 UTC**.
- Same moment in Morocco (Africa/Casablanca, UTC+0): **January 26, 2027, 01:00**.

Other dates, converted the same way:

| What | Pacific Time | UTC | Casablanca |
| --- | --- | --- | --- |
| Submission period opens | Dec 1, 2026, 9:00 AM PST | Dec 1, 2026, 17:00 | Dec 1, 2026, 17:00 |
| Promo-code request deadline | Jan 22, 2027, 12:00 PM PST | Jan 22, 2027, 20:00 | Jan 22, 2027, 20:00 |
| **Submission deadline** | **Jan 25, 2027, 5:00 PM PST** | **Jan 26, 2027, 01:00** | **Jan 26, 2027, 01:00** |
| Judging period | Feb 4, 2027, 9:00 AM PST to Feb 16, 2027, 5:00 PM PST | Feb 4, 17:00 to Feb 17, 01:00 | same as UTC |
| Winners announced | Feb 19, 2027, 2:00 PM PST | Feb 19, 2027, 22:00 | Feb 19, 2027, 22:00 |

## Tracks

Pick one track per submission.

- **Track 1: The Voice AI Agent.** An AI agent or automated phone hotline that does real work. Connect an AI orchestrator to a Twilio phone number: a hands-free dispatcher, a booking or support hotline, a workflow that starts with a phone call.
- **Track 2: The Voice-First NPC.** A persona, character or fictional entity that comes to life over a live call and reacts to what the caller says.

## Rules that constrain the build

- **Stack:** Twilio Conversation Relay or Twilio Agent Connect (recommended), or Media Streams, or Elastic SIP Trunking. Nothing else qualifies.
- **It has to take a real call:** a phone number judges can dial, or a hosted trigger for an outbound call to a judge's number, plus login credentials if the app sits behind a login.
- **It has to work as shown:** installable, running consistently, functioning as the video and description say.
- **It has to stay free and available** for judging, testing and evaluation until the judging period ends (February 16, 2027).
- **New, or significantly changed:** a project that existed before December 1, 2026 is only allowed if it was significantly modified after that date, and the submission must explain what was updated.
- **Public repo** on GitHub, GitLab or Bitbucket, with an open-source licence that is detectable and visible at the top of the repo page (the About section).
- **Demo video under 3 minutes**, public on YouTube, showing the project running; judges need not watch past 3 minutes. No third-party trademarks or copyrighted music without permission.
- **Written description:** what the agent does, who it is for, how it uses Twilio.
- **English**, or an English translation of the video, description and testing instructions.
- **Original work, solely owned** by the entrant. Third-party APIs and SDKs must be licensed for this use. No funding or preferential support from Twilio or Devpost.
- One project can win at most one prize. Several submissions are allowed if each is substantially different.

Judging, equally weighted: Technological Implementation, Design, Potential Impact, Innovation/Idea, Presentation. A pass/fail first stage checks the project fits the theme and really uses the required APIs.

## What it costs

- Entering costs nothing. No purchase or payment is necessary, and paying does not improve the odds.
- A free Twilio trial account needs no credit card, includes 75 voice minutes, and expires 30 days after sign-up. Conversation Relay is not available on trial accounts.
- One $25 Twilio promo code can be requested by January 22, 2027, first-come while supplies last; fulfilment is paused December 23, 2026 to January 4, 2027. It expires at the submission deadline.
- Beyond the trial units and the promo credit, Twilio usage is paid, and a phone number is a paid item. Expect a small real spend on the number and call time.

## Not stated in the rules

- **No maximum team size.** Teams are allowed and must appoint one Representative; no cap on members appears anywhere.
- **No student requirement** and no age limit beyond the age of majority where the entrant lives (18 in Morocco).
- **No commit-history check.** The test is simply new, or significantly modified after December 1, 2026.

## Idea

> _Placeholder. Not chosen yet._

## Plan skeleton

- [ ] Choose the track and the idea in one sentence: who calls, and what the agent does for them.
- [ ] Open the Twilio account, request the promo code, buy a number with voice.
- [ ] Pick the orchestrator (OpenAI, Anthropic or Gemini) and a Twilio starter kit.
- [ ] Build the minimum call flow: answer, greet, do one real task, hang up cleanly.
- [ ] Handle interruptions, latency and errors before adding any feature.
- [ ] Deploy where the number can reach it, and keep it up until February 16, 2027.
- [ ] Call it from a second phone and time the round trip.
- [ ] Record a sub-3-minute demo with a live call in the first 10 to 15 seconds.
- [ ] Write the description, add the number or the outbound trigger, submit on Devpost.
- [ ] Keep this README and the licence current.

## Licence

MIT. See [LICENSE](LICENSE).

Rules summary in more detail: [docs/rules-summary.md](docs/rules-summary.md). Source: the official rules at https://twilio.devpost.com/rules and the event page at https://twilio.devpost.com/, read December 27, 2026.
