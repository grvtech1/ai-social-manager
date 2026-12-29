/**
 * Acceptance test: run risoFileJob on Ep.12 through the new job, compare with the live draft.
 * Run:
 *   ACCEPT_DB_PATH=<copy.db> ACCEPT_VIDEO=<ep12.mp4> LIVE_ITEM_ID=<cnt_...>
 *   node --disable-warning=ExperimentalWarning --import ./test/env.mjs test/acceptance-ep12-job.mjs
 *
 * Env:
 *   ACCEPT_DB_PATH  — path to a VACUUM INTO copy of the live DB (required)
 *   ACCEPT_VIDEO    — path to the Ep.12 MP4 (required)
 *   LIVE_ITEM_ID    — live draft content item id for comparison (optional)
 */
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { paths, ensureDataDirs } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { getSettings } from '../src/core/settings.js';
import { updateSettings } from '../src/core/settings.js';
import { createContentItem, addVersion, getItem } from '../src/content/store.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { transition } from '../src/content/states.js';
import { probe } from '../src/media/ffmpeg.js';
import { toSrt, toVtt } from '../src/media/captions.js';
import { canonicalJson, newId, nowIso, sha256, sha256File } from '../src/core/util.js';
import { addEvidenceFromUrl } from '../src/research/evidence.js';
import { createBackup } from '../src/ops/backup.js';
import { afterRenderFiledSafe } from '../src/content/after-render.js';
import { runQc } from '../src/qc/run.js';
import { insertEpisode, listStepsForEpisode } from '../src/riso/steps-store.js';
import { risoFileJob } from '../src/riso/file/riso-file-job.js';
import { WORK_DIR } from '../scripts/owner-paths.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DB_COPY = process.env.ACCEPT_DB_PATH;
const VIDEO = process.env.ACCEPT_VIDEO;
const LIVE_ID = process.env.LIVE_ITEM_ID ?? 'cnt_0mx7btd6d387f7f51f0';

if (!DB_COPY || !VIDEO) {
  console.error('Usage: ACCEPT_DB_PATH=... ACCEPT_VIDEO=... node --import ./test/env.mjs test/acceptance-ep12-job.mjs');
  process.exit(1);
}

if (!fs.existsSync(VIDEO)) {
  console.error(`Video not found: ${VIDEO}`);
  process.exit(1);
}

// --- Set up a temporary reels root with the ep12 reel folder ---
const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'accept-ep12-job-'));
const reelsRoot = path.join(tmpBase, 'reels');
const reelRel = 'ai-thinking-ep12';
const reelDir = path.join(reelsRoot, reelRel);
const appDir = path.join(reelDir, 'app');

// Copy the reel folder structure from the real reel dir (read-only)
const realReelDir = `${WORK_DIR}/reels/ai-thinking-ep12`;

function copyDir(src, dst, skip = new Set()) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d, skip);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

console.log('Setting up temp reel folder...');
copyDir(realReelDir, reelDir, new Set(['app']));

// Place the video at app/final.mp4
fs.mkdirSync(appDir, { recursive: true });
const videoLink = path.join(appDir, 'final.mp4');
// Copy (not symlink) to ensure realpath check passes
fs.copyFileSync(VIDEO, videoLink);
console.log(`Video placed at: ${videoLink}`);

// --- Open the DB copy ---
ensureDataDirs();
const db = openDatabase(DB_COPY);
updateSettings(db, { risoReels: { enabled: true } }, 'acceptance');

// --- Register ep12 as an episode in the copy DB ---
const episode = insertEpisode(db, {
  reelRel,
  series: 'AI andar se',
  number: 12,
  title: 'Thinking mode mein AI kya karta hai?',
  manifestSha: 'ep12-accept',
});
console.log(`\nEpisode registered: ${episode.id}`);

// --- Build appMods ---
const validateImportTimeline = (tl) => {
  if (!tl) return null;
  return { ...tl, captions: (tl.captions ?? []).map((c) => ({ start: c.start, end: c.end, words: c.words })) };
};

const appMods = {
  getSettings,
  createContentItem,
  addVersion,
  getItem: (db2, id) => db2.get('SELECT * FROM content_items WHERE id = ?', id),
  validatePackage,
  withDelivery,
  transition,
  probe,
  toSrt,
  toVtt,
  canonicalJson: (obj) => JSON.stringify(obj, Object.keys(obj).sort()),
  newId,
  nowIso,
  sha256,
  sha256File,
  runQc: async (opts) => ({ result: 'skip', counts: {} }),
  afterRenderFiledSafe: null,
  createBackup: async () => {},
  validateImportTimeline,
  ensureDataDirs,
  addEvidenceFromUrl,
};

