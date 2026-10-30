// TDD round 3 — M6 render-time layout check, composeFace golden test, real renderContent.
//
// Item 1 (M6 render-time): approvedTimelineKey is non-null ONLY when chooseLayout would draw
//   moves.  layoutAwareApprovedKey(db, vid, isFace) encapsulates this; nonFaceMoveWarning gives
//   the Hinglish QC message when layout changed after approval.
//
// Item 2 (composeFace golden): sequences WITHOUT a `frames` field must produce the exact same
//   filter string as the original formula — no tpad regression for beats/pop-ups.
//
// Item 3 (real renderContent): suggest → save → approve → renderContent on a tiny face video;
//   move frames must appear in the render dir; moveWords must come from buildMoveSpoken.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execSync } from 'node:child_process';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { createRouter, ok as httpOk, fail as httpFail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { layoutAwareApprovedKey, nonFaceMoveWarning, approvedTimelineKey } from '../src/moves/index.js';
import { sequenceFilterStr } from '../src/media/split.js';
import { renderContent } from '../src/media/render.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso } from '../src/core/util.js';

// ── helpers ───────────────────────────────────────────────────────────────────

function makeFaceFixture(name) {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'TDD3 test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1} yeh hai example script.`,
    claimIds: [], delivery: undefined,
  }));
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
    { createdBy: 'test' },
  );
  return { db, item, version, scenes };
}

function makeServer(db) {
  const router = createRouter();
  registerMoves(router, {
    db, getSettings: () => settingsFor(db),
    libDir: path.join(paths.root, 'src/moves/lib'),
    sharedDir: path.join(paths.root, 'src/moves/shared'),
    resolveMove: null,
  });
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      req.headers['x-csrf-token'] = 'test-csrf';
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      send(res, 404, 'not found');
    } catch (err) { httpFail(res, err); }
  });
}

async function httpReq(server, method, pathname, body = null) {
  const port = server.address().port;
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'test-csrf' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// ── Item 1: M6 render-time layout guard ──────────────────────────────────────

test('M6 render: layoutAwareApprovedKey returns non-null for face, null for non-face', async (t) => {
  const { db, item, version } = makeFaceFixture('m6rt-key');
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const ep = `/api/content/${item.id}/moves`;

  // Save + approve on face
  const mv = {
    uid: newId('mv'), move: 'step-card', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { step: 1, total: null, label: 'X' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
  };
  await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [mv] });
  await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });

  // Face layout → layoutAwareApprovedKey must be non-null
  const keyFace = layoutAwareApprovedKey(db, version.id, true);
  assert.ok(keyFace !== null, 'face layout must produce a non-null approved timeline key');

  // Non-face layout → layoutAwareApprovedKey must be null (same as no-timeline)
  const keyNonFace = layoutAwareApprovedKey(db, version.id, false);
  assert.equal(keyNonFace, null, 'non-face layout must return null (same as no-timeline value)');

  // null must equal what a version with no approved timeline returns for face
  const emptyDb = freshDb('m6rt-empty');
  settingsFor(emptyDb, {});
  const keyNoTimeline = layoutAwareApprovedKey(emptyDb, 'no-version', true);
  assert.equal(keyNonFace, keyNoTimeline,
    'non-face key must equal the no-timeline key (both null — no effect on fingerprint)');
});

test('M6 render: nonFaceMoveWarning fires when approved timeline exists but layout is non-face', async (t) => {
  const { db, item, version } = makeFaceFixture('m6rt-warn');
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const ep = `/api/content/${item.id}/moves`;

  // Approve on face layout
  const mv = {
    uid: newId('mv'), move: 'step-card', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { step: 1, total: null, label: 'Y' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
  };
  await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [mv] });
  await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });

  // Simulate: settings.presenter.cameraLayout changed to 'split' after approval.
  // nonFaceMoveWarning looks up the approved timeline and returns the Hinglish warning.
  const warning = nonFaceMoveWarning(db, version.id);
  assert.ok(
    typeof warning === 'string' && warning.length > 0,
    `nonFaceMoveWarning must return a string when approved timeline exists; got: ${warning}`,
  );
  assert.ok(
    warning.includes('layout badla hai') || warning.includes('face layout'),
    `warning must mention layout change; got: "${warning}"`,
  );

  // When there is NO approved timeline, warning must be null
  const emptyDb = freshDb('m6rt-warn-empty');
  settingsFor(emptyDb, {});
  const noWarning = nonFaceMoveWarning(emptyDb, 'no-version');
  assert.equal(noWarning, null, 'no warning when no approved timeline exists');
});

