// App v5 (UI3 Settings slice C3): Backups and repairs as markup (pure: state in, markup out; no DOM needed).
// What this proves: every row has a name and a plain status line, and one "Look again" reads them all; whatever the app reports is escaped (a hostile job name, file name, user name or
// log line is text, never markup); no style attribute; a phone is drawn no button that would send a change; a confirm lists Cancel first and says what it touches
// and what happens; every id is unique and every label points at something; a missing number says "Not reported", never zero; the rows of the paper reels are drawn only while the
// saved Riso switch is exactly on.
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createOperationsController } from '../public/v5/features/settings/ops.ctl.js';
import { frameView, regionViews } from '../public/v5/features/settings/ops.view.js';
import { PART_IDS } from '../public/v5/features/settings/ops.model.js';
import { operations as S } from '../public/v5/strings/en.operations.js';
import { standIn, freshState, risoState, refusal, HOSTILE, NAME_A, STAMP_A } from './v5-ops-fixtures.mjs';

const NONE = { open: [], vault: null, cloud: null, riso: null };
const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const RISO = ['riso', 'takes']; // on the page only while the switch of the paper reels is on
const UNNAMED = ['jobs', 'system', 'run']; // these say what they are in their own rows
const regionsOf = (ctl, ctx = {}) => Object.fromEntries(regionViews(ctl.state(), { phone: false, timeZone: 'UTC', now: NOW, picks: NONE, ...ctx }));
const allOf = (regions) => Object.values(regions).join('\n');
const open = async (app, { phone = false } = {}) => {
  const ctl = createOperationsController({ request: app.request, phone: () => phone, timeZone: 'UTC' });
  await ctl.show();
  return ctl;
};
const idsOf = (markup) => [...markup.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
const withRiso = (over, rules) => standIn({ state: freshState({ riso: risoState(over) }), rules });

test('the frame has one hidden card for every part, in order, and nothing else is drawn before the cards are read', () => {
  const frame = String(frameView());
  const found = [...frame.matchAll(/id="ops-card-([a-z]+)"[^>]*>/g)];
  assert.deepEqual(found.map((m) => m[1]), [...PART_IDS]);
  for (const [tag] of found) assert.match(tag, /\shidden>$|\shidden\s/, 'a card starts hidden; the page shows it once it has something to say');
  assert.doesNotMatch(frame, /\sstyle=/);
});

test('before it is read, every row says it is reading; nothing can be started', () => {
  const ctl = createOperationsController({ request: standIn().request });
  const regions = regionsOf(ctl);
  for (const part of PART_IDS.filter((p) => !RISO.includes(p))) {
    assert.ok(regions[part], `${part} has markup`);
    if (!UNNAMED.includes(part)) assert.match(regions[part], new RegExp(`id="ops-h-${part}"`), part);
  }
  assert.match(regions.jobs, /Reading…/);
  assert.equal(regions.riso, '', 'the Riso card has nothing to say before the switch is read');
  const buttons = [...allOf(regions).matchAll(/<button[^>]*data-kind=[^>]*>/g)].map((m) => m[0]);
  for (const b of buttons) assert.match(b, /aria-disabled="true"/, 'a change cannot be started from a card that has not been read');
});

test('read: every row has its name and a plain status line, one "Look again" stands for all; the rows of the paper reels are empty while their switch is off', async () => {
  const ctl = await open(standIn());
  const regions = regionsOf(ctl);
  assert.equal(regions.riso, '');
  assert.equal(regions.takes, '');
  assert.equal(allOf(regions).match(/data-ops="look"/g).length, 1);
  for (const part of PART_IDS.filter((p) => !RISO.includes(p) && !UNNAMED.includes(p))) assert.match(regions[part], new RegExp(`<h4 id="ops-h-${part}">${S.parts[part]}</h4>`), `${part}: a heading`);
  for (const part of ['jobs', 'health', 'costs', 'cloud', 'data', 'backups', 'vault', 'cleanup', 'system']) {
    assert.match(regions[part], /role="status"|class="ops-line"|ops-msg|set-hint/, `${part}: a status line`);
  }
  assert.equal(allOf(regions).match(/\sstyle=/g), null, 'no style attribute (the CSP blocks them)');
  assert.doesNotMatch(allOf(regions), /<script|\son[a-z]+=["']/i);
});

test('a card that could not be read says so with Try again; a page that is out of date says Reload page instead; nothing old is shown', async () => {
  const app = standIn({ rules: { 'GET /api/costs': { throw: refusal('bad_origin', 403) }, 'GET /api/jobs': { throw: refusal('boom', 500) }, 'GET /api/ops': { answer: 5 } } });
  const regions = regionsOf(await open(app));
  assert.match(regions.jobs, /role="alert"/);
  assert.match(regions.jobs, /data-ops="retry"/);
  assert.match(regions.jobs, new RegExp(S.readFailed.replace('.', '\\.')));
  assert.doesNotMatch(regions.jobs, /research\.run/);
  assert.match(regions.costs, /data-ops="reload"/);
  assert.doesNotMatch(regions.costs, /data-ops="retry"/, 'reading again would meet the same refusal');
  assert.match(regions.costs, new RegExp(S.errors.stale.replace('.', '\\.')));
  assert.match(regions.backups, /data-ops="retry"/);
  assert.match(regions.vault, /data-ops="retry"/);
});

test('whatever the app reports is text: a hostile job name, file name, error, user name, log line and data name never become markup', async () => {
  const state = freshState();
  state.jobs.unshift({ id: 'job_evil1', type: HOSTILE, status: 'failed', attempts: 1, max_attempts: 3, last_error: HOSTILE, result: { file: `C:\\x\\${HOSTILE}.tar.gz` } });
  const rules = {
    'GET /api/cloud/accounts': { answer: { budgetMinutes: 1800, reserveMinutes: 120, cloudOn: true, chosen: { render: 1, transcribe: 1, clips: 1, voice: 1 }, fellBack: [], accounts: [{ slot: 1, configured: true, owner: HOSTILE, roles: ['render'], minutes: 5 }, { slot: 2, configured: false, owner: null, roles: [], minutes: 0 }, { slot: 3, configured: false, owner: null, roles: [], minutes: 0 }] } },
    'GET /api/logs': { answer: [{ ts: '2026-12-22T07:00:00.000Z', level: 'warn', msg: HOSTILE }] },
    'GET /api/dataflows': { answer: { note: HOSTILE, flows: [{ name: HOSTILE, direction: 'download', hosts: [HOSTILE], sends: HOSTILE, cost: HOSTILE, active: true }] } },
    'GET /api/ops/health': { answer: { sources: [{ source: 'disk', label: HOSTILE, status: 'green', detail: HOSTILE }] } },
  };
  const ctl = await open(standIn({ state, rules }));
  await ctl.openLog('job_evil1');
  const page = allOf(regionsOf(ctl));
  assert.doesNotMatch(page, /<img/i, 'no tag made from app text');
  assert.doesNotMatch(page, /"><img/, 'no attribute broken out of');
  assert.match(page, /&lt;img src=x onerror=alert\(1\)&gt;|&lt;img src=x onerror=alert\(1&gt;/, 'the hostile text is shown, escaped');
  assert.doesNotMatch(page, /C:\\x/, 'folders of a file name are never shown');
  assert.equal(page.match(/\sstyle=/g), null);
});

test('a very long name is cut, not drawn whole', async () => {
  const state = freshState();
  state.jobs.unshift({ id: 'job_long1', type: 'x'.repeat(5000), status: 'queued', attempts: 0, max_attempts: 1, result: { file: 'y'.repeat(5000) } });
  const page = allOf(regionsOf(await open(standIn({ state }))));
  assert.ok(!page.includes('x'.repeat(100)));
  assert.ok(!page.includes('y'.repeat(100)));
});

test('a laptop sees the buttons of every change; each carries its kind and what it names, never a path', async () => {
  const regions = regionsOf(await open(standIn()));
  const kinds = (m) => [...m.matchAll(/<button[^>]*data-kind="([a-z-]+)"/g)].map((x) => x[1]);
  assert.deepEqual([...new Set(kinds(regions.jobs))].sort(), ['job-cancel', 'job-retry']);
  assert.deepEqual([...new Set(kinds(regions.run))], ['job-run']);
  assert.deepEqual([...new Set(kinds(regions.backups))].sort(), ['backup-delete', 'backup-now', 'backup-restore', 'backup-verify']);
  assert.deepEqual([...new Set(kinds(regions.vault))].sort(), ['vault-restore', 'vault-verify']);
  assert.deepEqual(kinds(regions.cleanup), ['prune']);
  assert.deepEqual([...new Set(kinds(regions.cloud))].sort(), ['cloud-check', 'cloud-conn', 'cloud-roles']);
  assert.match(regions.jobs, /data-kind="job-retry" data-key="job_fail1"/);
  assert.match(regions.jobs, /data-kind="job-cancel" data-key="job_wait1"/);
  assert.doesNotMatch(regions.jobs, /data-kind="job-retry" data-key="job_done1"/, 'a finished job has no Try again');
  assert.doesNotMatch(regions.jobs, /data-kind="job-cancel" data-key="job_run1"/, 'a running job has no Cancel here');
  assert.match(regions.backups, new RegExp(`data-key="${NAME_A.replace(/\./g, '\\.')}"`));
  assert.equal(allOf(regions).match(/C:\\|\/Users\//g), null);
});

test('a phone is drawn no button that would send a change, says so in words, and keeps the reads', async () => {
  const ctl = await open(withRiso(), { phone: true });
  const regions = regionsOf(ctl, { phone: true });
  const page = allOf(regions);
  assert.doesNotMatch(page, /<button[^>]*data-kind=/, 'not one change button');
  assert.doesNotMatch(page, /<select|<input/, 'no choice that only feeds a change');
  assert.match(regions.top, new RegExp(S.phoneLine.slice(0, 40)));
  assert.equal(page.split(S.phoneLine).length, 2, 'said once, at the top, and not again on every row');
  assert.match(regions.jobs, /data-ops="log"/, 'the log of a job is a read');
  assert.match(regions.top, /data-ops="look"/, 'looking again is a read');
});

test('a confirm names what it touches and what happens, puts Cancel first, and has ids of its own; the others stay quiet', async () => {
  const ctl = await open(standIn());
  ctl.ask('backup-restore', NAME_A);
  const regions = regionsOf(ctl);
  const m = regions.backups;
  assert.match(m, /role="alertdialog"/);
  assert.match(m, new RegExp(S.scopeLabel));
  assert.match(m, new RegExp(S.effectLabel));
  assert.match(m, /20 Dec, 2:00 am/);
  assert.ok(m.indexOf('data-ops="cancel"') > -1 && m.indexOf('data-ops="cancel"') < m.indexOf('data-ops="confirm"'), 'Cancel comes before Confirm');
  assert.match(m, /data-fid="cancel:backups"/);
  assert.doesNotMatch(allOf({ ...regions, backups: '' }), /alertdialog/, 'one question at a time');
  const ids = idsOf(allOf(regions));
  assert.equal(new Set(ids).size, ids.length, 'every id is unique');
  for (const [, list] of allOf(regions).matchAll(/aria-(?:labelledby|describedby|controls)="([^"]+)"/g)) {
    for (const id of list.split(' ')) assert.ok(ids.includes(id), `an id that a label points at exists: ${id}`);
  }
});

test('the dangerous confirms say so in their words (restore, delete, clean-up, the copy that is not this app\'s)', async () => {
  const ctl = await open(standIn({ state: freshState({ untrusted: true }) }));
  const words = (part) => regionsOf(ctl)[part];
  ctl.ask('backup-delete', NAME_A);
  assert.match(words('backups'), /cannot be undone/);
  ctl.cancelConfirm();
  ctl.ask('prune');
  assert.match(words('cleanup'), /cannot be undone/);
  ctl.cancelConfirm();
  ctl.ask('vault-restore', STAMP_A);
  await ctl.confirmYes();
  assert.match(words('vault'), /not made by this app/);
  assert.match(words('vault'), /It is mine, restore it/);
  assert.ok(words('vault').indexOf('data-ops="cancel"') < words('vault').indexOf('data-ops="confirm"'));
});

test('the backup folder: the copy is chosen from a list of the app\'s own copies; a chosen value that is not on it changes nothing', async () => {
  const ctl = await open(standIn());
  const pick = (value) => regionsOf(ctl, { picks: { ...NONE, vault: value } }).vault;
  assert.match(pick(null), /<select[^>]*id="ops-vault-stamp"/);
  assert.equal(pick(STAMP_A).match(/ selected/g)?.length, 1);
  for (const odd of [HOSTILE, '__proto__', 'constructor', '../x', '%2e%2e', 'x'.repeat(5000)]) {
    const markup = pick(odd);
    assert.doesNotMatch(markup, /<img/);
    assert.equal(markup, pick(null), `${odd.slice(0, 20)} selects nothing: the list shows its own default`);
  }
});

test('the four account choices offer only the accounts that are set up, and keep what the app reports', async () => {
  const ctl = await open(standIn());
  const cloud = regionsOf(ctl).cloud;
  assert.equal(cloud.match(/data-ops-pick="role"/g).length, 4);
  assert.match(cloud, /data-kind="cloud-roles"/);
  assert.match(cloud, /fake-user-one/);
  const picked = regionsOf(ctl, { picks: { ...NONE, cloud: { render: '2', evil: HOSTILE } } }).cloud;
  assert.doesNotMatch(picked, /<img/);
});

test('a number the app did not report says "Not reported", never zero', async () => {
  const rules = { 'GET /api/costs': { answer: { day: '2026-12-22', recent: [] } }, 'POST_': { answer: 1 } };
  const regions = regionsOf(await open(standIn({ rules })));
  assert.match(regions.costs, /Not reported/);
  assert.doesNotMatch(regions.costs, /\$0\.00/);
});

test('old files: when the last clean-up was; one that was started here says how it goes', async () => {
  const state = freshState();
  state.jobs.push({ id: 'job_prune1', type: 'ops.prune', status: 'succeeded', attempts: 1, max_attempts: 1, updated_at: '2026-12-21T03:00:00.000Z', result: null });
  const ctl = await open(standIn({ state }));
  assert.match(regionsOf(ctl).cleanup, /Last done 21 Dec, 3:00 am\./);
  const none = await open(standIn());
  assert.match(regionsOf(none).cleanup, new RegExp(S.board.last.none));
  none.ask('prune');
  await none.confirmYes();
  assert.match(regionsOf(none).cleanup, /The clean-up is waiting\./);
});

test('a note after a change is a status line, an error is an alert; Try again only where reading again can help', async () => {
  const lost = Object.assign(new Error('x'), { code: 'offline', status: 0 });
  const ctl = await open(standIn({ rules: { 'POST /api/jobs/job_wait1/cancel': { throw: lost } } }));
  ctl.ask('job-cancel', 'job_wait1');
  await ctl.confirmYes();
  const m = regionsOf(ctl).jobs;
  assert.match(m, /<p class="ops-msg" role="alert" data-tone="error" data-kind="offline">/);
  assert.match(m, /data-ops="retry"/);
  assert.doesNotMatch(m, /nothing (was )?changed/i);
});

// ---------- the Riso engine pack card ----------
test('Riso, switch off or not read: the card has no markup at all (not even a heading)', async () => {
  for (const app of [standIn(), standIn({ rules: { 'GET /api/settings': { throw: refusal('boom', 500) } } }), standIn({ rules: { 'GET /api/settings': { answer: { settings: { risoReels: { enabled: 'true' } } } } } })]) {
    const regions = regionsOf(await open(app));
    assert.equal(regions.riso, '');
    assert.doesNotMatch(allOf(regions), /Riso|ops-card-riso|riso-update|riso-activate/);
  }
});

test('Riso, switch on, laptop: the active pack is named, with its time and file count; Update and Activate are there, the name box is bounded', async () => {
  const regions = regionsOf(await open(withRiso()));
  const m = regions.riso;
  assert.match(m, /<h4 id="ops-h-riso">Engine of the paper reels<\/h4>/);
  assert.match(m, /The one in use was made 18 Dec, 9:00 am\./);
  assert.match(m, /In use: a1b2c3d4e5f6, 42 files\./);
  assert.match(m, /data-kind="riso-update"/);
  assert.match(m, /data-kind="riso-activate"/);
  assert.match(m, /<input[^>]*id="ops-riso-sha"[^>]*maxlength="12"/);
  assert.match(m, /<label[^>]*for="ops-riso-sha">/);
  assert.doesNotMatch(m, /data-kind="job-run"|render/i, 'neither button makes a video');
  assert.equal(m.match(/\sstyle=/g), null);
});

test('Riso: a number or time the app did not report says so; no pack and no folder have their own sentences and no buttons they cannot use', async () => {
  const bare = withRiso({ fileCount: null, createdAt: null });
  assert.match(regionsOf(await open(bare)).riso, /was made Not reported\.[\s\S]*In use: a1b2c3d4e5f6\./);
  const none = regionsOf(await open(withRiso({ active: null }))).riso;
  assert.match(none, new RegExp(S.riso.noneActive));
  assert.match(none, /data-kind="riso-update"/, 'with a folder but no pack, a pack can be made');
  const unset = regionsOf(await open(withRiso({ scratchConfigured: false }))).riso;
  assert.match(unset, new RegExp(S.riso.notSet.slice(0, 30)));
  assert.doesNotMatch(unset, /<button[^>]*data-kind=|<input/);
});

test('Riso: an engine that cannot be read keeps the card with Try again; a phone sees the status and no button', async () => {
  const broken = withRiso({}, { 'GET /api/riso/engine': { throw: refusal('boom', 500) } });
  const m = regionsOf(await open(broken)).riso;
  assert.match(m, /role="alert"/);
  assert.match(m, /data-ops="retry"/);
  assert.doesNotMatch(m, /<button[^>]*data-kind=/);
  const phone = regionsOf(await open(withRiso(), { phone: true }), { phone: true }).riso;
  assert.match(phone, /In use: a1b2c3d4e5f6/);
  assert.doesNotMatch(phone, /<button[^>]*data-kind=|<input/);
});

test('Riso: the typed pack name is only a value, escaped; a confirm for it names the pack and starts with Cancel', async () => {
  const ctl = await open(withRiso());
  const typed = regionsOf(ctl, { picks: { ...NONE, riso: HOSTILE } }).riso;
  assert.doesNotMatch(typed, /<img/);
  assert.match(typed, /value="&quot;&gt;&lt;img/);
  ctl.ask('riso-activate', '0123456789ab');
  const m = regionsOf(ctl).riso;
  assert.match(m, /role="alertdialog"/);
  assert.match(m, /The pack 0123456789ab\./);
  assert.match(m, /Riso reels made from now on use this pack/);
  assert.ok(m.indexOf('data-ops="cancel"') < m.indexOf('data-ops="confirm"'));
  assert.match(m, /data-fid="cancel:riso"/);
  ctl.cancelConfirm();
  ctl.ask('riso-update');
  assert.match(regionsOf(ctl).riso, /does not change until you activate one/);
});

// ---------- fix round ----------
test('four timed jobs have a row with a button (the backup and the scripts have rows of their own), and a failed cloud or paid job has no Try again button, only its Log', async () => {
  const state = freshState();
  state.jobs.unshift({ id: 'job_cloud1', type: 'cloud.dispatch', status: 'failed', attempts: 1, max_attempts: 3 }, { id: 'job_veo1', type: 'veo.submit', status: 'queued', attempts: 0, max_attempts: 1 });
  const regions = regionsOf(await open(standIn({ state })));
  const m = regions.jobs;
  assert.deepEqual([...regions.run.matchAll(/data-kind="job-run" data-key="([^"]+)"/g)].map((x) => x[1]), ['research.run', 'report.weekly', 'accounts.refresh', 'experiments.analyze']);
  assert.match(regions.backups, /data-kind="backup-now"/, 'the fifth job of the older screen, a backup, is this button');
  assert.doesNotMatch(m, /planning\.autodraft/);
  assert.doesNotMatch(m, /data-kind="job-retry" data-key="job_cloud1"/);
  assert.doesNotMatch(m, /data-kind="job-cancel" data-key="job_veo1"/);
  assert.match(m, /data-ops="log" [^>]*data-key="job_cloud1"/);
  assert.match(m, /data-kind="job-retry" data-key="job_fail1"/, 'an ordinary failed job still has it');
});

test('the card text can wrap anywhere: long names and problem lines never push the page sideways', () => {
  const css = readFileSync(new URL('../public/v5/css/settings.css', import.meta.url), 'utf8');
  const block = css.slice(css.indexOf('Operations (slice C3)'));
  for (const sel of ['.ops-msg', '.ops-line', '.ops-state', '.ops-card .set-hint']) {
    const rule = block.split('\n').find((l) => l.includes(sel) && l.includes('overflow-wrap: anywhere'));
    assert.ok(rule, `${sel} wraps`);
  }
});

test('a Riso card whose read failed after it was on says "could not be read"; a stale page says Reload page', async () => {
  const rules = {};
  const ctl = await open(standIn({ state: freshState({ riso: risoState() }), rules }));
  rules['GET /api/settings'] = { throw: refusal('csrf', 403) };
  await ctl.refresh('riso');
  const m = regionsOf(ctl).riso;
  assert.match(m, /data-ops="reload"/);
  assert.doesNotMatch(m, /In use|data-kind=/);
});

test('a last backup without his videos: the row says it with the sizes and what to do, and one with everything says nothing more', async () => {
  const note = 'Saved without your videos: 3.6 GB free, 4.4 GB needed.';
  const row = async (lastBackup) => {
    const regions = regionsOf(await open(standIn({ state: { ...freshState(), lastBackup } })));
    return regions.backups.match(/<p class="ops-msg"[^>]*data-kind="last-backup"[^>]*>[^<]*<\/p>/)?.[0] ?? '';
  };
  const said = await row({ ok: true, at: '2026-12-21T02:00:00.000Z', note });
  assert.match(said, /role="status" data-tone="info"/);
  assert.ok(said.includes(`${note} Make room on this laptop, then press Save one now to keep them too.`), said);
  assert.equal(await row({ ok: true, at: '2026-12-21T02:00:00.000Z' }), '');
  assert.match(await row({ ok: false, at: '2026-12-21T02:00:00.000Z', problem: 'made up' }), /data-tone="error"/);
});
