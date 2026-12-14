// ZONOS3-Mini: his cloned voice, made on this laptop (no Kaggle, no upload). The program is faked: no test makes real speech.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { queueVoiceRun, getVoiceRun, transliterateVoice, dispatchVoiceRun, pollVoiceRun, cancelVoiceRun } from '../src/cloud/voice-runs.js';
import { engineStatus, VOICE_ENGINES, STORED_NARRATION_ENGINES } from '../src/media/voice-engines.js';
import { synthesiseScenes } from '../src/media/tts.js';
import { validatePackage } from '../src/content/package-schema.js';
import { pcmWav, pcmWavHeader } from '../src/content/voice-candidates.js';
import { activeVoiceRunCount } from '../src/riso/voice/slots.js';
import { zonosTools, spokenText, speechRuns, wordTimes, makeZonosNarration } from '../src/voice/zonos.js';

const RATE = 48000;
const noSecrets = { has: () => false, get: async () => null };
const quiet = () => {};
const tmp = (name) => { const d = path.join(paths.data, `zonos-${name}-${process.pid}`); fs.mkdirSync(d, { recursive: true }); return d; };

/** A 48 kHz WAV: parts are [seconds, loud?]. */
function wav(parts) {
  const bufs = parts.map(([s, loud]) => {
    const n = Math.round(s * RATE);
    const b = Buffer.alloc(n * 2);
    if (loud) for (let i = 0; i < n; i += 1) b.writeInt16LE(Math.round(9000 * Math.sin(i / 20)), i * 2);
    return b;
  });
  const pcm = Buffer.concat(bufs);
  return Buffer.concat([pcmWavHeader(pcm.length), pcm]);
}

/** Puts a made-up ZONOS folder and voice clip on this (test) PC. */
function installZonos({ without = null } = {}) {
  const dir = tmp('tool');
  const ref = tmp('ref');
  for (const f of ['bin/llama-tts.exe', 'ZONOS3-Mini-AD-Q4_K_M.gguf', 'mmproj.gguf']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    if (f === without) fs.rmSync(path.join(dir, f), { force: true });
    else fs.writeFileSync(path.join(dir, f), 'x');
  }
  if (without === 'ref') fs.rmSync(path.join(ref, 'ref_plus.wav'), { force: true });
  else fs.writeFileSync(path.join(ref, 'ref_plus.wav'), 'x');
  fs.writeFileSync(path.join(paths.data, 'local-tools.json'), JSON.stringify({ zonosDir: dir, risoVoiceRefDir: ref }));
}
const uninstall = () => fs.rmSync(path.join(paths.data, 'local-tools.json'), { force: true });

function video(db, settings) {
  const item = createContentItem(db, { title: 'Zonos video', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, { ...pkg, voice: { engine: 'zonos' } }, { createdBy: 'test' });
  return { contentId: item.id, versionId: v.id, pkg };
}

// A ZONOS run asks only for the words its dictionary lacks (W0.3): each is answered with itself.
const llm = async ({ user }) => ({ data: { words: [...user.matchAll(/^Word: (.+)$/gm)].map(([, w]) => ({ rom: w, dev: w })) } });
/** The faked program: writes speech as long as the text needs. */
const speak = (calls = []) => async (exe, args) => {
  calls.push(args);
  const text = args[args.indexOf('-p') + 1];
  fs.writeFileSync(args[args.indexOf('-o') + 1], wav([[0.3, false], [Math.max(1, text.split(' ').length * 0.2), true], [0.4, false]]));
  return { stdout: '', stderr: '' };
};
const copyWav = async (from, to) => { fs.copyFileSync(from, to); };

async function queued(name, over = {}) {
  installZonos(over);
  const db = freshDb(name);
  const settings = settingsFor(db, { 'production.voice': { provider: 'kokoro' } });
  const v = video(db, settings);
  const { runId } = queueVoiceRun(db, settings, noSecrets, { contentId: v.contentId, versionId: v.versionId, refAssetId: null, engine: 'zonos' });
  return { db, settings, runId, ...v };
}

test('zonos is a voice engine in his own voice that needs no Kaggle token', () => {
  assert.equal(VOICE_ENGINES.zonos.ownVoice, true);
  assert.equal(VOICE_ENGINES.zonos.costModel, 'free');
  assert.ok(STORED_NARRATION_ENGINES.has('zonos'));
  installZonos();
  assert.deepEqual(engineStatus('zonos', { settings: {}, secrets: noSecrets }), { ready: true, missing: [] });
});

test('engineStatus: zonos says what is missing on this PC', () => {
  installZonos({ without: 'mmproj.gguf' });
  assert.match(engineStatus('zonos', { settings: {}, secrets: noSecrets }).missing.join(), /ZONOS/);
  installZonos({ without: 'ref' });
  assert.match(engineStatus('zonos', { settings: {}, secrets: noSecrets }).missing.join(), /voice clip/i);
  uninstall();
  assert.equal(engineStatus('zonos', { settings: {}, secrets: noSecrets }).ready, false);
});

test('zonosTools: a network path is never used', () => {
  fs.writeFileSync(path.join(paths.data, 'local-tools.json'), JSON.stringify({ zonosDir: '\\\\evil\\share', risoVoiceRefDir: '//evil/share' }));
  assert.ok(zonosTools().missing.length >= 2);
  assert.ok(zonosTools().engineMissing && zonosTools().refMissing, 'the flags say which part is missing');
  uninstall();
});

test('a video package may use the zonos voice', () => {
  const db = freshDb('zonos-schema');
  try {
    const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db, {}));
    const r = validatePackage({ ...pkg, voice: { engine: 'zonos' }, fullAi: { voiceEngine: 'zonos', aiClipsEngine: null, startedAt: '2026-12-08T00:00:00Z' } });
    assert.ok(r.ok, JSON.stringify(r.issues));
  } finally { db.close(); }
});

