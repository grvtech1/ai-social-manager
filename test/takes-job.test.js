// His takes from upload to the camera clip: transcribed (Kaggle when his token is set — a fake
// client here — else this PC), romanised, measured; the joins planned (an AI review on the
// transcripts, checked) and saved with the script; then the chosen parts joined into a camera clip
// with its transcript, which becomes the video's presenter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { placeholderPackage } from '../src/content/recording-package.js';
import { KAGGLE_HINT } from '../src/media/asr-recipe.js';
import { getIdea } from '../src/research/ideas.js';
import { MAX_TAKES, hearOnPc, joinPlannedTakes, planJoins, sweepAsrLeftovers, takeCount, takesOf, transcribeTakes } from '../src/content/takes-job.js';
import { AppError } from '../src/core/errors.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { savedTranscript } from '../src/media/transcript.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { newId, nowIso } from '../src/core/util.js';

const LINES = ['Claude ne police ko ek fake tip bhej di', 'July 18 ko test mein ye hua aur kisi ko pata nahi chala', 'Comment mein batao aap kya karte'];

/** Whisper-style words ({ w, s, e }) said one after another from t0. */
function whisper(text, t0) {
  let t = t0;
  return text.split(' ').map((w) => {
    const word = { w: ` ${w}`, s: Math.round(t * 1000) / 1000, e: Math.round((t + 0.3) * 1000) / 1000, p: 0.9 };
    t += 0.38;
    return word;
  });
}

async function setup() {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'points' } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  addVersion(db, item.id, { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) }, { createdBy: 'test' });
  // Two takes: A has all three lines (the second stumbled), B the second line clean.
  fs.mkdirSync(paths.uploads, { recursive: true });
  const takes = [];
  for (const [name, seconds] of [['A', 14], ['B', 6]]) {
    const id = newId('ast');
    const file = path.join(paths.uploads, `${id}.mp4`);
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=gray:s=360x640:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?)", id, file, `take-${name}.mp4`, item.id, nowIso());
    takes.push({ id, name });
  }
  return { db, settings, item, takes };
}

const KAGGLE_RESULTS = (takes) => ({
  [takes[0].id]: { hindi: { words: [...whisper('क्लाउड ने police को एक fake tip भेज दी', 0.4), ...whisper('July 18 को um test test में ये हुआ और किसी को पता नहीं चला', 4.2), ...whisper('Comment में बताओ आप क्या करते', 10)] } },
  [takes[1].id]: { hindi: { words: whisper('July 18 को test में ये हुआ और किसी को पता नहीं चला', 0.5) } },
});

test('transcribeTakes: Kaggle words romanised and saved with each take; looks measured; this PC when there is no token', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item, takes } = await setup();
  const calls = [];
  const asr = async ({ files, prompt }) => {
    calls.push({ names: files.map((f) => f.name), prompt });
    return { results: KAGGLE_RESULTS(takes), cleanup: { allVerified: true, pending: [] } };
  };
  const r = await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, kaggleClient: {}, asr });
  assert.deepEqual([r.transcribed, r.where, r.cleanup.allVerified], [2, 'kaggle', true]);
  assert.deepEqual(calls[0].names, takes.map((t) => t.id), 'each take once, by its id');
  assert.match(calls[0].prompt, /Claude ne police ko/, 'the script is the prompt');
  const [a, b] = takesOf(db, item.id);
  assert.match(savedTranscript(a).text, /^klaud ne police ko ek fake tip bhej di/, "romanised");
  assert.equal(savedTranscript(b).provenance.method, 'asr');
  assert.ok(a.meta.takeLook.look.length > 0 && a.meta.takeLook.seconds > 13);
  // Nothing left to transcribe: no second Kaggle run.
  const again = await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, kaggleClient: {}, asr });
  assert.equal(again.transcribed, 0);
  assert.equal(calls.length, 1);
});

