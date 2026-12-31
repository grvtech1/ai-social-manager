// Test helper (not a test): a stand-in app for the Operations group. It holds fake jobs, backups, a fake backup folder, fake accounts and costs, answers
// the reads the cards make and obeys the changes in memory. Nothing here touches a real backup, a real folder, a real account or the live app: every
// name is obviously fake and no file is made. `rules` can make any call (key "METHOD path") wait ({ hold }) or throw ({ throw }), or answer by itself ({ answer }).
export const HOSTILE = '"><img src=x onerror=alert(1)>';
export const NAME_A = 'backup-2026-12-20T02-00-00-000Z.tar.gz';
export const NAME_B = 'backup-2026-12-21T02-00-00-000Z-db.tar.gz';
export const STAMP_A = '2026-12-19T02-30-00-000Z';
export const STAMP_B = '2026-12-21T02-30-00-000Z';

export const refusal = (code, status = 403, message = 'raw words of the app C:\\Users\\x\\secret.txt') => Object.assign(new Error(message), { code, status });

const iso = (day, hour = 10) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

/** The saved Riso switch and the fake engine packs. Off by default (the owner turned Riso down); a test turns it on with risoState(). */
export const risoState = (over = {}) => ({ enabled: true, scratchConfigured: true, active: 'a1b2c3d4e5f6', createdAt: iso(18, 9), fileCount: 42, packs: ['a1b2c3d4e5f6', '0123456789ab'], nextSha: 'fedcba987654', ...over });

export function freshState(extra = {}) {
  return {
    jobs: [
      { id: 'job_run1', type: 'content.render', status: 'running', attempts: 1, max_attempts: 3, run_after: iso(21), updated_at: iso(21, 11), last_error: null, result: null },
      { id: 'job_fail1', type: 'research.run', status: 'failed', attempts: 3, max_attempts: 3, run_after: iso(20), updated_at: iso(20, 9), last_error: 'HTTP 429 too many requests', result: null },
      { id: 'job_done1', type: 'ops.backup', status: 'succeeded', attempts: 1, max_attempts: 1, run_after: iso(20), updated_at: iso(20, 2), last_error: null, result: { file: `C:\\fake-folder\\data\\backups\\${NAME_A}`, size: 12_000_000 } },
      { id: 'job_wait1', type: 'report.weekly', status: 'queued', attempts: 0, max_attempts: 3, run_after: iso(22), updated_at: iso(21, 8), last_error: null, result: null },
    ],
    backups: [
      { name: NAME_A, size: 12_000_000, createdAt: iso(20, 2), databaseOnly: false },
      { name: NAME_B, size: 3_000_000, createdAt: iso(21, 2), databaseOnly: true },
    ],
    vault: { configured: true, reachable: true, newest: { stamp: STAMP_B, known: true, createdAt: iso(21, 3), uploads: 40, bytes: 900_000_000 }, newestKnown: { stamp: STAMP_B, createdAt: iso(21, 3), uploads: 40, bytes: 900_000_000 }, stamps: [STAMP_B, STAMP_A], count: 2, stale: false, lastError: null },
    untrusted: false,
    lastBackup: { ok: true, at: iso(21, 2) },
    lastTick: iso(22, 6),
    sleepGaps: [{ at: iso(20, 1) }],
    cloud: { chosen: { render: 1, transcribe: 1, clips: 2, voice: 1 }, cloudOn: true },
    saved: { production: { autoDraftDaysAhead: 2, maxWaitingScripts: 3 }, publishing: { timezone: 'UTC' }, export: { weeklyBundle: true, weeklyBundleDay: 'Sun', weeklyBundleTime: '19:00' } },
    plan: ['A', 'B'].map((n, i) => ({ id: `slot_${n}`, date: `2026-12-2${7 + i}`, topic_id: `topic_${n}`, content_id: null, status: 'planned', title: `Made-up topic ${n}` })),
    content: [{ id: 'cnt_s1', state: 'scripted' }, { id: 'cnt_s2', state: 'scripted' }, { id: 'cnt_a1', state: 'approved', approvalId: 'app_1', sample: 0 }],
    bundles: [{ period_start: '2026-12-21', period_end: '2026-12-27', created_at: iso(20, 13), data: { dir: '/made-up/exports/week_2026-12-21', videos: 3, spare: 0, problems: [] } }],
    riso: { enabled: false, scratchConfigured: true, active: null, createdAt: null, fileCount: null, packs: [], nextSha: 'fedcba987654' },
    health: [{ source: 'disk', label: 'Disk', status: 'green', detail: '120.0 GB free' }, { source: 'kaggle', label: 'Kaggle', status: 'amber', detail: 'No token saved' }, { source: 'gemini', label: 'Gemini', status: 'red', detail: 'API key missing' }],
    films: { rows: [], later: { count: 0, bytes: 0 } },
    ...extra,
  };
}

