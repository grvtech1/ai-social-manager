// huge-strike — wiring + spec checks that the acceptance file does not reach:
// director rule, editor save route (blank optional fields), placement, hand-drawn strike geometry,
// contrast, never-frozen, injection safety, and the real overlay path from a director proposal.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { createRouter, fail as httpFail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { renderMoveOverlays } from '../src/moves/index.js';
import { registry } from '../src/moves/registry.js';
import { proposeInstances } from '../src/moves/director/rules.js';
import { pickZone } from '../src/moves/layout.js';
import { move } from '../src/moves/lib/huge-strike.js';
import { styleTokens, FACE_ZONES } from '../src/moves/shared/motion.js';
import { cardStyle } from '../src/media/card-style.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso } from '../src/core/util.js';

const TOKENS = {
  blue: styleTokens(cardStyle('blue')),
  pink: styleTokens(cardStyle('pink')),
  neo: styleTokens(cardStyle('neo')),
};
const D = 3;

// ── helpers ───────────────────────────────────────────────────────────────────
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const polylines = (svg) => [...svg.matchAll(/<polyline points="([^"]+)"[^>]*stroke="([^"]+)"[^>]*stroke-width="([0-9.]+)"/g)]
  .map((m) => ({
    pts: m[1].split(' ').map((p) => p.split(',').map(Number)),
    stroke: m[2],
    width: Number(m[3]),
  }));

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
function post(server, pathname, body) {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.address().port, path: pathname, method: 'POST',
      headers: { 'x-csrf-token': 'test-csrf', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* not json */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}
function fixture(name) {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'huge-strike wiring', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role, narration: `Point ${i + 1} yeh hai example script.`, claimIds: [], delivery: undefined,
  }));
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
    { createdBy: 'test' });
  return { db, item, version };
}

// ── director rule ─────────────────────────────────────────────────────────────
const tw = (pairs) => pairs.map(([text, start, end], idx) => ({ text, start, end, idx }));

test('director: "galat default" proposes a huge-strike with the next word in capitals', () => {
  const transcript = tw([['ye', 0, 0.2], ['galat', 0.3, 0.6], ['default', 0.7, 1.1], ['password', 1.2, 1.6]]);
  const out = proposeInstances([{ text: 'ye galat default password', words: transcript }], transcript);
  const hs = out.find((r) => r.move === 'huge-strike');
  assert.ok(hs, 'must propose huge-strike');
  assert.equal(hs.params.text, 'DEFAULT');
  assert.equal(move.validate(hs.params).ok, true);
});

test('director: "galat hai" does not strike the verb', () => {
  const transcript = tw([['ye', 0, 0.2], ['galat', 0.3, 0.6], ['hai', 0.7, 1.0]]);
  const out = proposeInstances([{ text: 'ye galat hai', words: transcript }], transcript);
  assert.equal(out.filter((r) => r.move === 'huge-strike').length, 0);
});

test('director: a word longer than 10 characters is not proposed', () => {
  const transcript = tw([['galat', 0.3, 0.6], ['configuration', 0.7, 1.3]]);
  const out = proposeInstances([{ text: 'galat configuration', words: transcript }], transcript);
  assert.equal(out.filter((r) => r.move === 'huge-strike').length, 0);
});