// --- DRY RUN ---
console.log('\n--- DRY RUN ---');
let dryResult;
try {
  dryResult = await risoFileJob(
    { episodeId: episode.id, mode: 'dry' },
    { db, paths, getSettings: () => getSettings(db), appMods, log: (m) => console.log(`  [log] ${m}`) },
    { _reelsRoot: reelsRoot },
  );
  console.log('dry run ok:', JSON.stringify(dryResult, null, 2).slice(0, 500));
} catch (err) {
  console.error('DRY RUN FAILED:', err.message);
  db.close();
  fs.rmSync(tmpBase, { recursive: true, force: true });
  process.exit(1);
}

// --- SAVE RUN ---
console.log('\n--- SAVE RUN ---');
let saveResult;
try {
  saveResult = await risoFileJob(
    { episodeId: episode.id, mode: 'save' },
    { db, paths, getSettings: () => getSettings(db), appMods, log: (m) => console.log(`  [log] ${m}`) },
    { _reelsRoot: reelsRoot },
  );
  console.log('\nSave result:', JSON.stringify(saveResult, null, 2));
} catch (err) {
  console.error('SAVE FAILED:', err.message);
  db.close();
  fs.rmSync(tmpBase, { recursive: true, force: true });
  process.exit(1);
}

// --- COMPARE with live item (same 13 fields as Phase 2A acceptance) ---
console.log(`\n--- COMPARING with live item ${LIVE_ID} (13 fields) ---`);
const filed = db.get('SELECT * FROM content_items WHERE id = ?', saveResult.contentId);
const filedVersion = db.get(
  'SELECT cv.* FROM content_versions cv JOIN content_items ci ON cv.id = ci.current_version_id WHERE ci.id = ?',
  saveResult.contentId,
);
const filedPkg = filedVersion?.package_json ? JSON.parse(filedVersion.package_json) : null;

const live = db.get('SELECT * FROM content_items WHERE id = ?', LIVE_ID);
const liveVersion = db.get(
  'SELECT cv.* FROM content_versions cv JOIN content_items ci ON cv.id = ci.current_version_id WHERE ci.id = ?',
  LIVE_ID,
);
const livePkg = liveVersion?.package_json ? JSON.parse(liveVersion.package_json) : null;

if (!live) {
  console.log('(live item not found in copy DB — skipping field comparison)');
} else {
  const fields = [
    ['language',          filed?.language,                                liveVersion ? live?.language : null],
    ['pillar',            filed?.pillar,                                  liveVersion ? live?.pillar : null],
    ['title (pkg)',       filedPkg?.topic?.title,                         livePkg?.topic?.title],
    ['yt_title',          filedPkg?.platforms?.youtube?.title,            livePkg?.platforms?.youtube?.title],
    ['ig_hashtags count', filedPkg?.platforms?.instagram?.hashtags?.length, livePkg?.platforms?.instagram?.hashtags?.length],
    ['scenes count',      filedPkg?.scenes?.length,                       livePkg?.scenes?.length],
    ['claims count',      filedPkg?.claims?.length,                       livePkg?.claims?.length],
    ['sources count',     filedPkg?.sources?.length,                      livePkg?.sources?.length],
    ['hooks count',       filedPkg?.hooks?.length,                        livePkg?.hooks?.length],
    ['scene ids',         JSON.stringify(filedPkg?.scenes?.map(s => s.id)), JSON.stringify(livePkg?.scenes?.map(s => s.id))],
    ['hook angles',       JSON.stringify(filedPkg?.hooks?.map(h => h.angle)), JSON.stringify(livePkg?.hooks?.map(h => h.angle))],
    ['disclosures.syntheticVoice', filedPkg?.disclosures?.syntheticVoice, livePkg?.disclosures?.syntheticVoice],
    ['presenter.mode',    filedPkg?.presenter?.mode,                      livePkg?.presenter?.mode],
  ];
  let allMatch = true;
  for (const [name, got, want] of fields) {
    const match = JSON.stringify(got) === JSON.stringify(want);
    if (!match) allMatch = false;
    console.log(`  ${match ? 'MATCH' : 'DIFF '} ${name}: got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
  }
  console.log(`\n  Overall: ${allMatch ? 'ALL 13 FIELDS MATCH' : 'SOME FIELDS DIFFER (see above)'}`);
}

// Steps recorded
const steps = listStepsForEpisode(db, episode.id);
console.log(`\nSteps recorded: ${steps.length}`);
for (const s of steps) {
  console.log(`  ${s.id}: kind=${s.kind} status=${s.status}`);
}

db.close();
fs.rmSync(tmpBase, { recursive: true, force: true });
console.log('\nAcceptance complete. Temp files cleaned up.');