export function standIn({ rules = {}, state = freshState() } = {}) {
  const s = state;
  const calls = [];
  const job = (id) => s.jobs.find((j) => j.id === id);
  const accounts = () => ({
    budgetMinutes: 1800, reserveMinutes: 120, cloudOn: s.cloud.cloudOn, chosen: { ...s.cloud.chosen }, fellBack: [],
    accounts: [
      { slot: 1, configured: true, owner: 'fake-user-one', roles: ['render', 'transcribe', 'voice'], minutes: 600 },
      { slot: 2, configured: true, owner: 'fake-user-two', roles: ['clips'], minutes: 1700 },
      { slot: 3, configured: false, owner: null, roles: [], minutes: 0 },
    ],
  });
  const request = async (method, path, body) => {
    calls.push([method, path, body]);
    const rule = rules[`${method} ${path}`];
    if (rule?.hold) await rule.hold;
    if (rule?.throw) throw rule.throw;
    if (rule?.answer !== undefined) return typeof rule.answer === 'function' ? rule.answer(body, s) : rule.answer;
    if (method === 'GET') {
      if (path === '/api/jobs') return structuredClone(s.jobs);
      if (path === '/api/films') return structuredClone(s.films);
      if (path.startsWith('/api/jobs/')) { const j = job(decodeURIComponent(path.slice(10))); if (!j) throw refusal('not_found', 404); return { job: structuredClone(j), events: [{ at: iso(21, 11), level: 'info', message: 'started', data_json: null }, { at: iso(21, 12), level: 'error', message: 'It failed at C:\\fake-folder\\x.txt', data_json: null }] }; }
      if (path === '/api/ops') return { ops: { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false } }, worker: { running: true, current: null, health: { ok: true } }, lastSchedulerTick: s.lastTick, backups: structuredClone(s.backups), vault: structuredClone(s.vault), lastBackup: s.lastBackup, sleepGaps: structuredClone(s.sleepGaps) };
      if (path === '/api/ops/health') return { sources: structuredClone(s.health) };
      if (path === '/api/ops/pulse') return { types24h: [{ type: 'research.run', total: 6, succeeded: 3, failed: 3 }], types7d: [{ type: 'research.run', total: 9, succeeded: 8, failed: 1 }], errorGroups: [{ type: 'research.run', last_error: 'HTTP 429 too many requests', count: 3 }] };
      if (path === '/api/costs') return { day: '2026-12-22', month: '2026-12', today: 0.5, thisMonth: 4.25, limits: { dailyUsd: 2, monthlyUsd: 20, perJobMaxUsd: 1 }, recent: [{ at: iso(22, 5), provider: 'fake-ai', operation: 'script', estimated_usd: 0.1, actual_usd: null, cached: 0 }] };
      if (path === '/api/cloud/accounts') return accounts();
      if (path === '/api/cloud/batches') return { active: true, batches: [{ created_at: iso(21, 4), status: 'done', sent: ['a', 'b'], bytes: 5_242_880, result: { outcomes: [{ status: 'imported' }] } }] };
      if (path === '/api/dataflows') return { note: 'Everything is listed here.', flows: [{ name: 'Research feeds', direction: 'download', hosts: ['example.test'], sends: 'Plain GET requests only.', cost: 'Free', active: true }] };
      if (path === '/api/settings') return { settings: { risoReels: { enabled: s.riso.enabled }, publishing: { timezone: 'UTC' }, export: {}, ...structuredClone(s.saved) }, brandMemory: {}, problems: [] };
      if (path.startsWith('/api/calendar?')) return structuredClone(s.plan);
      if (path.startsWith('/api/content?state=')) return structuredClone(s.content.filter((c) => c.state === path.slice(19)));
      if (path === '/api/bundles') return structuredClone(s.bundles);
      if (path === '/api/riso/engine') {
        if (s.riso.enabled !== true) throw refusal('riso_disabled', 404);
        return { activeSha: s.riso.active, createdAt: s.riso.active ? s.riso.createdAt : null, fileCount: s.riso.active ? s.riso.fileCount : null, scratchConfigured: s.riso.scratchConfigured };
      }
      if (path === '/api/logs') return [{ ts: iso(22, 7), level: 'warn', msg: 'a slow answer' }, { ts: iso(22, 6), level: 'info', msg: 'started' }];
    }
    if (method === 'POST') {
      const made = (type) => { const j = { id: `job_new${s.jobs.length}`, type, status: 'queued', attempts: 0, max_attempts: 1, run_after: iso(22), updated_at: iso(22, 8), last_error: null, result: null }; s.jobs.unshift(j); return structuredClone(j); };
      if (path.startsWith('/api/jobs/run/')) return made(path.slice(14));
      if (path === '/api/ops/backup') return made('ops.backup');
      if (path === '/api/bundles/weekly') return made('export.weekly_bundle');
      const retry = path.match(/^\/api\/jobs\/([^/]+)\/(retry|cancel)$/);
      if (retry) { const j = job(decodeURIComponent(retry[1])); if (!j) throw refusal('not_found', 404); j.status = retry[2] === 'retry' ? 'queued' : 'cancelled'; return structuredClone(j); }
      if (path === '/api/ops/backup/verify') return { backup: body.name, ok: true, contentItems: 5, assets: 12, databaseOnly: false };
      if (path === '/api/ops/restore') return { staged: body.name, databaseOnly: false, note: 'Restart the app (scripts\\stop.ps1 then scripts\\start.ps1)' };
      if (path === '/api/ops/backup/delete') { s.backups = s.backups.filter((b) => b.name !== body.name); return { deleted: body.name }; }
      if (path === '/api/ops/backup/vault/verify') return { ok: true, stamp: body.stamp, contentItems: 5, uploads: 3 };
      if (path === '/api/ops/backup/vault/restore') {
        if (s.untrusted && body.trustUnknown !== true) throw refusal('untrusted_snapshot', 409, 'This copy was made by another app at C:\\fake\\x');
        return { staged: body.stamp, note: 'Restart the app' };
      }
      if (path === '/api/cloud/accounts/check') return { checked: [{ slot: 1, owner: 'fake-user-one' }, { slot: 2, owner: null, error: 'Kaggle refused this token' }], ...accounts() };
      if (path === '/api/cloud/check') return { username: 'fake-user-one' };
      if (path === '/api/riso/engine/update') { if (!s.riso.packs.includes(s.riso.nextSha)) s.riso.packs.push(s.riso.nextSha); return { sha12: s.riso.nextSha, createdAt: iso(22, 9) }; }
      if (path === '/api/riso/engine/activate') {
        if (!s.riso.packs.includes(body.sha)) throw refusal('invalid', 400, 'pack does not exist at C:\\fake\\x');
        s.riso.active = body.sha;
        return { activated: body.sha };
      }
    }
    if (method === 'PUT' && path === '/api/settings') { s.cloud.chosen = { ...body.cloud.accounts }; return {}; }
    throw Object.assign(new Error('unexpected call'), { code: 'invalid', status: 400 });
  };
  return { request, calls, state: s, posts: () => calls.filter(([m]) => m !== 'GET'), reads: () => calls.filter(([m]) => m === 'GET') };
}
