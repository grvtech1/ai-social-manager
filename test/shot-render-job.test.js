// P1D D3: the shot.render job (src/jobs/shot-render-job.js) with the Real screen maker. The page capture is a fake that writes a
// real small picture: no browser, no network. Rules: a good run keeps one picture and writes its result; a failed run leaves the
// line's look as it is and gives a plain message (no paths); a cancelled run keeps nothing; no version, approval or look is touched.
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { AppError } from '../src/core/errors.js';
import { newId, nowIso } from '../src/core/util.js';
import { claimNext, complete, fail, getJob } from '../src/jobs/queue.js';
import { shotRenderJob } from '../src/jobs/shot-render-job.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { maxRunFor } from '../src/jobs/worker.js';
import { startShot, shotStatus } from '../src/looks/shot-render.js';
import { findPreview, savePreview } from '../src/looks/preview-files.js';
import { listRows } from '../src/looks/line-looks.js';
import { lineHash } from '../src/looks/text-hash.js';
import { linesWithoutPage } from '../src/looks/adapters/screen-render.js';
import { makeState } from '../src/looks/make-state.js';
import { OK_CHECKS, SIGNAL_DEPS, approvalState } from './looks-make-helpers.js';

const REPORT = 'On July 18, during an automated test, Claude submitted a tip to a police website. The tip was flagged as spam by the police system. Anthropic told police on October 8, more than two months later.';
const POLICE = 'Police said they were told on 7 October 2026. The form asks for a description of the incident.';
const EVIDENCE = [
  { id: 'ev1', url: 'https://example.com/report', publisher: 'Anthropic report', title: 'Agent incident report', excerpt: REPORT },
  { id: 'ev2', url: 'https://example.com/police', publisher: 'Philadelphia police', title: 'Police statement', excerpt: POLICE },
];
const POINTS = [
  ['hook', 'hook', 'Claude ne police ko ek fake tip bhej di, aur kisi ko pata nahi chala.', []],
  ['ctx', 'context', 'July 18 ko ek automated test mein Claude ne police website pe tip submit kar di, aur wo spam mein chali gayi.', ['c1']],
  ['opinion', 'takeaway', 'Agent ko sirf ye mat batao ki kya karna hai, ye bhi batao ki kya bilkul nahi karna, warna wo apni marzi chalayega.', []],
];
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 9)]);

const made = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-shotjob-'));
  made.push(dir);
  return dir;
}

/** A scripted video with two sources; line 'ctx' is said by the first source, the others by none. */
function setup({ mutate = (p) => p } = {}) {
  const db = freshDb();
  const settings = settingsFor(db);
  for (const e of EVIDENCE) db.run('INSERT INTO evidence (id, url, publisher, title, summary, excerpt, retrieved_at) VALUES (?, ?, ?, ?, NULL, ?, ?)', e.id, e.url, e.publisher, e.title, e.excerpt, nowIso());
  const item = createContentItem(db, { title: 'Claude fake tip', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const visuals = base.scenes.map((s) => s.visual).filter((v) => v.type !== 'media');
  const pkg = mutate({
    ...base,
    scenes: POINTS.map(([id, role, narration, claimIds], i) => ({ id, role, narration, claimIds, visual: visuals[i % visuals.length] })),
    sources: EVIDENCE.map((e, i) => ({ id: `s${i + 1}`, url: e.url, publisher: e.publisher, title: e.title, publishedAt: null, retrievedAt: nowIso(), evidenceId: e.id, verifiedAt: null })),
    claims: [{ id: 'c1', text: 'On July 18 Claude submitted a tip to a police website', type: 'confirmed_fact', sourceIds: ['s1'] }],
  });
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, version, dir: scratch() };
}

/** A capture of `url` holding `wordsText`, and a real picture on disk for it. `fails` makes it throw an error with that code. */
function fakeCapture(f, wordsText, { fails = null, onCall = () => {} } = {}) {
  const calls = [];
  const capture = async ({ url, contentId }) => {
    calls.push(url);
    await onCall();
    if (fails) throw Object.assign(new Error(fails.message ?? 'capture failed'), { code: fails.code });
    const words = wordsText.split(' ').map((t, i) => [t, 10 + (i % 8) * 60, 20 + Math.floor(i / 8) * 30, 55, 22, 0]);
    const meta = { url, finalUrl: url, title: 'Page', capturedAt: nowIso(), css: { w: 500, h: 400 }, scale: 2, y0: 0, docHeight: 800, words, blocks: [[0, 0, 500, 400]], images: [], fields: [], buttons: [], pii: [], truncated: false };
    const id = newId('ast');
    const file = path.join(f.dir, `${id}.png`);
    fs.writeFileSync(file, JPEG);
    f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'page.png', 'x', 'web_capture', 'quoted', '[]', ?, ?, ?)", id, file, contentId, nowIso(), JSON.stringify(meta));
    return f.db.get('SELECT * FROM assets WHERE id = ?', id);
  };
  return { capture, calls };
}

