// The riso.from_content job: script -> reel folder -> one still a line (a tiny fake engine, a fake AI, a fake camera).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { fakeEngine, hinglishVideo, SCRIPT } from './riso-from-content.helpers.js';

const { AppError, IntegrationError } = await import('../src/core/errors.js');
const { updateSettings, getSettings } = await import('../src/core/settings.js');
const { getStepById, getEpisodeById } = await import('../src/riso/steps-store.js');
const { startFromContent } = await import('../src/riso/from-content/start.js');
const { risoFromContentJob, freeAi } = await import('../src/jobs/riso-from-content.js');
const { withJobContext } = await import('../src/core/job-context.js');
const { createRouter } = await import('../src/web/http.js');
const { registerRiso } = await import('../src/web/api-riso.js');
const { safeParseEpisodeManifest } = await import('../src/riso/episode/manifest-schema.js');
const { captureStills } = await import('../src/riso/stills/capture.js');
const { createHandlers } = await import('../src/jobs/handlers.js');
const { maxRunFor } = await import('../src/jobs/worker.js');
const { ASK_AGAIN_ONLY } = await import('../src/jobs/queue.js');
const { LAPTOP_ONLY_JOBS } = await import('../src/web/phone.js');
const { paths } = await import('../src/config.js');

const SHA = 'abcdef012345';
/** The fake AI: transliterates word for word, and leaves every drawing plain unless `picks` says otherwise. */
const fakeAi = ({ bad = false } = {}) => async ({ user, schemaName }) => {
  if (!schemaName.startsWith('transliterate')) return { data: { shots: [] } };
  return { data: { units: [...user.matchAll(/^Unit (u\d+) \(scene \w+\): (.*)$/gm)].map(([, id, text]) => ({ id, tokens: text.split(/\s+/).map((rom) => ({ dev: 'शब्द', rom: bad ? 'x' : rom })) })) } };
};
const fakeCamera = (seen = []) => async (args) => {
  seen.push({ ...args, files: fs.readdirSync(args.stageDir) });
  fs.writeFileSync(path.join(args.appStillsDir, 'sheet.jpg'), 'JPEG');
  return { sheetPath: 'x', sheetRel: path.relative(args.reelDir, path.join(args.appStillsDir, 'sheet.jpg')).replaceAll('\\', '/'), count: 4, stageTreeSha: 'tree' };
};

function world({ enabled = true, narrations } = {}) {
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR, 'rfc-'));
  const { engineDir, risoWorkDir } = fakeEngine(base);
  const packDir = path.join(paths.data, 'riso-engine', SHA);
  fs.rmSync(packDir, { recursive: true, force: true });
  fs.cpSync(engineDir, packDir, { recursive: true });
  fs.writeFileSync(path.join(paths.data, 'riso-engine', 'active.json'), JSON.stringify({ sha12: SHA }));
  const db = freshDb('riso-from-content-job');
  updateSettings(db, { risoReels: { enabled } }, 'test');
  const reelsRoot = path.join(base, 'reels');
  fs.mkdirSync(reelsRoot);
  const video = hinglishVideo(db, narrations ? { narrations } : {});
  const start = () => startFromContent(db, video.id, SHA);
  const run = (stepId, over = {}) => risoFromContentJob({ stepId, asked: over.asked }, { db, secrets: {}, getSettings: () => getSettings(db), log: () => {}, ...over.ctx }, {
    _reelsRoot: reelsRoot, _risoWorkDir: risoWorkDir, _call: fakeAi(), _capture: fakeCamera(), ...over,
  });
  const stepOf = (id) => { const s = getStepById(db, id); return { ...s, result: JSON.parse(s.result_json) }; };
  const scratch = path.join(paths.data, 'tmp', 'riso');
  return { db, base, reelsRoot, video, start, run, stepOf, packDir, scratchLeft: () => (fs.existsSync(scratch) ? fs.readdirSync(scratch, { recursive: true }).filter((f) => f.includes('snap')) : []) };
}