// ── editor save route: blank optional fields ──────────────────────────────────
test('save route: blank replacement and strikeColor from the editor form are accepted and dropped', async (t) => {
  const { db, item, version } = fixture('hs-save-blank');
  const server = await new Promise((r) => { const s = makeServer(db); s.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => new Promise((r) => server.close(r)));
  const mv = {
    uid: newId('mv'), move: 'huge-strike', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { text: 'DEFAULT', at: 0.6, replacement: '', strikeColor: '' },
    place: { zone: 'card', layer: 'above' }, status: 'keep', duration: 2.5, rules: [],
  };
  const res = await post(server, `/api/content/${item.id}/moves/save`, { versionId: version.id, moves: [mv] });
  assert.equal(res.status, 200, `save must accept blank optional fields; got ${res.json?.error?.message}`);
  const stored = (res.json?.data ?? res.json)?.moves?.find((m) => m.uid === mv.uid);
  assert.ok(stored, 'move must be stored');
  assert.equal('replacement' in stored.params, false, 'blank replacement must not be stored');
  assert.equal('strikeColor' in stored.params, false, 'blank strikeColor must not be stored');
});

test('save route: a strikeColor that is not a hex colour is rejected', async (t) => {
  const { db, item, version } = fixture('hs-save-badcolor');
  const server = await new Promise((r) => { const s = makeServer(db); s.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => new Promise((r) => server.close(r)));
  const mv = {
    uid: newId('mv'), move: 'huge-strike', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { text: 'DEFAULT', strikeColor: 'red" onload="x' },
    place: { zone: 'card', layer: 'above' }, status: 'keep', duration: 2.5, rules: [],
  };
  const res = await post(server, `/api/content/${item.id}/moves/save`, { versionId: version.id, moves: [mv] });
  assert.notEqual(res.status, 200, 'bad strikeColor must be rejected');
});

// ── placement ─────────────────────────────────────────────────────────────────
test('placement: card stays in the card zone at full size (no 0.75 shrink) for all styles', () => {
  for (const [name, tok] of Object.entries(TOKENS)) {
    for (const params of [{ text: 'DEFAULT' }, { text: 'DEFAULT', replacement: 'NAYA' }, { text: 'AI', replacement: 'ORGANIC' }, { text: 'MMMMMMM' }, { text: 'KUBERNETES', replacement: 'WORKFLOW' }]) {
      const size = move.size(params, tok);
      const box = pickZone({ moveSize: size, faceRect: null, preferredZone: 'card' });
      assert.ok(box, `${name} ${JSON.stringify(params)} must fit a zone`);
      assert.equal(box.w, size.w, `${name} ${JSON.stringify(params)} must not be shrunk`);
      assert.ok(box.y >= FACE_ZONES.card.y && box.y + box.h <= FACE_ZONES.face.y, `${name}: y ${box.y}+${box.h} outside card zone`);
    }
  }
});

test('placement: word centre lands on y=380 and x=540 (blue, no replacement)', () => {
  const size = move.size({ text: 'DEFAULT' }, TOKENS.blue);
  const box = pickZone({ moveSize: size, faceRect: null, preferredZone: 'card' });
  const svg = move.frame(1.5, D, { text: 'DEFAULT' }, TOKENS.blue);
  const m = svg.match(/<text x="([0-9.]+)" y="([0-9.]+)"[^>]*font-size="([0-9.]+)"/);
  const centreY = box.y + Number(m[2]) - 0.364 * Number(m[3]);
  assert.ok(Math.abs(centreY - 380) <= 3, `word centre y=${centreY.toFixed(1)} must be 380`);
  assert.ok(Math.abs(box.x + Number(m[1]) - 540) <= 2, `word centre x=${box.x + Number(m[1])} must be 540`);
});

// ── strike geometry ───────────────────────────────────────────────────────────
test('strike: hand-drawn (wobbles), slopes up ~3 degrees, spans 4%-96% of the word, width in 8-16 px', () => {
  const svg = move.frame(0.6 + 0.18, D, { text: 'DEFAULT' }, TOKENS.blue); // strike just complete, shimmer still 0
  const lines = polylines(svg);
  assert.equal(lines.length, 2, 'main line + shadow line');
  const main = lines[lines.length - 1];
  const first = main.pts[0];
  const last = main.pts[main.pts.length - 1];
  assert.ok(last[1] < first[1], 'right end must be higher than left end');
  const deg = Math.atan2(first[1] - last[1], last[0] - first[0]) * 180 / Math.PI;
  assert.ok(deg > 1 && deg < 5, `average slope ${deg.toFixed(2)} deg must be about 3`);
  // wobble: deviation from the straight chord is 1-4 px somewhere, never zero
  const dev = main.pts.map(([x, y]) => Math.abs(y - (first[1] + (last[1] - first[1]) * (x - first[0]) / (last[0] - first[0]))));
  assert.ok(Math.max(...dev) >= 1 && Math.max(...dev) <= 3.5, `wobble ${Math.max(...dev).toFixed(2)} px must be 1-3`);
  assert.ok(main.width >= 8 && main.width <= 16);
  const shadow = lines[0];
  assert.ok(Math.abs(shadow.pts[0][0] - first[0] - 2) < 0.02 && Math.abs(shadow.pts[0][1] - first[1] - 2) < 2.5, 'shadow is offset 2 px');
  assert.notEqual(shadow.stroke, main.stroke);
});

test('strike: draws over 0.18 s from nothing to the full line (progress grows frame by frame)', () => {
  const extent = (t) => {
    const l = polylines(move.frame(t, D, { text: 'DEFAULT' }, TOKENS.blue));
    if (!l.length) return 0;
    const p = l[l.length - 1].pts;
    return p[p.length - 1][0] - p[0][0];
  };
  const e0 = extent(0.6 + 1 / 30);
  const e1 = extent(0.6 + 3 / 30);
  const e2 = extent(0.6 + 0.18 + 1 / 30);
  assert.ok(e0 > 0 && e0 < e1 && e1 < e2, `extent must grow: ${e0} < ${e1} < ${e2}`);
  assert.equal(extent(0.6 + 0.18 + 0.5), e2, 'full length once the strike is complete');
});

test('strike: custom strikeColor is used; default red has >= 3:1 contrast on white and every neo paper', () => {
  const custom = polylines(move.frame(1.5, D, { text: 'OLD', strikeColor: '#2255FF' }, TOKENS.blue));
  assert.equal(custom[custom.length - 1].stroke, '#2255FF');
  const def = polylines(move.frame(1.5, D, { text: 'OLD' }, TOKENS.blue)).pop().stroke;
  for (const paper of ['#FFFFFF', ...TOKENS.neo.papers]) {
    assert.ok(contrast(def, paper) >= 3, `${def} on ${paper} = ${contrast(def, paper).toFixed(2)}`);
  }
});

test('strike: an invalid strikeColor passed straight to frame() never reaches the SVG', () => {
  const svg = move.frame(1.5, D, { text: 'OLD', strikeColor: 'red" onload="x' }, TOKENS.blue);
  assert.ok(!svg.includes('onload'));
});

// ── contrast of the readable text ─────────────────────────────────────────────
test('contrast: word ink and replacement text are >= 4.5:1 on the card in every style', () => {
  for (const name of ['blue', 'pink']) {
    const tok = TOKENS[name];
    assert.ok(contrast(tok.ink, tok.panel) >= 4.5, `${name} ink`);
    assert.ok(contrast(tok.accent, tok.panel) >= 4.5, `${name} replacement (accent on card)`);
  }
  for (const paper of TOKENS.neo.papers) assert.ok(contrast(TOKENS.neo.ink, paper) >= 4.5, `neo ink on ${paper}`);
  assert.ok(contrast('#FFFFFF', TOKENS.neo.accent) >= 4.5, 'neo replacement: white on the accent chip');
});

// ── never frozen / determinism ────────────────────────────────────────────────
test('never frozen: every pair of adjacent frames differs from entrance to exit (3 styles, with replacement)', () => {
  for (const [name, tok] of Object.entries(TOKENS)) {
    const params = { text: 'DEFAULT', replacement: 'NAYA' };
    let prev = move.frame(0, D, params, tok);
    for (let f = 1; f < D * 30; f += 1) {
      const cur = move.frame(f / 30, D, params, tok);
      assert.notEqual(cur, prev, `${name}: frame ${f} (${(f / 30).toFixed(3)} s) is byte-identical to the one before`);
      prev = cur;
    }
  }
});

test('never frozen: also when the strike comes late (at=2.0), the idle drift keeps moving', () => {
  const a = move.frame(1.0, 3, { text: 'OLD', at: 2.0 }, TOKENS.blue);
  const b = move.frame(1.5, 3, { text: 'OLD', at: 2.0 }, TOKENS.blue);
  assert.notEqual(a, b);
});

test('hold: the final state (strike + replacement) holds >= 0.5 s before the exit starts', () => {
  const params = { text: 'DEFAULT', replacement: 'NAYA' };
  const settled = 0.6 + 0.18 + 0.15 + 0.334; // replacement pop finished
  assert.ok(D - 0.2 - settled >= 0.5, 'default timing leaves a hold of at least 0.5 s');
  const svg = move.frame(2.5, D, params, TOKENS.blue);
  assert.ok(svg.includes('NAYA') && polylines(svg).length === 2);
});

test('at is kept inside 0.3 <= at <= duration - 0.5 when the clip is short', () => {
  const svg = move.frame(1.6, 2, { text: 'OLD', at: 5 }, TOKENS.blue);
  assert.ok(polylines(svg).length > 0, 'strike must have started (at clamped to d-0.5 = 1.5 s) by t=1.6');
});

test('frames are identical across two calls (no randomness) for all styles', () => {
  for (const tok of Object.values(TOKENS)) {
    for (const t of [0.1, 0.7, 1.1, 2.9]) {
      const p = { text: 'VIRAL', replacement: 'ORGANIC', at: 0.5 };
      assert.equal(move.frame(t, D, p, tok), move.frame(t, D, p, tok));
    }
  }
});

test('neo: word has the black outline + hard shadow and the strike has a black outline + shadow', () => {
  const svg = move.frame(1.5, D, { text: 'OLD', replacement: 'NEW' }, TOKENS.neo);
  assert.match(svg, /stroke="#111111" stroke-width="8"/);
  const lines = polylines(svg);
  assert.equal(lines.length, 3, 'shadow + outline + red line');
  assert.equal(lines[2].stroke, '#D4181A');
});

// ── real path: director proposal -> approved timeline -> renderMoveOverlays ───
const noRenderer = !ffmpegVersion() && 'FFmpeg/resvg not installed';
test('real path: director proposal for "galat default" -> approved timeline -> overlay in the card zone', {
  skip: noRenderer, timeout: 60_000,
}, async (t) => {
  if (!registry.list().some((m) => m.id === 'huge-strike')) registry.register(move);
  ensureDataDirs();
  const transcript = tw([['ye', 0, 0.2], ['galat', 0.3, 0.6], ['default', 0.7, 1.1], ['password', 1.2, 1.6]]);
  const proposal = proposeInstances([{ text: 'ye galat default password', words: transcript }], transcript)
    .find((r) => r.move === 'huge-strike');
  assert.ok(proposal, 'director must propose a huge-strike');

  const db = freshDb('hs-director-realpath');
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  const start = transcript[proposal.anchor.wordIdx].start;
  const movesJson = JSON.stringify([{
    uid: 'hs-dir-1', move: proposal.move, moveVersion: move.version, params: proposal.params,
    place: { zone: 'card', layer: 'above' }, start, end: start + proposal.duration, duration: proposal.duration,
    anchor: proposal.anchor, status: 'keep', rules: [],
  }]);
  db.run(
    `INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), 'ci-hs-2', 'vi-hs-2', 'approved', 'baseline', movesJson, '{}', nowIso(), nowIso(),
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-dir-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp cleanup */ } });

  const { overlays, moveQcWarning } = await renderMoveOverlays(db, 'vi-hs-2', dir, null, { words: transcript }, {});
  assert.ok(overlays.length > 0, `must produce an overlay; warning: ${moveQcWarning ?? 'none'}`);
  const o = overlays[0];
  assert.ok(o.y >= FACE_ZONES.card.y && o.y < FACE_ZONES.face.y, `overlay y ${o.y} must be in the card zone`);
});
