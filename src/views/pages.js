// Server-rendered HTML. No build step, no framework: what you see is what runs.

const css = `
:root { color-scheme: dark; --bg:#0b0f14; --panel:#131a22; --line:#22303d; --text:#e6edf3; --muted:#8b9bab; --accent:#f22f46; --ok:#2ea043; --warn:#d29922; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:16px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
a { color:#7cc4ff; }
.wrap { max-width: 940px; margin: 0 auto; padding: 40px 20px 80px; }
h1 { font-size: 30px; margin: 0 0 6px; letter-spacing:-0.02em; }
h2 { font-size: 18px; margin: 32px 0 10px; }
p.lede { color:var(--muted); margin:0 0 28px; }
.panel { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:18px 20px; margin:14px 0; }
.pill { display:inline-block; padding:3px 10px; border-radius:999px; font-size:13px; font-weight:600; letter-spacing:0.01em; }
.pill.ok { background:rgba(46,160,67,.16); color:#6fdc8c; border:1px solid rgba(46,160,67,.4); }
.pill.bad { background:rgba(242,47,70,.14); color:#ff8b9a; border:1px solid rgba(242,47,70,.4); }
.pill.wait { background:rgba(210,153,34,.14); color:#e3b341; border:1px solid rgba(210,153,34,.4); }
.pill.gray { background:rgba(139,155,171,.14); color:#b6c2ce; border:1px solid rgba(139,155,171,.35); }
.grid { display:grid; grid-template-columns: 160px 1fr; gap:6px 16px; margin:12px 0 0; }
.grid dt { color:var(--muted); }
.grid dd { margin:0; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13.5px; }
pre { background:#0d1319; border:1px solid var(--line); border-radius:10px; padding:14px; overflow:auto; }
table { width:100%; border-collapse:collapse; font-size:14px; }
th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
th { color:var(--muted); font-weight:600; }
.turn { padding:8px 0; border-bottom:1px solid var(--line); }
.turn:last-child { border-bottom:0; }
.who { font-size:12px; text-transform:uppercase; letter-spacing:0.08em; color:var(--muted); }
.who.agent { color:#7cc4ff; }
.who.person { color:#e3b341; }
time { color:var(--muted); font-size:12px; margin-left:8px; }
.muted { color:var(--muted); }
`;

function layout(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escape(title)}</title>
<style>${css}</style>
</head>
<body><div class="wrap">
${body}
</div></body>
</html>`;
}

export function indexPage({ runtime, calls, baseUrl }) {
  const twilio = runtime.twilio_configured
    ? `<span class="pill ok">configured</span>`
    : `<span class="pill bad">not configured</span>`;
  const model = runtime.llm.provider === 'mock'
    ? `<span class="pill wait">mock (no real model)</span>`
    : `<span class="pill ok">${escape(runtime.llm.model)}</span>`;

  const rows = calls.length
    ? calls
        .map(
          (job) => `<tr>
  <td><a href="/r/${escape(job.id)}">${escape(job.id)}</a></td>
  <td>${escape(job.direction ?? 'outbound')}</td>
  <td>${statusPill(job.status)}</td>
  <td>${escape(job.request?.to ?? job.twilio?.from ?? '')}</td>
  <td class="muted">${escape((job.created_at ?? '').replace('T', ' ').slice(0, 19))}</td>
</tr>`,
        )
        .join('')
    : `<tr><td colspan="5" class="muted">No calls yet.</td></tr>`;

  return layout(
    'Call Relay — a phone API for AI agents',
    `<h1>Call Relay</h1>
<p class="lede">A phone API for agents. Send a structured request, get a real phone call, get a structured result back.</p>

<div class="panel">
  <strong>Agent &rarr; request &rarr; real call &rarr; structured result</strong>
  <pre>curl -X POST ${escape(baseUrl)}/api/calls \\
  -H 'content-type: application/json' \\
  -d '{
    "to": "+14155550123",
    "objective": "book_table",
    "business": { "name": "Chez Amine" },
    "details": { "party_size": 2, "date": "2026-01-02", "time": "20:00", "name": "Zouhir" }
  }'</pre>
  <span class="muted">Returns 202 with a <code>call_id</code>, or pass <code>"wait": true</code> to hold the request until the result is ready.</span>
  <p style="margin:14px 0 0"><a href="/simulator"><strong>Try it in the browser &rarr;</strong></a> <span class="muted">no phone, no number: you play the restaurant, the agent calls you.</span></p>