test('his own recording on Kaggle: asked with the general hint, window by window; the hint coming back as words is dropped, its times too; a script video has no hint', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item, takes } = await setup();
  const asked = [];
  const echo = whisper(KAGGLE_HINT.split(' ').slice(0, 10).join(' '), 1);
  const words = [...whisper('आज dukaan', 0.2), ...echo, ...whisper('band है', 6)];
  const asr = async ({ files, prompt, hint }) => {
    asked.push({ prompt, hint, clips: files.map((f) => f.clips) });
    return { results: { [takes[0].id]: { hindi: { words, aligned: words.map((w) => ({ s: w.s + 0.01, e: w.e + 0.01 })) } }, [takes[1].id]: { hindi: { words: whisper('band है', 0.5) } } }, cleanup: null };
  };
  await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, kaggleClient: {}, asr, measure: async () => ({ seconds: 0, stretches: [] }) });
  assert.deepEqual([asked[0].hint, asked[0].clips], [null, [undefined, undefined]], 'the script says what he says there');
  const heardWithScript = savedTranscript(takesOf(db, item.id)[0]).words.length;
  assert.equal(heardWithScript, words.length, 'and nothing is taken out');

  addVersion(db, item.id, placeholderPackage({ title: 'AI ne tip di', language: 'hinglish', settings }), { createdBy: 'test' });
  await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, again: takes.map((t) => t.id), kaggleClient: {}, asr, measure: async () => ({ seconds: 0, stretches: [] }) });
  assert.deepEqual([asked[1].prompt, asked[1].hint], ['', KAGGLE_HINT], 'nothing of his own goes with it, not even the title');
  assert.deepEqual(asked[1].clips, [[[0, 14]], [[0, 6]]]);
  const [a] = takesOf(db, item.id);
  assert.equal(savedTranscript(a).words.map((w) => w.text).join(' '), 'aaj dukaan band hai');
  assert.deepEqual(a.meta.transcriptAligned.map((x) => Math.round(x.s * 100) / 100), [0.21, 0.59, 6.01, 6.39], 'the aligned times of the words that stay');
  db.close();
});

test('selected offline speech keeps takes on this PC even with Kaggle enabled, and allows an explicit retry', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item, takes } = await setup();
  const offline = settingsFor(db, { production: { timing: { method: 'faster-whisper' } }, cloud: { enabled: true } });
  const secrets = { has() { throw new Error('offline mode must not inspect Kaggle credentials'); } };
  const neverCloud = async () => { throw new Error('offline mode must not upload'); };
  let heard = 0;
  const hear = async () => {
    heard++;
    return { engine: 'faster-whisper-cpu-int8', clock: 'file', words: [{ text: 'Aapka', start: 0.2, end: 0.6 }, { text: 'data', start: 0.7, end: 1.1 }] };
  };
  const run = await transcribeTakes({ db, settings: offline, secrets, contentId: item.id, kaggleClient: {}, asr: neverCloud, hear, measure: async () => ({ seconds: 0, stretches: [] }) });
  assert.deepEqual([run.where, run.transcribed, run.cleanup], ['local', 2, null]);
  assert.equal(savedTranscript(takesOf(db, item.id)[0]).provenance.source, 'faster-whisper-cpu-int8');
  await transcribeTakes({ db, settings: offline, secrets, contentId: item.id, again: [takes[0].id], kaggleClient: {}, asr: neverCloud, hear, measure: async () => ({ seconds: 0, stretches: [] }) });
  assert.equal(heard, 3, 'only the take explicitly selected for another transcription');
  assert.equal(settings.production.timing.method, 'whisper', 'initial settings object is unchanged');
  db.close();
});

