#!/usr/bin/env node
// Moves E2E acceptance script: director suggest → approve → renderContent pipeline.
//
// What it checks:
//   1. Director (via /moves/suggest) returns proposals for a script with numbers/ordinals.
//   2. Suggested moves have anchor.wordIdx but NO top-level start/end (director-style).
//   3. Save + approve the timeline.
//   4. approvedTimelineKey is non-null after approval; null for a new version.
//   5. Approving a draft does NOT change the fingerprint; approving does.
//   6. renderContent produces a video without throwing — the QC guard in
//      renderMoveOverlays fires only if moveSpoken is null, but render.js now
//      builds moveSpoken from wordsOf before passing it.
//   7. [FFmpeg required] Move PNG frames are in the cache (renderMoveFrames ran).
//   8. [FFmpeg required] Move zone pixels at the anchor word's real time are
//      visibly different from the no-moves baseline.
//   9. [FFmpeg required] Face region (centre) is nearly unchanged.
//
// Skips gracefully when FFmpeg is not installed.
// Exit 0 = all checks pass.  Prints a compact report.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const r = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

// Isolated temp dir — never the live data folder
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'moves-e2e-'));
process.env.ASM_DATA_DIR = tmpData;
process.env.ASM_STAGE_CACHE = 'off';
process.env.ASM_DISABLE_WHISPER = '1';
process.env.ASM_NO_MODEL_DOWNLOADS = '1';

const cleanup = () => {
  try { fs.rmSync(tmpData, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /**/ }
};
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(1); });

// ── helpers ──────────────────────────────────────────────────────────────────
const check = (ok, label) => {
  console.log(`  ${ok ? '✔' : '✖'} ${label}`);
  if (!ok) { console.error('\nFAIL:', label); process.exit(1); }
};

async function req(port, method, path_, body = null) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'accept' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const r2 = http.request({ host: '127.0.0.1', port, path: path_, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch { /**/ }
        resolve({ status: res.statusCode, json });
      });
    });
    r2.on('error', reject);
    if (data) r2.write(data);
    r2.end();
  });
}