</div>

<h2>Runtime</h2>
<div class="panel">
  <dl class="grid">
    <dt>Twilio</dt><dd>${twilio}</dd>
    <dt>Model</dt><dd>${model}</dd>
    <dt>Public URL</dt><dd><code>${escape(runtime.public_base_url)}</code></dd>
    <dt>WebSocket</dt><dd><code>${escape(runtime.websocket_url)}</code></dd>
    <dt>Signature check</dt><dd>${runtime.signature_validation ? 'on' : 'off'}</dd>
    <dt>API key</dt><dd>${runtime.api_key_required ? 'required' : 'not required'}</dd>
    <dt>Dial from the demo line</dt><dd>${runtime.inbound_can_dial_out ? 'allowed' : 'off (files the request only)'}</dd>
  </dl>
</div>

<h2>Recent calls</h2>
<div class="panel">
  <table>
    <thead><tr><th>Call</th><th>Direction</th><th>Status</th><th>Number</th><th>Created</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</div>`,
  );
}

export function resultPage({ job, runtime }) {
  const result = job.result;
  const pending = !result;
  const refresh = pending ? '<meta http-equiv="refresh" content="3" />' : '';

  const confirmation = result?.confirmation ?? {};
  const confirmationRows = [
    ['Reference', confirmation.reference],
    ['Date', confirmation.date],
    ['Time', confirmation.time],
    ['Party size', confirmation.party_size],
    ['Name', confirmation.name],
  ]
    .filter(([, value]) => value != null && value !== '')
    .map(([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`)
    .join('');

  const alternatives = result?.alternatives?.length
    ? `<h2>Alternatives offered</h2><div class="panel"><ul>${result.alternatives
        .map((alt) => `<li>${escape([alt.date, alt.time, alt.note].filter(Boolean).join(' · '))}</li>`)
        .join('')}</ul></div>`
    : '';

  const transcript = (job.transcript ?? []).length
    ? (job.transcript ?? [])
        .map(
          (entry) => `<div class="turn">
  <span class="who ${entry.role === 'agent' ? 'agent' : entry.role === 'person' ? 'person' : ''}">${escape(entry.role)}</span>
  <time>${escape((entry.at ?? '').slice(11, 19))}</time>
  <div dir="auto">${escape(entry.text)}</div>
</div>`,
        )
        .join('')
    : '<p class="muted">No speech recorded yet.</p>';

  const cost = result?.cost
    ? `<div class="panel">
  <dl class="grid">
    <dt>Duration</dt><dd>${escape(result.duration_seconds)}s</dd>
    <dt>Conversation Relay</dt><dd>$${escape(result.cost.conversation_relay_usd)}</dd>
    <dt>Voice</dt><dd>$${escape(result.cost.voice_usd)}</dd>
    <dt>Model</dt><dd>${result.cost.llm_usd == null ? 'not counted' : `$${escape(result.cost.llm_usd)}`}</dd>
    <dt>Estimated total</dt><dd>$${escape(result.cost.total_usd)}</dd>
  </dl>
  <p class="muted">${escape(result.cost.note)}</p>
</div>`
    : '';

  return layout(
    `Call ${job.id}`,
    `${refresh}
<p><a href="/">&larr; all calls</a></p>
<h1>${escape(job.id)} ${statusPill(job.status)}</h1>
<p class="lede">${escape(job.request?.objective ?? job.direction ?? '')} ${job.request?.to ? `&rarr; ${escape(job.request.to)}` : ''}${job.request?.language ? ` &middot; ${escape(job.request.language)}` : ''}</p>

${
  pending
    ? `<div class="panel"><strong>Call in progress.</strong> This page refreshes every few seconds. The structured result appears here as soon as the call ends.</div>`
    : `<div class="panel">
  <p style="margin:0 0 8px">${result.success ? '<span class="pill ok">success</span>' : `<span class="pill bad">${escape(result.outcome)}</span>`}</p>
  ${result.badge ? `<p class="muted" style="margin:0 0 8px">${escape(result.badge)}</p>` : ''}
  <p style="margin:0" dir="auto">${escape(result.summary ?? 'No summary.')}</p>
  ${confirmationRows ? `<dl class="grid">${confirmationRows}</dl>` : ''}
  ${result.confidence != null ? `<p class="muted" style="margin:12px 0 0">Extraction confidence ${escape(result.confidence)} · source: ${escape(result.extraction ?? 'unknown')}</p>` : ''}
</div>`
}
${alternatives}
${job.error ? `<h2>Error</h2><div class="panel"><code>${escape(job.error)}</code></div>` : ''}

<h2>Transcript</h2>
<div class="panel">${transcript}</div>

${cost}

<h2>Structured result</h2>
<div class="panel"><pre>${escape(JSON.stringify(result ?? { status: job.status }, null, 2))}</pre></div>`,
  );
}

