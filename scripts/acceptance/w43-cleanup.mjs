// ASM_DATA_DIR=<scratch parent> node scripts/acceptance/w43-cleanup.mjs <snapshot.db> [--render <source take id>]
// All mutations go to a new private child directory. Only the optional full preview survives.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { APP_DATA, MAIN_DATA, isInside, scratchProblem } from './safe-scratch.mjs';
import { cleanupReport } from '../../src/content/cleanup-results.js';

export function checkedSnapshot(file, scratch = process.env.ASM_DATA_DIR, live = MAIN_DATA) {
  if (!file || !live || !MAIN_DATA || scratchProblem({ scratch, live })) throw Error('Unsafe scratch folder');
  const real = fs.realpathSync.native(file);
  for (const p of [path.resolve(file), real]) {
    if (path.basename(p).toLowerCase() === 'app.db' || [live, MAIN_DATA, APP_DATA].some(root => isInside(root, p))
      || fs.existsSync(path.join(path.dirname(p), 'LIVE'))) throw Error('Refused live database');
  }
  const stat = fs.statSync(real);
  if (!stat.isFile() || stat.nlink !== 1 || fs.existsSync(real + '-wal')) throw Error('Use an independent, closed snapshot');
  return real;
}

async function scenarios(db, settings, source) {
  const { isRecordingItem, createRecording, startRecordingEdit } = await import('../../src/content/recording-start.js');
  const { savedTranscript } = await import('../../src/media/transcript.js');
  const candidates = db.all("SELECT * FROM assets WHERE kind='take_video' AND content_id IS NOT NULL ORDER BY created_at DESC");
  if (source) {
    const match = candidates.find(t => t.id === source);
    if (!match) throw Error('Unknown take');
    candidates.unshift(match);
  }
  const seen = new Set();
  const rows = [];
  for (const take of candidates) {
    if (seen.has(take.content_id) || !savedTranscript(take) || !path.isAbsolute(take.path)
      || /^[\\/]{2}/.test(take.path) || !fs.statSync(take.path, { throwIfNoEntry: false })?.isFile()) continue;
    const existing = isRecordingItem(db, take.content_id);
    let id = take.content_id;
    if (!existing) {
      // Older libraries may only have script-first videos. Reuse a real take and its exact
      // stored transcript on the copy. Never rewrite the original item's origin or uploaded media.
      id = createRecording(db, settings).contentId;
      db.run("UPDATE assets SET content_id=? WHERE id=? AND kind='take_video'", id, take.id);
      startRecordingEdit(db, id);
    }
    rows.push({ id, source: take.id, existing });
    seen.add(take.content_id);
    if (rows.length === 3) break;
  }
  assert.equal(rows.length, 3);
  return rows;
}

async function verify(db, settings, { id, source, existing }) {
  const { getEditorDraft, commandEditorDraft } = await import('../../src/content/edit-drafts.js');
  const { runCleanup, undoCleanup } = await import('../../src/content/editor-cleanup.js');
  const cursor = () => db.get('SELECT cursor FROM edit_drafts WHERE content_id=?', id).cursor;
  const activity = () => ['jobs', 'renders', 'assets', 'content_versions', 'posts'].map(t =>
    db.get('SELECT count(*) AS n FROM ' + t).n);
  const before = activity();
  const original = getEditorDraft(db, id);
  const result = runCleanup(db, settings, id, original.rev);
  let probe = settings;
  if (result.unchanged) {
    assert.deepEqual(result.draft, original);
    assert.deepEqual(getEditorDraft(db, id), original);
    assert.ok(!Object.values(result.summary).some(Boolean));
    // Exercise actual undo on this same take, with voice cleanup off only in the test input.
    probe = { ...settings, production: { ...settings.production, cleanup: { enabled: false } } };
  } else {
    assert.deepEqual(undoCleanup(db, id, result.draft.rev).draft.project, original.project);
  }
  const check = draft => {
    const n = cursor();
    const result = runCleanup(db, probe, id, draft.rev);
    assert.equal(cursor(), n + 1);
    const restored = undoCleanup(db, id, result.draft.rev).draft;
    assert.deepEqual(restored.project, draft.project);
    assert.equal(cursor(), n);
    return { restored, summary: result.summary };
  };
  const { restored } = check(getEditorDraft(db, id));
  const prior = commandEditorDraft(db, id, restored.rev, { type: 'mix.set', voiceDb: restored.project.package.editSettings?.mix?.voiceDb === 2 ? 3 : 2 });
  const again = check(prior);
  const cleaned = runCleanup(db, probe, id, again.restored.rev);
  const later = commandEditorDraft(db, id, cleaned.draft.rev, { type: 'mix.set', voiceDb: prior.project.package.editSettings.mix.voiceDb === 3 ? 2 : 3 });
  assert.throws(() => undoCleanup(db, id, later.rev), { status: 409 });
  assert.deepEqual(getEditorDraft(db, id), later);
  assert.deepEqual(activity(), before);
  console.log(JSON.stringify({ source, existing, ...result.summary, undoProbe: result.unchanged ? 'voice off' : 'current settings', exactUndo: true, priorEdits: true, laterRefused: true, draftOnly: true }));
}

