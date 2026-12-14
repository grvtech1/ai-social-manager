// W0.3 step 6: the release check scripts/voice-coverage.mjs (gate B) on made-up scripts of generic words.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/voice-coverage.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { GATE, measure, readScripts } from '../scripts/voice-coverage-lib.mjs';
import { liveDbReason } from '../scripts/voice-live-db-guard.mjs';

const script = (n, text) => ({ id: `c${n}`, at: `2026-12-0${n}`, scenes: [{ id: 's1', narration: text }] });
const tmp = (name) => { const d = path.join(paths.data, `cov-${name}-${process.pid}`); fs.mkdirSync(d, { recursive: true }); return d; };
const seedWith = (pairs) => {
  const file = path.join(tmp('seed'), `seed-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({ pairs: pairs.map((rom) => ({ rom, devs: [['अ', 5]] })) }));
  return file;
};
const SEED = ['kya', 'hai', 'nahi', 'aur', 'bhi', 'ho', 'toh', 'ki'];

/** A valid package (from the idea template) whose scenes are `scenes`. */
const packageFor = (db) => packageFromIdea(getIdea('agents-explained'), settingsFor(db));
function world(db, title, scenes) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFor(db), { createdBy: 'test' });
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...packageFor(db), scenes }), v.id);
  return item;
}

test('coverage: the seed alone covers the words it has, the rest is the stop-and-ask list', () => {
  const scripts = [script(1, 'kya hai aur apk apk'), script(2, 'nahi bhi ho knobs')];
  const r = measure({ scripts, seedFile: seedWith(SEED), count: 2, mode: 'seed' });
  assert.deepEqual(r.perScript.map((m) => [m.total, m.covered, m.list]), [[5, 3, 1], [4, 3, 1]]);
  assert.equal(r.coveragePct, 66.7);
  assert.equal(r.listMax, 1);
  assert.equal(r.guessed, 0);
  assert.equal(r.seedKeys, SEED.length);
  assert.equal(r.pass, false, '66.7% is under the gate');
});

test('coverage: a growing table teaches each script to the next; older mode holds the window out', () => {
  const scripts = [script(1, 'kya hai apk'), script(2, 'kya hai apk knobs'), script(3, 'toh apk knobs')];
  const grow = measure({ scripts, seedFile: seedWith(SEED), count: 2, mode: 'growing' });
  assert.deepEqual(grow.perScript.map((m) => m.list), [1, 0], 'script 2 meets knobs; script 3 has learned both words');
  const older = measure({ scripts, seedFile: seedWith(SEED), count: 2, mode: 'older' });
  assert.deepEqual(older.perScript.map((m) => m.list), [1, 1], 'apk is known from before the window; knobs stays unknown because the window teaches nothing');
});

test('coverage: numbers 0 to 100 are covered, other digits are on the list; the gate lines', () => {
  const r = measure({ scripts: [script(1, '16 aur 7b hai')], seedFile: seedWith(SEED), count: 1, mode: 'seed' });
  assert.deepEqual(r.perScript[0], { total: 4, covered: 3, list: 1, guessed: 0 });
  assert.deepEqual({ ...GATE }, { coveragePct: 90, listMean: 15, guessed: 0 });
  const full = measure({ scripts: [script(1, 'kya hai kya hai kya hai kya hai kya hai')], seedFile: seedWith(SEED), count: 1, mode: 'seed' });
  assert.equal(full.coveragePct, 100);
  assert.equal(full.pass, true);
});

// 14 Dec (his pick, "Average 15 or less"): the stop-list line is judged on the mean, not on every script.
const unknownWords = (n, tag) => Array.from({ length: n }, (_, i) => `w${tag}${String.fromCharCode(97 + i)}x`).join(' ');

test('coverage: a mean list over 15 words fails the gate even when the coverage is high', () => {
  const text = `${unknownWords(16, 'a')} ${'kya hai '.repeat(200)}`;
  const r = measure({ scripts: [script(1, text)], seedFile: seedWith(SEED), count: 1, mode: 'seed' });
  assert.ok(r.coveragePct > 90);
  assert.equal(r.listMax, 16);
  assert.equal(r.over, 1);
  assert.equal(r.listMean, 16);
  assert.equal(r.pass, false);
});

test('coverage: one script over 15 passes when the mean list is 15 or less', () => {
  const filler = 'kya hai '.repeat(200);
  const scripts = [script(1, `${unknownWords(20, 'b')} ${filler}`), script(2, `${unknownWords(4, 'c')} ${filler}`)];
  const r = measure({ scripts, seedFile: seedWith(SEED), count: 2, mode: 'seed' });
  assert.equal(r.listMax, 20);
  assert.equal(r.over, 1);
  assert.equal(r.listMean, 12);
  assert.equal(r.pass, true);
});

test('coverage: an unknown mode is refused; a missing seed file starts empty', () => {
  assert.throws(() => measure({ scripts: [], seedFile: 'x', mode: 'best' }), /Unknown mode/);
  const r = measure({ scripts: [script(1, 'kya hai')], seedFile: path.join(tmp('none'), 'missing.json'), count: 1, mode: 'seed' });
  assert.equal(r.coveragePct, 0);
  assert.equal(r.seedKeys, 0);
});

test('readScripts: the latest version of each video, oldest first, read-only; videos without narration are left out', () => {
  const db = freshDb('vw-cov');
  const make = (title, narrations) => {
    const item = world(db, title, [{ id: 's1', narration: 'old words' }]);
    const v2 = addVersion(db, item.id, packageFor(db), { createdBy: 'test' });
    db.run('UPDATE content_versions SET package_json = ?, created_at = ? WHERE id = ?', JSON.stringify({ ...packageFor(db), scenes: narrations.map((n, i) => ({ id: `s${i + 1}`, narration: n })) }), `2026-12-0${narrations.length}`, v2.id);
    return [item.id];
  };
  const [a] = make('a', ['kya hai', 'nahi']);
  make('mute', ['']);
  const [b] = make('b', ['aur']);
  const copy = path.join(tmp('copy'), 'copy.db');
  db.raw.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
  const got = readScripts(copy);
  assert.deepEqual(got.map((s) => s.id), [b, a], 'ordered by the version date');
  assert.deepEqual(got[1].scenes.map((s) => s.narration), ['kya hai', 'nahi'], 'the latest version, not the first');
  assert.throws(() => readScripts(path.join(tmp('copy'), 'absent.db')), /./, 'a missing file is an error, never an empty database made in its place');
  assert.equal(fs.existsSync(path.join(tmp('copy'), 'absent.db')), false);
});

test('the command: prints the three numbers, never script text; refuses the live database and a missing copy', () => {
  const db = freshDb('vw-cov-cli');
  world(db, 'cli', [{ id: 's1', narration: 'kya hai secretword aur' }]);
  const dir = tmp('cli');
  const copy = path.join(dir, 'copy.db');
  db.raw.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
  const seed = path.join(dir, 'seed.json');
  fs.writeFileSync(seed, JSON.stringify({ pairs: SEED.map((rom) => ({ rom, devs: [['अ', 5]] })) }));
  const bin = fileURLToPath(new URL('../scripts/voice-coverage.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args], { encoding: 'utf8', env: { ...process.env, ASM_DATA_DIR: paths.data } });
  const ok = run('--db', copy, '--seed', seed, '--count', '1', '--mode', 'all');
  assert.match(ok.stdout, /coverage of word occurrences: 75%/);
  assert.match(ok.stdout, /stop-and-ask list: mean 1 words, most 1/);
  assert.match(ok.stdout, /guessed words: 0/);
  assert.doesNotMatch(ok.stdout + ok.stderr, /secretword/);
  assert.equal(ok.status, 1, 'a gate failed (75% is under 90%)');
  fs.writeFileSync(paths.db, '');
  const live = run('--db', paths.db);
  assert.equal(live.status, 1);
  assert.match(live.stderr, /live database/);
  assert.equal(run('--db', path.join(dir, 'absent.db')).status, 1);
});

test('live database guard: the same file by any path, and any app.db in a data folder of the app, is refused', (t) => {
  const main = tmp('main');
  fs.mkdirSync(path.join(main, 'data'), { recursive: true });
  const live = path.join(main, 'data', 'app.db');
  fs.writeFileSync(live, 'x');
  const roots = [main];
  assert.match(liveDbReason(live, { liveDb: live, roots: [] }), /live database/, 'the live path itself');
  const other = tmp('other');
  fs.mkdirSync(path.join(other, 'data'), { recursive: true });
  const stray = path.join(other, 'data', 'app.db');
  fs.writeFileSync(stray, 'x');
  assert.equal(liveDbReason(stray, { liveDb: live, roots }), null, 'an app.db that is not under the app is a copy');
  const named = path.join(main, 'data', 'APP.DB');
  assert.match(liveDbReason(named, { liveDb: path.join(other, 'zzz.db'), roots }), /live database/, 'an app.db in the data folder of the main checkout, any case');
  const copy = path.join(tmp('copies'), 'copy.db');
  fs.writeFileSync(copy, 'x');
  assert.equal(liveDbReason(copy, { liveDb: live, roots }), null, 'a copy elsewhere passes');
  const hard = path.join(tmp('copies'), 'hard.db');
  fs.linkSync(live, hard);
  assert.match(liveDbReason(hard, { liveDb: live, roots }), /live database|link/i, 'a second name for the live file');
  const soft = path.join(tmp('copies'), 'soft.db');
  try { fs.symlinkSync(live, soft, 'file'); } catch (err) { if (!['EPERM', 'EACCES'].includes(err.code)) throw err; return t.skip('no file links here'); }
  assert.match(liveDbReason(soft, { liveDb: live, roots }), /live database/, 'a link to the live file');
});
