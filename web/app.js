/**
 * The browser demo. It is not a re-implementation: it imports the same session
 * engine, the same agent, the same prompts and the same result normalisation
 * that the phone line uses, and swaps the phone for a text box.
 *
 * The visitor's own model key stays in this tab. It is sent to the model
 * endpoint they choose and nowhere else.
 */
import { CallSession } from '../src/relay/session.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { createChatCompletionsClient } from '../src/llm-client.js';
import { parseCallRequest } from '../src/result.js';
import { LANGUAGES, languageProfile } from '../src/languages.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const DEFAULT_MODEL = 'qwen/qwen3.8-27b';

let call = null;

class MemoryStore {
  constructor(job) { this.job = job; }
  create(data) { this.job = { ...this.job, ...data }; return this.job; }
  get() { return this.job; }
  update(_id, patch) { Object.assign(this.job, patch); return this.job; }
  appendTranscript() { /* the session already keeps the transcript */ }
  list() { return [this.job]; }
}

class BrowserSink {
  constructor({ onToken, onAgentEnd, onDigits }) {
    this.onToken = onToken;
    this.onAgentEnd = onAgentEnd;
    this.onDigits = onDigits;
  }
  send(message) {
    if (message.type === 'text') {
      if (message.token) this.onToken(message.token);
      if (message.last) this.onAgentEnd();
      return;
    }
    if (message.type === 'sendDigits') this.onDigits(message.digits);
  }
  sendDigits(digits) { this.onDigits(digits); }
  end() {}
  close() {}
}

function buildRequest() {
  return {
    language: $('f-language').value,
    to: '+14155550123',
    objective: 'book_table',
    business: { name: $('f-business').value.trim() || null },
    details: {
      party_size: Number($('f-party').value) || null,
      date: $('f-date').value.trim() || null,
      time: $('f-time').value.trim() || null,
      name: $('f-name').value.trim() || null,
    },
    constraints: { accept_alternative_time: $('f-alternatives').checked },
  };
}

function setStatus(text, cls = 'gray') {
  $('status').className = `pill ${cls}`;
  $('status').textContent = text;
}

function addMessage(who, text) {
  const el = document.createElement('div');
  el.className = `msg ${who}`;
  const tag = document.createElement('span');
  tag.className = `tag ${who}`;
  tag.textContent = who === 'agent' ? 'Agent, on the call' : 'You, the business';
  el.append(tag, document.createTextNode(text));
  $('log').append(el);
  el.scrollIntoView({ block: 'nearest' });
  return el;
}

async function startCall() {
  const key = $('key').value.trim();
  if (!key) {
    setStatus('Paste a model API key first', 'bad');
    $('key').focus();
    return;
  }
  const parsed = parseCallRequest(buildRequest());
  if (!parsed.ok) {
    setStatus(parsed.errors[0], 'bad');
    return;
  }

  $('log').innerHTML = '';
  $('result').innerHTML = '';
  const profile = languageProfile($('f-language').value);
  $('log').dir = profile.dir;
  $('start').disabled = true;
  $('hangup').disabled = false;
  $('composer').hidden = false;
  $('say').value = '';
  setStatus('Dialling…', 'wait');

  const llm = createChatCompletionsClient({
    provider: 'openai',
    apiKey: key,
    baseUrl: $('base-url').value.trim() || DEFAULT_BASE_URL,
    model: $('model').value.trim() || DEFAULT_MODEL,
    maxTokens: 200,
    temperature: 0.5,
    timeoutMs: 30000,
    reasoningEffort: $('reasoning').value.trim() || undefined,
  });

  const job = {
    id: `sim_${Math.random().toString(36).slice(2, 10)}`,
    request: parsed.request,
    direction: 'outbound',
    transcript: [],
    twilio: {},
  };
  const store = new MemoryStore(job);

  let bubble = null;
  const sink = new BrowserSink({
    onToken: (token) => {
      if (!bubble) {
        bubble = addMessage('agent', '');
        setStatus('Agent is speaking…', 'wait');
      }
      bubble.lastChild.textContent += token;
    },
    onAgentEnd: () => { bubble = null; },
    onDigits: (digits) => addMessage('agent', `[pressed ${digits}]`),
  });

  const agent = createOutboundAgent({
    job,
    llm,
    config: { callTimeoutSeconds: 240 },
    logger: console,
    onFinished: (result) => showResult(result, job),
  });

  // A browser has no phone keypad, so the agent gets no DTMF tool here.
  agent.tools = agent.tools.filter((tool) => tool.function.name !== 'press_digits');

  call = new CallSession({
    job,
    agent,
    llm,
    sink,
    config: { callTimeoutSeconds: 240 },
    store,
    logger: console,
    onFinished: agent.onFinished,
    onError: (message) => {
      const note = document.createElement('p');
      note.className = 'hint';
      note.textContent = message;
      $('log').append(note);
      if (message.includes('rate-limiting')) setStatus('Model rate limit, wait a minute', 'bad');
    },
  });

  await call.start();
  setStatus('Your turn: answer the phone', 'ok');
  $('say').focus();
}

