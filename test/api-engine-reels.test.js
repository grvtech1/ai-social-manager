// R3-PORT-4: the HTTP routes of the 3D reel engine (src/web/api-engine-reels.js, src/web/engine-reels-support.js).
// Real: the router, the test database, the folders, the path checks, the spec sanitiser. Fake: only the engine runner.
// Proves: the routes refuse while the setting is off; every body is strict and its paths must sit inside the reels folder; the
// job payload is built by the server (the disclosure flags are never taken from the browser); a second job for the same reel
// is refused while one is queued, running or paused, but cancel and press again always works (a cancelled job keeps no key);
// the job view shows progress, plain-English errors and no folder names of this PC.
// No real render, no browser, no server. Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/api-engine-reels.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { world, FILES, SPEC } from './engine-reels-world.js';
import { paths } from '../src/config.js';
import { AppError } from '../src/core/errors.js';
import { createContentItem } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { addEvent, enqueue, fail as failJob } from '../src/jobs/queue.js';
import { mapEngineFailure } from '../src/reels/engine-runner.js';
import { mediaUrl } from '../src/web/http.js';
import { KNOWN_ENGINE_CODES, friendlyEngineError } from '../src/web/engine-reels-support.js';
import { FILING_EVENT } from '../src/jobs/engine-reels.js';
import { fakeRenderAndQc } from './helpers.js';
import { addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getSettings } from '../src/core/settings.js';

const API = '/api/engine-reels';
const DISCLOSURE = { syntheticPresenter: true, syntheticVoice: true, aiTwin: false, animated: true };
const NO_PATH = /[A-Za-z]:[\\/]/;

const err = (r) => r.json.error;
const press = (w, kind, extra = {}) => w.call('POST', `${API}/${kind}`, { ...w.body, ...extra });
const setStatus = (w, id, status) => w.db.run("UPDATE jobs SET status = ?, lease_owner = 'w', attempts = 1 WHERE id = ?", status, id);

// ---- status and projects ----

test('status: the feature is off by default and the answer names no folder of this PC', async (t) => {
  const w = world(t, { enabled: false });
  const r = await w.call('GET', `${API}/status`);
  assert.equal(r.status, 200);
  const d = r.json.data;
  assert.equal(d.enabled, false);
  assert.deepEqual(Object.keys(d.settings).sort(), ['cacheMaxMB', 'lockWaitMinutes', 'minFreeDiskMB', 'minFreeMemoryMB']);
  assert.equal(d.rootReady, true);
  assert.deepEqual(d.jobs, []);
  assert.doesNotMatch(JSON.stringify(d), NO_PATH);
  w.setEnabled(true);
  assert.equal((await w.call('GET', `${API}/status`)).json.data.enabled, true);
});

test('status and projects: a reels folder that is not there (or not set) is "not ready" with an empty list, not an error', async (t) => {
  for (const missing of [path.join(os.tmpdir(), 'asm-no-such-reels-folder'), '']) {
    const w = world(t, { extraOpts: { _reelsRoot: missing } });
    assert.equal((await w.call('GET', `${API}/status`)).json.data.rootReady, false);
    assert.deepEqual((await w.call('GET', `${API}/projects`)).json.data.projects, []);
  }
});

// The Settings page (Voice and video > Reel engine) draws "Ready / Not set up yet" from missingTools: plain ids, never a path.
test('status: missingTools names what is not set up on this PC by plain id (never a path), and leaves out what is named and present', async (t) => {
  const found = { chrome: () => ({ exe: 'x' }), puppeteer: () => ({ modules: 'x' }) }; // the engine's own search, answered by the test (not this PC's npm cache)
  const w = world(t, { extraOpts: { _discover: found } });
  const bare = (await w.call('GET', `${API}/status`)).json.data;
  assert.deepEqual(bare.missingTools, ['python', 'rhubarb', 'rig'], 'Chrome and puppeteer are found by the engine itself; the other three must be named');
  const lostSearch = world(t, { extraOpts: { _discover: { chrome: () => null, puppeteer: () => null } } });
  assert.deepEqual((await lostSearch.call('GET', `${API}/status`)).json.data.missingTools, ['chrome', 'puppeteer', 'python', 'rhubarb', 'rig'], 'the engine search finds no Chrome or puppeteer: they are missing too, so Ready is never shown wrongly');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-reel-tools-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = (name) => { const p = path.join(dir, name); fs.writeFileSync(p, 'x'); return p; };
  const folder = (name) => { const p = path.join(dir, name); fs.mkdirSync(p); return p; };
  const tools = { reelChromeExe: file('chrome.exe'), reelPuppeteerDir: folder('pup'), pythonExe: file('python.exe'), animatedRhubarbPath: file('rhubarb.exe'), animatedRigDir: folder('rig') };
  const noScript = world(t, { extraOpts: { _tools: tools, _discover: found } });
  assert.deepEqual((await noScript.call('GET', `${API}/status`)).json.data.missingTools, ['rig'], 'the rig folder is there but muse-rig.js beside it is not');
  file('muse-rig.js');
  const ready = world(t, { extraOpts: { _tools: tools, _discover: found } });
  const ok = (await ready.call('GET', `${API}/status`)).json.data;
  assert.deepEqual(ok.missingTools, []);
  assert.doesNotMatch(JSON.stringify(ok), NO_PATH);
  const gone = world(t, { extraOpts: { _discover: found, _tools: { ...tools, reelChromeExe: path.join(dir, 'no-such-chrome.exe') } } });
  const lost = (await gone.call('GET', `${API}/status`)).json.data;
  assert.deepEqual(lost.missingTools, ['chrome']);
  assert.doesNotMatch(JSON.stringify(lost), NO_PATH);
});

