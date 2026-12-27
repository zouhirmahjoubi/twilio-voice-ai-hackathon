/**
 * The console: type a number, pick what you want, watch the call.
 *
 * It is a page over the same API an agent uses, so what it shows is what an
 * agent gets: the plan before anything is dialled, the turns as they happen,
 * and the result forming field by field. No build step, no framework, no state
 * on the server beyond the call itself.
 */

export function consolePage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Call Relay console</title>
<style>
:root { color-scheme: dark; --bg:#0b0f14; --panel:#131a22; --line:#22303d; --text:#e6edf3; --muted:#8b9bab; --ok:#2ea043; --warn:#d29922; --accent:#f22f46; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:15px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.wrap { max-width: 1080px; margin:0 auto; padding:32px 20px 72px; }
h1 { font-size:26px; margin:0 0 4px; letter-spacing:-0.02em; }
p.lede { color:var(--muted); margin:0 0 24px; }
a { color:#7cc4ff; }
.cols { display:grid; grid-template-columns: 340px 1fr; gap:20px; align-items:start; }
.panel { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:16px 18px; }
label { display:block; font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); margin:12px 0 4px; }
label:first-of-type { margin-top:0; }
input, select, textarea { width:100%; background:#0d1319; border:1px solid var(--line); color:var(--text); border-radius:8px; padding:8px 10px; font:inherit; }
.row { display:grid; grid-template-columns: 1fr 1fr; gap:10px; }
button { margin-top:16px; width:100%; background:var(--accent); color:#fff; border:0; border-radius:9px; padding:11px 14px; font:inherit; font-weight:600; cursor:pointer; }
button.secondary { background:#1c2836; border:1px solid var(--line); color:var(--text); margin-top:8px; }
button:disabled { opacity:.55; cursor:progress; }
.pill { display:inline-block; padding:2px 9px; border-radius:999px; font-size:12px; font-weight:600; }
.pill.ok { background:rgba(46,160,67,.16); color:#6fdc8c; border:1px solid rgba(46,160,67,.4); }
.pill.bad { background:rgba(242,47,70,.14); color:#ff8b9a; border:1px solid rgba(242,47,70,.4); }
.pill.wait { background:rgba(210,153,34,.14); color:#e3b341; border:1px solid rgba(210,153,34,.4); }
.pill.gray { background:rgba(139,155,171,.14); color:#b6c2ce; border:1px solid rgba(139,155,171,.35); }
.turn { padding:7px 0; border-bottom:1px solid var(--line); }
.turn:last-child { border-bottom:0; }
.who { font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); margin-right:8px; }
.who.agent { color:#7cc4ff; } .who.person { color:#e3b341; }
.fields { display:grid; grid-template-columns: 130px 1fr; gap:6px 14px; margin:0; }
.fields dt { color:var(--muted); }
.fields dd { margin:0; min-height:1.5em; }
.empty { color:var(--muted); }
.muted { color:var(--muted); font-size:13px; }
pre { background:#0d1319; border:1px solid var(--line); border-radius:10px; padding:12px; overflow:auto; font:12.5px/1.5 ui-monospace, Menlo, Consolas, monospace; max-height:320px; }
.badge { color:var(--muted); font-size:13px; margin:6px 0 0; }
.hidden { display:none; }
</style>
</head>
<body><div class="wrap">
<h1>Call Relay console</h1>
<p class="lede">Type a number, say what you want, watch the call. Every field below comes from the same API an agent uses.</p>

<div class="cols">
  <form class="panel" id="form">
    <label for="recipe">What do you want</label>
    <select id="recipe">
      <option value="">— pick a recipe —</option>
      <option value="book_slot">Book a slot</option>
      <option value="opening_hours">Opening hours</option>
      <option value="price_quote">Price quote</option>
      <option value="cancel_booking">Cancel a booking</option>
      <option value="chase_delivery">Chase a delivery</option>
      <option value="availability">Availability</option>
    </select>

    <label for="objective">Objective</label>
    <select id="objective">
      <option value="book_table">Book a table</option>
      <option value="ask_question">Ask a question</option>
    </select>

    <label for="to">Number to call (E.164)</label>
    <input id="to" value="+14155550123" />

    <label for="business">Business name</label>
    <input id="business" value="Chez Amine" />

    <div class="row">
      <div><label for="party">People</label><input id="party" type="number" value="2" min="1" /></div>
      <div><label for="date">Date</label><input id="date" type="date" value="2027-01-02" /></div>
    </div>
    <div class="row">
      <div><label for="time">Time</label><input id="time" value="20:00" /></div>
      <div><label for="name">Name</label><input id="name" value="Zouhir" /></div>
    </div>

    <div class="row">
      <div><label for="language">Language</label>
        <select id="language"><option value="en">English</option><option value="fr">French</option><option value="ar">Arabic</option><option value="auto">Auto</option></select>
      </div>
      <div><label for="tone">Tone</label>
        <select id="tone"><option value="warm">Warm</option><option value="terse">Terse</option><option value="formal">Formal</option></select>
      </div>
    </div>

    <button id="start" type="submit">Plan it</button>
    <button id="place" class="secondary" type="button">Place the call (dry run)</button>
    <p class="muted" id="hint">Dry run creates the call and its page without dialling: no Twilio number is bought here.</p>
  </form>

  <div>
    <div class="panel">
      <strong>The plan</strong> <span class="muted" id="plan-state">nothing compiled yet</span>
      <div id="plan" class="hidden">
        <p class="muted" style="margin:10px 0 4px">Opening line</p>
        <div id="opening"></div>
        <p class="muted" style="margin:12px 0 4px">Stop condition</p>
        <div id="stop"></div>
        <p class="muted" style="margin:12px 0 4px">Result fields</p>
        <div id="schema" class="muted"></div>
      </div>
    </div>

    <div class="panel" id="live-panel">
      <strong>The call</strong> <span class="pill gray" id="status">not started</span>
      <p class="badge" id="badge"></p>
      <dl class="fields" id="fields">
        <dt>Outcome</dt><dd class="empty" data-field="outcome">—</dd>
        <dt>Reference</dt><dd class="empty" data-field="reference">—</dd>
        <dt>Date</dt><dd class="empty" data-field="date">—</dd>
        <dt>Time</dt><dd class="empty" data-field="time">—</dd>
        <dt>People</dt><dd class="empty" data-field="party_size">—</dd>
        <dt>Name</dt><dd class="empty" data-field="name">—</dd>
        <dt>Summary</dt><dd class="empty" data-field="summary">—</dd>
      </dl>
      <p class="muted" style="margin:14px 0 4px">Transcript</p>
      <div id="transcript" class="empty">No turns yet.</div>
    </div>
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);
let callId = null;
let poll = null;

function body() {
  const details = {
    party_size: Number($('party').value),
    date: $('date').value,
    time: $('time').value,
    name: $('name').value,
  };
  const out = {
    to: $('to').value,
    objective: $('objective').value,
    business: { name: $('business').value },
    details,
    language: $('language').value,
    tone: $('tone').value,
  };
  if ($('recipe').value) out.recipe = $('recipe').value;
  return out;
}

async function post(path, payload) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json.details || [json.error || res.status]).join(' '));
  return json;
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('start').disabled = true;
  try {
    const { plan } = await post('/api/plan', body());
    $('plan-state').textContent = 'compiled';
    $('plan').classList.remove('hidden');
    $('opening').textContent = plan.opening;
    $('stop').textContent = plan.stopCondition;
    $('schema').textContent = plan.extractionSchema.properties.join(', ');
  } catch (err) {
    $('plan-state').textContent = err.message;
  } finally {
    $('start').disabled = false;
  }
});

$('place').addEventListener('click', async () => {
  $('place').disabled = true;
  try {
    const created = await post('/api/calls?dry_run=1', body());
    callId = created.call_id;
    $('status').textContent = created.status;
    $('status').className = 'pill wait';
    $('hint').textContent = 'Call ' + callId + ' created. Nothing was dialled.';
    startPolling();
  } catch (err) {
    $('hint').textContent = err.message;
  } finally {
    $('place').disabled = false;
  }
});

function setField(name, value) {
  const cell = document.querySelector('[data-field="' + name + '"]');
  if (!cell || value === null || value === undefined || value === '') return;
  cell.textContent = String(value);
  cell.classList.remove('empty');
}

function render(job) {
  $('status').textContent = job.status;
  $('status').className = 'pill ' + (job.status === 'completed' ? 'ok' : job.status === 'failed' ? 'bad' : 'wait');
  const turns = job.transcript || [];
  $('transcript').className = turns.length ? '' : 'empty';
  $('transcript').innerHTML = turns.length
    ? turns.map((t) => '<div class="turn"><span class="who ' + (t.role === 'agent' ? 'agent' : t.role === 'person' ? 'person' : '') + '">' + t.role + '</span>' + escapeHtml(t.text) + '</div>').join('')
    : 'No turns yet.';
  const result = job.result;
  if (!result) return;
  setField('outcome', result.outcome);
  for (const key of ['reference', 'date', 'time', 'party_size', 'name']) setField(key, result.confirmation ? result.confirmation[key] : null);
  setField('summary', result.summary);
  if (result.badge) $('badge').textContent = result.badge;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function startPolling() {
  clearInterval(poll);
  poll = setInterval(async () => {
    if (!callId) return;
    const job = await fetch('/api/calls/' + callId).then((r) => r.json()).catch(() => null);
    if (!job) return;
    render(job);
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'voicemail') clearInterval(poll);
  }, 800);
}
</script>
</div></body></html>`;
}
