// Settings > Backups and repairs (release 11): the page opens with one sentence on how things are, and a row that needs him comes up out of its fold. Made-up
// reports only; no DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { needsOf } from '../public/v5/features/settings/ops.needs.model.js';
import { frameView } from '../public/v5/features/settings/ops.view.js';
import { operations as S } from '../public/v5/strings/en.operations.js';

const NOW = Date.parse('2026-12-27T10:00:00.000Z');
const ready = (data) => ({ status: 'ready', data });
const row = (source, status, label = source) => ({ source, label, status, detail: '' });
const job = (phase, over = {}) => ({ id: `job_${phase}`, type: 'content.render', phase, contentId: 'cnt_a', changed: '2026-12-27T08:00:00.000Z', made: '2026-12-27T07:00:00.000Z', runAfter: null, started: null, tries: { done: 3, max: 3 }, ...over });
const WELL = { rows: [{ at: '2026-12-27T02:00:00.000Z' }], last: { ok: true }, unreadable: 0 };
const RUNS = Object.freeze({ stopped: false, paused: Object.freeze({ worker: false, scheduler: false, paidGeneration: false, publishing: false }) });
const state = ({ jobs = [], health = [row('youtube', 'green', 'YouTube')], backups = WELL, vault = null, safety = RUNS, src = {} } = {}) => ({
  src: { jobs: ready({ rows: jobs }), health: ready({ doctor: { rows: health } }), ops: ready({ backups, vault, safety }), ...src },
});
const of = (over) => needsOf(state(over), { now: NOW, timeZone: 'UTC' });

test('the last backup is named with what it was saved without', () => {
  const note = 'Saved without your videos: 3.6 GB free, 4.4 GB needed.';
  const n = of({ backups: { ...WELL, last: { ok: true, note } } });
  assert.equal(n.line, `Everything works. The last backup was made 27 Dec, 2:00 am. ${note}`);
});

test('all is well: it says so with the last backup, and nothing comes up', () => {
  const n = of();
  assert.equal(n.line, 'Everything works. The last backup was made 27 Dec, 2:00 am.');
  assert.deepEqual(n.parts, []);
  assert.equal(n.more, S.board.nothing);
  assert.match(of({ jobs: [job('running')] }).more, /1 runs now/);
});

test('a stop or a pause he set is said first, with the way to it: "Everything works" would not be true', () => {
  const paused = (...keys) => ({ ...RUNS, paused: { ...RUNS.paused, ...Object.fromEntries(keys.map((k) => [k, true])) } });
  const stopped = of({ safety: { ...RUNS, stopped: true } });
  assert.equal(stopped.line, 'Posting is stopped. Nothing goes out. The last backup was made 27 Dec, 2:00 am.');
  assert.deepEqual(stopped.cure, { href: '#/settings/safety', text: 'Open Stop and pause' });
  assert.match(of({ safety: paused('worker', 'publishing') }).line, /^Paused: Background work, Posting\. The last backup/);
  assert.match(of({ safety: paused('paidGeneration') }).line, /^Everything works\./, 'paid AI switched off holds none of his work');
  const both = of({ safety: { ...RUNS, stopped: true }, health: [row('youtube', 'red', 'YouTube')] });
  assert.equal(both.line, 'Posting is stopped. Nothing goes out. 1 more thing needs you.');
  assert.deepEqual([both.parts, both.cure.href], [['health'], '#/settings/safety'], 'the row that needs him still comes up');
});

test('the one thing that needs him is the sentence, and its row comes up', () => {
  assert.deepEqual(of({ health: [row('youtube', 'red', 'YouTube')] }), { parts: ['health'], line: 'YouTube has a problem.', more: S.board.nothing, see: 'health', cure: { href: '#/settings/accounts', text: 'Open your accounts' } });
  const gemini = of({ health: [row('gemini', 'red', 'Gemini')] });
  assert.equal(gemini.line, 'Gemini has no key yet.', 'the only thing the app reports as broken there');
  assert.deepEqual(gemini.cure, { href: '#/settings/accounts?field=gemini_api_key', text: 'Open the AI keys' });
  assert.equal(of({ health: [row('worker', 'red', 'Background work')] }).cure, null, 'no page of the app can put it right');
  assert.equal(of({ health: [row('gemini', 'red', 'Gemini'), row('youtube', 'red', 'YouTube')] }).cure, null, 'two things: the row lists them');
  assert.deepEqual(of({ backups: { rows: [], last: null, unreadable: 0 }, health: [row('backup', 'red', 'Backup')] }).parts, ['backups'], 'the backup is said once, by the row that can save one');
  assert.equal(of({ backups: { ...WELL, last: { ok: false } } }).line, S.needs.backupFailed);
  assert.match(of({ health: [row('backup', 'red', 'Backup')] }).line, /^The newest backup is from 27 Dec/);
  assert.deepEqual(of({ health: [row('disk', 'red', 'Disk')] }).parts, ['cleanup']);
  for (const v of [{ reachable: false }, { reachable: true, lastFailed: true }, { reachable: true, count: 2, stale: true }]) assert.deepEqual(of({ vault: { configured: true, ...v } }).parts, ['vault']);
  assert.deepEqual(of({ vault: { configured: false, reachable: false } }).parts, [], 'a folder he never chose is no problem');
});

test('several things: the first is said and the others are counted; failed work comes first and stays where it is', () => {
  const n = of({ jobs: [job('failed')], health: [row('youtube', 'red', 'YouTube')], backups: { rows: [], last: null } });
  assert.equal(n.line, '1 piece of work did not finish. 2 more things need you.');
  assert.deepEqual(n.parts, ['backups', 'health']);
  assert.equal(n.see, null);
});

test('it never calls something fine that it does not know', () => {
  assert.equal(of({ src: { health: { status: 'loading', data: null } } }).line, S.loading);
  const failed = of({ src: { health: { status: 'failed', data: null } } });
  assert.equal(failed.line, S.needs.unread);
  assert.deepEqual(failed.parts, ['health'], 'the row with Try again comes up');
  const look = of({ health: [row('kaggle', 'amber', 'Kaggle')] });
  assert.match(look.line, /^Nothing is broken\. Kaggle needs a look\. The last backup/);
  assert.deepEqual(look.parts, []);
  assert.equal(look.see, 'health');
});

test('the two long lists are folded, each with one line on what is inside; what goes on now is open', () => {
  const frame = String(frameView());
  for (const id of ['start', 'look']) {
    const fold = frame.match(new RegExp(`<details class="[^"]*" id="ops-s-${id}">[\\s\\S]*?</details>`))[0];
    assert.match(fold, new RegExp(`^<details[^>]*><summary>[\\s\\S]*${S.inside[id].slice(0, 20)}[\\s\\S]*</summary>`));
  }
  assert.ok(frame.indexOf('data-needs') < frame.indexOf('data-region="jobs"'));
  assert.ok(!frame.slice(0, frame.indexOf('<details')).includes('data-region="health"'));
});
