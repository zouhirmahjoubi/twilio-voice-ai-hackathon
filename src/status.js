/**
 * A public status page.
 *
 * The rules require the project to stay up until judging, so the page that
 * proves it is also the page a judge can look at: is it running, how many calls
 * today, how fast is a turn, and what did the last five calls do. Numbers only,
 * no transcripts, no phone numbers.
 */

/** Everything the status page shows, computed from the calls in memory. */
export function statusReport({ calls = [], startedAt = null, now = new Date(), callsEnabled = true } = {}) {
  const today = now.toISOString().slice(0, 10);
  const todayCalls = calls.filter((job) => String(job.created_at ?? '').slice(0, 10) === today);
  const finished = calls.filter((job) => job.result);

  const p50s = finished
    .map((job) => job.result?.latency?.first_token_p50_ms)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const medianResponseMs = p50s.length ? p50s[Math.floor(p50s.length / 2)] : null;

  const outcomes = finished
    .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))
    .slice(0, 5)
    .map((job) => ({
      call_id: job.id,
      outcome: job.result?.outcome ?? null,
      success: job.result?.success ?? null,
      at: job.updated_at ?? null,
      seconds: job.result?.duration_seconds ?? null,
    }));

  return {
    up: true,
    calls_enabled: callsEnabled,
    started_at: startedAt,
    uptime_seconds: startedAt ? Math.max(0, Math.round((now.getTime() - Date.parse(startedAt)) / 1000)) : null,
    calls_today: todayCalls.length,
    calls_remembered: calls.length,
    completed: finished.length,
    median_response_ms: medianResponseMs,
    last_outcomes: outcomes,
    note: 'Counts cover the calls this process still remembers. No transcripts or numbers are shown here.',
  };
}

export function statusPage({ report }) {
  const rows = report.last_outcomes.length
    ? report.last_outcomes
        .map(
          (call) => `<tr><td>${escape(call.at?.slice(11, 19) ?? '')}</td><td>${escape(call.outcome ?? '—')}</td><td>${call.seconds != null ? `${escape(call.seconds)}s` : '—'}</td><td><a href="/r/${escape(call.call_id)}">${escape(call.call_id)}</a></td></tr>`,
        )
        .join('')
    : '<tr><td colspan="4">No calls yet.</td></tr>';

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Call Relay status</title>
<style>
body{font-family:ui-sans-serif,system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 16px;line-height:1.5;color:#111}
table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border-bottom:1px solid #eee;padding:6px 8px;text-align:left;font-size:14px}
.ok{color:#0a7d33;font-weight:600}.bad{color:#b3261e;font-weight:600}.muted{color:#666;font-size:13px}
</style></head>
<body>
<h1>Call Relay <span class="ok">up</span></h1>
<p>${report.calls_enabled ? 'Calls are enabled.' : '<span class="bad">The kill switch is on: no new calls.</span>'}</p>
<table>
<tr><th>Calls today</th><td>${escape(report.calls_today)}</td></tr>
<tr><th>Completed, still remembered</th><td>${escape(report.completed)} of ${escape(report.calls_remembered)}</td></tr>
<tr><th>Median response</th><td>${report.median_response_ms == null ? '—' : `${escape(report.median_response_ms)} ms`}</td></tr>
<tr><th>Uptime</th><td>${report.uptime_seconds == null ? '—' : `${escape(Math.floor(report.uptime_seconds / 60))} min`}</td></tr>
</table>
<h2>Last five outcomes</h2>
<table><tr><th>At</th><th>Outcome</th><th>Length</th><th>Call</th></tr>${rows}</table>
<p class="muted">${escape(report.note)}</p>
<p class="muted"><a href="/api/status">the same numbers as JSON</a> · <a href="/">all calls</a></p>
</body></html>`;
}

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