/** Extract mean RGB of a 16×16 crop at (x,y) from a video frame at time t. */
async function meanRgbAt(ffmpegFn, file, t, x, y) {
  const out = path.join(os.tmpdir(), `px-e2e-${Date.now()}.rgb`);
  await ffmpegFn(['-ss', t.toFixed(3), '-i', file, '-frames:v', '1',
    '-vf', `crop=16:16:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-y', out]);
  const buf = fs.readFileSync(out);
  fs.rmSync(out, { force: true });
  const n = buf.length / 3;
  let rv = 0, g = 0, b = 0;
  for (let i = 0; i < n; i++) { rv += buf[i * 3]; g += buf[i * 3 + 1]; b += buf[i * 3 + 2]; }
  return { r: rv / n, g: g / n, b: b / n };
}

/** Make a synthetic presenter clip: 720×1280 @30fps, flat colour, sine audio. */
async function makeSyntheticClip(ffmpegFn, outPath, dur = 6, color = '0x445566') {
  await ffmpegFn([
    '-f', 'lavfi', '-i', `color=c=${color}:s=720x1280:r=30:d=${dur}`,
    '-f', 'lavfi', '-i', `sine=frequency=220:duration=${dur}`,
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', outPath,
  ]);
}

// ── imports ───────────────────────────────────────────────────────────────────
const { paths, ensureDataDirs } = await import(r('src/config.js'));
ensureDataDirs();
const { openDatabase } = await import(r('src/db/database.js'));
const { approvedTimelineKey } = await import(r('src/moves/index.js'));
const { buildMovesWordList } = await import(r('src/moves/word-list.js'));
const { createContentItem, addVersion } = await import(r('src/content/store.js'));
const { applyPresenter } = await import(r('src/content/presenter.js'));
const { packageFromIdea } = await import(r('src/scripting/template.js'));
const { getIdea } = await import(r('src/research/ideas.js'));
const { renderContent } = await import(r('src/media/render.js'));
const { ffmpegVersion, ffmpeg: ffmpegFn } = await import(r('src/media/ffmpeg.js'));
const { createRouter, fail } = await import(r('src/web/http.js'));
const { registerMoves } = await import(r('src/web/api-moves.js'));
const { newId, nowIso, sha256File } = await import(r('src/core/util.js'));
const { updateSettings, getSettings } = await import(r('src/core/settings.js'));

const hasFfmpeg = !!ffmpegVersion();

// ── synthetic DB ──────────────────────────────────────────────────────────────
const db = openDatabase(path.join(paths.data, 'e2e.db'));

// Scenes with ordinals + numbers so the director can fire (step-card, count-up).
const NARRATIONS = [
  'Pehla step mein workflow set karo.',
  'Yahan 50 hazaar users ne result dekha.',
  'Doosra step: CI/CD pipeline banao.',
  'Number 3: monitoring add karo.',
  'Teesra point: cost kam karo.',
];

updateSettings(db, {
  production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'upload' } },
  hardware: { x264Preset: 'ultrafast' },
  review: { humanOnly: true },
}, 'acceptance');
const settings = getSettings(db);

const item = createContentItem(db, { title: 'Moves E2E fixture', series: 'ai-in-30', pillar: 'tutorial' });
const source = packageFromIdea(getIdea('token-basics'), settings);
const enrichedScenes = NARRATIONS.map((narration, i) => ({
  ...source.scenes[0],
  id: `p${i + 1}`,
  role: ['hook', 'context', 'explanation', 'takeaway', 'cta'][i],
  narration,
  claimIds: [],
  delivery: undefined,
}));

// Build a realistic (non-synthetic) word transcript: each narration word gets a
// real-looking time derived from position rather than 0.5 s * idx.
const WORD_DURATION = 0.35;
const WORD_GAP = 0.08;
const SCENE_GAP = 0.4;
const transcriptWords = (() => {
  let t = 0.2; // first word at 0.2 s
  const ws = [];
  for (const nar of NARRATIONS) {
    for (const token of nar.trim().split(/\s+/).filter(Boolean)) {
      ws.push({ text: token, start: t, end: t + WORD_DURATION });
      t += WORD_DURATION + WORD_GAP;
    }
    t += SCENE_GAP;
  }
  return ws;
})();

const totalDuration = transcriptWords[transcriptWords.length - 1].end + 0.5;

// Insert content version with no presenter yet (we need the clip path first).
// We add the presenter asset below and create a second version.
let pkg = { ...source, scenes: enrichedScenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } };
const v0 = addVersion(db, item.id, pkg, { createdBy: 'test' });

const id = encodeURIComponent(item.id);

// ── HTTP server ───────────────────────────────────────────────────────────────
const router = createRouter();
registerMoves(router, {
  db, getSettings: () => settings,
  libDir: path.join(ROOT, 'src/moves/lib'),
  sharedDir: path.join(ROOT, 'src/moves/shared'),
  resolveMove: null,
});
const server = http.createServer(async (httpReq, httpRes) => {
  try {
    const url = new URL(httpReq.url, 'http://127.0.0.1');
    httpReq.headers['x-csrf-token'] = 'accept';
    const match = router.match(httpReq.method, url.pathname);
    if (match) return await match.handler(httpReq, httpRes, match.params, url);
    httpRes.writeHead(404); httpRes.end('not found');
  } catch (err) { fail(httpRes, err); }
});
const port = await new Promise((res) => server.listen(0, '127.0.0.1', () => res(server.address().port)));

console.log('\nMoves E2E acceptance');
console.log(`  Content:   ${item.id}`);
console.log(`  Port:      ${port}`);
console.log(`  FFmpeg:    ${hasFfmpeg ? 'available' : 'NOT available — pixel checks skipped'}`);
console.log();

// ── 1. suggest (no presenter clip yet — director uses transcript from word-list) ──
console.log('Step 1: POST .../moves/suggest');
const suggestRes = await req(port, 'POST', `/api/content/${id}/moves/suggest`, { versionId: v0.id });
check(suggestRes.status === 200, `suggest → 200 (got ${suggestRes.status})`);
const suggestions = suggestRes.json.data.suggestions;
check(Array.isArray(suggestions), `suggestions is an array (got ${typeof suggestions})`);
console.log(`  Director returned ${suggestions.length} suggestion(s):`);
for (const s of suggestions) {
  console.log(`    - ${s.move} anchor.wordIdx=${s.anchor?.wordIdx} phrase="${s.anchor?.phrase}"`);
}
check(suggestions.length > 0, 'director returned at least 1 suggestion');

// All suggestions must have anchor.wordIdx but NO top-level start/end (director-style).
for (const s of suggestions) {
  check(typeof s.anchor?.wordIdx === 'number', `${s.uid}: anchor.wordIdx must be a number`);
  check(!Number.isFinite(s.start), `${s.uid}: director suggestion must NOT have a top-level start (got ${s.start})`);
  check(!Number.isFinite(s.end), `${s.uid}: director suggestion must NOT have a top-level end (got ${s.end})`);
}

// ── 2. save (draft) ───────────────────────────────────────────────────────────
console.log('\nStep 2: POST .../moves/save (draft)');
const movesToSave = suggestions.slice(0, 2).map((s) => ({
  uid: newId('mv'),
  move: s.move,
  moveVersion: s.moveVersion ?? 1,
  anchor: { wordIdx: s.anchor.wordIdx, phrase: s.anchor.phrase ?? '' },
  params: s.params ?? {},
  place: { zone: 'top', layer: 0 },
  status: 'keep',
  rules: [],
  // deliberately NO start / end — timing resolved at render time by resolveWordAnchors
}));
const saveRes = await req(port, 'POST', `/api/content/${id}/moves/save`, { versionId: v0.id, moves: movesToSave });
check(saveRes.status === 200, `save → 200 (got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error ?? '')})`);
check(saveRes.json.data.status === 'draft', 'status is draft after save');
check(saveRes.json.data.moves.length === movesToSave.length, `${movesToSave.length} moves saved`);

// Fingerprint for a DRAFT must be null (only approved timelines change the render fingerprint).
const keyDraft = approvedTimelineKey(db, v0.id);
check(keyDraft === null, `fingerprint is null while timeline is draft (got ${JSON.stringify(keyDraft)})`);

// ── 3. approve ────────────────────────────────────────────────────────────────
console.log('\nStep 3: POST .../moves/approve');
const approveRes = await req(port, 'POST', `/api/content/${id}/moves/approve`, { versionId: v0.id });
check(approveRes.status === 200, `approve → 200 (got ${approveRes.status})`);
check(approveRes.json.data.status === 'approved', 'status is approved');

// Now fingerprint must be non-null.
const keyApproved = approvedTimelineKey(db, v0.id);
check(typeof keyApproved === 'string' && keyApproved.length > 0,
  `fingerprint is non-null string after approve (got ${JSON.stringify(keyApproved)})`);
console.log(`  Fingerprint: ${keyApproved.slice(0, 16)}…`);

// A brand-new version with no timeline must still be null.
const v_empty = addVersion(db, item.id, pkg, { createdBy: 'test' });
check(approvedTimelineKey(db, v_empty.id) === null,
  'new version without timeline: fingerprint is null (byte-identical baseline)');

// ── 4. render (requires FFmpeg) ───────────────────────────────────────────────
if (!hasFfmpeg) {
  server.close();
  console.log('\n  NOTE: FFmpeg not installed — render and pixel checks skipped.');
  console.log('  PASS (partial) — moves E2E complete\n');
  process.exit(0);
}

console.log('\nStep 4: create presenter_video clip + add transcript');
fs.mkdirSync(paths.uploads, { recursive: true });
const clipPath = path.join(paths.uploads, 'e2e-presenter.mp4');
await makeSyntheticClip(ffmpegFn, clipPath, Math.ceil(totalDuration) + 1);

const clipSha = await sha256File(clipPath);
const assetId = newId('ast');

// Insert presenter_video asset with the real word transcript.
// buildMovesWordList reads this → director gets real times; wordsOf in render reads audio.words
// which for an uploaded clip comes from this same transcript.
const transcriptMeta = JSON.stringify({
  transcript: {
    source: 'whisper-test',
    method: 'asr',
    words: transcriptWords,
  },
});
db.run(
  `INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,meta_json,created_at)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  assetId, 'presenter_video', clipPath, 'e2e-presenter.mp4',
  clipSha, 'user_upload', 'owned', 1, 1, item.id, transcriptMeta, nowIso(),
);