test('planJoins and joinPlannedTakes: the AI review is checked, the plan saved; the parts joined into the camera clip with its words', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item, takes } = await setup();
  await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, kaggleClient: {}, asr: async () => ({ results: KAGGLE_RESULTS(takes), cleanup: null }) });
  // The AI keeps the machine's pick on two points and points out of range on the third (ignored).
  const call = async ({ schema }) => ({ provider: 'gemini', model: 'gemini-3.8-flash', usd: 0, data: schema.parse({ points: [{ sceneId: 'hook', pick: 0, why: 'Clean.' }, { sceneId: 'ctx', pick: 2, why: 'x' }, { sceneId: 'cta', pick: 0 }] }) });
  // A free Gemini key is in Secrets, so the (fake) AI reviews the takes.
  const planned = await planJoins({ db, secrets: { has: (n) => n === 'gemini_api_key', get: async () => 'k' }, settings, contentId: item.id, call });
  assert.equal(planned.by, 'ai:gemini/gemini-3.8-flash');
  assert.deepEqual(planned.missing, []);
  const plan = currentVersion(db, item.id).package.takePlan;
  assert.equal(plan.points.length, 3);
  assert.equal(plan.points[1].takeId, takes[1].id, 'the clean take B for the stumbled line (an out-of-range AI pick is ignored)');
  assert.equal(plan.points[0].why, 'Clean.');
  const joined = await joinPlannedTakes({ db, settings, contentId: item.id });
  assert.equal(joined.segments, 3);
  const asset = db.get('SELECT * FROM assets WHERE id = ?', joined.assetId);
  assert.equal(asset.kind, 'presenter_video');
  const info = await probe(asset.path);
  assert.ok(Math.abs(Number(info.format.duration) - joined.seconds) < 0.15, `${info.format.duration} vs ${joined.seconds}`);
  const tr = savedTranscript(asset);
  assert.match(tr.text, /^klaud ne police ko ek fake tip bhej di July 18 ko test mein/);
  assert.ok(tr.words.every((w, i) => i === 0 || w.start >= tr.words[i - 1].start), 'in order on the joined clock');
  assert.ok(tr.words.at(-1).end <= joined.seconds + 0.01);
  const pkg = currentVersion(db, item.id).package;
  assert.deepEqual([pkg.presenter.mode, pkg.presenter.assetId], ['camera', joined.assetId]);
});

/** A Kaggle account holding `items` (slugs); a lookup of a missing one answers 403, as Kaggle does. */
const kaggleWith = (items, who = 'grv') => {
  const look = (slug) => {
    if (!items.has(slug)) throw new AppError('kaggle_auth', 'Kaggle refused the request (403)');
  };
  return {
    whoami: async () => who,
    datasetStatus: async ({ slug }) => { look(slug); return 'READY'; },
    kernelStatus: async ({ slug }) => { look(slug); return { status: 'complete' }; },
    deleteDataset: async ({ slug }) => { items.delete(slug); },
    deleteKernel: async ({ slug }) => { items.delete(slug); },
  };
};

test('a Kaggle run cut short stays noted; the sweep deletes and checks it once no run can still be going, and only for the same account', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item, takes } = await setup();
  const note = { owner: 'grv', dataset: 'asm-asr-old', notebook: 'asm-asr-run-old', at: new Date().toISOString() };
  const asr = async ({ track }) => {
    track(note);
    return { results: KAGGLE_RESULTS(takes), cleanup: { allVerified: false, pending: ['Kaggle dataset grv/asm-asr-old: could not check'] } };
  };
  const r = await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, kaggleClient: kaggleWith(new Set()), asr });
  assert.deepEqual([r.transcribed, r.cleanup.allVerified], [2, false]);
  const items = new Set([note.dataset, note.notebook]);
  assert.deepEqual(await sweepAsrLeftovers({ db, kaggle: kaggleWith(items) }), { checked: 0, cleaned: 0, left: 1 }, 'too new: a run may still be going');
  const later = Date.now() + 4 * 3600_000;
  const warned = [];
  assert.deepEqual(await sweepAsrLeftovers({ db, kaggle: kaggleWith(items, 'someone'), now: later, log: (m) => warned.push(m) }), { checked: 1, cleaned: 0, left: 1 });
  assert.equal(items.size, 2, "another account's token deletes nothing");
  assert.match(warned[0], /still to delete/);
  assert.deepEqual(await sweepAsrLeftovers({ db, kaggle: kaggleWith(items), now: later }), { checked: 1, cleaned: 1, left: 0 });
  assert.equal(items.size, 0);
});

