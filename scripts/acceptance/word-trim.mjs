// Acceptance check for M2 Slice 2 — word-boundary trim (NOT part of the test suite).
// VACUUMs the live DB into a temp copy; finds the first project with a lines-engine takePlan
// and a take with a transcript; trims (side=end), undos, redos; prints resulting exclude ranges.
// Run from the worktree root:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs scripts/acceptance/word-trim.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/db/database.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft } from '../../src/content/edit-drafts.js';
import { savedTranscript } from '../../src/media/transcript.js';
import { parseJson } from '../../src/core/util.js';

// The live DB lives in the main repo's data/ folder.
// scripts/acceptance/ -> w-m2-trim -> .worktrees -> ai-social-manager -> data/app.db  (4 levels up)
const LIVE_DB = path.resolve(
  import.meta.dirname ?? process.cwd(), '../../../../data/app.db',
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

// Find the first content item whose latest version has a lines-engine takePlan + a take with transcript,
// where the chosen scene has at least one word within its [pt.start, pt.end] window.
const versions = db.all(`
  SELECT cv.id, cv.content_id, cv.package_json
  FROM content_versions cv
  INNER JOIN (
    SELECT content_id, MAX(version_no) AS mx FROM content_versions GROUP BY content_id
  ) latest ON cv.content_id = latest.content_id AND cv.version_no = latest.mx
  LIMIT 300
`);

const eps = 0.001;

let chosen = null;
outer: for (const v of versions) {
  const pkg = parseJson(v.package_json, null);
  if (!pkg?.takePlan || pkg.takePlan.engine !== 'lines') continue;
  if (!pkg.takePlan.points?.length) continue;

  // Try each scene in the plan; prefer scene index 1 so the offset is non-trivial.
  const indices = pkg.takePlan.points.length > 1
    ? [1, 0, ...Array.from({ length: pkg.takePlan.points.length - 2 }, (_, i) => i + 2)]
    : [0];

  for (const ptIndex of indices) {
    const pt = pkg.takePlan.points[ptIndex];
    if (!pt?.takeId) continue;
    const takeRow = db.get('SELECT meta_json FROM assets WHERE id = ?', pt.takeId);
    if (!takeRow) continue;
    const transcript = savedTranscript({ ...takeRow, meta_json: takeRow.meta_json });
    if (!transcript?.words?.length) continue;

    // Find words within the scene window [pt.start, pt.end].
    const sceneWords = transcript.words
      .map((w, i) => ({ ...w, index: i }))
      .filter(w => w.start >= pt.start - eps && w.end <= pt.end + eps);
    if (!sceneWords.length) continue;

    // Pick the middle word of the scene (avoids edge cases at start/end).
    const midWord = sceneWords[Math.floor(sceneWords.length / 2)];

    // Make sure the trim [midWord.end, pt.end] does not fully cover any story line.
    const lines = (pkg.takePlan.lines ?? []).filter(l => l.sceneId === pt.sceneId);
    const wouldDropLine = lines.some(l => l.status === 'kept' && l.start >= midWord.end - eps && l.end <= pt.end + eps);
    const useWord = wouldDropLine
      ? sceneWords.find(w => {
          const trimEnd = w.end;
          return !lines.some(l => l.status === 'kept' && l.start >= trimEnd - eps && l.end <= pt.end + eps);
        })
      : midWord;
    if (!useWord) continue;

    chosen = { contentId: v.content_id, ptIndex, pt, words: transcript.words, useWord };
    break outer;
  }
}

if (!chosen) {
  console.error('No suitable project found (need lines engine + take with transcript + scene window word).');
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
}

const { contentId, ptIndex, pt, words, useWord: targetWord } = chosen;

console.log('\nContent item  :', contentId);
console.log('Scene index   :', ptIndex, '  takeId:', pt.takeId);
console.log('Scene window  :', pt.start, '→', pt.end,
  '  (transcript clock: same clock as word start/end)');
console.log('Words [0..4]  :', words.slice(0, 5).map(w => `${w.text}(${w.start}-${w.end})`).join(' '));
console.log('Using word    :', `[${targetWord.index}] "${targetWord.text}" @ ${targetWord.start}–${targetWord.end}s`);
console.log(`\nTrimming sceneIndex=${ptIndex}, wordIndex=${targetWord.index} ("${targetWord.text}"), side=end`);
console.log(`Expected range: { from: ${targetWord.end}, to: ${pt.end} }`);
console.log('Clock note    : from=word.end, to=pt.end — both in the take\'s transcript clock (same clock as words[]).');

// ── Apply trim ───────────────────────────────────────────────────────────────
let d = getEditorDraft(db, contentId);
d = commandEditorDraft(db, contentId, d.rev, {
  type: 'trim.atWord', sceneIndex: ptIndex, wordIndex: targetWord.index, side: 'end',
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
