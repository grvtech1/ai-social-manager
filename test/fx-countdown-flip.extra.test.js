// Extra tests for countdown-flip (our own additions; the acceptance file is written by someone else and is not edited).
// Covers: spoken 3-2-1 flip times in the director, the editor (text-line) path for flipTimes through the real
// save route, numeral size from a real render, numeral contrast, the optional label, and flip-time validation.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const { styleTokens } = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');
const { fontPaths } = await import('../src/media/fonts.js');
const { proposeInstances } = await import('../src/moves/director/rules.js');
const { move } = await import('../src/moves/lib/countdown-flip.js');
const { createRouter, fail: httpFail, send } = await import('../src/web/http.js');
const { registerMoves } = await import('../src/web/api-moves.js');
const { paths } = await import('../src/config.js');
const { newId, nowIso } = await import('../src/core/util.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea } = await import('../src/scripting/template.js');
const { getIdea } = await import('../src/research/ideas.js');

const BLUE = styleTokens(cardStyle('blue'));
const PINK = styleTokens(cardStyle('pink'));
const NEO = styleTokens(cardStyle('neo'));
const STYLES = [['blue', BLUE], ['pink', PINK], ['neo', NEO]];
const FPS = 30;

const render = (svg) => new Resvg(svg, {
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
}).render();

// ── helpers ───────────────────────────────────────────────────────────────────
const mk = (text, start, idx) => ({ text, start, end: start + 0.3, idx });

function relLuminance(hex) {
  const c = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [hi, lo] = [relLuminance(a), relLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// ── director: spoken 3-2-1 ────────────────────────────────────────────────────
test('CF director: "countdown 3 2 1" gives flip times from the spoken words and a fitting duration', () => {
  const words = [mk('countdown', 1.0, 0), mk('3', 1.5, 1), mk('2', 2.4, 2), mk('1', 3.3, 3), mk('go', 4.0, 4)];
  const hit = proposeInstances([{ id: 's1', words }], words).find((p) => p.move === 'countdown-flip');
  assert.ok(hit, 'countdown-flip proposed');
  assert.strictEqual(hit.params.from, 3);
  // "2" is spoken 1.4 s after "countdown", "1" 2.3 s after; each flip starts 5 frames before its word.
  assert.deepStrictEqual(hit.params.flipTimes, [1.233, 2.133]);
  assert.ok(hit.duration >= 2.3 + 0.8, `clip must hold the last number: ${hit.duration}`);
  assert.deepStrictEqual(move.validate(hit.params), { ok: true });
  // The new number is on screen when it is spoken, the old one before.
  const clipT = (w) => w.start - words[0].start;
  const showing = (t) => [...move.frame(t, hit.duration, hit.params, BLUE).matchAll(/<text\b[^>]*>(\d)<\/text>/g)].map((m) => m[1]);
  assert.ok(showing(clipT(words[2]) - 0.1).every((x) => x === '3'), 'still 3 just before "2" is spoken');
  assert.ok(showing(clipT(words[2]) + 0.05).every((x) => x === '2'), '2 shows as "2" is spoken');
  assert.ok(showing(clipT(words[3]) + 0.05).every((x) => x === '1'), '1 shows as "1" is spoken');
});

test('CF director: spoken numbers too close together (< 0.3 s) fall back to the default spacing', () => {
  const words = [mk('countdown', 1.0, 0), mk('3', 1.5, 1), mk('2', 1.7, 2), mk('1', 1.9, 3)];
  const hit = proposeInstances([{ id: 's1', words }], words).find((p) => p.move === 'countdown-flip');
  assert.ok(hit);
  assert.strictEqual(hit.params.flipTimes, undefined);
});

test('CF director: "countdown 3 1" (not a full spoken count) does not invent flip times', () => {
  const words = [mk('countdown', 1.0, 0), mk('3', 1.5, 1), mk('1', 2.5, 2)];
  const hit = proposeInstances([{ id: 's1', words }], words).find((p) => p.move === 'countdown-flip');
  assert.ok(hit);
  assert.strictEqual(hit.params.from, 3);
  assert.strictEqual(hit.params.flipTimes, undefined);
});

// ── validate: flip times ──────────────────────────────────────────────────────
test('CF validate: flipTimes as text lines from the editor, empty list, bad order and overlap', () => {
  assert.ok(move.validate({ from: 3, flipTimes: ['1.0', '2.2'] }).ok, 'numeric strings are accepted');
  assert.ok(move.validate({ from: 3, flipTimes: [] }).ok, 'an empty list means default spacing');
  assert.ok(move.validate({ from: 3, label: '' }).ok, 'an empty label means no label');
  assert.ok(!move.validate({ from: 3, flipTimes: [2.0, 1.0] }).ok, 'descending is rejected');
  assert.ok(!move.validate({ from: 3, flipTimes: [1.0, 1.2] }).ok, 'flips closer than 0.3 s are rejected');
  assert.ok(!move.validate({ from: 3, flipTimes: ['a', 'b'] }).ok, 'non-numbers are rejected');
  assert.ok(!move.validate({ from: 3, flipTimes: 'x' }).ok, 'non-list is rejected');
  assert.ok(!move.validate({ from: 3, flipTimes: [0, 1.0] }).ok, 'zero is rejected');
  assert.ok(move.validate({ from: 1 }).ok && move.validate({ from: 1, flipTimes: [] }).ok);
});

test('CF frames: text-line flip times draw exactly like numeric ones', () => {
  const a = move.frame(1.1, 5, { from: 3, flipTimes: [1.0, 2.2] }, BLUE);
  const b = move.frame(1.1, 5, { from: 3, flipTimes: ['1.0', '2.2'] }, BLUE);
  assert.strictEqual(a, b);
});

test('CF frames: from=1 shows "1" for the whole clip and never flips', () => {
  for (const t of [0.5, 1.5, 2.5]) {
    const svg = move.frame(t, 3.5, { from: 1 }, BLUE);
    assert.deepStrictEqual([...svg.matchAll(/<text\b[^>]*>(\d)<\/text>/g)].map((m) => m[1]), ['1', '1']);
  }
});

// ── spec line 1 from a real render ────────────────────────────────────────────
test('CF spec — numeral is 62% of the card height and centred on the hinge (real render)', () => {
  // t=1.2 s: float is at zero, no flip yet (flips at 5 s and 6 s).
  const svg = move.frame(1.2, 8, { from: 3, flipTimes: [5, 6] }, BLUE);
  const img = render(svg);
  const { pixels, width, height } = img;
  assert.strictEqual(width, 324);
  assert.strictEqual(height, 410);
  let minY = height; let maxY = -1;
  for (let y = 12; y < height; y += 1) {            // skip the 6 px accent bar
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (pixels[i] > 235 && pixels[i + 1] > 235 && pixels[i + 2] > 235 && pixels[i + 3] > 200) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const h = maxY - minY + 1;
  assert.ok(Math.abs(h - 0.62 * 410) <= 8, `numeral height ${h}px, want about ${(0.62 * 410).toFixed(0)}px`);
  assert.ok(Math.abs((minY + maxY) / 2 - 205) <= 4, `numeral centre ${(minY + maxY) / 2}px, want about 205px`);
});

test('CF spec — numeral contrast is at least 4.5:1 on all three styles', () => {
  for (const [id, tok] of STYLES) {
    const svg = move.frame(1.2, 8, { from: 3, flipTimes: [5, 6] }, tok);
    const text = svg.match(/<text\b[^>]*fill="(#[0-9A-Fa-f]{6})"[^>]*>3<\/text>/);
    const face = svg.match(/<rect x="0" y="0" width="324" height="410" fill="(#[0-9A-Fa-f]{6})"\/>/);
    assert.ok(text && face, `${id}: numeral and face colours found`);
    assert.ok(contrast(text[1], face[1]) >= 4.5, `${id}: contrast ${contrast(text[1], face[1]).toFixed(2)}`);
  }
});

test('CF spec — hinge sits at the card middle and the card stays inside its box in every style', () => {
  for (const [id, tok] of STYLES) {
    const s = move.size({ from: 3 }, tok);
    const svg = move.frame(1.2, 8, { from: 3, flipTimes: [5, 6] }, tok);
    assert.ok(svg.includes(`width="${s.w}" height="${s.h}"`), `${id}: svg box equals size()`);
    assert.ok(/<rect x="0" y="203" width="324" height="4" fill="#05060F"\/>/.test(svg), `${id}: 4 px hinge centred at y=205`);
  }
});

// ── label ─────────────────────────────────────────────────────────────────────
test('CF label: shown under the card, text >= 28px, pill inside the box for the longest label', () => {
  const longest = 'Teen kaam aur result'; // 20 characters; hinglish-ok: on-video label sample
  for (const label of ['steps', 'Teen kaam', longest]) {  // hinglish-ok: on-video label sample
    for (const [id, tok] of STYLES) {
      const params = { from: 3, label, flipTimes: [5, 6] };
      const s = move.size(params, tok);
      const svg = move.frame(1.2, 8, params, tok);
      assert.ok(svg.includes(`>${label}</text>`), `${id}: label drawn`);
      for (const m of svg.matchAll(/font-size="([0-9.]+)"/g)) assert.ok(Number(m[1]) >= 28);
      const pill = svg.match(/<rect x="([-0-9.]+)" y="422" width="(\d+)"/);
      assert.ok(pill, `${id}: label pill found`);
      assert.ok(Number(pill[1]) >= 0 && Number(pill[1]) + Number(pill[2]) <= s.w, `${id}: pill inside the box (${pill[1]}+${pill[2]} <= ${s.w})`);
      assert.ok(render(svg).height === s.h);
    }
  }
});

// ── editor path: text lines in, array out, through the real save route ───────
function fixture(name, midNarration) {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'CF extra', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const narrations = ['Aaj ek powerful technique seekhoge.', midNarration, 'Subscribe karo aur notification bell dabao.']; // hinglish-ok: Hinglish narration sample
  const roles = ['hook', 'context', 'cta'];
  const scenes = narrations.map((narration, i) => ({ ...source.scenes[0], id: `s${i + 1}`, role: roles[i], narration, claimIds: [], delivery: undefined }));
  const version = addVersion(db, item.id, {
    ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' },
  }, { createdBy: 'test' });
  // 0.43 s per word (so spoken counts are 0.43 s apart), 0.4 s between scenes.
  let t0 = 0.2;
  const words = [];
  for (const n of narrations) {
    for (const tok of n.trim().split(/\s+/).filter(Boolean)) { words.push({ text: tok, start: t0, end: t0 + 0.35 }); t0 += 0.43; }
    t0 += 0.4;
  }
  db.run(
    `INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,meta_json,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    newId('ast'), 'presenter_video', '/fake/clip.mp4', 'clip.mp4', 'cfx01', 'user_upload', 'owned', 1, 1, item.id,
    JSON.stringify({ transcript: { source: 'asr', method: 'asr', words } }), nowIso(),
  );
  return { db, item, version };
}

function server(db) {
  const router = createRouter();
  registerMoves(router, {
    db, getSettings: () => settingsFor(db),
    libDir: path.join(paths.root, 'src/moves/lib'), sharedDir: path.join(paths.root, 'src/moves/shared'), resolveMove: null,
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

function call(srv, method, pathname, body = null) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'test-csrf' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = http.request({ host: '127.0.0.1', port: srv.address().port, path: pathname, method, headers }, (res) => {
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

test('CF editor path: suggest gives spoken flip times; the editor sends text lines; save keeps them as a valid list', async (t) => {
  // "countdown 3 2 1" spoken 0.43 s apart.
  const { db, item, version } = fixture('cf-extra-editor', 'Dekho countdown 3 2 1 shuru'); // hinglish-ok: Hinglish narration sample
  const srv = server(db);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }));
  const id = encodeURIComponent(item.id);

  const sug = await call(srv, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.strictEqual(sug.status, 200);
  const hit = (sug.json?.data?.suggestions ?? []).find((s) => s.move === 'countdown-flip');
  assert.ok(hit, 'countdown-flip suggested');
  assert.strictEqual(hit.params.from, 3);
  assert.strictEqual(hit.params.flipTimes.length, 2, `spoken flip times reach the editor: ${JSON.stringify(hit.params)}`);

  // The editor form sends the list field as text lines and a blank label.
  const edited = { ...hit, params: { from: 3, label: '', flipTimes: hit.params.flipTimes.join('\n') } };
  const save = await call(srv, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves: [edited] });
  assert.strictEqual(save.status, 200, JSON.stringify(save.json?.error));
  const row = db.get('SELECT moves_json FROM move_timelines WHERE content_id = ? AND version_id = ?', item.id, version.id);
  const stored = JSON.parse(row.moves_json).find((m) => m.move === 'countdown-flip');
  assert.ok(Array.isArray(stored.params.flipTimes) && stored.params.flipTimes.length === 2);
  assert.deepStrictEqual(move.validate(stored.params), { ok: true });

  // A bad edit (wrong count) is refused, not saved.
  const bad = { ...hit, params: { from: 3, flipTimes: '1.0' } };
  const refused = await call(srv, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves: [bad] });
  assert.notStrictEqual(refused.status, 200, 'wrong number of flip times is refused');
});