test('status: a program name that is not valid does not break the status: missingTools is null and the rest is still answered', async (t) => {
  const w = world(t, { extraOpts: { _tools: { reelChromeExe: 'chrome.exe' } } });
  const r = await w.call('GET', `${API}/status`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.missingTools, null);
  assert.equal(typeof r.json.data.enabled, 'boolean');
  assert.equal(r.json.data.rootReady, true);
  assert.doesNotMatch(JSON.stringify(r.json.data), NO_PATH);
});

test('status: lists the recent engine jobs by reel folder name, never a full path', async (t) => {
  const w = world(t);
  const made = (await press(w, 'preview')).json.data.job;
  const d = (await w.call('GET', `${API}/status`)).json.data;
  assert.equal(d.jobs.length, 1);
  assert.deepEqual({ id: d.jobs[0].id, mode: d.jobs[0].mode, status: d.jobs[0].status, reel: d.jobs[0].reel, spec: d.jobs[0].spec }, { id: made.id, mode: 'preview', status: 'queued', reel: 'bijli', spec: 'reel.spec.json' });
  assert.doesNotMatch(JSON.stringify(d), NO_PATH);
});

test('projects: refused while the setting is off; lists reel folders that hold a spec, with the files a render needs', async (t) => {
  const w = world(t, { enabled: false });
  const off = await w.call('GET', `${API}/projects`);
  assert.equal(off.status, 409);
  assert.equal(err(off).code, 'engine_disabled');
  w.setEnabled(true);
  fs.mkdirSync(path.join(w.reelsRoot, 'empty'));
  fs.mkdirSync(path.join(w.reelsRoot, 'noimport'));
  fs.writeFileSync(path.join(w.reelsRoot, 'noimport', 'x.spec.json'), '{}');
  fs.writeFileSync(path.join(w.reelsRoot, 'noimport', 'notes.spec.json.txt'), 'not a spec');
  fs.writeFileSync(path.join(w.reelsRoot, 'loose.spec.json'), '{}'); // a file in the reels folder itself is not a reel folder
  const r = await w.call('GET', `${API}/projects`);
  assert.equal(r.status, 200);
  const list = r.json.data.projects;
  assert.deepEqual(list.map((p) => p.name), ['bijli', 'noimport']);
  assert.deepEqual(list[0], { name: 'bijli', projectDir: w.realProject, specs: [{ name: 'reel.spec.json', specFile: w.realSpec }], importFile: w.realImport });
  assert.equal(list[1].importFile, null);
  assert.deepEqual(list[1].specs.map((s) => s.name), ['x.spec.json']);
});

test('projects: a junction or link to a folder outside the reels folder is not listed', async (t) => {
  const w = world(t);
  const outside = path.join(w.base, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'evil.spec.json'), '{}');
  fs.symlinkSync(outside, path.join(w.reelsRoot, 'linked'), 'junction');
  const list = (await w.call('GET', `${API}/projects`)).json.data.projects;
  assert.deepEqual(list.map((p) => p.name), ['bijli']);
});

// ---- refusals before a job exists ----

test('preview, render and estimate are refused while the setting is off, with the words the Settings page uses; no job is made', async (t) => {
  const w = world(t, { enabled: false });
  for (const kind of ['preview', 'render', 'estimate']) {
    const r = await press(w, kind);
    assert.equal(r.status, 409, kind);
    assert.equal(err(r).code, 'engine_disabled');
    assert.equal(err(r).message, 'Turn on Reel engine in Settings first.');
  }
  assert.equal(w.jobs().length, 0);
  assert.equal(w.runs.length, 0);
});

