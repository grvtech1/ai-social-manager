/**
 * Acceptance test: dry run + save of Ep.12 on a COPY of the live DB.
 * Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs test/acceptance-ep12.mjs
 *
 * Env vars:
 *   ACCEPT_DB_PATH  — path to the DB copy (required)
 *   ACCEPT_VIDEO    — path to the Ep.12 MP4 (required)
 *   LIVE_ITEM_ID    — live draft content item id for comparison (optional)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { paths, ensureDataDirs } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { getSettings } from '../src/core/settings.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { transition } from '../src/content/states.js';
import { probe } from '../src/media/ffmpeg.js';
import { toSrt, toVtt } from '../src/media/captions.js';
import { canonicalJson, newId, nowIso, sha256, sha256File } from '../src/core/util.js';
import { runImport } from '../src/riso/file/import-finished.js';
import { buildImportSpec } from '../src/riso/file/import-package.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, 'fixtures', 'riso-file');
const readJson = (name) => JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8'));

// --- Config from env ---
const DB_COPY = process.env.ACCEPT_DB_PATH;
const VIDEO = process.env.ACCEPT_VIDEO;
const LIVE_ID = process.env.LIVE_ITEM_ID ?? 'cnt_0mx7btd6d387f7f51f0';

if (!DB_COPY || !VIDEO) {
  console.error('Usage: ACCEPT_DB_PATH=... ACCEPT_VIDEO=... node --import ./test/env.mjs test/acceptance-ep12.mjs');
  process.exit(1);
}

// --- Open copy DB using the app's openDatabase (proper tx depth counter, assertJobActive, audit) ---
const db = openDatabase(DB_COPY);

// --- Build import spec ---
ensureDataDirs();
const def = readJson('ep12-import-def.json');
const evidenceIds = readJson('ep12-evidence-ids.json');
const tl = readJson('ep12-stage-timeline.json');

console.log(`\nProbing video: ${VIDEO}`);
const probed = await probe(VIDEO);
const videoSha = await sha256File(VIDEO);
const durationS = Number(probed.format?.duration ?? 0);
console.log(`  sha256: ${videoSha}`);
console.log(`  durationS: ${durationS}`);

const spec = buildImportSpec({ def, evidenceIds, tl, videoPath: VIDEO, videoSha256: videoSha, videoDurationS: durationS, receipt: null });

// --- appMods ---
function testValidateImportTimeline(timeline) {
  if (!timeline) return null;
  return {
    ...timeline,
    captions: (timeline.captions ?? []).map((cue) => ({ start: cue.start, end: cue.end, words: cue.words })),
  };
}

const appMods = {
  getSettings,
  createContentItem,
  addVersion,
  getItem: (db, id) => db.get('SELECT * FROM content_items WHERE id = ?', id),
  validatePackage,
  withDelivery,
  transition,
  probe,
  toSrt,
  toVtt,
  canonicalJson,
  newId,
  nowIso,
  sha256,
  sha256File,
  runQc: async () => ({ result: 'pass', counts: {}, qcId: 'qc_accept_test' }),
  afterRenderFiledSafe: null,
  createBackup: async () => {},
  validateImportTimeline: testValidateImportTimeline,
  ensureDataDirs,
};

const logs = [];
const log = (m) => { logs.push(m); process.stdout.write(`  [log] ${m}\n`); };

// --- Dry run ---
console.log('\n=== DRY RUN ===');
const dry = await runImport(spec, { db, paths, appMods, mode: 'dry', log });
console.log(`  dryRun: ${dry.dryRun}`);
console.log(`  guards: ${JSON.stringify(dry.guards?.map(g => `${g.name}:${g.ok}`))}`);
const failedGuards = (dry.guards ?? []).filter(g => g.ok === false);
if (failedGuards.length > 0) {
  console.error(`  FAILED guards: ${failedGuards.map(g => `${g.name}: ${g.detail}`).join('; ')}`);
  process.exit(1);
}
console.log('  Dry run PASS — all guards green (or warn)');

// --- Save run ---
console.log('\n=== SAVE RUN ===');
const saved = await runImport(spec, { db, paths, appMods, mode: 'save', log });
console.log(`  contentId: ${saved.contentId}`);
console.log(`  versionId: ${saved.versionId}`);
console.log(`  renderId:  ${saved.renderId}`);
console.log(`  replayed:  ${saved.replayed}`);

// --- Idempotency check ---
console.log('\n=== SAVE RUN #2 (idempotency) ===');
const saved2 = await runImport(spec, { db, paths, appMods, mode: 'save', log });
console.log(`  contentId matches: ${saved2.contentId === saved.contentId}`);
console.log(`  versionId matches: ${saved2.versionId === saved.versionId}`);
console.log(`  renderId  matches: ${saved2.renderId === saved.renderId}`);
console.log(`  replayed: ${saved2.replayed}`);
if (saved2.contentId !== saved.contentId || saved2.versionId !== saved.versionId || saved2.renderId !== saved.renderId) {
  console.error('  IDEMPOTENCY FAIL');
  process.exit(1);
}
console.log('  Idempotency PASS');

// --- Read back saved item from copy DB (package is in content_versions) ---
const savedItem = db.get('SELECT * FROM content_items WHERE id = ?', saved.contentId);
const savedVersion = db.get('SELECT * FROM content_versions WHERE id = ?', saved.versionId);
const savedPkg = savedVersion?.package_json ? JSON.parse(savedVersion.package_json) : null;

// --- Read live draft from LIVE DB for comparison (read-only, no migration or WAL setup) ---
// Set LIVE_DB= to the live app.db path; skip comparison if unset.
let liveItem = null;
let livePkg = null;
const LIVE_DB_PATH = process.env.LIVE_DB;
if (LIVE_DB_PATH) {
  const { DatabaseSync } = await import('node:sqlite');
  const liveDb = new DatabaseSync(LIVE_DB_PATH, { readOnly: true });
  liveItem = liveDb.get('SELECT * FROM content_items WHERE id = ?', LIVE_ID);
  const liveVersion = liveDb.get('SELECT cv.* FROM content_versions cv JOIN content_items ci ON cv.id = ci.current_version_id WHERE ci.id = ?', LIVE_ID);
  livePkg = liveVersion?.package_json ? JSON.parse(liveVersion.package_json) : null;
  liveDb.close();
}

console.log('\n=== FIELD COMPARISON (saved copy vs live draft) ===');
if (!liveItem) {
  console.log(`  Live item ${LIVE_ID} not found — skipping comparison`);
} else {
  const fields = [
    ['language',          savedItem?.language,           liveItem?.language],
    ['pillar',            savedItem?.pillar,              liveItem?.pillar],
    ['title (pkg)',       savedPkg?.topic?.title,         livePkg?.topic?.title],
    ['yt_title',          savedPkg?.platforms?.youtube?.title, livePkg?.platforms?.youtube?.title],
    ['ig_hashtags count', savedPkg?.platforms?.instagram?.hashtags?.length, livePkg?.platforms?.instagram?.hashtags?.length],
    ['scenes count',      savedPkg?.scenes?.length,      livePkg?.scenes?.length],
    ['claims count',      savedPkg?.claims?.length,      livePkg?.claims?.length],
    ['sources count',     savedPkg?.sources?.length,     livePkg?.sources?.length],
    ['hooks count',       savedPkg?.hooks?.length,       livePkg?.hooks?.length],
    ['scene ids',         JSON.stringify(savedPkg?.scenes?.map(s => s.id)), JSON.stringify(livePkg?.scenes?.map(s => s.id))],
    ['hook angles',       JSON.stringify(savedPkg?.hooks?.map(h => h.angle)), JSON.stringify(livePkg?.hooks?.map(h => h.angle))],
    ['disclosures.syntheticVoice', savedPkg?.disclosures?.syntheticVoice, livePkg?.disclosures?.syntheticVoice],
    ['presenter.mode',    savedPkg?.presenter?.mode,     livePkg?.presenter?.mode],
  ];
  let allMatch = true;
  for (const [name, got, want] of fields) {
    const match = JSON.stringify(got) === JSON.stringify(want);
    if (!match) allMatch = false;
    console.log(`  ${match ? 'MATCH' : 'DIFF '} ${name}: got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
  }
  console.log(`\n  Overall: ${allMatch ? 'ALL FIELDS MATCH' : 'SOME FIELDS DIFFER (see above)'}`);
}

console.log('\n=== ACCEPTANCE COMPLETE ===');
db.close();