async function send() {
  const text = $('say').value.trim();
  if (!text) return;
  if (!call || call.finished) {
    setStatus('Start a new call first', 'bad');
    return;
  }
  addMessage('you', text);
  $('say').value = '';
  setStatus('Agent is thinking…', 'wait');
  await call.onPrompt(text);
  if (!call.finished) setStatus('Your turn', 'ok');
}

async function hangUp() {
  if (!call || call.finished) return;
  setStatus('Hanging up…', 'wait');
  await call.finish('caller_hangup');
}

function showResult(result, job) {
  const profile = languageProfile(result.language);
  $('result').dir = profile.dir;
  $('composer').hidden = true;
  $('hangup').disabled = true;
  $('start').disabled = false;
  setStatus(result.success ? 'Confirmed' : `Ended: ${result.outcome}`, result.success ? 'ok' : 'bad');

  const rows = [
    ['Reference', result.confirmation.reference],
    ['Date', result.confirmation.date],
    ['Time', result.confirmation.time],
    ['Party size', result.confirmation.party_size],
    ['Name', result.confirmation.name],
  ].filter(([, value]) => value != null && value !== '');

  const alternatives = result.alternatives?.length
    ? `<p style="margin:10px 0 0"><strong>Offered instead:</strong> ${result.alternatives
        .map((alt) => [alt.date, alt.time, alt.note].filter(Boolean).join(' · '))
        .join('; ')}</p>`
    : '';

  $('result').innerHTML = `
    <h2>Structured result</h2>
    <div class="panel">
      <p style="margin:0 0 8px">
        <span class="pill ${result.success ? 'ok' : 'bad'}">${result.success ? 'success' : result.outcome}</span>
        <span class="muted">outcome: ${escapeHtml(result.outcome)}</span>
      </p>
      <p style="margin:0 0 10px" dir="auto">${escapeHtml(result.summary ?? '')}</p>
      <p class="hint" style="margin:0 0 8px">Language: ${escapeHtml(profile.label)}${profile.note ? ' · see the note above' : ''}</p>
      ${rows.length ? `<dl class="grid">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>` : ''}
      ${alternatives}
      <p class="hint" style="margin:12px 0 0">
        ${result.transcript.length} turns · ${result.duration_seconds}s · model ${escapeHtml(result.model ?? 'unknown')}
      </p>
      <div class="row" style="margin-top:14px">
        <button id="copy">Copy JSON</button>
        <button id="download">Download JSON</button>
      </div>
    </div>
    <h2>Transcript</h2>
    <div class="panel">${result.transcript
      .map(
        (turn) =>
          `<div class="msg ${turn.role === 'agent' ? 'agent' : 'you'}" dir="auto"><span class="tag ${turn.role === 'agent' ? 'agent' : 'you'}">${
            turn.role === 'agent' ? 'Agent' : 'You'
          }</span>${escapeHtml(turn.text)}</div>`,
      )
      .join('')}</div>
    <details class="panel"><summary>Raw JSON</summary><pre id="json">${escapeHtml(JSON.stringify(result, null, 2))}</pre></details>
  `;

  $('copy').addEventListener('click', async () => {
    await navigator.clipboard.writeText(JSON.stringify(result, null, 2));
    $('copy').textContent = 'Copied';
  });
  $('download').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${job.id}.json`;
    link.click();
    URL.revokeObjectURL(url);
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

$('start').addEventListener('click', startCall);
$('hangup').addEventListener('click', hangUp);
$('send').addEventListener('click', send);
$('say').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    send();
  }
});

for (const [code, profile] of Object.entries(LANGUAGES)) {
  const option = document.createElement('option');
  option.value = code;
  option.textContent = `${profile.label} — ${profile.native}`;
  $('f-language').append(option);
}
const savedLanguage = localStorage.getItem('callrelay.language');
if (savedLanguage && LANGUAGES[savedLanguage]) $('f-language').value = savedLanguage;
$('f-language').addEventListener('change', () => {
  localStorage.setItem('callrelay.language', $('f-language').value);
  showLanguageNote();
});
showLanguageNote();

function showLanguageNote() {
  const profile = languageProfile($('f-language').value);
  $('lang-note').textContent = profile.note ?? '';
  $('lang-note').hidden = !profile.note;
}

$('base-url').value = localStorage.getItem('callrelay.baseUrl') || DEFAULT_BASE_URL;
$('model').value = localStorage.getItem('callrelay.model') || DEFAULT_MODEL;
for (const id of ['base-url', 'model']) {
  $(id).addEventListener('change', () => {
    localStorage.setItem(`callrelay.${id === 'base-url' ? 'baseUrl' : 'model'}`, $(id).value.trim());
  });
}
setStatus('Not started');