const BAD_BODIES = (w) => [
  ['no body', {}],
  ['no spec', { projectDir: w.projectDir }],
  ['a number for the folder', { ...w.body, projectDir: 5 }],
  ['an unknown key', { ...w.body, extra: 1 }],
  ['a mode the route does not know', { ...w.body, mode: 'dry' }],
  ['disclosure flags from the browser', { ...w.body, disclosureProfile: { syntheticPresenter: false } }],
  ['a relative folder', { ...w.body, projectDir: 'bijli' }],
  ['a folder with ..', { ...w.body, projectDir: `${w.projectDir}\\..\\..` }],
  ['a network path', { ...w.body, projectDir: '\\\\server\\share\\bijli' }],
  ['the reels folder itself', { ...w.body, projectDir: w.reelsRoot }],
  ['a folder outside the reels folder', { ...w.body, projectDir: w.base }],
  ['a spec in another folder', { ...w.body, specFile: path.join(w.base, 'reel.spec.json') }],
  ['a file that is not a spec', { ...w.body, specFile: path.join(w.projectDir, 'notes.txt') }],
  ['a spec that is not there', { ...w.body, specFile: path.join(w.projectDir, 'gone.spec.json') }],
  ['a very long path', { ...w.body, projectDir: `${w.projectDir}\\${'x'.repeat(600)}` }],
  ['an empty folder name', { ...w.body, projectDir: '' }],
];

test('preview, render and estimate: every odd body is refused with a plain 4xx and no job; no message holds a folder of this PC', async (t) => {
  const w = world(t);
  for (const kind of ['preview', 'render', 'estimate']) {
    for (const [what, body] of BAD_BODIES(w)) {
      const r = await w.call('POST', `${API}/${kind}`, body);
      assert.ok(r.status >= 400 && r.status < 500, `${kind}: ${what} -> ${r.status}`);
      assert.equal(r.json.ok, false, `${kind}: ${what}`);
      assert.doesNotMatch(err(r).message, NO_PATH, `${kind}: ${what}`);
      assert.ok(err(r).message.length <= 400, `${kind}: ${what}`);
    }
  }
  assert.equal(w.jobs().length, 0);
  assert.equal(w.runs.length, 0);
});

test('a network, device or drive-relative path is refused before ANY disk access (a UNC path would make Windows contact that server)', async (t) => {
  const w = world(t);
  const seen = [];
  for (const [obj, name] of [[fs, 'existsSync'], [fs, 'statSync'], [fs, 'lstatSync'], [fs, 'readdirSync'], [fs.realpathSync, 'native'], [fs, 'realpathSync']]) {
    const original = obj[name];
    t.mock.method(obj, name, function (...args) { seen.push(String(args[0])); return original.apply(this, args); });
  }
  const hostile = ['\\\\evil-server\\share\\bijli', '//evil-server/share/bijli', '\\\\?\\C:\\evil-server\\bijli', '\\\\.\\C:\\evil-server\\bijli', 'C:evil-server\\bijli', 'evil-server\\bijli', 'C:'];
  for (const kind of ['preview', 'render', 'estimate']) {
    for (const bad of hostile) {
      for (const field of ['projectDir', 'specFile', 'importFile']) {
        if (field === 'importFile' && kind !== 'render') continue;
        const body = { ...w.body, [field]: field === 'specFile' ? `${bad}\\reel.spec.json` : bad };
        const r = await w.call('POST', `${API}/${kind}`, body);
        assert.equal(r.status, 422, `${kind} ${field} ${bad}`);
      }
    }
  }
  assert.deepEqual(seen.filter((p) => /evil-server/.test(p)), [], 'no disk call named the hostile path');
  assert.equal(w.jobs().length, 0);
});

test('a body that is not JSON is 400; a body over 10 KB is 413; nothing is made', async (t) => {
  const w = world(t);
  const notJson = await w.call('POST', `${API}/preview`, '{nope');
  assert.equal(notJson.status, 400);
  const big = await w.call('POST', `${API}/preview`, JSON.stringify({ ...w.body, pad: 'x'.repeat(12_000) }));
  assert.equal(big.status, 413);
  assert.equal(w.jobs().length, 0);
});

test('a folder that is a link to the outside is refused even though its name is inside the reels folder', async (t) => {
  const w = world(t);
  const outside = path.join(w.base, 'outside');
  fs.mkdirSync(outside);
  fs.copyFileSync(w.specFile, path.join(outside, 'reel.spec.json'));
  fs.symlinkSync(outside, path.join(w.reelsRoot, 'linked'), 'junction');
  const r = await w.call('POST', `${API}/preview`, { projectDir: path.join(w.reelsRoot, 'linked'), specFile: path.join(w.reelsRoot, 'linked', 'reel.spec.json') });
  assert.equal(r.status, 422);
  assert.equal(w.jobs().length, 0);
});