// Create a version with the presenter clip applied (this is now currentVersion).
let pkgWithPresenter = { ...source, scenes: enrichedScenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } };
pkgWithPresenter = applyPresenter(pkgWithPresenter, { mode: 'camera', assetId, layout: 'face', background: 'original' });
const version = addVersion(db, item.id, pkgWithPresenter, { createdBy: 'test' });

// Fetch the approved timeline from v0 (not yet copied to version — that happens after baseline render).
const oldTimeline = db.get("SELECT * FROM move_timelines WHERE version_id = ? AND status = 'approved'", v0.id);
const savedMoves = JSON.parse(oldTimeline?.moves_json ?? '[]');
const firstMove = savedMoves[0];
check(typeof firstMove?.anchor?.wordIdx === 'number', 'saved move has anchor.wordIdx');

// The anchor word's real start time comes from the word-list builder (same transcript the render uses).
const wl = buildMovesWordList(db, item.id, enrichedScenes);
const anchorWord = wl.transcript[firstMove.anchor.wordIdx];
check(anchorWord != null, `anchor word at idx=${firstMove.anchor.wordIdx} exists in word-list`);
const anchorStart = anchorWord.start;
const anchorEnd = anchorWord.end;
check(!wl.synthetic, 'word-list used real transcript (not synthetic) — presenter_video transcript is read');
console.log(`  Anchor word "${anchorWord.text}" at t=${anchorStart.toFixed(2)}–${anchorEnd.toFixed(2)}s (idx=${firstMove.anchor.wordIdx})`);

