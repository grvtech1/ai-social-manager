// The quiet Check screen (31 Dec): length judged by the platforms' own limits and by his last posted videos, a file he
// ticked "checked" not asked about again, and warnings his last approved videos already had folded into one line.
// Nothing leaves the report and a fail is never folded. Made-up examples only; no ffmpeg, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve, latestQc } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { findingOf } from '../src/qc/override.js';
import { durationCheck } from '../src/qc/checks.js';
import { privacyGroups } from '../src/qc/privacy-confirm.js';
import { withCurrentPrivacy, qcAfterPrivacyTick } from '../src/qc/run.js';
import { lookedAt } from '../src/qc/looked.js';
import { usualFindings, foldOf, postedLengths, CARE, FOLDABLE } from '../src/qc/usual.js';
import { CHECK_CLASSES } from '../src/qc/check-classes.js';
import { createRouter, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';

const ALL = ['youtube', 'instagram', 'facebook'];

// ── length ───────────────────────────────────────────────────────────────────
test('length: only a chosen platform\'s real limit fails, and the message names the platform', () => {
  assert.equal(durationCheck(70, { platforms: ALL }).status, 'pass');
  assert.equal(durationCheck(12, { platforms: ALL }).status, 'pass', 'no target of the app\'s own: 12 s is fine');
  const short = durationCheck(2, { platforms: ['instagram'] });
  assert.equal(short.status, 'fail');
  assert.match(short.detail, /Instagram Reels/);
  const long = durationCheck(181, { platforms: ['youtube', 'instagram'] });
  assert.equal(long.status, 'fail');
  assert.match(long.detail, /YouTube Shorts/);
  assert.doesNotMatch(long.detail, /Instagram/, 'Instagram takes 181 s, so it is not named');
  assert.equal(durationCheck(181, { platforms: ['instagram'] }).status, 'pass');
  assert.equal(durationCheck(901, { platforms: ['instagram'] }).status, 'fail');
});

test('length: Facebook\'s 90 s is left to its own check, which offers the Facebook version', () => {
  assert.equal(durationCheck(120, { platforms: ['facebook'] }).status, 'pass');
});

test('length: outside his last posted videos is a small note, never a fail; too few posts say nothing', () => {
  const own = [62, 71, 80];
  assert.equal(durationCheck(75, { platforms: ALL, own }).status, 'pass');
  const short = durationCheck(40, { platforms: ALL, own });
  assert.equal(short.status, 'warn');
  assert.match(short.detail, /shorter than your last posted videos \(62–80 s\)/);
  assert.match(durationCheck(100, { platforms: ALL, own }).detail, /longer than your last posted videos/);
  assert.equal(durationCheck(40, { platforms: ALL, own: [62, 71] }).status, 'pass');
});

function postedVideo(db, contentId, seconds, at, state = 'published') {
  const renderId = newId('rnd');
  const approvalId = newId('apr');
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, created_at) VALUES (?, ?, 'v', 'succeeded', ?, ?)", renderId, contentId, seconds, at);
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, 'v', ?, 'h', 'approved', 'owner', ?)", approvalId, contentId, renderId, at);
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at) VALUES (?, ?, 'youtube', ?, ?, ?, 'manual', ?, ?, ?)", newId('pst'), contentId, approvalId, approvalId, state, at, at, at);
}

test('postedLengths: the last ten videos that really went out, not this one', () => {
  const db = freshDb('posted-lengths');
  for (let i = 1; i <= 12; i += 1) postedVideo(db, `c${i}`, 30 + i, `2026-12-${String(i).padStart(2, '0')}T10:00:00.000Z`);
  postedVideo(db, 'failed-one', 500, '2026-12-29T10:00:00.000Z', 'failed');
  postedVideo(db, 'this-one', 600, '2026-12-30T10:00:00.000Z');
  assert.deepEqual(postedLengths(db, 'this-one'), [42, 41, 40, 39, 38, 37, 36, 35, 34, 33]);
});