test('a spec that escapes its folder is refused when the button is pressed, not later in the job', async (t) => {
  const w = world(t, { spec: { ...SPEC, scenes: { A: '../outside/a.js', B: 'scenes/b.js' } } });
  const r = await press(w, 'preview');
  assert.equal(r.status, 422);
  assert.equal(err(r).code, 'engine_spec_path_outside');
  assert.doesNotMatch(err(r).message, NO_PATH);
  assert.equal(w.jobs().length, 0);
});

// ---- the job that is made ----

test('preview: a queued job with 6 attempts, canonical paths, the server-set disclosure flags, no idempotency key', async (t) => {
  const w = world(t);
  const r = await press(w, 'preview');
  assert.equal(r.status, 202);
  assert.equal(r.json.data.job.status, 'queued');
  assert.equal(r.json.data.job.mode, 'preview');
  const jobs = w.jobs();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].max_attempts, 6);
  assert.equal(jobs[0].idempotency_key, null);
  assert.deepEqual(jobs[0].payload, { projectDir: w.realProject, specFile: w.realSpec, mode: 'preview', disclosureProfile: DISCLOSURE });
  assert.equal(r.json.data.job.id, jobs[0].id);
});

test('preview: a body with other spellings of the same paths ends in the same canonical payload', async (t) => {
  const w = world(t);
  const r = await w.call('POST', `${API}/preview`, { projectDir: `${w.projectDir.replace(/\\/g, '/')}/`, specFile: path.join(w.projectDir, '..', 'bijli', 'reel.spec.json') });
  assert.equal(r.status, 202, JSON.stringify(r.json));
  assert.deepEqual(w.jobs()[0].payload, { projectDir: w.realProject, specFile: w.realSpec, mode: 'preview', disclosureProfile: DISCLOSURE });
});

test('preview takes no import file and no content id', async (t) => {
  const w = world(t);
  assert.equal((await press(w, 'preview', { importFile: w.realImport })).status, 422);
  assert.equal((await press(w, 'preview', { contentId: 'cnt_1' })).status, 422);
  assert.equal(w.jobs().length, 0);
});

test('render: the import file defaults to app-import.json next to the spec; the disclosure flags are the server\'s', async (t) => {
  const w = world(t);
  const r = await press(w, 'render');
  assert.equal(r.status, 202, JSON.stringify(r.json));
  assert.equal(r.json.data.job.mode, 'full');
  assert.deepEqual(w.jobs()[0].payload, { projectDir: w.realProject, specFile: w.realSpec, mode: 'full', importFile: w.realImport, disclosureProfile: DISCLOSURE });
  assert.equal(w.jobs()[0].max_attempts, 6);
});

test('render: a named import file must be inside the reel folder; a missing one or a spec without a finished sound is refused in words', async (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.base, 'other-import.json'), '{}');
  const outside = await press(w, 'render', { importFile: path.join(w.base, 'other-import.json') });
  assert.equal(outside.status, 422);
  fs.rmSync(w.realImport);
  const none = await press(w, 'render');
  assert.equal(none.status, 422);
  assert.match(err(none).message, /import/i);
  assert.match(err(none).message, /app-import\.json/);
  const nomix = world(t, { spec: { ...SPEC, audio: { voice: 'voice/vo.wav' } }, project: 'nomix' });
  const r = await nomix.call('POST', `${API}/render`, nomix.body);
  assert.equal(r.status, 422);
  assert.match(err(r).message, /audio\.mix/);
  assert.equal(w.jobs().length + nomix.jobs().length, 0);
});

test('render: an import file outside the reel folder gets the same answer whether it exists or not, and the disk is not asked about it (round 2 L3)', async (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.base, 'other-import.json'), '{}');
  const there = await press(w, 'render', { importFile: path.join(w.base, 'other-import.json') });
  const gone = await press(w, 'render', { importFile: path.join(w.base, 'no', 'such', 'import.json') });
  const drive = await press(w, 'render', { importFile: path.win32.join('Z:', 'no', 'such', 'drive', 'import.json') });
  for (const r of [there, gone, drive]) {
    assert.equal(r.status, 422, JSON.stringify(r.json));
    assert.match(err(r).message, /inside the reel folder/i);
  }
  assert.equal(err(gone).message, err(there).message);
  assert.equal(err(drive).message, err(there).message);
  assert.equal(w.jobs().length, 0);
});