test('Housekeeping (ops.prune) also sweeps Kaggle leftovers when the cloud is on; a Kaggle problem never fails the prune', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const ctx = { log: () => {}, job: { id: 'j1' }, heartbeat: () => {} };
  const prune = (secrets) => createHandlers({ db, secrets, getSettings: () => settings })['ops.prune']({}, ctx);
  const off = await prune({ has: () => false, get: async () => null });
  assert.equal(off.asrLeftovers, undefined, 'no token: Kaggle is not asked');
  // Nothing noted: no Kaggle call is made at all.
  assert.deepEqual((await prune({ has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' })).asrLeftovers, { checked: 0, cleaned: 0, left: 0 });
  const broken = await prune({ has: (n) => n === 'kaggle_api_token', get: async () => null });
  assert.match(broken.asrLeftovers.error, /No Kaggle API token/);
  assert.equal(typeof broken.removedRenders, 'number', 'the prune itself still reports');
  db.close();
});

test('transcribeTakes: a take with no words is named, not a failed job; words heard past the picture are cut to it', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item, takes } = await setup();
  const late = [{ w: ' end', s: 5.8, e: 6.6, p: 0.9 }, { w: ' after', s: 6.7, e: 7, p: 0.9 }];
  const asr = async () => ({ results: { [takes[0].id]: { hindi: { words: [] } }, [takes[1].id]: { hindi: { words: [...whisper('July 18 ko test mein ye hua', 0.5), ...late] } } }, cleanup: null });
  const r = await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, kaggleClient: {}, asr });
  assert.equal(r.transcribed, 1);
  assert.deepEqual(r.notKept, ['take-A.mp4: no words were heard']);
  const b = takesOf(db, item.id)[1];
  const words = savedTranscript(b).words;
  assert.equal(words.at(-1).text, 'end', 'a word starting after the picture is dropped');
  assert.ok(words.at(-1).end <= b.meta.takeLook.seconds + 1e-9);
});

test('hearOnPc: the takes\' sound stays on this PC (Whisper) even when caption timing uses Deepgram', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item } = await setup();
  const take = takesOf(db, item.id)[0];
  const deepgram = { ...settings, production: { ...settings.production, timing: { ...settings.production.timing, method: 'deepgram' } } };
  const seen = [];
  const hearing = async (a) => {
    seen.push({ method: a.settings.production.timing.method, secrets: a.secrets, wav: fs.existsSync(a.wav) });
    return { heard: { words: [{ text: 'क्लाउड', start: 0.4, end: 0.7 }, { text: ',', start: 0.7, end: 0.8 }], engine: 'Whisper base' } };
  };
  const heard = await hearOnPc({ take: { ...take, meta: { ...take.meta, exclude: [{ from: 1, to: 2 }] } }, pkg: currentVersion(db, item.id).package, settings: deepgram, log: () => {}, hearing });
  assert.deepEqual(seen, [{ method: 'whisper', secrets: null, wav: true }]);
  assert.deepEqual(heard.words.map((w) => w.text), ['klaud']);
});

/** A video with a script and no recordings (no FFmpeg needed). */
function scriptOnly(engine = 'points') {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  addVersion(db, item.id, { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) }, { createdBy: 'test' });
  return { db, settings, item };
}

const addTake = (db, contentId, id, createdAt, meta = {}) => db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
  id, `${id}.mp4`, `${id}.mp4`, contentId, createdAt, JSON.stringify(meta));

test('takesOf: the newest takes (at most 30), oldest first; takeCount counts them all', () => {
  const { db, item } = scriptOnly();
  for (let i = 0; i < MAX_TAKES + 2; i += 1) addTake(db, item.id, `ast_${String(i).padStart(2, '0')}`, new Date(Date.UTC(2026, 9, 15, 10, 0, i)).toISOString());
  const takes = takesOf(db, item.id);
  assert.equal(takes.length, MAX_TAKES);
  assert.deepEqual([takes[0].id, takes.at(-1).id], ['ast_02', `ast_${MAX_TAKES + 1}`]);
  assert.equal(takeCount(db, item.id), MAX_TAKES + 2);
});

