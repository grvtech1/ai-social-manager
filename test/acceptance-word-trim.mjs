// Acceptance check for M2 Slice 2 — word-boundary trim (NOT part of the test suite).
// VACUUMs the live DB into a temp copy; finds the first project with a lines-engine takePlan
// and a take with a transcript; trims, undos, redos; prints resulting exclude ranges.
// Run from the worktree root:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs test/acceptance-word-trim.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft } from '../src/content/edit-drafts.js';
import { savedTranscript } from '../src/media/transcript.js';
import { parseJson } from '../src/core/util.js';

// The live DB lives in the main repo's data/ folder.
// test/ -> w-m2-trim -> .worktrees -> ai-social-manager -> data/app.db  (3 levels up)
const LIVE_DB = path.resolve(
  import.meta.dirname ?? process.cwd(), '../../../data/app.db',
);

if (!fs.existsSync(LIVE_DB)) {
  console.error('Live DB not found at', LIVE_DB);
  process.exit(1);
}

// VACUUM INTO a temp copy so the live DB is never written to.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-trim-accept-'));
const tmpDb  = path.join(tmpDir, 'copy.db');

const src = openDatabase(LIVE_DB);
src.raw.exec(`VACUUM INTO '${tmpDb.replace(/'/g, "''")}'`);
src.close();
console.log('Live DB vacuumed into:', tmpDb);

const db = openDatabase(tmpDb);

// Find the first content item whose latest version has a lines-engine takePlan + a take with transcript.
const versions = db.all(`
  SELECT cv.id, cv.content_id, cv.package_json
  FROM content_versions cv
  INNER JOIN (
    SELECT content_id, MAX(version_no) AS mx FROM content_versions GROUP BY content_id
  ) latest ON cv.content_id = latest.content_id AND cv.version_no = latest.mx
  LIMIT 300
`);

let chosen = null;
for (const v of versions) {
  const pkg = parseJson(v.package_json, null);
  if (!pkg?.takePlan || pkg.takePlan.engine !== 'lines') continue;
  if (!pkg.takePlan.points?.length) continue;
  // Use scene index 1 when available, otherwise 0.
  const ptIndex = pkg.takePlan.points.length > 1 ? 1 : 0;
  const pt = pkg.takePlan.points[ptIndex];
  if (!pt?.takeId) continue;
  const takeRow = db.get('SELECT meta_json FROM assets WHERE id = ?', pt.takeId);
  if (!takeRow) continue;
  const transcript = savedTranscript({ ...takeRow, meta_json: takeRow.meta_json });
  if (!transcript?.words?.length) continue;
  chosen = { contentId: v.content_id, ptIndex, pt, words: transcript.words };
  break;
}

if (!chosen) {
  console.error('No suitable project found (need lines engine + take with transcript).');
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
}

const { contentId, ptIndex, pt, words } = chosen;
const wordIndex = Math.min(4, words.length - 1);
const targetWord = words[wordIndex];

console.log('\nContent item  :', contentId);
console.log('Scene index   :', ptIndex, '  takeId:', pt.takeId);
console.log('Scene window  :', pt.start, '→', pt.end);
console.log('Words [0..4]  :', words.slice(0, 5).map(w => `${w.text}(${w.start}-${w.end})`).join(' '));
console.log(`\nTrimming sceneIndex=${ptIndex}, wordIndex=${wordIndex} ("${targetWord.text}"), side=end`);
console.log(`Expected range: { from: ${targetWord.end}, to: ${pt.end} }`);

// ── Apply trim ───────────────────────────────────────────────────────────────
let d = getEditorDraft(db, contentId);
d = commandEditorDraft(db, contentId, d.rev, {
  type: 'trim.atWord', sceneIndex: ptIndex, wordIndex, side: 'end',
});
const afterTrim = d.project.package.takePlan.takeExcludes ?? [];
console.log('\nAfter trim  takeExcludes:');
console.log(JSON.stringify(afterTrim, null, 2));

// ── Undo ─────────────────────────────────────────────────────────────────────
d = undoEditorDraft(db, contentId, d.rev);
const afterUndo = d.project.package.takePlan.takeExcludes;
console.log('\nAfter undo  takeExcludes:', JSON.stringify(afterUndo ?? null));
const undoOk = afterUndo === undefined || afterUndo === null || afterUndo.length === 0;
console.log(undoOk ? '✓ undo removed the exclude range' : 'FAIL: exclude still present after undo');

// ── Redo ─────────────────────────────────────────────────────────────────────
d = redoEditorDraft(db, contentId, d.rev);
const afterRedo = d.project.package.takePlan.takeExcludes ?? [];
console.log('\nAfter redo  takeExcludes:');
console.log(JSON.stringify(afterRedo, null, 2));
const redoRange = afterRedo[0]?.ranges?.[0];
const redoOk = redoRange &&
  Math.abs(redoRange.from - targetWord.end) < 0.001 &&
  Math.abs(redoRange.to - pt.end) < 0.001;
console.log(redoOk ? '✓ redo restored the correct exclude range' : 'FAIL: redo range mismatch');

db.close();
fs.rmSync(tmpDir, { recursive: true, force: true });

if (!undoOk || !redoOk) process.exit(1);
console.log('\nAcceptance check PASSED ✓');