test('render: a content id must be an item that exists; a good one goes into the payload', async (t) => {
  const w = world(t);
  const missing = await press(w, 'render', { contentId: 'cnt_nope' });
  assert.equal(missing.status, 404);
  assert.equal(w.jobs().length, 0);
  const idea = getIdea('token-basics');
  const item = createContentItem(w.db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const r = await press(w, 'render', { contentId: item.id });
  assert.equal(r.status, 202, JSON.stringify(r.json));
  assert.equal(w.jobs()[0].payload.contentId, item.id);
  assert.equal((await press(w, 'render', { contentId: 5 })).status, 422);
});

test('render: an item that can no longer take a new video is refused now, not after a long render', async (t) => {
  const w = world(t);
  const idea = getIdea('token-basics');
  const item = createContentItem(w.db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  for (const state of ['published', 'uploading', 'cancelled', 'approved', 'scheduled']) {
    w.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, item.id);
    const r = await press(w, 'render', { contentId: item.id });
    assert.equal(r.status, 409, state);
    assert.match(err(r).message, new RegExp(state));
  }
  assert.equal(w.jobs().length, 0);
});

// ---- the duplicate guard and cancel ----

test('a second press for the same reel is refused with a plain message while a job is queued, running or paused (any mode)', async (t) => {
  const w = world(t);
  const first = (await press(w, 'preview')).json.data.job;
  for (const status of ['queued', 'running', 'paused']) {
    setStatus(w, first.id, status);
    for (const kind of ['preview', 'render']) {
      const r = await press(w, kind);
      assert.equal(r.status, 409, `${status}/${kind}`);
      assert.equal(err(r).code, 'engine_job_exists');
      assert.match(err(r).message, /already/i);
      assert.equal(err(r).details.jobId, first.id);
    }
  }
  assert.equal(w.jobs().length, 1);
});

test('the guard sees one reel through every spelling of its paths, but not another spec or another reel', async (t) => {
  const w = world(t);
  assert.equal((await press(w, 'preview')).status, 202);
  const spelled = await w.call('POST', `${API}/preview`, { projectDir: `${w.projectDir.replace(/\\/g, '/')}/`, specFile: path.join(w.projectDir, '..', 'bijli', 'reel.spec.json') });
  assert.equal(spelled.status, 409);
  fs.copyFileSync(w.specFile, path.join(w.projectDir, 'reel.alt.spec.json'));
  const alt = await w.call('POST', `${API}/preview`, { projectDir: w.projectDir, specFile: path.join(w.projectDir, 'reel.alt.spec.json') });
  assert.equal(alt.status, 202, 'another spec of the same folder has its own cache and its own job');
  const other = world(t, { project: 'second' });
  assert.equal((await press(other, 'preview')).status, 202);
});

test('Stop is refused once the finished video is being filed (round 2 L6): a half-filed render without its quality check would be left', async (t) => {
  const w = world(t);
  const job = (await press(w, 'render')).json.data.job;
  w.db.run("UPDATE jobs SET status = 'running', lease_owner = 'w', attempts = 1, started_at = ? WHERE id = ?", new Date(Date.now() - 60_000).toISOString(), job.id);
  addEvent(w.db, job.id, 'info', FILING_EVENT);
  const refused = await w.call('POST', `${API}/jobs/${job.id}/cancel`, {});
  assert.equal(refused.status, 409, JSON.stringify(refused.json));
  assert.match(err(refused).message, /being filed/i);
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'running', 'the job goes on');
  // the same words from an EARLIER attempt (the job was retried) do not count
  w.db.run('UPDATE jobs SET started_at = ? WHERE id = ?', new Date(Date.now() + 60_000).toISOString(), job.id);
  assert.equal((await w.call('POST', `${API}/jobs/${job.id}/cancel`, {})).status, 200);
});

test('at most 3 engine jobs wait or run at the same time; the 4th press is refused with a plain message, and a finished job frees a place (round 2 L8)', async (t) => {
  const w = world(t);
  const others = ['a', 'b', 'c'].map((name) => enqueue(w.db, { type: 'engine.reels', payload: { projectDir: path.join(w.reelsRoot, name), specFile: path.join(w.reelsRoot, name, 'reel.spec.json'), mode: 'preview' }, maxAttempts: 6 }));
  const refused = await press(w, 'preview');
  assert.equal(refused.status, 409, JSON.stringify(refused.json));
  assert.equal(err(refused).code, 'engine_queue_full');
  assert.match(err(refused).message, /3 reel jobs/i);
  assert.equal((await press(w, 'render')).status, 409);
  assert.equal(w.jobs().length, 3, 'nothing was queued');
  w.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", others[0].id);
  assert.equal((await press(w, 'preview')).status, 202, 'a place is free again');
  assert.equal((await press(w, 'preview')).status, 409, 'and the same reel is still refused by its own rule');
});

