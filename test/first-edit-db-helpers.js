// A heard take of a video in a test database, and made-up sentences that share no word beginnings.
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { take } from './first-edit-helpers.js';

let order = 0;
/** A heard take of the video: a row only (no file is read), newer than the one before it. */
export function addTake(db, contentId, sentences) {
  const id = newId('ast');
  const meta = { takeLook: { seconds: 65 }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: take(id, sentences).words } };
  const at = new Date(Date.parse(nowIso()) + (order += 1) * 1000).toISOString();
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', ?, 'own_recording', 'own', '[]', 1, ?, ?, ?)",
    id, path.join(paths.uploads, `${id}.mp4`), id, contentId, at, JSON.stringify(meta));
  return id;
}

/** `count` sentences of `length` made-up words, the same for the same seed, no two alike. */
export function madeSentences(count, seed, length = 3) {
  let state = seed;
  const next = (n) => (state = (state * 48271) % 2147483647) % n;
  const word = () => Array.from({ length: 5 + next(4) }, () => String.fromCharCode(97 + next(26))).join('');
  return Array.from({ length: count }, () => Array.from({ length }, word).join(' '));
}