const shotOf = (f, lineId = 'ctx', over = {}) => ({
  contentId: f.item.id, versionId: f.version.id, lineId, look: 'screen',
  textHash: lineHash(f.version.package.scenes.find((s) => s.id === lineId).narration), ...over,
});
const run = (f, payload, deps = {}, extra = {}) => shotRenderJob({ db: f.db, settings: f.settings, payload, log: () => {}, signal: undefined, ...extra }, { root: path.join(f.dir, 'previews'), ...deps });
const root = (f) => path.join(f.dir, 'previews');
const versions = (f) => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.item.id).n;

test('a good run captures the page that says the line, keeps one picture and writes a result without paths', async () => {
  const f = setup();
  const cap = fakeCapture(f, REPORT);
  const result = await run(f, { ...shotOf(f), seconds: 6.5 }, { capture: cap.capture });
  assert.deepEqual(cap.calls, ['https://example.com/report']);
  const file = findPreview({ root: root(f), contentId: f.item.id, versionId: f.version.id, lineId: 'ctx', look: 'screen' });
  assert.ok(file && fs.readFileSync(file).equals(JPEG));
  assert.deepEqual(result, { look: 'screen', seconds: 6.5, bytes: JPEG.length, assetId: f.db.get("SELECT id FROM assets WHERE kind = 'page_still'").id });
  assert.ok(!JSON.stringify(result).includes(f.dir) && !/[A-Za-z]:[\\/]/.test(JSON.stringify(result)));
});

test('a result with no length in the payload has no seconds (nothing is made up)', async () => {
  const f = setup();
  const result = await run(f, shotOf(f), { capture: fakeCapture(f, REPORT).capture });
  assert.deepEqual(Object.keys(result).sort(), ['assetId', 'bytes', 'look']);
});

test('a line that already has its page shown from a capture uses that picture: no new capture', async () => {
  const f = setup();
  const own = fakeCapture(f, REPORT);
  const asset = await own.capture({ url: 'https://example.com/report', contentId: f.item.id });
  const withPage = addVersion(f.db, f.item.id, { ...f.version.package, scenes: f.version.package.scenes.map((s) => (s.id === 'opinion' ? { ...s, broll: { kind: 'page', assetId: asset.id, page: { sourceId: 's1', marks: [{ text: 'a tip to a police website' }], stamps: [] } } } : s)) }, { createdBy: 'test' });
  const shot = { contentId: f.item.id, versionId: withPage.id, lineId: 'opinion', look: 'screen', textHash: lineHash(withPage.package.scenes[2].narration) };
  const cap = fakeCapture(f, REPORT);
  await run(f, shot, { capture: cap.capture });
  assert.deepEqual(cap.calls, []);
  assert.ok(findPreview({ root: root(f), contentId: f.item.id, versionId: withPage.id, lineId: 'opinion', look: 'screen' }));
});