test('the guard also sees the spelling of the spec file name: Reel.spec.json is reel.spec.json on Windows (round 2 L1)', { skip: process.platform !== 'win32' && 'Windows file names ignore case' }, async (t) => {
  const w = world(t);
  assert.equal((await press(w, 'preview')).status, 202);
  const spelled = await w.call('POST', `${API}/preview`, { projectDir: w.projectDir, specFile: path.join(w.projectDir, 'Reel.spec.json') });
  assert.equal(spelled.status, 409, JSON.stringify(spelled.json));
  assert.equal(err(spelled).code, 'engine_job_exists');
  const folder = await w.call('POST', `${API}/preview`, { projectDir: w.projectDir.toUpperCase(), specFile: path.join(w.projectDir.toUpperCase(), 'REEL.spec.json') });
  assert.equal(folder.status, 409, JSON.stringify(folder.json));
  assert.equal(w.jobs().length, 1);
});

test('finished jobs do not block: after succeeded, failed or cancelled a new press makes a new job', async (t) => {
  const w = world(t);
  let last = (await press(w, 'preview')).json.data.job;
  for (const status of ['succeeded', 'failed', 'cancelled']) {
    w.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, last.id);
    const next = await press(w, 'preview');
    assert.equal(next.status, 202, status);
    assert.notEqual(next.json.data.job.id, last.id);
    last = next.json.data.job;
  }
});

test('cancel a queued job, then press again: a NEW job is made (a cancelled job keeps no key)', async (t) => {
  const w = world(t);
  const first = (await press(w, 'preview')).json.data.job;
  const c = await w.call('POST', `${API}/jobs/${first.id}/cancel`, {});
  assert.equal(c.status, 200);
  assert.equal(c.json.data.job.status, 'cancelled');
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', first.id).status, 'cancelled');
  const again = await press(w, 'preview');
  assert.equal(again.status, 202);
  assert.notEqual(again.json.data.job.id, first.id);
  assert.equal(w.jobs().filter((j) => j.status === 'queued').length, 1);
});

test('cancel a RUNNING job: the row stops being "running" at once (the worker sees the lease is gone and stops the render), and pressing again works', async (t) => {
  const w = world(t);
  const first = (await press(w, 'render')).json.data.job;
  setStatus(w, first.id, 'running');
  const c = await w.call('POST', `${API}/jobs/${first.id}/cancel`, {});
  assert.equal(c.status, 200);
  assert.equal(c.json.data.job.status, 'cancelled');
  assert.equal(c.json.data.stopping, true);
  const row = w.db.get('SELECT status, lease_owner, finished_at FROM jobs WHERE id = ?', first.id);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.lease_owner, null);
  assert.ok(row.finished_at);
  assert.ok(w.db.all('SELECT message FROM job_events WHERE job_id = ?', first.id).some((e) => /cancelled by user/.test(e.message)));
  assert.equal((await press(w, 'render')).status, 202);
});

test('cancel: a finished job, an unknown job, a job of another kind and an odd id are refused; the phone cannot cancel', async (t) => {
  const w = world(t);
  const first = (await press(w, 'preview')).json.data.job;
  for (const status of ['succeeded', 'failed', 'cancelled']) {
    w.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, first.id);
    assert.equal((await w.call('POST', `${API}/jobs/${first.id}/cancel`, {})).status, 409, status);
  }
  assert.equal((await w.call('POST', `${API}/jobs/job_000000000nope/cancel`, {})).status, 404);
  w.db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at) VALUES ('job_other00001', 'ops.backup', '{}', 'queued', 0, 0, 1, ?, ?, ?)", new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
  assert.equal((await w.call('POST', `${API}/jobs/job_other00001/cancel`, {})).status, 404);
  assert.equal(w.db.get("SELECT status FROM jobs WHERE id = 'job_other00001'").status, 'queued', 'a job of another kind is untouched');
  for (const id of ['x', 'job_', 'JOB_ABC123', 'job_abc%20x', "job_abc'; DROP TABLE jobs"]) assert.equal((await w.call('POST', `${API}/jobs/${encodeURIComponent(id)}/cancel`, {})).status, 404, id);
  const queued = (await press(w, 'preview')).json.data.job;
  const phone = await w.call('POST', `${API}/jobs/${queued.id}/cancel`, {}, { viaPhone: true });
  assert.equal(phone.status, 403);
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', queued.id).status, 'queued');
});

test('the phone cannot start anything either (belt and braces: the guard blocks the path first)', async (t) => {
  const w = world(t);
  for (const kind of ['preview', 'render', 'estimate']) assert.equal((await w.call('POST', `${API}/${kind}`, w.body, { viaPhone: true })).status, 403, kind);
  assert.equal(w.jobs().length, 0);
  assert.equal(w.runs.length, 0);
});

// ---- the job view ----