// ── 5. renderContent (baseline — version has presenter, but NO timeline yet) ──
// renderContent always targets currentVersion(db, contentId); `version` is the
// latest at this point (created above) and has no timeline row → baseline.
console.log('\nStep 5: renderContent — baseline (version, no timeline yet)');
const baseResult = await renderContent({ db, secrets: null, settings, contentId: item.id });
const baseRender = db.get('SELECT * FROM renders WHERE id = ?', baseResult.renderId);
check(fs.existsSync(baseRender.video_path), 'baseline render produced a video file');

// Confirm: no approved timeline → fingerprint is null at this point.
check(approvedTimelineKey(db, version.id) === null, 'no timeline on version yet — fingerprint null for baseline');

// Now insert the approved timeline onto `version` (copied from v0).
if (oldTimeline) {
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', oldTimeline.director,
    oldTimeline.moves_json, oldTimeline.checks_json, nowIso(), nowIso(),
  );
}
check(approvedTimelineKey(db, version.id) !== null, 'fingerprint changes after inserting approved timeline');

// ── 6. renderContent — WITH approved moves ────────────────────────────────────
// `version` is still the current version; `force: true` bypasses the fingerprint cache.
// renderContent must NOT throw the QC guard — render.js now builds moveSpoken from wordsOf.
console.log('\nStep 6: renderContent — with approved move timeline');
let renderResult;
try {
  renderResult = await renderContent({ db, secrets: null, settings, contentId: item.id, force: true });
} catch (err) {
  console.error('renderContent threw:', err.message);
  check(false, `renderContent must not throw: ${err.message}`);
}
const movesRender = db.get('SELECT * FROM renders WHERE id = ?', renderResult.renderId);
check(fs.existsSync(movesRender.video_path), 'moves render produced a video file');
check(movesRender.video_path !== baseRender.video_path, 'produces a distinct video file from baseline');