export function notFoundPage(what = 'Page') {
  return layout('Not found', `<h1>${escape(what)} not found</h1><p><a href="/">&larr; back</a></p>`);
}

export function statusPill(status) {
  const map = {
    completed: 'ok',
    confirmed: 'ok',
    in_progress: 'wait',
    dialing: 'wait',
    queued: 'wait',
    initiated: 'wait',
    ringing: 'wait',
    answered: 'wait',
    voicemail: 'gray',
    no_answer: 'gray',
  };
  const cls = map[status] ?? 'bad';
  return `<span class="pill ${cls}">${escape(status ?? 'unknown')}</span>`;
}

function escape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function simulatorPage({ runtime, defaultRequest }) {
  const request = JSON.stringify(defaultRequest, null, 2);
  const modelNote =
    runtime.llm.provider === 'mock'
      ? 'This build has no model key, so the agent answers from a scripted stand-in. The plumbing is real; the words are not generated.'
      : `Model: ${escape(runtime.llm.model)}.`;

  return layout(
    'Call simulator — Call Relay',
    `<p><a href="/">&larr; Call Relay</a></p>
<h1>Call simulator</h1>
<p class="lede">You are the restaurant. The agent is calling to book a table. Same conversation engine, same result extraction, same structured output as a real phone call. No Twilio number, no phone.</p>

<div class="panel">
  <dl class="grid" style="grid-template-columns: 120px 1fr">
    <dt>Business</dt><dd><input id="f-business" value="Chez Amine" /></dd>
    <dt>Party size</dt><dd><input id="f-party" value="2" size="4" /></dd>
    <dt>Date</dt><dd><input id="f-date" value="2026-01-02" size="12" /></dd>
    <dt>Time</dt><dd><input id="f-time" value="20:00" size="8" /></dd>
    <dt>Name</dt><dd><input id="f-name" value="Zouhir" /></dd>
  </dl>
  <p style="margin:14px 0 0">
    <button id="start">Start the call</button>
    <button id="end" disabled>Hang up</button>
    <span id="status" class="muted" style="margin-left:10px">Not started.</span>
  </p>
</div>

<div class="panel" id="call-panel" style="min-height:220px">
  <div id="log"><p class="muted">Press "Start the call" and answer the phone.</p></div>
  <div id="composer" style="display:none;margin-top:14px">
    <textarea id="say" rows="2" placeholder="Type what the person on the phone says, then Enter" style="width:100%;background:#0d1319;color:var(--text);border:1px solid var(--line);border-radius:10px;padding:10px;font:inherit"></textarea>
  </div>
</div>

<div id="result"></div>

<p class="muted" style="margin-top:24px">${escape(modelNote)} The phone leg needs a funded Twilio account and a number; see the README.</p>

<style>
  input { background:#0d1319; color:var(--text); border:1px solid var(--line); border-radius:8px; padding:6px 8px; font:inherit; }
  button { background:#1d2836; color:var(--text); border:1px solid var(--line); border-radius:8px; padding:7px 14px; font:inherit; cursor:pointer; }
  button:hover:not(:disabled) { border-color:#3d5164; }
  button:disabled { opacity:.45; cursor:default; }
  .msg { padding:9px 12px; border-radius:10px; margin:8px 0; max-width:78%; white-space:pre-wrap; }
  .msg.agent { background:#16212c; border:1px solid #22303d; }
  .msg.you { background:#1b2b1f; border:1px solid #2c4633; margin-left:auto; }
  .msg .tag { display:block; font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); margin-bottom:3px; }
  .typing { color:var(--muted); font-style:italic; }
</style>

<script>
const defaultRequest = ${request};
const $ = (id) => document.getElementById(id);
let socket = null;
let agentBubble = null;

function setStatus(text) { $('status').textContent = text; }

function addMessage(who, text) {
  const el = document.createElement('div');
  el.className = 'msg ' + who;
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = who === 'agent' ? 'Agent (on the phone)' : 'You (restaurant)';
  el.appendChild(tag);
  el.appendChild(document.createTextNode(text));
  $('log').appendChild(el);
  $('log').scrollIntoView({ block: 'end' });
  return el;
}

function buildRequest() {
  return {
    to: '+14155550123',
    objective: 'book_table',
    business: { name: $('f-business').value || null },
    details: {
      party_size: Number($('f-party').value) || null,
      date: $('f-date').value || null,
      time: $('f-time').value || null,
      name: $('f-name').value || null
    },
    constraints: { accept_alternative_time: true }
  };
}

function start() {
  if (socket) socket.close();
  $('log').innerHTML = '';
  $('result').innerHTML = '';
  $('start').disabled = true;
  $('end').disabled = false;
  $('composer').style.display = 'block';
  setStatus('Dialling…');

  const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/sim/ws';
  socket = new WebSocket(url);

  socket.onopen = () => socket.send(JSON.stringify({ type: 'start', request: buildRequest() }));

  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'ready') {
      setStatus('Connected. ' + message.call_id);
      return;
    }
    if (message.type === 'token') {
      if (!agentBubble) {
        agentBubble = addMessage('agent', '');
        agentBubble.appendChild(document.createTextNode(''));
        setStatus('Agent is speaking…');
      }
      agentBubble.lastChild.textContent += message.text;
      return;
    }
    if (message.type === 'agent_end') {
      agentBubble = null;
      setStatus('Your turn.');
      return;
    }
    if (message.type === 'digits') {
      addMessage('agent', '[pressed ' + message.digits + ']');
      return;
    }
    if (message.type === 'result') {
      showResult(message.result, message.page_url);
      return;
    }
    if (message.type === 'error') {
      setStatus(message.message);
      $('start').disabled = false;
      $('end').disabled = true;
      return;
    }
  };

  socket.onclose = () => {
    agentBubble = null;
    $('start').disabled = false;
    $('end').disabled = true;
    setStatus('Call ended.');
  };

  socket.onerror = () => setStatus('Connection failed. Reload and try again.');
}

function showResult(result, pageUrl) {
  $('composer').style.display = 'none';
  const rows = [
    ['Reference', result.confirmation && result.confirmation.reference],
    ['Date', result.confirmation && result.confirmation.date],
    ['Time', result.confirmation && result.confirmation.time],
    ['Party size', result.confirmation && result.confirmation.party_size],
    ['Name', result.confirmation && result.confirmation.name]
  ].filter((row) => row[1] != null && row[1] !== '');
  $('result').innerHTML =
    '<h2>Structured result</h2><div class="panel">' +
    '<p style="margin:0 0 8px"><span class="pill ' + (result.success ? 'ok' : 'bad') + '">' +
    (result.success ? 'success' : result.outcome) + '</span> <span class="muted">outcome: ' + result.outcome + '</span></p>' +
    '<p style="margin:0 0 10px">' + (result.summary || '') + '</p>' +
    (rows.length ? '<dl class="grid">' + rows.map((row) => '<dt>' + row[0] + '</dt><dd>' + row[1] + '</dd>').join('') + '</dl>' : '') +
    '<p style="margin:12px 0 0"><a href="' + pageUrl + '">Full transcript and JSON for this call &rarr;</a></p>' +
    '</div>';
  setStatus('Call finished.');
}

$('start').addEventListener('click', start);
$('end').addEventListener('click', () => { if (socket) socket.close(); });
$('say').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey) return;
  event.preventDefault();
  const text = $('say').value.trim();
  if (!text || !socket || socket.readyState !== 1) return;
  addMessage('you', text);
  socket.send(JSON.stringify({ type: 'say', text }));
  $('say').value = '';
  setStatus('Agent is thinking…');
});

if (new URLSearchParams(location.search).get('autostart') === '1') {
  setTimeout(start, 100);
}
</script>`,
  );
}