test('spokenText: Hindi words with the pauses the script has', () => {
  const tokens = [{ dev: 'आपके', rom: 'Aapke' }, { dev: 'ChatGPT', rom: 'ChatGPT,' }, { dev: 'असली?', rom: 'asli?' }, { dev: 'हाँ', rom: 'Haan.' }];
  assert.equal(spokenText(tokens), 'आपके ChatGPT, असली? हाँ।');
});

test('speechRuns: finds where someone speaks', () => {
  const { pcm } = pcmWav(wav([[0.3, false], [1, true], [0.5, false], [0.8, true], [0.4, false]]));
  const runs = speechRuns(pcm);
  assert.equal(runs.length, 2);
  for (const [got, want] of [[runs[0][0], 0.3], [runs[0][1], 1.3], [runs[1][0], 1.8], [runs[1][1], 2.6]]) assert.ok(Math.abs(got - want) < 0.03, `${got} ~ ${want}`);
});

test('wordTimes: every word gets a time inside the speech, in order, and no word spans a pause', () => {
  const tokens = ['ek', 'do', 'teen', 'chaar'].map((w) => ({ dev: w, rom: w }));
  const words = wordTimes(tokens, [[0, 1], [1.5, 2.5]]);
  assert.deepEqual(words.map((w) => w.text), ['ek', 'do', 'teen', 'chaar']);
  assert.deepEqual(words.map((w) => [w.start, w.end]), [[0, 0.5], [0.5, 1], [1.5, 2], [2, 2.5]]);
});

test('wordTimes: more pauses than words still times every word', () => {
  const words = wordTimes([{ dev: 'haan', rom: 'Haan' }], [[0, 0.2], [0.5, 0.9]]);
  assert.deepEqual(words, [{ text: 'Haan', start: 0, end: 0.9 }]);
});

test('makeZonosNarration: one file, scenes and words on its clock, quiet ends cut', async () => {
  installZonos();
  const dir = tmp('make');
  const units = [['u01', 's1', 'ek do teen.'], ['u02', 's1', 'chaar paanch.'], ['u03', 's2', 'chhe saat.']].map(([id, sceneId, t]) => ({ id, sceneId, text: t, tokens: t.split(' ').map((w) => ({ dev: w, rom: w })) }));
  const calls = [];
  const r = await makeZonosNarration({ units, dir, run: speak(calls), toWav: copyWav });
  const { seconds } = pcmWav(fs.readFileSync(r.voPath), { maxBytes: 200 * 1024 ** 2 });
  assert.deepEqual(r.timeline.scenes.map((s) => s.id), ['s1', 's2']);
  const [a, b] = r.timeline.scenes;
  assert.ok(a.start >= 0.1 && a.end < b.start && Math.abs(b.end - seconds) < 0.02, JSON.stringify(r.timeline.scenes));
  assert.deepEqual(r.timeline.words.s1.map((w) => w.text), ['ek', 'do', 'teen.', 'chaar', 'paanch.']);
  for (const s of r.timeline.scenes) for (const w of r.timeline.words[s.id]) assert.ok(w.start >= s.start - 0.01 && w.end <= s.end + 0.01, JSON.stringify(w));
  // The program gets the text as one argument (no shell), Hindi, his clip.
  assert.equal(calls[0][calls[0].indexOf('--tts-lang') + 1], 'hi');
  assert.match(calls[0][calls[0].indexOf('--tts-speaker-file') + 1], /ref_plus\.wav$/);
  assert.deepEqual(fs.readdirSync(dir), ['vo.wav'], 'nothing else is left behind');
});