// ── a file he ticked stays ticked ────────────────────────────────────────────
function asset(db, { sha, checked = false, kind = 'page_still', origin = 'web_capture', contentId = null, name = 'page.png' }) {
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}-${name}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  db.run("INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, content_id, original_name, privacy_checked, created_at) VALUES (?, ?, ?, ?, ?, 'quoted', ?, ?, ?, ?)", id, kind, file, sha, origin, contentId, name, checked ? 1 : 0, nowIso());
  return id;
}
const listed = (assetId, kind = 'page_still') => ({ kind, name: 'page.png', assetId, usage_rights: 'quoted', privacy_checked: false });
const renderWith = (...assets) => ({ assets_json: JSON.stringify(assets), timings_json: '{}' });
const row = (db, id) => db.get('SELECT * FROM assets WHERE id = ?', id);

test('lookedAt: the same bytes he ticked once are not asked again; a new file always is', () => {
  const db = freshDb('looked');
  asset(db, { sha: 'aaa', checked: true });
  const twin = asset(db, { sha: 'aaa' });
  const other = asset(db, { sha: 'bbb' });
  const nameless = asset(db, { sha: null });
  assert.equal(lookedAt(db, row(db, twin)), true);
  assert.equal(lookedAt(db, row(db, other)), false);
  assert.equal(lookedAt(db, row(db, nameless)), false, 'no hash, no memory');
  assert.equal(row(db, twin).privacy_checked, 0, 'nothing is ticked by itself');
  const render = renderWith(listed(twin), listed(other));
  assert.deepEqual(privacyGroups(db, render, {}).map((g) => g.key), [other]);
  assert.deepEqual(JSON.parse(withCurrentPrivacy(db, render).assets_json).map((a) => a.privacy_checked), [true, false]);
});

test('public demo clips never pass by themselves', () => {
  const db = freshDb('looked-demo');
  const capture = asset(db, { sha: 'ccc', origin: 'third_party_page', kind: 'screen_recording' });
  const demo = { kind: 'screen_recording', name: 'Public demo clip', origin: 'meta_official', usage_rights: 'quoted', privacy_checked: false };
  assert.deepEqual(privacyGroups(db, renderWith(listed(capture, 'screen_recording'), demo), {}).map((g) => g.key), [capture, 'Public demo clip']);
});

test('a tick also re-checks a video in review that shows the same file under another id', () => {
  const db = freshDb('looked-qc');
  const ticked = asset(db, { sha: 'ddd', checked: true });
  const twin = asset(db, { sha: 'ddd' });
  db.run("INSERT INTO content_items (id, title, series, pillar, state, current_version_id, created_at, updated_at) VALUES ('c1', 't', 's', 'tutorial', 'review_required', 'v1', ?, ?)", nowIso(), nowIso());
  db.run("INSERT INTO renders (id, content_id, version_id, status, assets_json, created_at) VALUES ('r1', 'c1', 'v1', 'succeeded', ?, ?)", JSON.stringify([listed(twin)]), nowIso());
  assert.equal(qcAfterPrivacyTick(db, ticked), 1);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.qc'").n, 1);
});

test('lookedAt: a screen recording\'s tick never carries to another upload, which can go out as the bare original', () => {
  const db = freshDb('looked-rec');
  const first = asset(db, { sha: 'rrr', kind: 'screen_recording', checked: true });
  const twin = asset(db, { sha: 'rrr', kind: 'screen_recording' });
  assert.equal(lookedAt(db, row(db, first)), true, 'the file he ticked stays ticked');
  assert.equal(lookedAt(db, row(db, twin)), false);
  asset(db, { sha: 'sss', kind: 'screenshot', checked: true });
  assert.equal(lookedAt(db, row(db, asset(db, { sha: 'sss', kind: 'screenshot' }))), true, 'a picture carries');
});