export function liveIndexPage({ calls }) {
  const rows = calls.length
    ? calls
        .map(
          (job) => `<tr>
  <td><a href="/live/${escape(job.id)}">${escape(job.id)}</a></td>
  <td>${statusPill(job.status)}</td>
  <td>${escape(job.request?.to ?? job.twilio?.from ?? '')}</td>
  <td>${escape((job.transcript ?? []).length)} turns</td>
  <td class="muted">${escape((job.created_at ?? '').slice(11, 19))}</td>
</tr>`,
        )
        .join('')
    : '<tr><td colspan="5" class="muted">No calls yet.</td></tr>';

  return layout(
    'Live calls',
    `<p><a href="/">&larr; Call Relay</a></p>
<h1>Live calls</h1>
<p class="lede">A phone call is invisible. This page makes it visible: turns as they happen, the fields collected so far, elapsed time and the running cost.</p>
<div class="panel"><table>
  <thead><tr><th>Call</th><th>Status</th><th>Number</th><th>Speech</th><th>Started</th></tr></thead>
  <tbody>${rows}</tbody>
</table></div>`,
  );
}

export function livePage({ job }) {
  return layout(
    `Live ${job.id}`,
    `<p><a href="/live">&larr; live calls</a></p>
<h1>${escape(job.id)} <span id="pill" class="pill wait">watching</span></h1>
<p class="lede">Refreshes every second. This is the same data the API returns, streamed to a page so a call can be watched while it happens.</p>

<div class="panel">
  <dl class="grid">
    <dt>Status</dt><dd id="status">${escape(job.status)}</dd>
    <dt>Elapsed</dt><dd id="elapsed">0s</dd>
    <dt>Estimated cost</dt><dd id="cost">$0.00</dd>
    <dt>Outcome</dt><dd id="outcome">pending</dd>
  </dl>
</div>

<h2>Turns</h2>
<div class="panel" id="turns"><p class="muted">Nothing said yet.</p></div>

<div class="row" style="margin-top:12px">
  <button id="takeover">Request a take-over</button>
  <span class="hint" id="takeover-note"></span>
</div>

<h2>Fields so far</h2>
<div class="panel"><dl class="grid" id="fields"><dt>Reference</dt><dd id="f-reference">-</dd><dt>Date</dt><dd id="f-date">-</dd><dt>Time</dt><dd id="f-time">-</dd><dt>Party size</dt><dd id="f-party">-</dd><dt>Name</dt><dd id="f-name">-</dd></dl></div>

<script>
const callId = ${JSON.stringify(job.id)};
const startedAt = ${JSON.stringify(job.created_at)};
const turns = document.getElementById('turns');
let rendered = 0;

function esc(value) {
  return String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

async function tick() {
  try {
    const res = await fetch('/api/calls/' + encodeURIComponent(callId));
    if (!res.ok) return;
    const data = await res.json();

    document.getElementById('status').textContent = data.status;
    document.getElementById('elapsed').textContent = Math.round((Date.now() - new Date(startedAt)) / 1000) + 's';

    const transcript = data.transcript ?? [];
    if (transcript.length !== rendered) {
      turns.innerHTML = transcript
        .map((t) => '<div class="turn"><span class="who ' + (t.role === 'agent' ? 'agent' : 'person') + '">' + esc(t.role) + '</span> <div dir="auto">' + esc(t.text) + '</div></div>')
        .join('');
      rendered = transcript.length;
    }

    const confirmation = data.result?.confirmation ?? {};
    for (const [key, id] of [['reference', 'f-reference'], ['date', 'f-date'], ['time', 'f-time'], ['party_size', 'f-party'], ['name', 'f-name']]) {
      document.getElementById(id).textContent = confirmation[key] ?? '-';
    }
    document.getElementById('cost').textContent = '$' + (data.result?.cost?.total_usd ?? 0).toFixed(4);
    document.getElementById('outcome').textContent = data.result?.outcome ?? 'pending';

    if (data.result) {
      document.getElementById('pill').className = 'pill ' + (data.result.success ? 'ok' : 'bad');
      document.getElementById('pill').textContent = data.result.success ? 'success' : data.result.outcome;
      return;
    }
  } catch (err) {
    // keep polling; a blip is not a reason to stop watching a call
  }
  setTimeout(tick, 1000);
}

document.getElementById('takeover').addEventListener('click', async () => {
  const note = document.getElementById('takeover-note');
  const res = await fetch('/api/calls/' + encodeURIComponent(callId) + '/takeover', { method: 'POST' });
  const data = await res.json();
  note.textContent = data.handoff_requested ? data.detail : (data.detail || 'That call is not live.');
});

tick();
</script>`,
  );
}
