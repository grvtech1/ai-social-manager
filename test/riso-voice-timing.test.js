// A script-made Riso reel after its voice: the pictures are built again on the real timing, before anything is made from them.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { fakeEngine, SCRIPT, timelineOf } from './riso-from-content.helpers.js';

const { updateSettings, getSettings } = await import('../src/core/settings.js');
const { getStepById, insertEpisode, insertStep, updateStep } = await import('../src/riso/steps-store.js');
const { publishDraft, writeDraft } = await import('../src/riso/from-content/folder.js');
const { redrawOnVoice } = await import('../src/riso/from-content/draw.js');
const { buildTimeline } = await import('../src/riso/timeline/build.js');
const { risoTimelineJob } = await import('../src/jobs/riso-timeline.js');
const { soundEnv } = await import('../src/riso/timeline/sound-env.js');
const { maxRunFor } = await import('../src/jobs/worker.js');
const { paths } = await import('../src/config.js');

const SHA = 'abcdef012345';
const SLUG = 'riso-cnt-1-v1';
const VOICE = { ...timelineOf(SCRIPT, 0.5), source: 'voice' };
const noAi = async () => { throw new Error('the AI must not be asked'); };
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const readJson = (...parts) => JSON.parse(read(...parts));

/** A reel folder the button made (its card, and an episode.js of the guessed timing), an engine pack, and a timeline step after an accepted pick. */
function world({ scriptMade = true } = {}) {
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR, 'rvt-'));
  const { engineDir, risoWorkDir } = fakeEngine(base);
  const packDir = path.join(paths.data, 'riso-engine', SHA);
  fs.rmSync(packDir, { recursive: true, force: true });
  fs.cpSync(engineDir, packDir, { recursive: true });
  fs.writeFileSync(path.join(paths.data, 'riso-engine', 'active.json'), JSON.stringify({ sha12: SHA }));
  const reelsRoot = path.join(base, 'reels');
  fs.mkdirSync(reelsRoot);
  const meta = { slug: SLUG, series: 's', number: 1, title: 't', contentId: 'cnt_1', versionId: scriptMade ? 'ver_1' : undefined };
  const lines = SCRIPT.map((text, i) => ({ n: i + 1, text, sentences: [text] }));
  const reel = publishDraft(reelsRoot, writeDraft(reelsRoot, meta, { lines, units: [{ id: 'u1', lines: [1], text: 'एक' }] }), SLUG);
  fs.mkdirSync(path.join(reel, 'card'));
  fs.writeFileSync(path.join(reel, 'card', 'card.json'), '{}');
  fs.writeFileSync(path.join(reel, 'card', 'picks.json'), JSON.stringify({ shots: PICKS }));
  fs.writeFileSync(path.join(reel, 'stage', 'episode.js'), '// guessed timing');
  fs.mkdirSync(path.join(reel, 'voice', 'vo_v1'));
  fs.writeFileSync(path.join(reel, 'voice', 'vo_v1', 'vo.wav'), 'RIFF');
  const stageDir = path.join(base, 'stage');
  fs.mkdirSync(stageDir);
  fs.writeFileSync(path.join(stageDir, 'timeline.json'), JSON.stringify(VOICE));
  return { base, reelsRoot, reel, stageDir, risoWorkDir, engine: { dir: packDir, sha: SHA } };
}

function jobWorld(opts) {
  const w = world(opts);
  const db = freshDb('riso-voice-timing');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel: SLUG, series: 's', number: 1, title: 't', manifestSha: 'x' });
  const pick = insertStep(db, { episodeId: episode.id, kind: 'pick', status: 'accepted', inputKey: 'p', engineSha: null });
  updateStep(db, pick.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  const step = insertStep(db, { episodeId: episode.id, kind: 'timeline', status: 'queued', parentId: pick.id, inputKey: 't', engineSha: SHA });
  const result = { timelineJson: VOICE, mouthText: '{}', readcheck: { ok: true, total: 4, lines: [] }, engineSha: SHA, voiceDir: 'vo_v1' };
  const run = (build, { signal } = {}) => risoTimelineJob({ stepId: step.id }, { db, secrets: {}, getSettings: () => getSettings(db), log: () => {}, signal }, {
    _reelsRoot: w.reelsRoot, _call: noAi, _fakeBuild: async (args) => { await build?.(args); return result; },
  });
  return { ...w, db, run, step: () => getStepById(db, step.id) };
}

/** Pictures an AI picked for every line, as the button saves them. */
const PICKS = SCRIPT.map((text, i) => {
  const w = text.split(' ');
  const thing = (words, kind = '') => ({ kind, words, at: w[0] });
  if (i === 0) return { id: '1a', template: 'opener', things: [thing(w.slice(0, 2).join(' ')), thing('', 'chat')] };
  if (i === SCRIPT.length - 1) return { id: `${i + 1}a`, template: 'ending', things: [thing('batao')] };
  return { id: `${i + 1}a`, template: 'picture', things: [thing('', 'book')] };
});
const redraw = (w, over = {}) => redrawOnVoice({ reelDir: w.reel, keep: path.join(w.base, 'keep'), stageDir: w.stageDir, engine: w.engine, series: 's', call: noAi, log: () => {}, ...over });

