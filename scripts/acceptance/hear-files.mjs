// Real recordings through the app's own way from "Start my edit" to the first edit, heard on this laptop: no server, no key, no AI, no
// cloud, and the files are only read. It prints each step, then what was heard in each file, with a mark where nobody understood him, and
// the lines of the edit; every word with its times is in heard.json in the scratch folder. About 2 minutes for a minute of sound, up to
// 6 GB of memory (a fifth of it when little is free). The offline model is the one named in the local-tools.json that is given.
//   ASM_DATA_DIR=<a new scratch folder> node scripts/acceptance/hear-files.mjs <local-tools.json> <a.mp4> [b.mp4 ...]
import fs from 'node:fs';
import path from 'node:path';
import { MAIN_DATA, scratchProblem } from './safe-scratch.mjs';
import { ensureDataDirs, paths } from '../../src/config.js';
import { newId, parseJson } from '../../src/core/util.js';
import { getSettings, updateSettings } from '../../src/core/settings.js';
import { openDatabase } from '../../src/db/database.js';
import { createRecording } from '../../src/content/recording-start.js';
import { currentVersion, getItem } from '../../src/content/store.js';
import { scriptLines } from '../../src/edit/lines.js';
import { createHandlers } from '../../src/jobs/handlers.js';

const NO_KEYS = { has: () => false, get: async () => null };
const said = (w) => (w.unheard ? `[not understood, ${w.start.toFixed(1)} to ${w.end.toFixed(1)} s]` : w.text);

/** A file he filmed, as a row that points at the file itself: nothing is copied. `at`: its place, a moment after the one before it, as uploads come. */
function addFile(db, contentId, file, at) {
  const id = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, ?, 'user_upload', 'owned', '[]', 1, ?, ?, '{}')",
    id, path.resolve(file), path.basename(file), id, contentId, new Date(Date.now() + at).toISOString());
  return id;
}

/** What each file says, and the lines of the edit. `over`: what a test puts in place of the hearing (createHandlers). */
export async function hearFiles(files, { say = console.log, ...over } = {}) {
  const db = openDatabase(paths.db);
  try {
    updateSettings(db, { production: { timing: { method: 'faster-whisper' } } }, 'owner');
    const { contentId } = createRecording(db, getSettings(db), { title: 'Real recordings', language: 'hinglish', firstEdit: 'all' });
    const ids = files.map((file, i) => addFile(db, contentId, file, i));
    const from = Date.now();
    const log = (message) => say(`${Math.round((Date.now() - from) / 1000)} s: ${message}`);
    const handlers = createHandlers({ db, secrets: NO_KEYS, getSettings: () => getSettings(db), ...over });
    await handlers['takes.transcribe']({ contentId, chain: true, only: ids }, { log, heartbeat: () => {}, job: { id: 'job_real' } });
    const heard = ids.map((id) => {
      const row = db.get('SELECT original_name, meta_json FROM assets WHERE id = ?', id);
      const meta = parseJson(row.meta_json, {});
      return { file: row.original_name, seconds: meta.takeLook?.seconds ?? null, notHeard: meta.notHeard?.why ?? null, words: meta.transcript?.words ?? [] };
    });
    const pkg = currentVersion(db, contentId).package;
    const lines = pkg.takePlan ? scriptLines(pkg).map((l, i) => ({ text: l.text, status: pkg.takePlan.lines[i].status })) : [];
    return { took: Math.round((Date.now() - from) / 1000), reason: getItem(db, contentId).state_reason, heard, lines };
  } finally {
    db.close();
  }
}

async function main([tools, ...files]) {
  const wrong = scratchProblem({ scratch: process.env.ASM_DATA_DIR, live: MAIN_DATA })
    ?? [tools, ...files].filter((f) => !f || !fs.existsSync(f)).map((f) => `there is no file ${f ?? '(name local-tools.json first)'}`)[0]
    ?? (files.length ? null : 'name at least one recording');
  if (wrong) {
    console.error(`Nothing was started: ${wrong}.`);
    process.exitCode = 2;
    return;
  }
  ensureDataDirs();
  fs.copyFileSync(tools, path.join(paths.data, 'local-tools.json'));
  const out = await hearFiles(files);
  fs.writeFileSync(path.join(paths.data, 'heard.json'), JSON.stringify(out, null, 1));
  for (const h of out.heard) console.log(`\n${h.file}, ${h.words.filter((w) => !w.unheard).length} words in ${h.seconds} s${h.notHeard ? `, not heard: ${h.notHeard}` : ''}\n${h.words.map(said).join(' ')}`);
  console.log(`\nThe edit (${out.took} s, "${out.reason}")\n${out.lines.map((l) => `${l.status === 'kept' ? '+' : '-'} ${l.text}`).join('\n')}\n\nEvery word with its times: ${path.join(paths.data, 'heard.json')}`);
}

if (import.meta.main) await main(process.argv.slice(2));