test('job view: a queued job; an unknown or foreign id is a 404', async (t) => {
  const w = world(t);
  const made = (await press(w, 'preview')).json.data.job;
  const v = (await w.call('GET', `${API}/jobs/${made.id}`)).json.data.job;
  assert.equal(v.id, made.id);
  assert.equal(v.status, 'queued');
  assert.equal(v.mode, 'preview');
  assert.equal(v.reel, 'bijli');
  assert.equal(v.cancellable, true);
  assert.equal(v.progress, null);
  assert.equal(v.result, null);
  assert.equal((await w.call('GET', `${API}/jobs/job_000000000nope`)).status, 404);
  w.db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at) VALUES ('job_other00002', 'ops.backup', '{}', 'queued', 0, 0, 1, ?, ?, ?)", new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
  assert.equal((await w.call('GET', `${API}/jobs/job_other00002`)).status, 404);
});

test('job view: progress comes from the newest event that has it; the events are the last 15, with paths removed', async (t) => {
  const w = world(t);
  const id = (await press(w, 'preview')).json.data.job.id;
  setStatus(w, id, 'running');
  addEvent(w.db, id, 'info', 'Plan: 3 windows, 1 reused, 2 to make', { progress: { done: 0, toRender: 2, percent: 0 } });
  addEvent(w.db, id, 'info', 'Copied files to C:\\Users\\someone\\secret\\snap\\a.txt for the render');
  for (let i = 0; i < 30; i += 1) addEvent(w.db, id, 'info', `noise ${i}`);
  addEvent(w.db, id, 'info', 'Window 1 of 2 ready (240 frames in 12 s)', { progress: { done: 1, toRender: 2, percent: 50 } });
  const v = (await w.call('GET', `${API}/jobs/${id}`)).json.data.job;
  assert.deepEqual(v.progress, { done: 1, toRender: 2, percent: 50 });
  assert.equal(v.events.length, 15);
  assert.equal(v.events.at(-1).message, 'Window 1 of 2 ready (240 frames in 12 s)');
  assert.ok(v.events.every((e) => ['at', 'level', 'message'].every((k) => k in e) && Object.keys(e).length === 3));
  const old = (await w.call('GET', `${API}/jobs/${id}`)).json.data.job.events.map((e) => e.message).join('\n');
  assert.doesNotMatch(old, NO_PATH);
  addEvent(w.db, id, 'warn', 'Waiting for the render lock (place 2 of 3)');
  assert.equal((await w.call('GET', `${API}/jobs/${id}`)).json.data.job.events.at(-1).message, 'Waiting for the render lock (place 2 of 3)');
});

test('job view: a progress value that is not three whole numbers is ignored', async (t) => {
  const w = world(t);
  const id = (await press(w, 'preview')).json.data.job.id;
  addEvent(w.db, id, 'info', 'x', { progress: { done: 'a', toRender: -4, percent: 900, extra: 1 } });
  assert.equal((await w.call('GET', `${API}/jobs/${id}`)).json.data.job.progress, null);
});

test('job view: a job waiting to try again says when and why, in plain words', async (t) => {
  const w = world(t);
  const id = (await press(w, 'preview')).json.data.job.id;
  setStatus(w, id, 'running');
  const e = mapEngineFailure({ v: 1, tool: 'render', ok: false, code: 'engine_busy', exit: 75, retryable: true, message: '' });
  failJob(w.db, id, e, { retryable: e.retryable });
  const v = (await w.call('GET', `${API}/jobs/${id}`)).json.data.job;
  assert.equal(v.status, 'queued');
  assert.ok(v.retryAt, 'a time to try again');
  assert.match(v.message, /Another reel render is using this PC/);
  assert.equal(v.cancellable, true);
});

test('job view: every engine failure the runner can report ends as a path-free, plain message', async (t) => {
  const w = world(t);
  const codes = ['engine_busy', 'disk_low', 'file_locked', 'usage', 'spec_invalid', 'spec_path_outside', 'lint_failed', 'gate_failed', 'gate_carried', 'render_failed',
    'browser_launch_failed', 'page_error', 'page_network_blocked', 'tool_missing', 'assemble_missing', 'assemble_failed', 'mux_failed', 'interrupted', 'internal', 'brand_new_code'];
  for (const code of codes) {
    const id = (await press(w, 'preview')).json.data.job.id;
    setStatus(w, id, 'running');
    const hostile = mapEngineFailure({ v: 1, tool: 'render', ok: false, code, exit: 1, retryable: false, message: 'failed at C:\\Users\\someone\\Documents\\secret\\scene.js line 4', drive: 'C:\\', freeMB: 10, minMB: 600 });
    failJob(w.db, id, hostile, { retryable: false });
    const v = (await w.call('GET', `${API}/jobs/${id}`)).json.data.job;
    assert.equal(v.status, 'failed', code);
    assert.ok(v.message.length > 10, code);
    assert.doesNotMatch(v.message, NO_PATH, code);
    const f = friendlyEngineError(hostile);
    assert.equal(f.code, hostile.code, code);
    assert.equal(f.retryable, hostile.retryable, code);
    assert.doesNotMatch(f.message, NO_PATH, code);
  }
});