test('the job writes the whole reel folder, takes the stills with estimated timing, and the step says so', async () => {
  const w = world();
  const { stepId, episodeId } = w.start();
  const seen = [];
  await w.run(stepId, { _capture: fakeCamera(seen) });
  const ep = getEpisodeById(w.db, episodeId);
  const reel = path.join(w.reelsRoot, ep.reel_rel);
  for (const f of ['episode.json', 'research/script_v1.md', 'voice/job-inputs/units_v1.json', 'voice/pick.json', 'stage/timeline-config.mjs', 'stage/episode.js', 'stage/card.v1.json', 'card/card.json']) assert.ok(fs.existsSync(path.join(reel, f)), f);
  const manifest = JSON.parse(fs.readFileSync(path.join(reel, 'episode.json'), 'utf8'));
  assert.deepEqual([manifest.number, manifest.title, manifest.contentId], [ep.number, ep.title, w.video.id]);
  const step = w.stepOf(stepId);
  assert.equal(step.status, 'done');
  assert.equal(step.error, null);
  assert.deepEqual(step.result, { estimated: true, contentId: w.video.id, versionId: w.video.versionId, sheetRel: `app/stills/${stepId}/sheet.jpg`, count: 4, stageTreeSha: 'tree', engineSha: SHA });
  assert.equal(seen.length, 1);
  for (const f of ['timeline.json', 'mouth.json', 'episode.js', 'card.v1.json']) assert.ok(seen[0].files.includes(f), `the stills page needs ${f}`);
  assert.equal(seen[0].stepId, stepId);
  assert.deepEqual(fs.readdirSync(w.reelsRoot), [ep.reel_rel], 'no draft left');
  assert.deepEqual(w.scratchLeft(), [], 'no scratch left');
});

test('the job says where it is while it works, and keeps what it knows', async () => {
  const w = world();
  const { stepId } = w.start();
  const phases = [];
  const note = () => { const s = w.stepOf(stepId); phases.push(`${s.status}:${s.result.phase}`); assert.equal(s.result.estimated, true); };
  const ai = fakeAi();
  await w.run(stepId, { _call: (a) => { note(); return ai(a); }, _capture: (a) => { note(); return fakeCamera()(a); } });
  assert.deepEqual([...new Set(phases)], ['running:script', 'running:drawings', 'running:stills']);
});

test('a folder that is already made is not made again: only the stills are taken', async () => {
  const w = world();
  const one = w.start();
  await w.run(one.stepId);
  w.db.run("UPDATE riso_steps SET status = 'failed'");
  const two = w.start();
  assert.equal(two.episodeId, one.episodeId);
  await w.run(two.stepId, { _call: async () => { throw new Error('the AI must not be asked'); } });
  assert.equal(w.stepOf(two.stepId).status, 'done');
});

test('the picks of the AI are saved beside the card, for the voice', async () => {
  const w = world();
  const { stepId, episodeId } = w.start();
  await w.run(stepId);
  const reel = path.join(w.reelsRoot, getEpisodeById(w.db, episodeId).reel_rel);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(reel, 'card', 'picks.json'), 'utf8')), { shots: [] }, 'this AI picked none');
});

test('when no AI picks the drawings the job says so and can be pressed again; it does not make a reel of plain cards', async () => {
  const w = world();
  const { stepId } = w.start();
  const ai = fakeAi();
  await assert.rejects(w.run(stepId, { _call: async (a) => { if (a.schemaName.startsWith('riso_card')) throw new IntegrationError('down'); return ai(a); } }));
  assert.equal(w.stepOf(stepId).status, 'failed');
  assert.equal(w.stepOf(stepId).error, 'The free AI is not answering right now. Try again in a few minutes.');
  assert.deepEqual(fs.readdirSync(w.reelsRoot), [], 'nothing is left behind');
  await w.run(w.start().stepId);
});

