// A made-up recording for the tests of the one clock (what Edit shows and plays is what the video will be): sentences with a
// long pause inside them, sounds nobody transcribed ("aaa"), and the sound levels that go with the words. Made-up words only.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { currentVersion } from '../src/content/store.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { takesOf } from '../src/content/takes-job.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { savedTranscript } from '../src/media/transcript.js';
import { newId, nowIso } from '../src/core/util.js';

const WORD = 0.3; // s a word takes
const STEP = 0.4; // s from one word to the next
const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * What he says, from second `from`: a word, a number (so many seconds of quiet more), or 'aaa' (0.45 s of sound that no
 * transcript holds). A gap of 0.7 s between two words ends a sentence (transcript-sentences.js). Returns { words, sounds: [[from, to]], end }.
 */
export function saidAs(parts, from = 0.5) {
  return parts.reduce(({ words, sounds, end }, part) => {
    if (typeof part === 'number') return { words, sounds, end: r3(end + part) };
    if (part === 'aaa') return { words, sounds: [...sounds, [end, r3(end + 0.45)]], end: r3(end + 0.55) };
    return { words: [...words, { text: part, start: end, end: r3(end + WORD) }], sounds: [...sounds, [end, r3(end + WORD)]], end: r3(end + STEP) };
  }, { words: [], sounds: [], end: from });
}

/** 10 ms sound levels: -20 dB where he makes a sound, the room's quiet (-70 dB) otherwise. */
export function levelsOf({ sounds, end }) {
  const levels = new Float32Array(Math.ceil((end + 1) * 100)).fill(-70);
  for (const [from, to] of sounds) levels.fill(-20, Math.round(from * 100), Math.round(to * 100));
  return levels;
}

/** Sentences written out as the parts of saidAs: a number in one is a pause ('aaj 0.5 dukaan'), and `pause` more seconds are quiet between two. */
export const sentences = (list, pause) => list.flatMap((s, i) => {
  const parts = s.split(' ').map((p) => (Number(p) ? Number(p) : p));
  return [...(i ? [pause] : []), ...parts.slice(0, -1), `${parts.at(-1)}.`];
});

/** Three small takes: long pauses and "aaa" inside sentences. editShop() makes the edit of them that the tests of the join and of Play share. */
export const SHOP = [
  ['aaj dukaan 0.5 ke ek aaa kaam ki baat', 'roz subah printer 0.55 saaf karna zaroori'],
  ['grahak ko paisa 0.3 wapas turant milta', 'invoice yahan aaa se seedha nikalta'],
  ['naya board kal 0.55 yahan laga diya', 'chai garam rakhna 0.5 mat bhoolo', 'agle hafte phir 0.4 milenge dosto'],
].map((s) => saidAs(sentences(s, 1.2)));

/** Cuts inside a sentence and over the border of two, a faster part, a sentence that is out and a point that he moved to the front. */
export function editShop(db, contentId, [first, second]) {
  const run = (command) => commandEditorDraft(db, contentId, getEditorDraft(db, contentId).rev, command);
  run({ type: 'words.cut', takeId: first, ranges: [{ firstWord: 2, lastWord: 3 }], cut: true });
  run({ type: 'words.cut', takeId: first, ranges: [{ firstWord: 6, lastWord: 7 }], cut: true });
  run({ type: 'speed.range', takeId: second, firstWord: 0, lastWord: 5, speed: 1.25 });
  const { takePlan, scenes } = getEditorDraft(db, contentId).project.package;
  run({ type: 'line.decision', lineId: takePlan.lines.find((l) => l.text.startsWith('chai')).id, decision: 'drop' });
  run({ type: 'point.move', sceneId: scenes[2].id, toIndex: 1 });
}

/** The file of a take: a made picture, and a tone exactly where he makes a sound. */
export async function takeFile({ sounds, end }, { picture = 'testsrc2=size=180x320:rate=30' } = {}) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('take')}.mp4`);
  const on = sounds.map(([from, to]) => `between(t,${from},${to})`).join('+');
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', picture, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*330*t)*(${on})':s=48000`, '-t', String(end + 1), '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-threads', '2', file]);
  return file;
}

let order = 0;
/** One heard take of the video. `file`: its real file; else a stand-in on the disk. */
export function addSpoken(db, contentId, said, { file = null } = {}) {
  const id = newId('ast');
  const where = file ?? path.join(paths.uploads, `${id}.mp4`);
  if (!file) { fs.mkdirSync(paths.uploads, { recursive: true }); fs.writeFileSync(where, 'take'); }
  const meta = { takeLook: { seconds: said.end + 1 }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: said.words } };
  const at = new Date(Date.parse(nowIso()) + (order += 1) * 1000).toISOString();
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', ?, 'own_recording', 'owned', '[]', 1, ?, ?, ?)",
    id, where, id, contentId, at, JSON.stringify(meta));
  return id;
}

/** A video made from these recordings (saidAs each): { db, settings, id, said: { takeId: said }, version() }. */
export function recordedVideo(takes, { settings: patch = {}, files = [], db = freshDb('real-clock') } = {}) {
  const settings = settingsFor(db, { presenter: { cameraLayout: 'face' }, aiEdit: { firstEdit: 'all' }, ...patch });
  const { contentId: id } = createRecording(db, settings, { title: 'My shop in one minute', language: 'hinglish' });
  const said = Object.fromEntries(takes.map((t, i) => [addSpoken(db, id, t, { file: files[i] ?? null }), t]));
  startRecordingEdit(db, id);
  return { db, settings, id, said, version: () => currentVersion(db, id) };
}

/** The join's own plan of a package of this video, on the made-up sound. */
export function planned(video, pkg = video.version().package) {
  const { db, settings, id, said } = video;
  const takeRows = Object.fromEntries(takesOf(db, id).map((t) => [t.id, t]));
  const byPath = Object.fromEntries(Object.values(takeRows).map((t) => [t.path, levelsOf(said[t.id])]));
  return planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: savedTranscript, levelsOf: async (file) => byPath[file] });
}

/** What was said in the takes of a video, from their transcripts: { [takeId]: { sounds, end } }, for levelsOf(). */
export const saidOf = (db, contentId) => Object.fromEntries(takesOf(db, contentId).map((t) => {
  const { words } = t.meta.transcript;
  return [t.id, { sounds: words.map((w) => [w.start, w.end]), end: words.at(-1).end + 0.5 }];
}));

/** Every sound of the takes (`said`: { takeId: saidAs }) that the parts of a plan (planTold) play: [{ from, to }] in seconds of the video. */
export function soundsIn(pieces, said) {
  const heard = pieces.flatMap((p) => said[p.takeId].sounds
    .map(([from, to]) => [Math.max(from, p.in), Math.min(to, p.out)])
    .filter(([from, to]) => to - from > 0.001)
    .map(([from, to]) => ({ from: p.at + (from - p.in) / p.rate, to: p.at + (to - p.in) / p.rate })));
  return heard.reduce((all, x) => (all.length && x.from - all.at(-1).to < 0.02 ? [...all.slice(0, -1), { from: all.at(-1).from, to: x.to }] : [...all, x]), []);
}

/** The clip a finished join leaves for a version: a row with a file, as takes-job.js saves it. */
export function joinedClip(video, version, joinedFrom = {}) {
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'clip');
  const at = new Date(Date.parse(nowIso()) + (order += 1) * 1000).toISOString();
  video.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'presenter_video', ?, 'takes joined.mp4', ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    id, file, id, video.id, at, JSON.stringify({ editorVersionId: version.id, joinedFrom: { engine: 'lines', tight: true, ...joinedFrom } }));
  return id;
}