test('job view: a finished preview offers its video by job id (never by a file name), a finished render offers the filed video and the item', async (t) => {
  const w = world(t);
  const pid = (await press(w, 'preview')).json.data.job.id;
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify({ mode: 'preview', reelId: w.reelId, previewFile: 'make/preview.mp4', bytes: 2048, sha256: 'a'.repeat(64), windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1.5, gpu: 'd3d11' }), pid);
  const p = (await w.call('GET', `${API}/jobs/${pid}`)).json.data.job;
  assert.equal(p.status, 'succeeded');
  assert.deepEqual(p.result, { windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1.5, gpu: 'd3d11', previewUrl: `${API}/preview/${pid}` });
  assert.equal(p.cancellable, false);

  const idea = getIdea('token-basics');
  const item = createContentItem(w.db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const version = addVersion(w.db, item.id, packageFromIdea(idea, getSettings(w.db)), { createdBy: 'test' });
  const { renderId, video } = await fakeRenderAndQc(w.db, item.id, version.id);
  const fid = (await press(w, 'render')).json.data.job.id;
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify({ mode: 'full', contentId: item.id, versionId: version.id, renderId, reelId: w.reelId, windows: { total: 3, cached: 1, rendered: 2 }, minutes: 2, gpu: null }), fid);
  const f = (await w.call('GET', `${API}/jobs/${fid}`)).json.data.job;
  assert.deepEqual(f.result, { windows: { total: 3, cached: 1, rendered: 2 }, minutes: 2, gpu: null, contentId: item.id, versionId: version.id, renderId, videoUrl: mediaUrl(paths.data, video) });
  assert.doesNotMatch(JSON.stringify(f), NO_PATH);
});

test('job view: a result row that is hostile or broken gives no links and no crash', async (t) => {
  const w = world(t);
  const id = (await press(w, 'render')).json.data.job.id;
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify({ mode: 'full', contentId: '../../x', renderId: 'rnd_nope', windows: 'many', minutes: 'soon', previewFile: 'C:\\Windows\\win.ini' }), id);
  const v = (await w.call('GET', `${API}/jobs/${id}`)).json.data.job;
  assert.equal(v.status, 'succeeded');
  assert.equal(v.result.videoUrl ?? null, null);
  assert.equal(v.result.previewUrl ?? null, null);
  assert.doesNotMatch(JSON.stringify(v), /win\.ini|\.\.\/\.\./);
  w.db.run("UPDATE jobs SET result_json = '{not json' WHERE id = ?", id);
  assert.equal((await w.call('GET', `${API}/jobs/${id}`)).status, 200);
});

// ---- error words ----

test('every engine error code in the app has plain words here, so a new code cannot ship without them', () => {
  const found = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (p !== path.join(process.cwd(), 'src', 'reels', 'engine')) walk(p); } else if (e.name.endsWith('.js')) {
        for (const m of fs.readFileSync(p, 'utf8').matchAll(/['"`](engine_[a-z_]+)['"`]/g)) found.add(m[1]);
      }
    }
  };
  walk(path.join(process.cwd(), 'src'));
  assert.ok(found.size >= 20, `found ${found.size} codes`);
  const missing = [...found].filter((c) => !KNOWN_ENGINE_CODES.includes(c));
  assert.deepEqual(missing, []);
});

test('friendlyEngineError: engine codes keep their words (paths removed, bounded); anything else becomes a safe sentence', () => {
  const e = new AppError('engine_low_disk', `Not enough space on C:\\Users\\x\\y ${'z'.repeat(900)}`, { status: 507, retryable: true, details: { retryAfterSec: 600 } });
  const f = friendlyEngineError(e);
  assert.equal(f.code, 'engine_low_disk');
  assert.equal(f.status, 507);
  assert.equal(f.retryable, true);
  assert.doesNotMatch(f.message, NO_PATH);
  assert.ok(f.message.length <= 400);
  assert.ok(f.hint && f.hint.length > 5, 'a hint comes from the table when the error has none');
  const plain = friendlyEngineError(new AppError('validation_failed', 'The reel folder is not there', { status: 422 }));
  assert.deepEqual({ code: plain.code, message: plain.message, status: plain.status }, { code: 'validation_failed', message: 'The reel folder is not there', status: 422 });
  for (const bad of [new Error('ENOENT C:\\Users\\someone\\secret.txt'), 'oops', null, undefined, new AppError('engine_made_up', 'x')]) {
    const g = friendlyEngineError(bad);
    assert.equal(g.status >= 500, true);
    assert.doesNotMatch(g.message, /ENOENT|secret|made_up|undefined|null/);
    assert.ok(g.message.length > 10);
  }
});