test('his screen confirmation is remembered for a screenshot, not for a recording or a captured page', async () => {
  const db = freshDb('looked-approve');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Screens', series: 'ai-in-30', pillar: 'tutorial' });
  const still = asset(db, { sha: 'eee', kind: 'screenshot', contentId: item.id, name: 'shot.png' });
  const rec = asset(db, { sha: 'fff', kind: 'screen_recording', contentId: item.id, name: 'rec.mp4' });
  const page = asset(db, { sha: 'hhh', contentId: item.id });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const fail = { id: 'privacy.media', status: 'fail', label: 'Screens show no private information', group: 'Privacy', detail: 'Not yet privacy-checked: shot.png, rec.mp4.' };
  const { renderId } = await fakeRenderAndQc(db, item.id, ver.id, { qcResult: 'fail', checks: [fail] });
  db.run('UPDATE renders SET assets_json = ? WHERE id = ?', JSON.stringify([listed(still, 'screenshot'), listed(rec, 'screen_recording'), listed(page)]), renderId);
  const qc = latestQc(db, ver.id);
  const groups = privacyGroups(db, db.get('SELECT * FROM renders WHERE id = ?', renderId), ver.package);
  await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, privacy: { renderId: qc.render_id, finding: findingOf(qc.checks[0]), groups: groups.map((g) => g.key) } });
  assert.equal(row(db, still).privacy_checked, 1);
  assert.equal(row(db, rec).privacy_checked, 0, 'his box covered the moments this video plays, not the whole recording');
  assert.equal(row(db, page).privacy_checked, 0, 'a long page capture is only shown in part');
});