test('redrawOnVoice: the pictures he saw are kept where they fit the voice', async () => {
  const w = world();
  const asked = [];
  await redraw(w, { call: async (a) => { asked.push(a.user); throw new Error('down'); } });
  const keep = path.join(w.base, 'keep');
  const card = readJson(keep, 'card', 'card.json');
  assert.equal(Object.keys(card.scenes).length, SCRIPT.length);
  assert.match(JSON.stringify(card.scenes[2]), /"book"/, 'the AI is down, so this picture can only be the one it picked before');
  assert.ok(asked.every((user) => !/^2a \[/m.test(user)), 'a picture that fits is not asked again');
  assert.equal(read(w.stageDir, 'episode.js'), '// episode', 'the sound effects are made from this stage');
  assert.equal(read(keep, 'stage', 'episode.js'), '// episode');
  assert.equal(readJson(keep, 'stage', 'timeline.json').source, 'voice');
  assert.equal(read(w.reel, 'stage', 'episode.js'), '// guessed timing', 'the reel folder itself is not touched yet');
});

test('redrawOnVoice: with no saved picks and no AI the pictures are plain, and the reel is still built', async () => {
  for (const saved of [null, 'not json', '{"shots":[{"id":7}]}']) {
    const w = world();
    const file = path.join(w.reel, 'card', 'picks.json');
    if (saved === null) fs.rmSync(file); else fs.writeFileSync(file, saved);
    await redraw(w);
    assert.equal(Object.keys(readJson(w.base, 'keep', 'card', 'card.json').scenes).length, SCRIPT.length);
    assert.equal(read(w.base, 'keep', 'stage', 'episode.js'), '// episode');
  }
});

test('the timing job of a script-made reel leaves the pictures and the timing of the voice in its folder', async () => {
  const w = jobWorld();
  await w.run(({ onTimeline }) => onTimeline(w.stageDir));
  assert.equal(w.step().status, 'done');
  assert.equal(read(w.reel, 'stage', 'episode.js'), '// episode');
  assert.equal(readJson(w.reel, 'stage', 'timeline.json').source, 'voice');
  assert.equal(readJson(w.reel, 'app', 'timeline', 'timeline.json').source, 'voice');
});

test('a timing job that fails after the pictures leaves the reel folder as it was', async () => {
  const w = jobWorld();
  await assert.rejects(w.run(async ({ onTimeline }) => { await onTimeline(w.stageDir); throw new Error('no sound'); }), /no sound/);
  assert.equal(w.step().status, 'failed');
  assert.equal(read(w.reel, 'stage', 'episode.js'), '// guessed timing');
  assert.equal(fs.existsSync(path.join(w.reel, 'stage', 'timeline.json')), false);
});

test('a timing job stopped while the sounds are made leaves the reel folder as it was', async () => {
  const w = jobWorld();
  const stop = new AbortController();
  await assert.rejects(w.run(async ({ onTimeline }) => { await onTimeline(w.stageDir); stop.abort(); }, { signal: stop.signal }));
  assert.equal(read(w.reel, 'stage', 'episode.js'), '// guessed timing');
  assert.equal(fs.existsSync(path.join(w.reel, 'app')), false);
});

test('the pictures of a reel made by hand are left alone', async () => {
  const w = jobWorld({ scriptMade: false });
  let seen = 'not called';
  await w.run(({ onTimeline }) => { seen = onTimeline; });
  assert.equal(seen, undefined);
  assert.equal(read(w.reel, 'stage', 'episode.js'), '// guessed timing');
});

test('buildTimeline: the pictures are built after the timing and before the sound effects', async () => {
  const w = world();
  const lib = path.join(w.base, 'lib');
  fs.mkdirSync(path.join(lib, 'core', 'render'), { recursive: true });
  fs.writeFileSync(path.join(lib, 'core', 'render', 'events.mjs'), "import fs from 'node:fs'; import path from 'node:path'; const a = process.argv; fs.copyFileSync(path.join(a[2], 'episode.js'), a[a.indexOf('--out') + 1]);");
  const scratchDir = path.join(w.base, 'scratch');
  let had = null;
  await assert.rejects(buildTimeline({
    reelDir: w.reel, scratchDir, engineDir: w.engine.dir, engineSha: SHA, voiceDir: 'vo_v1', risoWorkDir: w.base, risoRigDir: w.base, risoMouthModule: '', lemoLibDir: lib,
    risoPythonExe: path.join(w.base, 'no-python.exe'), // the score is the next step: it fails here, after the parts under test
    onTimeline: async (stageDir) => { had = fs.existsSync(path.join(stageDir, 'timeline.json')); fs.writeFileSync(path.join(stageDir, 'episode.js'), '// on the voice'); },
  }));
  assert.equal(had, true);
  assert.equal(read(scratchDir, 'out', 'events.json'), '// on the voice');
});

test('soundEnv: the sound the episode asks for, and nothing else', () => {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR, 'snd-'));
  assert.deepEqual(soundEnv(dir), {}, 'no episode');
  const says = (text) => { fs.writeFileSync(path.join(dir, 'episode.js'), text); return soundEnv(dir); };
  assert.deepEqual(says('export const SFX_V2 = true;\nexport const SOUND_V3 = true;\n'), { SFX_V2: '1', SOUND_V3: '1' });
  assert.deepEqual(says('// export const SFX_V2 = true;\nexport const SOUND_V3 = false;\nexport const PATH = true;\r\n'), {});
  assert.deepEqual(says('export const SFX_V2 = true;'), { SFX_V2: '1' });
});

test('the timing job has the time the AI may need', () => assert.equal(maxRunFor('riso.timeline'), 20 * 60_000));
