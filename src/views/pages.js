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
  <div>${escape(entry.text)}</div>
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
<p class="lede">${escape(job.request?.objective ?? job.direction ?? '')} ${job.request?.to ? `&rarr; ${escape(job.request.to)}` : ''}</p>

${
  pending
    ? `<div class="panel"><strong>Call in progress.</strong> This page refreshes every few seconds. The structured result appears here as soon as the call ends.</div>`
    : `<div class="panel">
  <p style="margin:0 0 8px">${result.success ? '<span class="pill ok">success</span>' : `<span class="pill bad">${escape(result.outcome)}</span>`}</p>
  <p style="margin:0">${escape(result.summary ?? 'No summary.')}</p>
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