// ── what his last approved videos already had ────────────────────────────────
function approved(db, contentId, acknowledged, at, reviewer = 'owner') {
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, 'v', 'h', 'approved', ?, ?, ?)", newId('apr'), contentId, reviewer, JSON.stringify(acknowledged), at);
}
const day = (n) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`;

/** An earlier video with its report, approved with every warning it had. */
function approvedWith(db, contentId, checks, at) {
  approved(db, contentId, checks.map((c) => c.id), at);
  db.run('UPDATE approvals SET render_id = ? WHERE content_id = ?', `r-${contentId}`, contentId);
  db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, 'v', ?, 'warn', ?, ?)", newId('qc'), contentId, `r-${contentId}`, JSON.stringify(checks), at);
}

test('usualFindings: what he ticked on each of his last five other approved videos, as the report said it then', () => {
  const db = freshDb('usual');
  db.run('PRAGMA foreign_keys = OFF');
  approved(db, 'old', ['too.old'], day(1));
  for (let i = 2; i <= 5; i += 1) approved(db, `c${i}`, [`id.${i}`], day(i));
  approved(db, 'c6', ['id.6'], day(6));
  approved(db, 'c6', ['id.6b'], day(7)); // the same video approved again counts once, with its newest ticks
  approved(db, 'this', ['its.own'], day(8));
  approved(db, 'auto', ['not.him'], day(9), 'auto-rules');
  approvedWith(db, 'c7', [{ id: 'hook.length', status: 'warn', detail: 'about 5 s' }], day(10));
  const before = usualFindings(db, 'this');
  assert.deepEqual(before.map((v) => [...v.keys()]), [['hook.length'], ['id.6b'], ['id.5'], ['id.4'], ['id.3']]);
  assert.equal(before[0].get('hook.length').detail, 'about 5 s');
});

/** `times` earlier videos that each had these findings. */
const had = (checks, times = 3) => Array.from({ length: times }, () => new Map(checks.map((c) => [c.id, c])));

test('foldOf: a warning is usual when at least three of the last five videos had it, never after one', () => {
  const human = { id: 'writing.human', status: 'warn' };
  assert.deepEqual([1, 2, 3, 5].map((n) => foldOf([human], had([human], n)).small.length), [0, 0, 1, 1]);
});

test('foldOf: usual warnings are small notes; a fail, a tick of his own, rights, privacy, a platform and this video\'s own claims never fold', () => {
  const c = (id, status = 'warn') => ({ id, status });
  const checks = [c('privacy.media', 'fail'), c('creator.visuals', 'manual'), c('privacy.screen_scan'), c('assets.rights'), c('facebook.version'), c('claims.attribution'), c('writing.human'), c('hook.rehook'), c('video.duration'), c('title.keyword', 'pass')];
  const fold = foldOf(checks, had(checks.filter((x) => x.id !== 'hook.rehook')));
  assert.deepEqual(fold.care, ['privacy.screen_scan', 'assets.rights', 'facebook.version']);
  assert.deepEqual(fold.small, ['writing.human']);
});

test('foldOf: with nothing approved yet, every warning is new', () => {
  assert.deepEqual(foldOf([{ id: 'writing.human', status: 'warn' }], []).small, []);
});

test('foldOf: only a habit of how videos are made can fold; this video\'s words, picture or sound are always shown', () => {
  const ids = ['facts.page', 'captions.match', 'recording.unheard', 'content.repeat_story', 'pages.highlights', 'language.hype', 'audio.silence', 'critic.word_ends', 'a.new_check'];
  const warned = ids.map((id) => ({ id, status: 'warn' }));
  assert.deepEqual(foldOf(warned, had(warned)), { care: [], small: [] });
  for (const id of FOLDABLE) assert.ok(Object.hasOwn(CHECK_CLASSES, id) && !CARE.includes(id), id);
});

// ── the same id, a habit today and a fault tomorrow ──
const warn = (id, more = {}) => ({ id, status: 'warn', ...more });
/** Does it fold after three videos that had the same finding (`before`: as they had it)? */
const foldsOne = (check, before = check) => foldOf([check], had([before])).small.length === 1;

test('quality numbers fold only when every number that missed had missed before: never black frames or a frozen stretch', () => {
  const numbers = (misses) => warn('quality.numbers', { metrics: Object.fromEntries(['motion.mean', 'motion.still_run', 'video.black_frames', 'audio.true_peak', 'hook.first_change'].map((id) => [id, misses.includes(id) ? 'warn' : 'pass'])) });
  assert.equal(foldsOne(numbers(['motion.mean', 'audio.true_peak', 'hook.first_change'])), true);
  assert.equal(foldsOne(numbers(['motion.mean']), numbers(['motion.mean', 'hook.first_change'])), true, 'one less than usual');
  assert.equal(foldsOne(numbers(['motion.mean', 'audio.true_peak']), numbers(['motion.mean'])), false, 'sound that is too loud for the first time is news');
  assert.equal(foldsOne(numbers(['motion.mean']), warn('quality.numbers')), false, 'the earlier reports did not say what missed');
  assert.equal(foldsOne(numbers(['motion.mean', 'video.black_frames'])), false, '12 s of black is not a small note');
  assert.equal(foldsOne(numbers(['motion.still_run'])), false, 'nor a 40 s freeze');
  assert.equal(foldsOne(warn('quality.numbers')), false, 'a report that does not say what missed');
  assert.equal(foldsOne(warn('quality.numbers', { metrics: { 'motion.mean': 'warn', 'video.black_frames': 'skipped', 'motion.still_run': 'pass' } })), false, 'a picture nobody measured is not fine');
});

test('black and frozen picture are looked at before a post, and never fold', () => {
  for (const id of ['video.black_frames', 'motion.still_run']) assert.deepEqual(foldOf([warn(id)], had([warn(id)])), { care: [id], small: [] });
});

test('loudness is always shown: it warns only 2.5 LU or more from -14, five times what the finaliser leaves', () => {
  assert.equal(foldsOne(warn('audio.loudness')), false);
});

test('a still picture folds only when it is no longer than in the videos he last approved', () => {
  const stretch = (s, first = null) => warn('critic.static_stretch', { detail: `longest static stretch ${s} s (0.00 s to ${s} s)${first ? `; first new visual at ${first} s` : ''}.` });
  const usual = stretch('20.00', '6.00');
  assert.equal(foldsOne(stretch('17.12'), usual), true);
  assert.equal(foldsOne(stretch('17.12', '5.00'), usual), true);
  assert.equal(foldsOne(stretch('90.00'), usual), false, 'the same id, a fault this time');
  assert.equal(foldsOne(stretch('17.12', '12.00'), usual), false, 'a later first new picture');
  assert.equal(foldsOne(stretch('5.00'), warn('critic.static_stretch')), false, 'nothing to compare with');
  assert.equal(foldsOne(warn('critic.static_stretch', { detail: 'something else' }), usual), false);
  assert.equal(foldsOne(warn('critic.static_stretch', { detail: 'nothing moves for 60.00 s (0.00 s to 60.00 s; 70.00 s to 75.00 s); first new visual at 5.00 s.' }), usual), false, 'one part in new words: not read as zero');
  assert.equal(foldsOne(warn('critic.static_stretch', { detail: 'longest static stretch 17.00 s (0.00 s to 17.00 s; 20.00 s to 26.00 s; 30.00 s to 35.00 s); first new visual at 5.00 s.' }), usual), true, 'the three longest are named in brackets');
  const one = [stretch('40.00'), stretch('4.00'), stretch('4.00'), stretch('4.00'), stretch('4.00')].map((c) => new Map([[c.id, c]]));
  assert.deepEqual(foldOf([stretch('30.00')], one).small, [], 'one very still video he once let through is no habit');
});

test('a late first word and a long first sentence fold only when three videos were as late, or as long', () => {
  const word = (ms) => warn('critic.first_word', { detail: `The first word starts at ${ms} ms (target: under 300 ms).` });
  assert.equal(foldsOne(word(350), word(400)), true);
  assert.equal(foldsOne(word(4200), word(350)), false, '4 s of silence at the start is not the usual third of a second');
  const guessed = (n, s) => warn('hook.length', { detail: `The hook has ${n} words: about ${s} s to say — over the 8-word limit, and the first 3 s decide whether people stay.` });
  const measured = (s) => warn('hook.length', { detail: `Your first sentence takes ${s} s (12 words), and the first 3 s decide whether people stay.` });
  assert.equal(foldsOne(guessed(13, 5), guessed(18, 6.9)), true);
  assert.equal(foldsOne(measured(9.4), guessed(18, 6.9)), false);
  assert.equal(foldsOne(warn('hook.length', { detail: 'in other words' }), guessed(18, 6.9)), false, 'no number: shown');
});

test('an empty frame after a cut is never folded with the usual cross-fades', () => {
  assert.equal(foldsOne(warn('critic.transitions', { detail: 'Two pictures see-through at once (a double exposure): 1.00 s to 1.20 s.' })), true);
  assert.equal(foldsOne(warn('critic.transitions', { detail: 'An empty frame right after a cut: at 3.00 s.' })), false);
});

test('the length note and the recording\'s light and sound are about this video, so they are shown', () => {
  for (const id of ['video.duration', 'recording.quality']) assert.equal(foldsOne(warn(id)), false, id);
});

// ── GET /api/content/:id ─────────────────────────────────────────────────────
async function serve(t, db, settings) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: null });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return async (p) => (await (await fetch(`http://127.0.0.1:${server.address().port}${p}`)).json()).data;
}