// ── Item 2: composeFace golden test for sequences without frames ──────────────

test('composeFace: sequence without frames produces identical filter string to main (no tpad)', () => {
  // Golden value: what main produces for beat/pop-up sequences (no `frames` field).
  // After adding tpad support, overlays without `frames` MUST produce the exact same string.
  const FPS = 30;

  // Fixture: beat overlay (mimics the beat_%02d.png sequences composeFace builds)
  const beatOverlay = { sequence: { pattern: 'beat_0_%02d.png' }, start: 1.5, end: 3.5 };
  // Fixture: pop-up overlay (mimics hook title sequences)
  const popUpOverlay = { sequence: { pattern: 'hook_title_%02d.png' }, start: 0.0, end: 2.0 };
  // Fixture: move overlay WITH frames (should get tpad)
  const moveOverlay = { sequence: { pattern: 'mv_HASH_%04d.png', frames: 12 }, start: 0.5, end: 3.0 };

  // The original formula from main (before the tpad change):
  const mainFormula = (inputIdx, start) =>
    `[${inputIdx}:v]format=rgba,setpts=N/${FPS}/TB+${start.toFixed(3)}/TB`;

  // Beat (no frames): must be byte-identical to main
  const beatStr = sequenceFilterStr(beatOverlay, 2, FPS);
  const beatGolden = mainFormula(2, beatOverlay.start);
  assert.equal(beatStr, beatGolden,
    `beat sequence without frames must equal main formula exactly.\n  got:      "${beatStr}"\n  expected: "${beatGolden}"`);

  // Pop-up (no frames): must be byte-identical to main
  const popStr = sequenceFilterStr(popUpOverlay, 3, FPS);
  const popGolden = mainFormula(3, popUpOverlay.start);
  assert.equal(popStr, popGolden,
    `pop-up sequence without frames must equal main formula.\n  got:      "${popStr}"\n  expected: "${popGolden}"`);

  // Move WITH frames: must have tpad and NOT equal main formula (new behaviour)
  const moveStr = sequenceFilterStr(moveOverlay, 4, FPS);
  assert.ok(
    moveStr.includes('tpad=stop_mode=clone'),
    `move sequence with frames must include tpad; got: "${moveStr}"`,
  );
  assert.notEqual(moveStr, mainFormula(4, moveOverlay.start),
    'move sequence with frames must differ from main formula (tpad added)');

  // The tpad duration is (end-start) - frames/FPS = 2.5 - 12/30 = 2.5 - 0.4 = 2.1s
  const expectedHold = ((moveOverlay.end - moveOverlay.start) - moveOverlay.sequence.frames / FPS).toFixed(3);
  assert.ok(
    moveStr.includes(`stop_duration=${expectedHold}`),
    `tpad duration must be ${expectedHold}s; got: "${moveStr}"`,
  );
});

// ── Item 3: real renderContent with buildMoveSpoken (no hand-built spoken) ───

const hasFfmpeg = Boolean(ffmpegVersion());

// Word timing generator (same approach as moves-real-director.test.js)
function makeTranscript(narrations) {
  const WDUR = 0.35; const WGAP = 0.08; const SGAP = 0.4;
  let t = 0.2;
  const words = [];
  for (const nar of narrations) {
    for (const tok of nar.trim().split(/\s+/).filter(Boolean)) {
      words.push({ text: tok, start: t, end: t + WDUR });
      t += WDUR + WGAP;
    }
    t += SGAP;
  }
  return words;
}