test('a retry does not put the guessed timing back into a reel that has its voice', async () => {
  const w = world();
  const one = w.start();
  await w.run(one.stepId);
  const reel = path.join(w.reelsRoot, getEpisodeById(w.db, one.episodeId).reel_rel);
  fs.mkdirSync(path.join(reel, 'app', 'timeline'), { recursive: true });
  fs.writeFileSync(path.join(reel, 'app', 'timeline', 'timeline.json'), '{}');
  fs.writeFileSync(path.join(reel, 'stage', 'episode.js'), '// on the voice');
  w.db.run("UPDATE riso_steps SET status = 'failed'");
  await w.run(w.start().stepId);
  assert.equal(fs.readFileSync(path.join(reel, 'stage', 'episode.js'), 'utf8'), '// on the voice');
});

test('a failed job says why on the step, without a path, keeps its notes, and leaves nothing behind', async () => {
  const w = world();
  const { stepId } = w.start();
  await assert.rejects(w.run(stepId, { _call: fakeAi({ bad: true }) }), { code: 'transliterate_word_mismatch' });
  const step = w.stepOf(stepId);
  assert.equal(step.status, 'failed');
  assert.match(step.error, /\S/);
  assert.equal(step.result.contentId, w.video.id, 'the page still links back to the video');
  assert.deepEqual(fs.readdirSync(w.reelsRoot), []);
  assert.deepEqual(w.scratchLeft(), []);
});

