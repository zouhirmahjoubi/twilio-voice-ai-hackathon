/**
 * One row per call, as CSV. The second thing anyone asks for after one call is
 * "do that twenty times and give me the table".
 */

const COLUMNS = [
  'call_id',
  'chain_id',
  'target',
  'label',
  'objective',
  'outcome',
  'success',
  'fields',
  'summary',
  'minutes',
  'cost_usd',
  'recording_url',
  'started_at',
  'ended_at',
];

function cell(value) {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function callsToCsv(jobs) {
  const lines = [COLUMNS.join(',')];
  for (const job of jobs) {
    const result = job.result ?? null;
    lines.push(
      [
        job.id,
        job.chain_id ?? '',
        job.request?.to ?? '',
        job.label ?? '',
        job.request?.objective ?? '',
        result?.outcome ?? job.status ?? '',
        result?.success ?? '',
        result?.confirmation ?? '',
        result?.summary ?? '',
        result?.cost?.minutes ?? '',
        result?.cost?.total_usd ?? '',
        result?.recording_url ?? job.recording_url ?? '',
        job.created_at ?? '',
        job.updated_at ?? '',
      ]
        .map(cell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export function chainToCsv(chain) {
  const lines = ['index,target,label,call_id,status,outcome,success,fields,minutes,cost_usd,error'];
  for (const row of chain.rows) {
    lines.push(
      [
        row.index,
        row.to,
        row.label,
        row.call_id,
        row.status,
        row.outcome,
        row.success,
        row.fields,
        row.minutes,
        row.cost_usd,
        row.error,
      ]
        .map(cell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