test(
  'moves render: renderContent writes move frames and moveWords comes from buildMoveSpoken (not hand-built)',
  { skip: !hasFfmpeg && 'ffmpeg not installed', timeout: 300_000 },
  async (t) => {
    ensureDataDirs();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-e2e-'));
    t.after(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

    // Generate a tiny 1080×1920 black video (3 s, silence audio) — the "camera clip"
    const presenterFile = path.join(tmpDir, 'presenter.mp4');
    execSync(
      `ffmpeg -y -f lavfi -i color=c=black:size=1080x1920:r=30 -f lavfi -i anullsrc=r=44100:cl=mono ` +
      `-t 3 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest "${presenterFile}"`,
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(presenterFile), 'presenter video must be generated');

    // Narrations that the director will attach moves to (ordinals trigger step-card)
    const narrations = [
      'Pehla step mein GitHub account banao.',
      'Doosra step mein code likhna shuru karo.',
      'Teesra step mein CI/CD pipeline set karo.',
    ];

    // Set up DB
    const db = freshDb('mv-e2e-render');
    settingsFor(db, {
      production: { motion: 'none', voice: { provider: 'sapi' } },
      hardware: { x264Preset: 'ultrafast' },
      review: { humanOnly: false },
    });

    const item = createContentItem(db, { title: 'Moves E2E render', series: 'ai-in-30', pillar: 'tutorial' });
    const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
    const scenes = narrations.map((narration, i) => ({
      ...source.scenes[0], id: `p${i + 1}`,
      role: ['hook', 'context', 'cta'][i],
      narration, claimIds: [], delivery: undefined,
    }));

    // Insert presenter_video asset with a pre-saved transcript so render.js uses
    // the saved words directly (no ASR on the silence track) — word timings flow
    // into buildMoveSpoken without any hand-built spoken list in this test.
    const transcriptWords = makeTranscript(narrations);
    const assetId = newId('ast');
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights,
         voice_consent, privacy_checked, content_id, meta_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      assetId, 'presenter_video', presenterFile, 'presenter.mp4',
      'deadbeef', 'user_upload', 'owned', 1, 1, item.id,
      JSON.stringify({ transcript: { source: 'asr', method: 'asr', words: transcriptWords } }),
      nowIso(),
    );

    const version = addVersion(db, item.id,
      {
        ...source, scenes, claims: [],
        presenter: { mode: 'camera', assetId, focusY: 0.4, layout: 'face' },
      },
      { createdBy: 'test' },
    );

    // Suggest → save → approve via HTTP
    const server = makeServer(db);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
    const ep = `/api/content/${item.id}/moves`;

    const suggestRes = await httpReq(server, 'POST', `${ep}/suggest`, { versionId: version.id });
    assert.equal(suggestRes.status, 200, `suggest must return 200; got ${suggestRes.status}`);
    const suggestions = suggestRes.json?.data?.suggestions ?? [];
    assert.ok(suggestions.length > 0, 'director must produce suggestions for ordinal narrations');

    const saveRes = await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: suggestions });
    assert.equal(saveRes.status, 200, `save must succeed; got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error)}`);

    const approveRes = await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });
    assert.equal(approveRes.status, 200, `approve must succeed; got ${approveRes.status}: ${JSON.stringify(approveRes.json?.error)}`);

    // Run renderContent — the spoken list for moves comes from buildMoveSpoken inside render.js,
    // NOT from a hand-built array in this test.
    const settings = settingsFor(db);
    const renderResult = await renderContent({ db, secrets: null, settings, contentId: item.id });
    assert.ok(renderResult?.renderId, 'renderContent must return a renderId');

    // Check render results
    const render = db.get('SELECT * FROM renders WHERE id = ?', renderResult.renderId);
    assert.ok(render, 'render row must exist in DB');
    assert.equal(render.status, 'succeeded', `render must succeed; got status=${render.status}`);

    // Assert move frames were written to the render dir
    const renderDir = render.dir;
    assert.ok(renderDir && fs.existsSync(renderDir), 'render dir must exist');
    const allFiles = fs.readdirSync(renderDir);
    const moveFiles = allFiles.filter(f => f.startsWith('mv_'));
    assert.ok(
      moveFiles.length > 0,
      `move frame PNGs must exist in render dir (mv_*.png); found: ${allFiles.slice(0, 15).join(', ')}`,
    );

    // Assert moveWords came from buildMoveSpoken (not hand-built) — render stores them in timings_json
    const timings = JSON.parse(render.timings_json ?? '{}');
    assert.ok(
      Array.isArray(timings.moveWords) && timings.moveWords.length > 0,
      `timings_json.moveWords must be populated by buildMoveSpoken after render; got: ${JSON.stringify(timings.moveWords ?? null)}`,
    );

    // Assert overlay appears at the anchored word's time: the first move's word anchor
    // (wordIdx=0 → "Pehla" at ~0.2s) must show up somewhere in the move overlays.
    // We verify the first moveWord's start is finite and > 0.
    const firstWord = timings.moveWords[0];
    assert.ok(
      Number.isFinite(firstWord?.start) && firstWord.start >= 0,
      `first moveWord must have a finite start time; got: ${JSON.stringify(firstWord)}`,
    );
  },
);