test('planJoins: more words than the planner reads is refused with what to do; a script changed while it ran is never saved over', async () => {
  const { db, settings, item } = scriptOnly();
  const words = (n) => Array.from({ length: n }, (_, i) => ({ text: 'haan', start: i * 0.4, end: i * 0.4 + 0.3 }));
  for (let i = 0; i < 5; i += 1) addTake(db, item.id, `ast_w${i}`, new Date(Date.UTC(2026, 9, 15, 10, 0, i)).toISOString(), { transcript: { source: 'test', method: 'asr', words: words(2500) } });
  const none = { has: () => false };
  await assert.rejects(planJoins({ db, secrets: none, settings, contentId: item.id }), /12500 words; the app reads at most 12000/);

  const two = scriptOnly();
  const said = [...LINES[0].split(' '), ...LINES[1].split(' '), ...LINES[2].split(' ')].map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.3 }));
  addTake(two.db, two.item.id, 'ast_t1', nowIso(), { transcript: { source: 'test', method: 'asr', words: said } });
  const keyed = { has: (n) => n === 'gemini_api_key', get: async () => 'k' };
  // He edits the script while the AI reviews the takes.
  const call = async ({ schema }) => {
    const pkg = currentVersion(two.db, two.item.id).package;
    addVersion(two.db, two.item.id, { ...pkg, scenes: pkg.scenes.map((s, i) => (i === 0 ? { ...s, narration: `${s.narration} aaj` } : s)) }, { createdBy: 'owner' });
    return { provider: 'gemini', model: 'gemini-3.8-flash', usd: 0, data: schema.parse({ points: [] }) };
  };
  await assert.rejects(planJoins({ db: two.db, secrets: keyed, settings: two.settings, contentId: two.item.id, call }), /changed while the takes were being chosen/);
  const pkg = currentVersion(two.db, two.item.id).package;
  assert.equal(pkg.takePlan, undefined, 'no plan saved over his edit');
  assert.match(pkg.scenes[0].narration, / aaj$/, 'his edit stands');
});

test('scanTakeFaces (job takes.face, after the transcription): each take scanned once, no further than its own length; a failed scan is tried again next time', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { scanTakeFaces } = await import('../src/content/takes-job.js');
  const { db, settings, item, takes } = await setup();
  const asr = async () => ({ results: KAGGLE_RESULTS(takes), cleanup: null });
  await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, kaggleClient: {}, asr });
  const scanned = [];
  const scanFace = async (file, opts) => {
    scanned.push({ name: path.basename(file), ...opts });
    if (scanned.length === 2) throw new Error('out of memory');
    return { fps: 2, rows: [[0, 0.05, 0, 0.3, 100, 0.5, 0.4, 0.28, 1]] };
  };
  const warned = [];
  const r = await scanTakeFaces({ db, contentId: item.id, scanFace, log: (m, _d, level) => level === 'warn' && warned.push(m) });
  assert.deepEqual(r, { scanned: 1, failed: 1 });
  const [a, b] = takesOf(db, item.id);
  assert.equal(a.meta.takeFace.rows.length, 1);
  assert.equal(b.meta.takeFace, undefined, 'the failed scan is not kept');
  assert.ok(a.meta.takeLook && a.meta.transcript, 'the look and the transcript are kept alongside');
  assert.match(warned.join(' '), /face not measured \(out of memory\)/);
  assert.ok(scanned[0].maxSeconds <= a.meta.takeLook.seconds + 1.01 && scanned[0].timeoutMs > 0, 'read no further than the take itself');
  assert.deepEqual(await scanTakeFaces({ db, contentId: item.id, scanFace: async () => { throw new Error('out of memory'); } }), { scanned: 0, failed: 1 }, 'nothing was read: said in the result (his-face.js), not by a failed job');
  await scanTakeFaces({ db, contentId: item.id, scanFace });
  assert.equal(scanned.length, 3, 'only the take without a scan is scanned again');
  assert.equal(takesOf(db, item.id)[1].meta.takeFace.rows.length, 1);
});