test('makeZonosNarration: a take far too short for its words is made again', async () => {
  installZonos();
  const calls = [];
  const run = async (_exe, args) => { calls.push(args); fs.writeFileSync(args[args.indexOf('-o') + 1], wav([[0.2, false], [calls.length === 1 ? 0.1 : 1.5, true], [0.2, false]])); };
  const r = await makeZonosNarration({ units: [{ id: 'u01', sceneId: 's1', text: 'ek do teen chaar', tokens: ['ek', 'do', 'teen', 'chaar'].map((w) => ({ dev: w, rom: w })) }], dir: tmp('retry'), run, toWav: copyWav });
  const seeds = calls.map((c) => c[c.indexOf('-s') + 1]);
  assert.equal(seeds.length, 2);
  assert.notEqual(seeds[0], seeds[1]);
  assert.equal(String(r.report[0].seed), seeds[1]);
});

test('makeZonosNarration: a long pause inside a line is shortened, and the words move with it', async () => {
  installZonos();
  const run = async (_exe, args) => { fs.writeFileSync(args[args.indexOf('-o') + 1], wav([[0.2, false], [0.6, true], [1.5, false], [0.6, true], [0.2, false]])); };
  const r = await makeZonosNarration({ units: [{ id: 'u01', sceneId: 's1', text: 'ek do teen chaar', tokens: ['ek', 'do', 'teen', 'chaar'].map((w) => ({ dev: w, rom: w })) }], dir: tmp('pause'), run, toWav: copyWav });
  const w = r.timeline.words.s1;
  assert.ok(Math.abs(w[2].start - w[1].end - 0.4) < 0.03, JSON.stringify(w));
  const runs = speechRuns(pcmWav(fs.readFileSync(r.voPath)).pcm);
  assert.equal(runs.length, 2);
  assert.ok(Math.abs(runs[1][0] - w[2].start) < 0.03 && Math.abs(runs[1][1] - w[3].end) < 0.03, JSON.stringify([runs, w]));
});

test('makeZonosNarration: a take with no speech is refused', async () => {
  installZonos();
  const silent = async (_e, args) => { fs.writeFileSync(args[args.indexOf('-o') + 1], wav([[2, false]])); return { stdout: '', stderr: '' }; };
  await assert.rejects(makeZonosNarration({ units: [{ id: 'u01', sceneId: 's1', text: 'ek do teen', tokens: [{ dev: 'ek', rom: 'ek' }] }], dir: tmp('silent'), run: silent, toWav: copyWav }), /no speech/i);
});

test('makeZonosNarration: a second take that crashes keeps the first one', async () => {
  installZonos();
  let n = 0;
  const run = async (_exe, args) => { n += 1; if (n === 2) throw new Error('crashed'); fs.writeFileSync(args[args.indexOf('-o') + 1], wav([[0.2, false], [0.1, true], [0.2, false]])); };
  const r = await makeZonosNarration({ units: [{ id: 'u01', sceneId: 's1', text: 'ek do teen chaar', tokens: ['ek', 'do', 'teen', 'chaar'].map((w) => ({ dev: w, rom: w })) }], dir: tmp('second'), run, toWav: copyWav });
  assert.equal(n, 2);
  assert.ok(fs.existsSync(r.voPath));
});

test('makeZonosNarration: a script with nothing to say is refused in plain words', async () => {
  installZonos();
  await assert.rejects(makeZonosNarration({ units: [], dir: tmp('none'), run: speak(), toWav: copyWav }), /nothing to say/i);
  await assert.rejects(makeZonosNarration({ units: [{ id: 'u01', sceneId: 's1', text: '...', tokens: [] }], dir: tmp('none'), run: speak(), toWav: copyWav }), /nothing to say/i);
});

test('a zonos run takes no Kaggle slot', async () => {
  const t = await queued('zonos-slot');
  try { assert.equal(activeVoiceRunCount(t.db), 0); } finally { t.db.close(); }
});

test('a zonos run he stopped stays stopped when the line being made then fails', async () => {
  const t = await queued('zonos-stop-fail');
  const { db } = t;
  try {
    await transliterateVoice({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, call: llm });
    const r = await dispatchVoiceRun({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, local: { run: async () => { cancelVoiceRun(db, t.runId); throw new Error('crashed'); }, toWav: copyWav } });
    assert.ok(r.skipped, JSON.stringify(r));
    assert.equal(getVoiceRun(db, t.runId).status, 'cancelled');
  } finally { db.close(); }
});