async function render(db, settings, id) {
  const { getEditorDraft, applyEditorDraft } = await import('../../src/content/edit-drafts.js');
  const { runCleanup } = await import('../../src/content/editor-cleanup.js');
  const { joinPlannedTakes } = await import('../../src/content/takes-job.js');
  const { renderContent } = await import('../../src/media/render.js');
  const { ffmpeg } = await import('../../src/media/ffmpeg.js');
  const { draft, unchanged } = runCleanup(db, settings, id, getEditorDraft(db, id).rev);
  if (unchanged) throw Error('Choose a recording with an effective cleanup for the preview');
  const { version, rejoining } = applyEditorDraft(db, settings, id, draft.rev);
  assert.ok(rejoining);
  console.log('Draft applied in scratch. Joining the recording.');
  const joined = await joinPlannedTakes({ db, settings, contentId: id, editorVersionId: version.id });
  console.log('Joined parts', joined.segments);
  const secrets = { has: () => false, get: async () => null };
  const result = await renderContent({ db, settings, contentId: id, preview: true, force: true, secrets });
  const row = db.get('SELECT video_path,dir,timings_json FROM renders WHERE id=?', result.renderId);
  assert.ok(isInside(process.env.ASM_DATA_DIR, row.video_path));
  const { stderr } = await ffmpeg(['-v','info','-i',row.video_path,'-vn','-af','ebur128=framelog=quiet','-f','null','-']);
  const lufs = Number(stderr.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop()?.match(/-?[\d.]+/)?.[0]);
  const cues = fs.readFileSync(path.join(row.dir, 'captions.ass'), 'utf8').match(/^Dialogue:/gm)?.length ?? 0;
  const timing = JSON.parse(row.timings_json);
  const voiceCleaned = Boolean(timing.cleanup);
  const pass = Number.isFinite(lufs) && Math.abs(lufs + 14) <= 0.5;
  console.log(JSON.stringify({ lufs, pass, cues, voiceCleaned, heard: timing.sentenceTiming === 'heard' }));
  assert.ok(pass && cues > 0 && voiceCleaned && timing.sentenceTiming === 'heard');
  fs.renameSync(row.video_path, path.join(process.env.ASM_DATA_DIR, 'review.mp4'));
}

async function main() {
  const [, , input, flag, source] = process.argv;
  const copy = checkedSnapshot(input);
  if (flag && (flag !== '--render' || !/^ast_[a-z0-9]+$/i.test(source))) throw Error('Invalid render request');
  const root = fs.realpathSync.native(process.env.ASM_DATA_DIR);
  if (flag && process.platform === 'win32' && path.parse(root).root[0].toUpperCase() !== 'D') throw Error('Use the scratch drive');
  const dir = fs.mkdtempSync(path.join(root, 'w43-'));
  process.env.ASM_DATA_DIR = dir;
  process.env.ASM_MODELS_DIR = path.join(dir, 'models');
  for (const key of ['ASM_NO_WORKER','ASM_OFFLINE','ASM_NO_MODEL_DOWNLOADS','ASM_DISABLE_WHISPER']) process.env[key] = '1';
  delete globalThis.fetch;
  const { paths, ensureDataDirs } = await import('../../src/config.js');
  assert.equal(paths.data, dir);
  ensureDataDirs();
  const { openDatabase } = await import('../../src/db/database.js');
  const { getSettings } = await import('../../src/core/settings.js');
  const file = path.join(dir, 'test.db');
  fs.copyFileSync(copy, file, fs.constants.COPYFILE_EXCL);
  const db = openDatabase(file);
  try {
    const report = cleanupReport(db);
    console.log('Kept as is', report.kept, 'of', report.total, report.keptPct === null ? 'no decisions yet' : report.keptPct.toFixed(1) + '%');
    const settings = getSettings(db);
    const rows = await scenarios(db, settings, source);
    if (flag) {
      const selected = rows.find(r => r.source === source);
      assert.ok(selected);
      await render(db, settings, selected.id);
    } else for (const row of rows) await verify(db, settings, row);
  } finally {
    db.close();
    fs.unlinkSync(file);
    if (!flag) fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) main().catch(error => {
  const at = error.stack?.split('\n').find(s => s.includes('/w43-cleanup.mjs:'))?.match(/mjs:(\d+)/)?.[1];
  console.error('Check failed', error.code ?? error.name, 'at step', at ?? 'setup');
  process.exitCode = 1;
});
