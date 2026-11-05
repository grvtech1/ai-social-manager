// apple-toggles real user path, our own stricter version (the acceptance AT-150 filters overlays by a field
// they do not have, so its file loop never runs). Goes through the real routes and the real render:
//   suggest -> save -> approve -> renderMoveOverlays -> PNG frames on disk.
// Checks: the overlay IS the apple-toggles move, ticks follow the spoken ON words, the frame count matches the
// duration, and every written frame is the picture for its own time (the second switch flips at its tick).

import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const { styleTokens } = await import('../src/moves/shared/motion.js');
const { svgToPngAsync } = await import('../src/media/slides.js');
const { renderMoveOverlays } = await import('../src/moves/index.js');
const { move } = await import('../src/moves/lib/apple-toggles.js');
const { createRouter, fail: httpFail, send } = await import('../src/web/http.js');
const { registerMoves } = await import('../src/web/api-moves.js');
const { paths } = await import('../src/config.js');
const { newId, nowIso } = await import('../src/core/util.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea } = await import('../src/scripting/template.js');
const { getIdea } = await import('../src/research/ideas.js');

const FPS = 30;

function fixture(testName, narrationS2) {
  const db = freshDb(testName);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'AT real path 2', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = [
    { ...source.scenes[0], id: 's1', role: 'hook', narration: 'Aaj security settings ke baare mein baat karenge.', claimIds: [], delivery: undefined }, // hinglish-ok: test narration
    { ...source.scenes[0], id: 's2', role: 'context', narration: narrationS2, claimIds: [], delivery: undefined },
    { ...source.scenes[0], id: 's3', role: 'cta', narration: 'Subscribe karo aur bell icon dabao.', claimIds: [], delivery: undefined }, // hinglish-ok: test narration
  ];
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
    { createdBy: 'test' });
  const WDUR = 0.35, WGAP = 0.08, SGAP = 0.4;
  let t0 = 0.2;
  const words = [];
  for (const sc of scenes) {
    for (const tok of sc.narration.trim().split(/\s+/).filter(Boolean)) {
      words.push({ text: tok, start: t0, end: t0 + WDUR });
      t0 += WDUR + WGAP;
    }
    t0 += SGAP;
  }
  db.run(
    `INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,meta_json,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    newId('ast'), 'presenter_video', '/fake/clip.mp4', 'clip.mp4', 'abc01', 'user_upload', 'owned', 1, 1, item.id,
    JSON.stringify({ transcript: { source: 'asr', method: 'asr', words } }), nowIso());
  return { db, item, version, words };
}

function makeServer(db) {
  const router = createRouter();
  registerMoves(router, {
    db,
    getSettings: () => settingsFor(db),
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

function call(server, method, pathname, body = null) {
  const port = server.address().port;
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'test-csrf' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* not json */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// Two toggles about 5 s apart: the second flip must land 5 s after the first, not 0.9 s.
// hinglish-ok: spoken narration is Hinglish content ("X ON karo")
const NARRATION = '2FA ON karo. Yeh bahut zaroori hai kyunki hacker password chura lete hain, isliye aur VPN ON karo.';

test('AT-RP-01 real path: suggest -> save -> approve -> render writes the apple-toggles frames at the spoken times', async (t) => {
  const { db, item, version, words } = fixture('at-real-path-2', NARRATION);
  const server = makeServer(db);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  const id = encodeURIComponent(item.id);

  // suggest: the card is the apple-toggles move, rows are the spoken labels, ticks follow the ON words.
  const sug = await call(server, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.equal(sug.status, 200, JSON.stringify(sug.json));
  const suggestions = sug.json?.data?.suggestions ?? [];
  const card = suggestions.find((s) => s.move === 'apple-toggles');
  assert.ok(card, `no apple-toggles suggestion; got [${suggestions.map((s) => s.move).join(', ')}]`);
  assert.deepEqual(card.params.rows, ['2FA', 'VPN']);
  assert.ok(card.params.ticks[1] > card.params.ticks[0], 'ticks must be ascending');
  const onWords = words.filter((w) => w.text === 'ON');
  assert.equal(onWords.length, 2);
  const spokenGap = onWords[1].start - onWords[0].start;
  assert.ok(Math.abs((card.params.ticks[1] - card.params.ticks[0]) - spokenGap) < 0.05,
    `tick gap ${card.params.ticks[1] - card.params.ticks[0]} must equal the spoken ON gap ${spokenGap}`);
  assert.ok(spokenGap > 3, 'the fixture must have a real gap between the two ON words');
  assert.ok(card.duration <= 10, `card duration ${card.duration} must fit the 10 s render cap`);

  // save + approve
  const save = await call(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves: suggestions });
  assert.equal(save.status, 200, JSON.stringify(save.json?.error));
  const approve = await call(server, 'POST', `/api/content/${id}/moves/approve`, { versionId: version.id });
  assert.equal(approve.status, 200, JSON.stringify(approve.json?.error));

  // render
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-rp2-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp clean-up */ } });
  const spoken = { words: words.map((w, i) => ({ ...w, idx: i })) };
  const { overlays } = await renderMoveOverlays(db, version.id, dir, null, spoken, {});

  const ov = overlays.find((o) => o.moveId === card.uid);
  assert.ok(ov, `the render must contain the overlay of move ${card.uid}; got ${JSON.stringify(overlays.map((o) => o.moveId))}`);
  assert.ok(ov.sequence?.pattern?.includes('%04d'), 'overlay is a PNG sequence');

  // frame count = every frame of the duration + one hold frame
  const d = ov.end - ov.start;
  assert.ok(d > 3 && d <= 10, `overlay duration ${d}`);
  assert.equal(ov.sequence.frames, Math.ceil(d * FPS) + 1, 'frame count must match the duration');
  const prefix = ov.sequence.pattern.split('%04d')[0];
  const written = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && /_\d{4}\.png$/.test(f)).sort();
  assert.equal(written.length, ov.sequence.frames, 'every frame is on disk');
  const fileAt = (i) => fs.readFileSync(path.join(dir, ov.sequence.pattern.replace('%04d', String(i).padStart(4, '0'))));

  // each file is the picture for ITS time (so nothing was cut out of the clip) and the switch flips at the tick
  const params = { ...move.defaults, ...card.params };
  const tokens = styleTokens({});
  const expectAt = (i) => svgToPngAsync(move.frame(i / FPS, d, params, tokens));
  const tick1 = card.params.ticks[1];
  const before = Math.floor(tick1 * FPS) - 2;
  const after = Math.ceil((tick1 + 0.2) * FPS) + 2;
  for (const i of [0, 5, Math.floor(tick1 * FPS / 2), before, after, ov.sequence.frames - 3]) {
    assert.ok(Buffer.compare(fileAt(i), await expectAt(i)) === 0,
      `written frame ${i} must be the picture for t=${(i / FPS).toFixed(2)} s`);
  }
  assert.ok(Buffer.compare(fileAt(before), fileAt(after)) !== 0, 'the second switch must change between before and after its tick');
});
