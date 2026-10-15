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
import { getIdea } from '../src/research/ideas.js';
import { joinPlannedTakes, planJoins, takesOf, transcribeTakes } from '../src/content/takes-job.js';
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
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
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

test('planJoins and joinPlannedTakes: the AI review is checked, the plan saved; the parts joined into the camera clip with its words', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item, takes } = await setup();
  await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: item.id, kaggleClient: {}, asr: async () => ({ results: KAGGLE_RESULTS(takes), cleanup: null }) });
  // The AI keeps the machine's pick on two points and points out of range on the third (ignored).
  const call = async ({ schema }) => ({ provider: 'gemini', model: 'gemini-3.8-flash', usd: 0, data: schema.parse({ points: [{ sceneId: 'hook', pick: 0, why: 'Clean.' }, { sceneId: 'ctx', pick: 2, why: 'x' }, { sceneId: 'cta', pick: 0 }] }) });
  // A free Gemini key is in Secrets, so the (fake) AI reviews the takes.
  const planned = await planJoins({ db, secrets: { has: (n) => n === 'gemini_api_key', get: async () => 'k' }, settings, contentId: item.id, call, listModels: async () => ({ source: 'built-in', models: [] }) });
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