// ── 7. move frames in cache ───────────────────────────────────────────────────
console.log('\nStep 7: move frame cache');
const moveCacheBase = path.join(paths.data, 'cache', 'moves');
fs.mkdirSync(moveCacheBase, { recursive: true });
const cachedDirs = fs.existsSync(moveCacheBase)
  ? fs.readdirSync(moveCacheBase).filter((d) =>
      fs.statSync(path.join(moveCacheBase, d)).isDirectory())
  : [];
check(cachedDirs.length >= 1, `at least 1 move cached in ${moveCacheBase} (got ${cachedDirs.length})`);
let totalFrames = 0;
for (const d of cachedDirs) {
  const frames = fs.readdirSync(path.join(moveCacheBase, d)).filter((f) => f.endsWith('.png'));
  check(frames.length >= 1, `cached move ${d}: at least 1 PNG frame`);
  totalFrames += frames.length;
  console.log(`  cache/${d}: ${frames.length} frame(s)`);
}
console.log(`  Total cached frames: ${totalFrames}`);

// ── 8. pixel check — move zone blue at anchor word time ──────────────────────
console.log('\nStep 8: pixel check at anchor word time');

// Sample at the midpoint of the anchor word's window.
// resolveWordAnchors sets move.start = anchorWord.start, move.end = anchorWord.end.
const sampleT = (anchorStart + anchorEnd) / 2;

// Zone 'top' in face-first layout: y ~ 80, x = 40..1040.
// Sample at x=540 (centre), y=180 (middle of top zone).
const sampleX = 540;
const sampleY = 180;

const baseRgb = await meanRgbAt(ffmpegFn, baseRender.video_path, sampleT, sampleX, sampleY);
const movesRgb = await meanRgbAt(ffmpegFn, movesRender.video_path, sampleT, sampleX, sampleY);
console.log(`  Baseline  RGB @ t=${sampleT.toFixed(2)}s: R=${baseRgb.r.toFixed(1)} G=${baseRgb.g.toFixed(1)} B=${baseRgb.b.toFixed(1)}`);
console.log(`  WithMoves RGB @ t=${sampleT.toFixed(2)}s: R=${movesRgb.r.toFixed(1)} G=${movesRgb.g.toFixed(1)} B=${movesRgb.b.toFixed(1)}`);

// Move renders typically add coloured cards; channel totals should differ meaningfully.
const totalDiff = Math.abs(movesRgb.r - baseRgb.r) + Math.abs(movesRgb.g - baseRgb.g) + Math.abs(movesRgb.b - baseRgb.b);
check(
  totalDiff > 10,
  `move zone must differ from baseline at anchor word time t=${sampleT.toFixed(2)}s: diff=${totalDiff.toFixed(1)} (must be >10)`,
);

// ── 9. face region unchanged ─────────────────────────────────────────────────
console.log('\nStep 9: face region unchanged');
const faceCX = 540;
const faceCY = 640; // centre of face area in 1080×1920 face-first layout

const baseFace = await meanRgbAt(ffmpegFn, baseRender.video_path, sampleT, faceCX, faceCY);
const movesFace = await meanRgbAt(ffmpegFn, movesRender.video_path, sampleT, faceCX, faceCY);
const faceDiff = Math.abs(movesFace.r - baseFace.r) + Math.abs(movesFace.g - baseFace.g) + Math.abs(movesFace.b - baseFace.b);
console.log(`  Face diff at t=${sampleT.toFixed(2)}s: ${faceDiff.toFixed(1)} (must be <30)`);
check(faceDiff < 30, `face region must be nearly unchanged with moves overlay: diff=${faceDiff.toFixed(1)}`);

// ── done ───────────────────────────────────────────────────────────────────────
server.close();
console.log('\n  PASS — moves E2E complete\n');