test('GET says what to show first and what to fold, and re-checks a report that stops on a screen he has since ticked', async (t) => {
  const db = freshDb('quiet-api');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Quiet', series: 'ai-in-30', pillar: 'tutorial' });
  asset(db, { sha: 'ggg', checked: true });
  const twin = asset(db, { sha: 'ggg', contentId: item.id });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const check = (id, status) => ({ id, status, label: id, group: 'g', detail: 'd' });
  const { renderId } = await fakeRenderAndQc(db, item.id, ver.id, { qcResult: 'fail', checks: [check('privacy.media', 'fail'), check('writing.human', 'warn'), check('assets.rights', 'warn'), check('hook.rehook', 'warn')] });
  db.run('UPDATE renders SET assets_json = ? WHERE id = ?', JSON.stringify([listed(twin)]), renderId);
  for (const n of [1, 2, 3]) approved(db, `earlier${n}`, ['writing.human', 'assets.rights'], day(n));
  const get = await serve(t, db, settings);
  const d = await get(`/api/content/${item.id}`);
  assert.deepEqual(d.qcFold, { care: ['assets.rights'], small: ['writing.human'] });
  for (const id of ['privacy.media', 'writing.human', 'assets.rights', 'hook.rehook']) assert.ok(d.qc.checks.some((c) => c.id === id), `nothing leaves the report: ${id}`);
  assert.deepEqual(d.privacyPending, []);
  await get(`/api/content/${item.id}`);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.qc'").n, 1, 'queued once for this report');
});