test('a zonos run: queued with no Kaggle, made here, stored, and the video carries on', async () => {
  const t = await queued('zonos-run');
  const { db } = t;
  try {
    assert.equal(getVoiceRun(db, t.runId).engine, 'zonos');
    await transliterateVoice({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, call: llm });
    const r = await dispatchVoiceRun({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, local: { run: speak(), toWav: copyWav } });
    assert.equal(r.status, 'done', JSON.stringify(r));
    const run = getVoiceRun(db, t.runId);
    assert.equal(run.status, 'done');
    assert.equal(run.owner, null);
    assert.equal(run.kernel_ref, null);
    const asset = db.get("SELECT * FROM assets WHERE kind = 'voice_narration' AND content_id = ?", t.contentId);
    assert.ok(fs.existsSync(asset.path));
    const meta = JSON.parse(asset.meta_json);
    assert.ok(meta.narrationFingerprint);
    assert.ok(db.get("SELECT id FROM jobs WHERE type = 'fullai.next'"));
    const pkg = { ...t.pkg, voice: { engine: 'zonos' } };
    const out = await synthesiseScenes({ scenes: pkg.scenes, dir: tmp('render'), settings: t.settings, db, secrets: noSecrets, contentId: t.contentId, pkg });
    assert.equal(out.provider, 'zonos');
    assert.match(out.voiceLabel, /ZONOS/);
    assert.equal(out.files.length, pkg.scenes.length);
  } finally { db.close(); }
});

test('a zonos run that fails says why on the video and leaves no Kaggle clean-up', async () => {
  const t = await queued('zonos-fail');
  const { db } = t;
  try {
    await transliterateVoice({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, call: llm });
    const r = await dispatchVoiceRun({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, local: { run: async () => { throw new Error('crashed'); }, toWav: copyWav } });
    assert.equal(r.status, 'failed');
    const run = getVoiceRun(db, t.runId);
    assert.match(run.error, /crashed/);
    assert.equal(run.cleanup.allVerified, true);
    assert.match(db.get('SELECT state_reason FROM content_items WHERE id = ?', t.contentId).state_reason, /crashed/);
  } finally { db.close(); }
});

test('a zonos run cancelled while it is being made stops at the next line and stores nothing', async () => {
  const t = await queued('zonos-cancel');
  const { db } = t;
  try {
    await transliterateVoice({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, call: llm });
    const calls = [];
    const run = async (...a) => { const out = await speak(calls)(...a); if (calls.length === 1) cancelVoiceRun(db, t.runId); return out; };
    const r = await dispatchVoiceRun({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, local: { run, toWav: copyWav } });
    assert.ok(r.skipped, JSON.stringify(r));
    assert.equal(calls.length, 1);
    assert.equal(getVoiceRun(db, t.runId).status, 'cancelled');
    assert.equal(db.get("SELECT count(*) n FROM assets WHERE kind = 'voice_narration'").n, 0);
  } finally { db.close(); }
});

test('a zonos run the app lost (restart) is failed by the next check, not left running', async () => {
  const t = await queued('zonos-lost');
  const { db } = t;
  try {
    await transliterateVoice({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, call: llm });
    let polls = 0;
    await dispatchVoiceRun({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, local: { run: async () => { polls = db.get("SELECT count(*) n FROM jobs WHERE type = 'voice.poll'").n; throw new Error('x'); }, toWav: copyWav } });
    assert.equal(polls, 1, 'a check is booked before the work starts');
    db.run("UPDATE voice_runs SET status = 'uploading', finished_at = NULL, error = NULL WHERE id = ?", t.runId);
    db.run("DELETE FROM jobs WHERE type IN ('voice.dispatch', 'voice.transliterate')");
    await pollVoiceRun({ db, secrets: noSecrets, settings: t.settings, runId: t.runId });
    assert.equal(getVoiceRun(db, t.runId).status, 'failed');
  } finally { db.close(); }
});

test('a zonos check while the start is still to come changes nothing', async () => {
  const t = await queued('zonos-slow');
  const { db } = t;
  try {
    await transliterateVoice({ db, secrets: noSecrets, settings: t.settings, runId: t.runId, call: llm });
    const before = db.get("SELECT count(*) n FROM jobs WHERE type = 'voice.poll'").n;
    await pollVoiceRun({ db, secrets: noSecrets, settings: t.settings, runId: t.runId });
    assert.equal(getVoiceRun(db, t.runId).status, 'uploading');
    assert.equal(db.get("SELECT count(*) n FROM jobs WHERE type = 'voice.poll'").n, before);
  } finally { db.close(); }
});

test('queueVoiceRun: zonos is refused in plain words when it is not set up', () => {
  uninstall();
  const db = freshDb('zonos-off');
  try {
    const settings = settingsFor(db, {});
    const v = video(db, settings);
    assert.throws(() => queueVoiceRun(db, settings, noSecrets, { contentId: v.contentId, versionId: v.versionId, engine: 'zonos' }), /ZONOS/);
  } finally { db.close(); }
});

test.after(uninstall);