test('the pictures are taken just before a line ends, when its words are all typed', async () => {
  const w = world();
  const { stepId } = w.start();
  let asked = null;
  await w.run(stepId, { _capture: async (args) => { asked = args.at; throw new Error('seen'); } }).catch(() => {});
  assert.equal(asked, 'end');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stills-at-'));
  try {
    fs.writeFileSync(path.join(dir, 'stills.mjs'), 'console.error(process.argv.slice(4).join(" ") || "no options"); process.exit(1);');
    const take = (at) => captureStills({ stageDir: dir, appStillsDir: dir, engineDir: dir, lemoLibDir: dir, stepId: 'rs_1', ...(at ? { at } : {}) });
    await assert.rejects(take('end'), /--at end/);
    await assert.rejects(take(), /no options/, 'the Riso page keeps its mid-line pictures');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an AI that does not answer: the step says so in plain words; the job keeps the real reason', async () => {
  const w = world();
  const { stepId } = w.start();
  const down = async () => { throw new IntegrationError('Could not reach openrouter.ai: timeout (gemini: no time left for gemini-3.8-flash)', { retryable: true }); };
  await assert.rejects(w.run(stepId, { _call: down }), { code: 'integration_error', message: /openrouter/ });
  assert.equal(w.stepOf(stepId).error, 'The free AI is not answering right now. Try again in a few minutes.');
});

test('an AI error that waiting does not fix keeps its own words; a spent day says when to come back', async () => {
  const says = async (err) => {
    const w = world();
    const { stepId } = w.start();
    await assert.rejects(w.run(stepId, { _call: async () => { throw err; } }));
    return w.stepOf(stepId).error;
  };
  assert.equal(await says(new IntegrationError('Start Ollama first.')), 'Start Ollama first.');
  assert.equal(await says(new AppError('ai_no_credit', 'The key has no credit.')), 'The key has no credit.');
  assert.equal(await says(new AppError('ai_quota', 'gemini: daily limit reached')), 'The free AI has reached its limit for today. Try again tomorrow.');
});

test('a camera that fails: an error; but when every picture was taken and only called nearly empty, he still sees the sheet', async () => {
  const w = world();
  const { stepId } = w.start();
  await assert.rejects(w.run(stepId, { _capture: async () => { throw new Error('stills.mjs failed: C:\\Users\\x\\y'); } }));
  assert.doesNotMatch(w.stepOf(stepId).error, /Users/);
  const again = w.start();
  const camera = async ({ appStillsDir }) => {
    fs.mkdirSync(path.join(appStillsDir, 'stills'), { recursive: true });
    for (let i = 1; i <= SCRIPT.length; i += 1) fs.writeFileSync(path.join(appStillsDir, 'stills', `l${i}.jpg`), 'x');
    throw new Error('BAND CHECK: 1 FAIL');
  };
  await w.run(again.stepId, { _capture: camera, _buildSheet: async (dir) => ({ count: fs.readdirSync(dir).length }) });
  const step = w.stepOf(again.stepId);
  assert.equal(step.status, 'done');
  assert.equal(step.result.someEmpty, true);
  assert.equal(step.result.sheetRel, `app/stills/${again.stepId}/sheet.jpg`);
});

test('the job is refused when Series is off, when no pack is active, and for a step that is not its own', async () => {
  const w = world();
  const { stepId } = w.start();
  fs.rmSync(path.join(paths.data, 'riso-engine', 'active.json'));
  await assert.rejects(w.run(stepId), { code: 'riso_no_engine' });
  assert.equal(w.stepOf(stepId).status, 'failed');
  updateSettings(w.db, { risoReels: { enabled: false } }, 'test');
  await assert.rejects(w.run(stepId), { code: 'riso_disabled' });
  await assert.rejects(w.run('rs_nope'), { code: 'riso_disabled' });
  updateSettings(w.db, { risoReels: { enabled: true } }, 'test');
  await assert.rejects(w.run('rs_nope'), { code: 'riso_step_not_found' });
});

test('a stopped job stops before the next step', async () => {
  const w = world();
  const { stepId } = w.start();
  const stop = new AbortController();
  const ai = fakeAi();
  const seen = [];
  await assert.rejects(w.run(stepId, { ctx: { signal: stop.signal }, _call: (a) => { stop.abort(); return ai(a); }, _capture: fakeCamera(seen) }));
  assert.equal(seen.length, 0);
  assert.equal(w.stepOf(stepId).status, 'failed');
  assert.deepEqual(fs.readdirSync(w.reelsRoot), []);
});

test('zero spend: the AI calls go to the free providers (or his own local one), never to a paid main AI; and never answered from the cache', () => {
  const at = (provider) => freeAi({ ai: { provider, freeFallbacks: true, cacheResponses: true }, x: 1 });
  assert.deepEqual(at('anthropic'), { ai: { provider: 'template', freeFallbacks: true, cacheResponses: false }, x: 1 });
  assert.equal(at('openai_compatible').ai.provider, 'template');
  assert.equal(at('local').ai.provider, 'local');
});

test('the job is registered like the other riso jobs: a handler, a time limit, laptop only, asked again from its own page', () => {
  const w = world();
  const handlers = createHandlers({ db: w.db, secrets: {}, getSettings: () => getSettings(w.db) });
  assert.equal(typeof handlers['riso.from_content'], 'function');
  assert.equal(maxRunFor('riso.from_content'), 20 * 60_000);
  assert.ok(LAPTOP_ONLY_JOBS.has('riso.from_content'));
  assert.match(ASK_AGAIN_ONLY['riso.from_content'], /video page/);
});

// ---- review fixes (8 Dec) ----

/** GET /api/riso/episodes/:id, as the Series page asks for it. */
async function pageOf(w, episodeId) {
  const router = createRouter();
  registerRiso(router, { db: w.db, getSettings: () => getSettings(w.db) }, { _reelsRoot: w.reelsRoot });
  const m = router.match('GET', `/api/riso/episodes/${episodeId}`);
  let body;
  await m.handler({ method: 'GET', headers: {} }, { writeHead() {}, end(text) { body = text; } }, m.params);
  return JSON.parse(body).data;
}
const reelOf = (w, episodeId) => path.join(w.reelsRoot, getEpisodeById(w.db, episodeId).reel_rel);

test('a job stopped inside the worker\'s own scope cannot write its failure; the episode page closes the step later', async () => {
  const w = world();
  const { stepId, episodeId } = w.start();
  const stop = new AbortController();
  const ai = fakeAi();
  const scope = { signal: stop.signal, active: true, ownsLease: () => true };
  await assert.rejects(withJobContext(scope, () => w.run(stepId, { ctx: { signal: stop.signal }, _call: (a) => { stop.abort(new Error('stopped')); return ai(a); } })));
  assert.equal(w.stepOf(stepId).status, 'running', 'every write after the stop is fenced, the failure too');
  assert.equal((await pageOf(w, episodeId)).steps[0].status, 'running', 'while its job is still on the list, it is still working');
  w.db.run("UPDATE jobs SET status = 'failed'"); // the worker records the end outside the scope
  const [step] = (await pageOf(w, episodeId)).steps;
  assert.equal(step.status, 'failed');
  assert.equal(step.error, 'It stopped before it was finished.');
  assert.equal(w.stepOf(stepId).status, 'failed');
});

test('a job that throws before it starts (Series off) leaves its step waiting; the episode page closes it', async () => {
  const w = world();
  const { stepId, episodeId } = w.start();
  updateSettings(w.db, { risoReels: { enabled: false } }, 'test');
  await assert.rejects(w.run(stepId), { code: 'riso_disabled' });
  updateSettings(w.db, { risoReels: { enabled: true } }, 'test');
  assert.equal(w.stepOf(stepId).status, 'queued');
  w.db.run("UPDATE jobs SET status = 'failed'");
  assert.equal((await pageOf(w, episodeId)).steps[0].status, 'failed');
});

for (const [why, root] of [['not set', ''], ['not a full path', 'reels'], ['not there', path.join(process.env.ASM_TEST_RUN_DIR, 'no-such-reels-folder')]]) {
  test(`the job is refused in plain words, and its step fails, when the reels folder is ${why}`, async () => {
    const w = world();
    const { stepId } = w.start();
    await assert.rejects(w.run(stepId, { _reelsRoot: root }), { code: 'riso_no_reels_root' });
    const step = w.stepOf(stepId);
    assert.equal(step.status, 'failed');
    assert.match(step.error, /^The Riso reels folder/);
  });
}

test('a folder that is already made gets episode.js and card.v1.json built again from its card, in the stage and in the folder', async () => {
  const w = world();
  const one = w.start();
  await w.run(one.stepId);
  const reel = reelOf(w, one.episodeId);
  fs.writeFileSync(path.join(reel, 'stage', 'episode.js'), '// from an engine that had a bug');
  fs.writeFileSync(path.join(reel, 'stage', 'card.v1.json'), 'old');
  w.db.run("UPDATE riso_steps SET status = 'failed'");
  const two = w.start();
  const seen = [];
  const camera = async (args) => { seen.push(fs.readFileSync(path.join(args.stageDir, 'episode.js'), 'utf8')); return fakeCamera()(args); };
  await w.run(two.stepId, { _call: async () => { throw new Error('the AI must not be asked'); }, _capture: camera });
  assert.deepEqual(seen, ['// episode'], 'the pictures are taken from the rebuilt episode');
  assert.equal(fs.readFileSync(path.join(reel, 'stage', 'episode.js'), 'utf8'), '// episode');
  assert.equal(fs.readFileSync(path.join(reel, 'stage', 'card.v1.json'), 'utf8'), '{}');
});

test('the stills folder of the step is emptied first: pictures of an earlier run are never counted; other steps\' folders stay', async () => {
  const w = world();
  const { stepId, episodeId } = w.start();
  await w.run(stepId);
  const mine = path.join(reelOf(w, episodeId), 'app', 'stills', stepId);
  const theirs = path.join(reelOf(w, episodeId), 'app', 'stills', 'rs_other');
  fs.mkdirSync(path.join(mine, 'stills'), { recursive: true });
  fs.mkdirSync(theirs, { recursive: true });
  for (let i = 1; i <= SCRIPT.length; i += 1) fs.writeFileSync(path.join(mine, 'stills', `l${i}.jpg`), 'stale');
  fs.writeFileSync(path.join(theirs, 'keep.txt'), 'x');
  const camera = async ({ appStillsDir }) => {
    fs.mkdirSync(path.join(appStillsDir, 'stills'), { recursive: true });
    fs.writeFileSync(path.join(appStillsDir, 'stills', 'l1.jpg'), 'new');
    throw new Error('BAND CHECK: 1 FAIL');
  };
  await assert.rejects(w.run(stepId, { _capture: camera, _buildSheet: async (dir) => ({ count: fs.readdirSync(dir).length }) }), /BAND CHECK/);
  assert.equal(w.stepOf(stepId).status, 'failed');
  assert.equal(fs.existsSync(path.join(mine, 'stills', 'l2.jpg')), false);
  assert.equal(fs.readFileSync(path.join(theirs, 'keep.txt'), 'utf8'), 'x');
});

test('a video title of any length makes a folder whose episode.json the app can read', async () => {
  const w = world();
  w.db.run('UPDATE content_items SET title = ? WHERE id = ?', 'T'.repeat(250), w.video.id);
  const { stepId, episodeId } = w.start();
  await w.run(stepId);
  const manifest = JSON.parse(fs.readFileSync(path.join(reelOf(w, episodeId), 'episode.json'), 'utf8'));
  assert.equal(safeParseEpisodeManifest(manifest).success, true);
  assert.equal(manifest.title.length, 200);
});

/** What the press kept in its job. */
const pressOf = (w, stepId) => JSON.parse(w.db.get("SELECT payload_json FROM jobs WHERE json_extract(payload_json, '$.stepId') = ?", stepId).payload_json).asked;

test('a reel from his recording holds, and asks the AI about, only what its video still says', async () => {
  const w = world();
  const said = SCRIPT.map((text, i) => ({ id: `l${i}`, sceneId: `s${i}`, takeId: 'ast_t', text, start: i, end: i + 1, status: i === 1 ? 'dropped' : 'kept' }));
  const pkg = { language: 'hinglish', generation: { method: 'manual', provider: 'recording' }, takePlan: { engine: 'lines', lines: said }, scenes: SCRIPT.map((narration, i) => ({ id: `s${i}`, narration })) };
  w.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(pkg), w.video.versionId);
  const words = SCRIPT.flatMap((text, i) => text.split(' ').map((word, n, all) => ({ text: word, start: i + n / all.length, end: i + (n + 1) / all.length })));
  w.db.run("INSERT INTO assets (id, content_id, kind, path, original_name, origin, license, attribution, usage_rights, created_at, meta_json) VALUES ('ast_t', ?, 'take_video', 'x.mp4', 'x.mp4', 'user_upload', '', '', 'owned', '2026-12-01T00:00:00.000Z', ?)", w.video.id, JSON.stringify({ transcript: { source: 'made up', method: 'asr', clock: 'file', words } }));
  const { stepId, episodeId } = w.start();
  const asked = [];
  const ai = fakeAi();
  await w.run(stepId, { asked: pressOf(w, stepId), _call: async (args) => { asked.push(args.user); return ai(args); } }).catch(() => {});
  assert.ok(asked.length > 0);
  assert.ok(asked.every((user) => !user.includes('kaam nahi karti')), 'the sentence he left out is not asked about');
  const script = path.join(w.reelsRoot, getEpisodeById(w.db, episodeId).reel_rel, 'research', 'script_v1.md');
  assert.doesNotMatch(fs.readFileSync(script, 'utf8'), /kaam nahi karti/);
});