test('a page he chose himself for a line no source says: made again after a failed try, it is that page', async () => {
  const f = setup();
  const asset = await fakeCapture(f, REPORT).capture({ url: 'https://example.com/report', contentId: f.item.id });
  const withPage = addVersion(f.db, f.item.id, { ...f.version.package, scenes: f.version.package.scenes.map((s) => (s.id === 'opinion' ? { ...s, broll: { kind: 'page', assetId: asset.id, page: { sourceId: 's1', marks: [{ text: 'a tip to a police website' }], stamps: [] } } } : s)) }, { createdBy: 'test' });
  const shot = { contentId: f.item.id, versionId: withPage.id, lineId: 'opinion', look: 'screen', textHash: lineHash(withPage.package.scenes[2].narration), fresh: true };
  const cap = fakeCapture(f, REPORT);
  const result = await run(f, shot, { capture: cap.capture });
  assert.deepEqual([cap.calls, result.assetId], [[], asset.id]);
});

test('which lines no page can be shown for: known before anything is made', async () => {
  const f = setup();
  assert.deepEqual([...linesWithoutPage(f.db, f.version.package)], ['hook', 'opinion']);
  const asset = await fakeCapture(f, REPORT).capture({ url: 'https://example.com/report', contentId: f.item.id });
  const own = { ...f.version.package, scenes: f.version.package.scenes.map((s) => (s.id === 'opinion' ? { ...s, broll: { kind: 'page', assetId: asset.id } } : s)) };
  assert.deepEqual([...linesWithoutPage(f.db, own)], ['hook'], 'his own page counts');
  fs.rmSync(asset.path);
  assert.deepEqual([...linesWithoutPage(f.db, own)], ['hook', 'opinion'], 'not when its picture is gone');
  assert.deepEqual([...linesWithoutPage(f.db, { ...f.version.package, sources: [], claims: [] })], [], 'a video with no page at all says so for every line (availability.js)');
  const { lines } = await makeState({ db: f.db, settings: f.settings, dataDir: f.dir, secrets: { has: () => false } }, f.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  assert.deepEqual(lines.map((l) => l.noPage), [true, false, true]);
});

/** A video whose line 'opinion' already shows a captured page (recent, with the line on it) and the shot asked for that line. */
async function withShownPage() {
  const f = setup();
  const own = fakeCapture(f, REPORT);
  const asset = await own.capture({ url: 'https://example.com/report', contentId: f.item.id });
  const withPage = addVersion(f.db, f.item.id, { ...f.version.package, scenes: f.version.package.scenes.map((s) => (s.id === 'ctx' ? { ...s, broll: { kind: 'page', assetId: asset.id, page: { sourceId: 's1', marks: [{ text: 'a tip to a police website' }], stamps: [] } } } : s)) }, { createdBy: 'test' });
  const shot = { contentId: f.item.id, versionId: withPage.id, lineId: 'ctx', look: 'screen', textHash: lineHash(withPage.package.scenes[1].narration) };
  return { f, asset, withPage, shot };
}
const pages = (f) => f.db.all("SELECT id FROM assets WHERE kind = 'page_still' AND content_id = ?", f.item.id).map((r) => r.id);

test('a shot made AGAIN (fresh in the payload) captures the page anew, even when the line shows a page and a recent capture is on file', async () => {
  const { f, asset, shot, withPage } = await withShownPage();
  const cap = fakeCapture(f, REPORT);
  const result = await run(f, { ...shot, fresh: true }, { capture: cap.capture });
  assert.deepEqual(cap.calls, ['https://example.com/report'], 'the page was captured, not the picture the line shows');
  const now = pages(f);
  assert.equal(now.length, 2);
  assert.ok(now.includes(asset.id) && now.some((id) => id !== asset.id), 'a new asset next to the old one');
  assert.ok(findPreview({ root: root(f), contentId: f.item.id, versionId: withPage.id, lineId: 'ctx', look: 'screen' }));
  assert.equal(result.look, 'screen');
});

test('fresh is only true for true: "yes", 1 or a string do not skip the picture the line shows', async () => {
  for (const fresh of ['yes', 1, 'true', null]) {
    const { f, shot } = await withShownPage();
    const cap = fakeCapture(f, REPORT);
    await run(f, { ...shot, fresh }, { capture: cap.capture });
    assert.deepEqual(cap.calls, [], `fresh ${JSON.stringify(fresh)} reuses the picture`);
  }
});

test('a shot made again whose capture fails: the shot reads failed with a plain message, the earlier picture is not offered as ready, no new asset', async () => {
  const { f, asset, shot, withPage } = await withShownPage();
  const where = { root: root(f), contentId: f.item.id, versionId: withPage.id, lineId: 'ctx', look: 'screen' };
  // The first make copies the page the line shows and leaves its picture and its finished job.
  const first = startShot({ db: f.db }, shot);
  const firstJob = claimNext(f.db, 'w', 60_000);
  assert.equal(firstJob.id, first.job.id);
  const made = await run(f, firstJob.payload, { capture: fakeCapture(f, REPORT).capture });
  complete(f.db, firstJob.id, made);
  assert.ok(findPreview(where), 'an earlier picture is on disk');
  // Made again: the capture fails.
  const again = startShot({ db: f.db }, shot, { fresh: true });
  const job = claimNext(f.db, 'w', 60_000);
  assert.equal(job.id, again.job.id);
  assert.equal(job.payload.fresh, true);
  const cap = fakeCapture(f, REPORT, { fails: { code: 'timeout', message: 'Navigation timeout at C:\\work\\tools\\chrome.exe' } });
  await assert.rejects(run(f, job.payload, { capture: cap.capture }), (err) => {
    assert.equal(err.code, 'screen_capture_failed');
    assert.equal(err.message, 'The page could not be captured: the page took too long to load.');
    fail(f.db, job.id, err);
    return true;
  });
  assert.deepEqual(cap.calls, ['https://example.com/report'], 'a capture was tried, not the picture the line shows');
  const state = shotStatus(f.db, shot);
  assert.equal(state.state, 'failed');
  assert.equal(state.previewUrl, null, 'the earlier picture is not offered as ready');
  assert.equal(state.error.message, 'The page could not be captured: the page took too long to load.');
  assert.ok(!/[A-Za-z]:[\\/]/.test(state.error.message));
  assert.deepEqual(pages(f), [asset.id], 'no new asset');
});

test('the job result names the page its picture is of: the line\'s own page on a first make, the NEW capture on a make again', async () => {
  const { f, asset, shot } = await withShownPage();
  const first = await run(f, shot, { capture: fakeCapture(f, REPORT).capture });
  assert.equal(first.assetId, asset.id, 'copied the page in the video');
  const again = await run(f, { ...shot, fresh: true }, { capture: fakeCapture(f, REPORT).capture });
  assert.notEqual(again.assetId, asset.id);
  assert.ok(pages(f).includes(again.assetId), 'a page_still of this video');
  assert.ok(!JSON.stringify(again).includes(f.dir), 'an id, never a path');
});

test('a run changes no version, approval, post or line look', async () => {
  const f = setup();
  f.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', f.version.id, f.item.id);
  const before = approvalState(f.db, f.item.id);
  const rows = JSON.stringify(listRows(f.db, f.item.id));
  await run(f, shotOf(f), { capture: fakeCapture(f, REPORT).capture });
  assert.equal(approvalState(f.db, f.item.id), before);
  assert.equal(JSON.stringify(listRows(f.db, f.item.id)), rows);
  assert.equal(versions(f), 1);
});

test('a capture that fails: a plain message with the reason, no picture, the look of the line untouched, and the shot says failed with a fix', async () => {
  const f = setup();
  const started = startShot({ db: f.db }, shotOf(f));
  const job = claimNext(f.db, 'w', 60_000);
  assert.equal(job.id, started.job.id);
  const rows = JSON.stringify(listRows(f.db, f.item.id));
  const cap = fakeCapture(f, REPORT, { fails: { code: 'timeout', message: 'Navigation timeout at C:\\work\\tools\\chrome.exe' } });
  await assert.rejects(run(f, job.payload, { capture: cap.capture }), (err) => {
    assert.ok(err instanceof AppError);
    assert.equal(err.message, 'The page could not be captured: the page took too long to load.');
    assert.ok(!/[A-Za-z]:[\\/]/.test(`${err.message} ${err.hint ?? ''}`), 'no path');
    fail(f.db, job.id, err);
    return true;
  });
  assert.equal(findPreview({ root: root(f), contentId: f.item.id, versionId: f.version.id, lineId: 'ctx', look: 'screen' }), null);
  assert.equal(JSON.stringify(listRows(f.db, f.item.id)), rows);
  assert.equal(getJob(f.db, job.id).status, 'failed');
  const state = shotStatus(f.db, shotOf(f));
  assert.equal(state.state, 'failed');
  assert.equal(state.error.message, 'The page could not be captured: the page took too long to load.');
  assert.ok(state.error.fix.length > 0);
});

test('an engine message with a path and a stack is cleaned before it is kept', async () => {
  const f = setup();
  const cap = fakeCapture(f, REPORT, { fails: { code: 'weird', message: 'spawn failed\n    at run (C:\\work\\app\\src\\x.js:10:5)' } });
  await assert.rejects(run(f, shotOf(f), { capture: cap.capture }), (err) => !/[A-Za-z]:[\\/]/.test(err.message) && !/\n/.test(err.message) && err.message.length > 10);
});

test('a site that is blocked: the reason says so, and the quote card that the storyboard would make is not kept as a page', async () => {
  const f = setup();
  const cap = fakeCapture(f, REPORT, { fails: { code: 'blocked_address' } });
  await assert.rejects(run(f, shotOf(f), { capture: cap.capture }), (err) => err.message === 'The page could not be captured: the site is on a local or blocked address.');
  assert.equal(findPreview({ root: root(f), contentId: f.item.id, versionId: f.version.id, lineId: 'ctx', look: 'screen' }), null);
});

test('a captured page that does not hold the line gives a plain message, not a picture', async () => {
  const f = setup();
  const cap = fakeCapture(f, 'Nothing about the report is on this page at all, only other words here.');
  await assert.rejects(run(f, shotOf(f), { capture: cap.capture }), (err) => /not on the page/i.test(err.message));
  assert.equal(findPreview({ root: root(f), contentId: f.item.id, versionId: f.version.id, lineId: 'ctx', look: 'screen' }), null);
});

test('a line that no source of the video says has no page to show: no capture is tried', async () => {
  const f = setup();
  const cap = fakeCapture(f, REPORT);
  await assert.rejects(run(f, shotOf(f, 'opinion'), { capture: cap.capture }), (err) => err.message === 'No page of this video says this line.' && err.code === 'no_page_for_line');
  assert.deepEqual(cap.calls, []);
});

test('words that changed while the shot waited: the shot is dropped, nothing is captured', async () => {
  const f = setup();
  const cap = fakeCapture(f, REPORT);
  await assert.rejects(run(f, shotOf(f, 'ctx', { textHash: 'someone-else' }), { capture: cap.capture }), (err) => err.code === 'shot_obsolete' && /changed/.test(err.message));
  assert.deepEqual(cap.calls, []);
});

test('a newer version of the script while the shot waited: the shot is dropped', async () => {
  const f = setup();
  addVersion(f.db, f.item.id, f.version.package, { createdBy: 'test' });
  const cap = fakeCapture(f, REPORT);
  await assert.rejects(run(f, shotOf(f), { capture: cap.capture }), (err) => err.code === 'shot_obsolete');
  assert.deepEqual(cap.calls, []);
});

test('a line that is not in the script any more: the shot is dropped', async () => {
  const f = setup();
  await assert.rejects(run(f, shotOf(f, 'ctx', { lineId: 'gone', textHash: 'x' }), { capture: fakeCapture(f, REPORT).capture }), (err) => err.code === 'shot_obsolete');
});

test('cancelled before it starts: nothing is captured or kept, and the reason is the signal\'s own', async () => {
  const f = setup();
  const stop = new AbortController();
  const why = new AppError('job_timeout', 'ran too long');
  stop.abort(why);
  const cap = fakeCapture(f, REPORT);
  await assert.rejects(run(f, shotOf(f), { capture: cap.capture }, { signal: stop.signal }), (err) => err === why);
  assert.deepEqual(cap.calls, []);
  assert.equal(findPreview({ root: root(f), contentId: f.item.id, versionId: f.version.id, lineId: 'ctx', look: 'screen' }), null);
});

test('cancelled while the page is captured: no picture is kept', async () => {
  const f = setup();
  const stop = new AbortController();
  const cap = fakeCapture(f, REPORT, { onCall: () => stop.abort(new AppError('job_cancelled', 'Stopped by you')) });
  await assert.rejects(run(f, shotOf(f), { capture: cap.capture }, { signal: stop.signal }), (err) => err.code === 'job_cancelled');
  assert.equal(findPreview({ root: root(f), contentId: f.item.id, versionId: f.version.id, lineId: 'ctx', look: 'screen' }), null);
});

test('a payload that is not a shot, or a look with no maker yet, fails plainly and makes nothing', async () => {
  const f = setup();
  const cap = fakeCapture(f, REPORT);
  await assert.rejects(run(f, { lineId: 'ctx' }, { capture: cap.capture }), (err) => err.code === 'validation_failed');
  await assert.rejects(run(f, shotOf(f, 'ctx', { look: '3d' }), { capture: cap.capture }), (err) => err.code === 'look_unavailable');
  await assert.rejects(run(f, shotOf(f, 'ctx', { look: 'face' }), { capture: cap.capture }), (err) => err.code === 'look_unavailable', 'an instant look has no job to run');
  assert.deepEqual(cap.calls, []);
});

test('the job keeps no more than the caps allow: a second run of the same shot replaces the first picture', async () => {
  const f = setup();
  const cap = fakeCapture(f, REPORT);
  await run(f, shotOf(f), { capture: cap.capture });
  await run(f, shotOf(f), { capture: cap.capture });
  const dir = path.join(root(f), f.item.id, f.version.id);
  assert.equal(fs.readdirSync(dir).length, 1);
});

test('shot.render is one of the worker\'s handlers (it runs this job) and has a time limit of 40 minutes', async () => {
  assert.equal(maxRunFor('shot.render'), 40 * 60_000);
  const f = setup();
  const handlers = createHandlers({ db: f.db, secrets: { has: () => false }, getSettings: () => f.settings });
  assert.equal(typeof handlers['shot.render'], 'function');
  await assert.rejects(handlers['shot.render']({ lineId: 'ctx' }, { log: () => {}, signal: undefined }), (err) => err.code === 'validation_failed');
});

test('a slow job that ends after the script became a newer version saves nothing and leaves the newer version\'s pictures alone', async () => {
  const f = setup();
  const newer = { id: null };
  const cap = fakeCapture(f, REPORT, { onCall: () => { newer.id = addVersion(f.db, f.item.id, f.version.package, { createdBy: 'test' }).id; } });
  // the newer version already has a picture of its own for this line (made by a quicker job)
  const early = scratch();
  fs.writeFileSync(path.join(early, 'p.bin'), JPEG);
  const keepNewer = () => savePreview({ root: root(f), contentId: f.item.id, versionId: newer.id, lineId: 'ctx', look: 'screen', from: path.join(early, 'p.bin') });
  await assert.rejects(run(f, shotOf(f), { capture: async (args) => { const a = await cap.capture(args); keepNewer(); return a; } }), (err) => err.code === 'shot_obsolete');
  assert.ok(findPreview({ root: root(f), contentId: f.item.id, versionId: newer.id, lineId: 'ctx', look: 'screen' }), 'the newer version keeps its picture');
  assert.equal(findPreview({ root: root(f), contentId: f.item.id, versionId: f.version.id, lineId: 'ctx', look: 'screen' }), null, 'nothing was saved for the older one');
});

test('words that changed while the page was captured: nothing is saved either', async () => {
  const f = setup();
  const cap = fakeCapture(f, REPORT, { onCall: () => { f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...f.version.package, scenes: f.version.package.scenes.map((s) => (s.id === 'ctx' ? { ...s, narration: `${s.narration} Aur.` } : s)) }), f.version.id); } });
  await assert.rejects(run(f, shotOf(f), { capture: cap.capture }), (err) => err.code === 'shot_obsolete');
  assert.equal(findPreview({ root: root(f), contentId: f.item.id, versionId: f.version.id, lineId: 'ctx', look: 'screen' }), null);
});
