// What the tests of "heard on the laptop" share: an offline model that is only made-up files, files he added (rows, no real video),
// and a stand-in for the hearing. No model, no Python and no Kaggle is ever started.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createRecording } from '../src/content/recording-start.js';
import { transcribeTakes } from '../src/content/takes-job.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { getItem } from '../src/content/store.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

export const NO_KEYS = { has: () => false, get: async () => null };
export const HERE = { production: { timing: { method: 'faster-whisper' } } };
export const QUIET = async () => ({ seconds: 0, stretches: [] });

/** The app finds an offline model on this laptop: local-tools.json and its files, all made up. Returns the way back. */
export function offlineModel() {
  const dir = fs.mkdtempSync(path.join(paths.data, 'offline-asr-'));
  for (const name of ['python.exe', 'model.bin', 'config.json', 'tokenizer.json', 'vocabulary.json']) fs.writeFileSync(path.join(dir, name), 'made up');
  const config = path.join(paths.data, 'local-tools.json');
  fs.writeFileSync(config, JSON.stringify({ fasterWhisperPython: path.join(dir, 'python.exe'), fasterWhisperModelDir: dir }));
  return () => {
    fs.rmSync(config, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  };
}

/** A new video from files he filmed: { db, settings, contentId }. */
export function filmed(settings = HERE, firstEdit = 'all') {
  const db = freshDb();
  const all = settingsFor(db, settings);
  const { contentId } = createRecording(db, all, { title: 'Dukaan in one minute', language: 'hinglish', firstEdit });
  return { db, settings: all, contentId };
}

let order = 0;
/** A file he added: a row with its length, not heard yet (`meta` adds to it). Each one is newer than the one before. */
export function addFile(v, name, meta = {}) {
  const id = newId('ast');
  const at = new Date(Date.parse(nowIso()) + (order += 1) * 1000).toISOString();
  v.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    id, path.join(paths.uploads, `${id}.mp4`), name, id, v.contentId, at, JSON.stringify({ takeLook: { seconds: 65 }, ...meta }));
  return id;
}

export const metaOf = (v, id) => parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json, {});
export const reasonOf = (v) => getItem(v.db, v.contentId).state_reason;

/** Stands in for the hearing: what each file says by its name; an Error is how it fails; nothing at all is "no words". */
export const hearing = (said, seen = []) => async ({ take, settings }) => {
  seen.push({ name: take.original_name, method: settings.production.timing.method });
  const words = said[take.original_name];
  if (words instanceof Error) throw words;
  const engine = settings.production.timing.method === 'faster-whisper' ? 'faster-whisper-cpu-int8' : 'this PC (Whisper)';
  return words ? { words, engine, clock: 'file' } : null;
};

/** The takes a hearing queued now would name: all of them. */
export const allTakes = (v) => v.db.all("SELECT id FROM assets WHERE kind = 'take_video' AND content_id = ? ORDER BY rowid", v.contentId).map((row) => row.id);

/** The job "takes.transcribe" with a stand-in for the hearing. `with_` goes to transcribeTakes (localReady, kaggleClient, asr ...). */
export function hearJob(v, said, { payload = { chain: true }, secrets = NO_KEYS, seen = [], logged = [], steps = [], ...with_ } = {}) {
  const handlers = createHandlers({ db: v.db, secrets, getSettings: () => v.settings, _transcribe: (args) => transcribeTakes({ ...args, hear: hearing(said, seen), measure: QUIET, ...with_ }) });
  return handlers['takes.transcribe']({ contentId: v.contentId, only: allTakes(v), ...payload }, { log: (m, data) => { logged.push(m); if (data?.progress) steps.push(data.progress); }, job: { id: 'job_t' }, heartbeat: () => {} });
}
