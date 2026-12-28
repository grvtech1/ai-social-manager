// A made-up recording for the tests of the one clock (what Edit shows and plays is what the video will be): sentences with a
// long pause inside them, sounds nobody transcribed ("aaa"), and the sound levels that go with the words. Made-up words only.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { currentVersion } from '../src/content/store.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { takesOf } from '../src/content/takes-job.js';
import { planStoryJoin } from '../src/content/story-plan.js';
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
export function recordedVideo(takes, { settings: patch = {}, files = [] } = {}) {
  const db = freshDb('real-clock');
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
