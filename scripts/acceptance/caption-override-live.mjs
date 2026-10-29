// Caption override live-DB acceptance check (M2 Slice 4).
//
// Reads the live app.db in READ-ONLY mode using VACUUM INTO a temp copy so the real data is
// never modified.  Finds the most recent successfully-rendered video that has an SRT file,
// applies a −200 ms end override to cue 3, and prints the before/after ASS Dialogue lines.
//
// Run by hand — NOT part of the automated test suite:
//   node scripts/acceptance/caption-override-live.mjs
//
// Exits 0 on success (before/after lines printed), 1 on any failure, 2 when there is nothing
// to test (no render with an SRT in the DB or the DB is absent).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dir = path.dirname(fileURLToPath(import.meta.url));
// Support running from the main app OR from a worktree inside it.
// Walk up from the script directory until we find data/app.db (max 6 levels).
function findLiveDb(start) {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'data', 'app.db');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
// ASM_DATA_DIR env var (set by the app) takes precedence.
const LIVE_DB = process.env.ASM_DATA_DIR
  ? path.join(process.env.ASM_DATA_DIR, 'app.db')
  : (findLiveDb(path.resolve(__dir, '..', '..')) ?? path.join(path.resolve(__dir, '..', '..'), 'data', 'app.db'));
if (!fs.existsSync(LIVE_DB)) {
  console.error(`Live DB not found (tried ${LIVE_DB}). Run from the app directory or set ASM_DATA_DIR.`);
  process.exit(2);
}

const tmpDir = os.tmpdir();
const copyPath = path.join(tmpDir, `caption-override-acceptance-${Date.now()}.db`);

// Open live DB read-only and clone it into a temp file via VACUUM INTO.
const liveDb = new DatabaseSync(LIVE_DB, { open: true, readOnly: true });
liveDb.exec(`VACUUM INTO '${copyPath.replace(/\\/g, '/')}'`);
liveDb.close();

const copyDb = new DatabaseSync(copyPath, { open: true });

function assTime(s) {
  const cs = Math.max(0, Math.round(s * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, '0')}:${String(Math.floor((cs % 6000) / 100)).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

try {
  // Find the most recent video with a succeeded render and an SRT file on disk.
  const row = copyDb.prepare(
    `SELECT ci.id, ci.title, r.srt_path, r.duration_s
     FROM content_items ci
     JOIN renders r ON r.content_id = ci.id AND r.status = 'succeeded' AND r.srt_path IS NOT NULL
     WHERE r.srt_path != '' AND r.duration_s > 5
     ORDER BY r.finished_at DESC LIMIT 1`
  ).get();

  if (!row || !fs.existsSync(row.srt_path)) {
    console.log('No suitable render with an SRT file found — nothing to check.');
    process.exit(2);
  }

  console.log(`Video : "${row.title?.slice(0, 60)}"`);
  console.log(`SRT   : ${row.srt_path}`);
  console.log(`Dur   : ${row.duration_s?.toFixed(2)} s`);

  // Import app modules using paths relative to this script (works from worktree and main app).
  const { parseCaptionFile } = await import(new URL('../../src/content/editor-preview.js', import.meta.url));
  const { buildAss } = await import(new URL('../../src/media/captions.js', import.meta.url));
  const { editedCaptionCues } = await import(new URL('../../src/media/edit-settings.js', import.meta.url));
  const { defaultSettings } = await import(new URL('../../src/core/settings.js', import.meta.url));

  const srt = fs.readFileSync(row.srt_path, 'utf8');
  const cues = parseCaptionFile(srt);
  if (cues.length < 4) {
    console.log(`Only ${cues.length} cues in this SRT — need at least 4 to test cue index 3.`);
    process.exit(2);
  }
  console.log(`Cues  : ${cues.length} parsed\n`);

  const target = cues[3];
  const duration = row.duration_s;
  // Use the app's full default settings so buildAss has all the colors/fonts it needs.
  const settings = defaultSettings();
  settings.production.captions.highlightWord = false;  // disable word highlight for simple Dialogue lines
  const frame = { w: 1080, captionBottom: 1920 };

  // BEFORE: build without any override.
  const beforeAss = buildAss(cues, { settings, frame }).ass;
  const beforeEvents = beforeAss.split('\n').filter(l => l.startsWith('Dialogue:'));
  const beforeCue3 = beforeEvents.find(l => l.startsWith(`Dialogue: 0,${assTime(target.start)}`));
  if (!beforeCue3) {
    console.error(`Could not find cue 3 (start=${target.start.toFixed(3)}s) in baseline ASS output.`);
    process.exit(1);
  }
  console.log('BEFORE cue 3:', beforeCue3.slice(0, 150));

  // AFTER: shorten cue 3 endMs by 200 ms.
  const newEndMs = Math.round((target.end - 0.2) * 1000);
  if (newEndMs - Math.round(target.start * 1000) < 800) {
    console.log('Shortened cue would be < MIN_CUE (0.8 s) — skipping end-time tweak.');
    process.exit(2);
  }
  const overridePkg = {
    editSettings: {
      captionOverride: [{
        cueIndex: 3,
        startMs: Math.round(target.start * 1000),
        endMs: newEndMs,
        text: target.text.replace(/\n/g, ' ').trim(),
      }],
    },
  };
  const overriddenCues = editedCaptionCues(cues, overridePkg, duration);
  const afterAss = buildAss(overriddenCues, { settings, frame }).ass;
  const afterEvents = afterAss.split('\n').filter(l => l.startsWith('Dialogue:'));
  const afterCue3 = afterEvents.find(l => l.startsWith(`Dialogue: 0,${assTime(target.start)}`));
  if (!afterCue3) {
    console.error('Could not find cue 3 in overridden ASS output.');
    process.exit(1);
  }
  console.log('AFTER  cue 3:', afterCue3.slice(0, 150));

  // Verify the end time changed.
  const oldEnd = assTime(target.end);
  const newEnd = assTime(newEndMs / 1000);
  if (afterCue3.includes(oldEnd)) {
    console.error(`FAIL: old end time ${oldEnd} still present — override was not applied.`);
    process.exit(1);
  }
  if (!afterCue3.includes(newEnd)) {
    console.error(`FAIL: new end time ${newEnd} not found in AFTER line.`);
    process.exit(1);
  }
  console.log(`\nOK: end moved ${target.end.toFixed(3)} s → ${(newEndMs / 1000).toFixed(3)} s (−200 ms). Override applied correctly.`);
} finally {
  try { copyDb.close(); } catch {}
  try { fs.unlinkSync(copyPath); } catch {}
}
