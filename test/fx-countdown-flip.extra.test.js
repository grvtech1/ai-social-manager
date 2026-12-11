// Extra tests for countdown-flip (our own additions; the acceptance file is written by someone else and is not edited).
// Covers: spoken 3-2-1 flip times in the director, the editor (text-line) path for flipTimes through the real
// save route, numeral size from a real render, numeral contrast, the optional label, and flip-time validation.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const { styleTokens } = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');
const { fontPaths, measure: fontMeasure } = await import('../src/media/fonts.js');
const { renderMoveOverlays } = await import('../src/moves/index.js');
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
// Layout (the card is drawn inset in the locked 324x410 box so the soft shadow has room and the pop overshoot stays inside).
const INSET_X = 14;
const INSET_TOP = 10;
const INSET_BOTTOM = 26;
const CARD_W = 324 - 2 * INSET_X;
const CARD_H = 410 - INSET_TOP - INSET_BOTTOM;
// Layout: the card is drawn inset in the locked 324x410 box, so the soft shadow has room and the pop overshoot
// (scale peaks at 1.029) stays inside the box.
const INSET_X = 14;
const INSET_TOP = 10;
const INSET_BOTTOM = 26;
const CARD_W = 324 - 2 * INSET_X;
const CARD_H = 410 - INSET_TOP - INSET_BOTTOM;

// `pixels` on a resvg result copies the whole buffer on every read, so read it once and keep it.
const render = (svg) => {
  const img = new Resvg(svg, {
    fitTo: { mode: 'original' },
    font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
  }).render();
  return { width: img.width, height: img.height, pixels: img.pixels };
};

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
  // The card is drawn INSET in the 324x410 box (room for the soft shadow); 62% is of the drawn card height.
  assert.ok(Math.abs(h - 0.62 * CARD_H) <= 6, `numeral height ${h}px, want about ${(0.62 * CARD_H).toFixed(0)}px (62% of ${CARD_H})`);
  assert.ok(Math.abs((minY + maxY) / 2 - (INSET_TOP + CARD_H / 2)) <= 4, `numeral centre ${(minY + maxY) / 2}px, want about ${INSET_TOP + CARD_H / 2}px`);
});

test('CF spec — numeral contrast is at least 4.5:1 on all three styles', () => {
  for (const [id, tok] of STYLES) {
    const svg = move.frame(1.2, 8, { from: 3, flipTimes: [5, 6] }, tok);
    const text = svg.match(/<text\b[^>]*fill="(#[0-9A-Fa-f]{6})"[^>]*>3<\/text>/);
    const face = svg.match(new RegExp(`<rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" fill="(#[0-9A-Fa-f]{6})"`));
    assert.ok(text && face, `${id}: numeral and face colours found`);
    assert.ok(contrast(text[1], face[1]) >= 4.5, `${id}: contrast ${contrast(text[1], face[1]).toFixed(2)}`);
  }
});

test('CF spec — hinge sits at the card middle and the card stays inside its box in every style', () => {
  for (const [id, tok] of STYLES) {
    const s = move.size({ from: 3 }, tok);
    const svg = move.frame(1.2, 8, { from: 3, flipTimes: [5, 6] }, tok);
    assert.ok(svg.includes(`width="${s.w}" height="${s.h}"`), `${id}: svg box equals size()`);
    const hinge = new RegExp(`<rect x="0" y="${CARD_H / 2 - 2}" width="${CARD_W}" height="4" fill="#05060F"/>`);
    assert.ok(hinge.test(svg), `${id}: 4 px hinge across the middle of the ${CARD_W}x${CARD_H} card`);
  }
});

// ── visual review fixes: soft shadow, stripe kept inside during the pop, label gap ───────────────────────────
const alphaAt = (img, x, y) => img.pixels[(y * img.width + x) * 4 + 3];
const rgbAt = (img, x, y) => [0, 1, 2].map((c) => img.pixels[(y * img.width + x) * 4 + c]);
const near = (a, b, tol = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test('CF visual: blue and pink draw the card inset in the box with a soft shadow under it', () => {
  for (const [id, tok] of [['blue', BLUE], ['pink', PINK]]) {
    const img = render(move.frame(1.2, 8, { from: 3, flipTimes: [5, 6] }, tok));
    assert.strictEqual(img.width, 324);
    assert.strictEqual(img.height, 410);
    const midY = INSET_TOP + Math.round(CARD_H / 2) + 30;
    assert.ok(alphaAt(img, 2, midY) < 128, `${id}: the card edge is not flush with the box (alpha ${alphaAt(img, 2, midY)} at x=2)`);
    assert.strictEqual(alphaAt(img, INSET_X + 20, midY), 255, `${id}: the card itself is solid`);
    const below = INSET_TOP + CARD_H + 8;
    const a = alphaAt(img, 162, below);
    assert.ok(a >= 8 && a < 255, `${id}: soft shadow under the card (alpha ${a} 8 px below it)`);
    assert.ok(alphaAt(img, 162, 408) < a, `${id}: the shadow fades out before the box edge`);
  }
});

test('CF visual: the accent stripe stays inside the box through the pop overshoot (blue, pink)', () => {
  for (const [id, tok, accent] of [['blue', BLUE, '#1C36D6'], ['pink', PINK, '#E0186C']]) {
    const target = hexRgb(accent);
    const stripePixels = (t) => {
      const img = render(move.frame(t, 3.5, { from: 3, flipTimes: [1.5, 2.3] }, tok));
      let n = 0;
      for (let y = 0; y < 40; y += 1) {
        for (let x = 0; x < img.width; x += 1) if (alphaAt(img, x, y) > 200 && near(rgbAt(img, x, y), target)) n += 1;
      }
      return n;
    };
    const settled = stripePixels(0.6);
    assert.ok(settled > 800, `${id}: the stripe is drawn when settled (${settled} px)`);
    for (let f = 4; f <= 9; f += 1) {
      const n = stripePixels(f / 30);
      assert.ok(n >= 0.85 * settled, `${id} frame ${f}: stripe ${n} px, settled ${settled} px (pushed out of the box?)`);
    }
  }
});

test('CF visual: nothing is cut at the box edge during the overshoot, in every style', () => {
  for (const [id, tok] of STYLES) {
    for (const f of [4, 5, 6]) {
      const img = render(move.frame(f / 30, 3.5, { from: 3, flipTimes: [1.5, 2.3] }, tok));
      let edge = 0;
      for (let x = 0; x < img.width; x += 1) edge = Math.max(edge, alphaAt(img, x, 0));
      for (let y = 0; y < img.height; y += 1) edge = Math.max(edge, alphaAt(img, 0, y));
      assert.ok(edge <= 24, `${id} frame ${f}: card or outline reaches the top or left edge (alpha ${edge})`);
    }
  }
});

test('CF visual: the neo label pill keeps a gap below the hard shadow', () => {
  const params = { from: 5, label: '5 steps', flipTimes: [1, 2, 3, 4] }; // hinglish-ok: on-video label sample
  const svg = move.frame(1.2, 6, params, NEO);
  const shadow = svg.match(/<rect x="[-0-9.]+" y="([-0-9.]+)" width="[0-9.]+" height="([0-9.]+)" rx="[0-9.]+" fill="#111111"\/>/);
  const pill = svg.match(/<rect x="[-0-9.]+" y="([-0-9.]+)" width="\d+" height="52"/);
  assert.ok(shadow && pill, 'shadow rect and label pill found');
  const gap = Number(pill[1]) - (Number(shadow[1]) + Number(shadow[2]));
  assert.ok(gap >= 8, `gap between the hard shadow and the pill is ${gap}px, want at least 8`);
  const img = render(svg);
  const row = Math.round(Number(shadow[1]) + Number(shadow[2]) + gap / 2);
  let seen = 0;
  for (let x = 0; x < img.width; x += 1) seen = Math.max(seen, alphaAt(img, x, row));
  assert.strictEqual(seen, 0, `the row between the shadow and the pill is empty (alpha ${seen})`);
});

// ── label safety ──────────────────────────────────────────────────────────────
const BAD_CHARS = ['\u0001', '\u0008', '\u000b', '\u000c', '\u000e', '\u001f', '\u007f', '​', '‮'];

test('CF validate: a label with a control or hidden character is refused with a plain message', () => {
  for (const ch of BAD_CHARS) {
    const r = move.validate({ from: 3, label: `ab${ch}cd` });
    assert.strictEqual(r.ok, false, `U+${ch.codePointAt(0).toString(16).padStart(4, '0')} must be refused`);
    assert.match(r.reason, /label/i);
    assert.match(r.reason, /control|hidden|special/i);
  }
  assert.ok(move.validate({ from: 3, label: 'Teen kaam' }).ok); // hinglish-ok: on-video label sample
});

test('CF frame: control characters in a label are stripped, so the drawing still renders', () => {
  for (const ch of BAD_CHARS) {
    const svg = move.frame(1.2, 8, { from: 3, label: `ab${ch}cd`, flipTimes: [5, 6] }, BLUE);
    assert.ok(!svg.includes(ch), `U+${ch.codePointAt(0).toString(16).padStart(4, '0')} is not in the SVG`);
    assert.ok(svg.includes('>abcd</text>'), 'the clean text is drawn');
    assert.doesNotThrow(() => render(svg), 'resvg accepts the drawing');
  }
});

test('CF frame: the drawn number never depends on validate (markup in "from" is not inserted)', () => {
  const svg = move.frame(1.2, 8, { from: '3</text><g id="injected"/>' }, BLUE);
  assert.ok(!svg.includes('injected'), 'no markup from params reaches the SVG');
  assert.doesNotThrow(() => render(svg));
});

// ── review strips script: no hard-coded user path, no side effect on import ──────────────────────────────
test('CF script: gen-cf-strips resolves its output folder from env or argv, defaults to the temp folder, and does nothing on import', async () => {
  const tmp = os.tmpdir();
  const probe = path.join(tmp, `cf-strips-import-probe-${process.pid}`);
  const savedEnv = process.env.CF_STRIPS_DIR;
  process.env.CF_STRIPS_DIR = probe;
  let mod;
  try { mod = await import('../scripts/gen-cf-strips.mjs'); } finally {
    if (savedEnv === undefined) delete process.env.CF_STRIPS_DIR; else process.env.CF_STRIPS_DIR = savedEnv;
  }
  assert.ok(!fs.existsSync(probe), 'importing the script created no folder and wrote nothing');
  assert.strictEqual(typeof mod.resolveOutDir, 'function');
  const def = mod.resolveOutDir({}, []);
  assert.strictEqual(path.resolve(def), path.resolve(path.join(tmp, 'countdown-flip-strips')), `default ${def} is in the temp folder`);
  assert.strictEqual(mod.resolveOutDir({ CF_STRIPS_DIR: path.join(tmp, 'cf-env') }, []), path.join(tmp, 'cf-env'));
  assert.strictEqual(mod.resolveOutDir({ CF_STRIPS_DIR: path.join(tmp, 'cf-env') }, [path.join(tmp, 'cf-arg')]), path.join(tmp, 'cf-arg'));
  const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'gen-cf-strips.mjs'), 'utf8');
  assert.ok(!/Users[\\/]Gaurav/i.test(source), 'no personal path anywhere in the script');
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

// ── director: the counted digits are not also proposed as a count-up (H2) ─────────────────────────────────
const sentence = (text) => text.split(' ').map((tok, i) => mk(tok, 0.5 + i * 0.43, i));

test('CF director: "Chalo countdown 3 2 1 shuru karte hain" proposes exactly one move', () => { // hinglish-ok: Hinglish narration sample
  const words = sentence('Chalo countdown 3 2 1 shuru karte hain'); // hinglish-ok: Hinglish narration sample
  const got = proposeInstances([{ id: 's1', words }], words);
  assert.deepStrictEqual(got.map((p) => p.move), ['countdown-flip'], `got ${JSON.stringify(got.map((p) => [p.move, p.params]))}`);
});

test('CF director: "countdown 3 steps" proposes exactly one move (no count-up for the 3)', () => {
  const words = sentence('Dekho countdown 3 steps mein ye karo'); // hinglish-ok: Hinglish narration sample
  const got = proposeInstances([{ id: 's1', words }], words);
  assert.deepStrictEqual(got.map((p) => p.move), ['countdown-flip'], `got ${JSON.stringify(got.map((p) => [p.move, p.params]))}`);
});

test('CF director: a partly spoken count ("countdown 3 2 go") does not leave a count-up for the 2', () => {
  const words = sentence('Dekho countdown 3 2 go');
  const got = proposeInstances([{ id: 's1', words }], words);
  assert.deepStrictEqual(got.map((p) => p.move), ['countdown-flip'], `got ${JSON.stringify(got.map((p) => [p.move, p.params]))}`);
});

test('CF director: numbers outside a countdown still get their count-up', () => {
  const words = sentence('Dekho countdown 3 2 1 shuru 500 log aaye'); // hinglish-ok: Hinglish narration sample
  const got = proposeInstances([{ id: 's1', words }], words).map((p) => p.move);
  assert.strictEqual(got.filter((m) => m === 'countdown-flip').length, 1);
  assert.ok(got.some((m) => m === 'count-up' || m === 'dot-grid'), `a later number is still proposed: ${got.join(', ')}`);
});

// ── real path: suggest -> save -> approve -> render overlays (M5) ──────────────────────────────────────────
test('CF real path: suggest, save, approve and render give one countdown-flip overlay with the right frame count', async (t) => {
  const { db, item, version } = fixture('cf-extra-realpath', 'Dekho countdown 3 2 1 shuru'); // hinglish-ok: Hinglish narration sample
  const srv = server(db);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }));
  const id = encodeURIComponent(item.id);

  const sug = await call(srv, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.strictEqual(sug.status, 200);
  const suggestions = sug.json?.data?.suggestions ?? [];
  const cf = suggestions.filter((s) => s.move === 'countdown-flip');
  assert.strictEqual(cf.length, 1, 'one countdown-flip suggestion');
  assert.ok(!suggestions.some((s) => s.move === 'count-up'), `no stray count-up: ${suggestions.map((s) => s.move).join(', ')}`);

  const save = await call(srv, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves: suggestions });
  assert.strictEqual(save.status, 200, JSON.stringify(save.json?.error));
  const approve = await call(srv, 'POST', `/api/content/${id}/moves/approve`, { versionId: version.id });
  assert.strictEqual(approve.status, 200, JSON.stringify(approve.json?.error));

  const row = db.get('SELECT moves_json FROM move_timelines WHERE content_id = ? AND version_id = ?', item.id, version.id);
  const saved = JSON.parse(row.moves_json).filter((m) => m.move === 'countdown-flip');
  assert.strictEqual(saved.length, 1);

  const asset = db.get("SELECT meta_json FROM assets WHERE content_id = ? AND kind = 'presenter_video'", item.id);
  const spoken = { words: JSON.parse(asset.meta_json).transcript.words.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rp2-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* already gone */ } });
  const result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});

  // Other scenes of the fixture may bring their own moves; this test is about the countdown's overlay.
  const all = JSON.parse(row.moves_json);
  const nameOf = (o) => all.find((m) => m.uid === o.moveId)?.move;
  const mine = result.overlays.filter((o) => o.moveId === saved[0].uid);
  assert.strictEqual(mine.length, 1, `exactly one overlay for the countdown: ${JSON.stringify(result.overlays.map(nameOf))}`);
  assert.ok(!result.overlays.some((o) => nameOf(o) === 'count-up'), 'no count-up overlay beside the countdown');
  const ov = mine[0];
  assert.strictEqual(nameOf(ov), 'countdown-flip', 'the overlay is the saved countdown-flip move');
  assert.ok(ov.sequence && typeof ov.sequence.pattern === 'string', 'the overlay carries an image sequence');
  const dur = ov.end - ov.start;
  assert.ok(dur >= 2.0, `clip lasts ${dur.toFixed(2)} s`);
  assert.ok(Math.abs(ov.sequence.frames - dur * FPS) <= 2, `${ov.sequence.frames} frames for ${dur.toFixed(2)} s at ${FPS} fps`);
  const prefix = ov.sequence.pattern.replace('%04d.png', '');
  const files = fs.readdirSync(dir).filter((n) => n.startsWith(prefix) && /_\d{4}\.png$/.test(n)).sort();
  assert.strictEqual(files.length, ov.sequence.frames, 'every frame of the sequence is on disk');
  const first = fs.readFileSync(path.join(dir, files[0]));
  const last = fs.readFileSync(path.join(dir, files[files.length - 1]));
  assert.deepStrictEqual([first.readUInt32BE(16), first.readUInt32BE(20)], [324, 410], 'frames are 324x410');
  assert.ok(!first.equals(last), 'the clip animates');
});

// ── label pill is measured with the font metrics, not guessed (wide capitals) ─────────────────────────────
test('CF label: 20 wide capitals fit inside the pill and the SVG box', () => {
  for (const label of ['W'.repeat(20), 'M'.repeat(20), 'WMWMWMWMWMWMWMWMWMWM']) {
    const params = { from: 3, label, flipTimes: [5, 6] };
    for (const [id, tok] of STYLES) {
      const s = move.size(params, tok);
      const svg = move.frame(1.2, 8, params, tok);
      const pill = svg.match(/<rect x="([-0-9.]+)" y="[0-9.]+" width="(\d+)" height="52"/);
      assert.ok(pill, `${id}: pill found`);
      const textWidth = fontMeasure(label, 32, 700);
      assert.ok(Number(pill[2]) >= textWidth + 24, `${id}: pill ${pill[2]}px for text ${textWidth.toFixed(0)}px`);
      assert.ok(Number(pill[1]) >= 0 && Number(pill[1]) + Number(pill[2]) <= s.w, `${id}: pill inside the box (${s.w}px wide)`);
      assert.ok(s.w <= 1080, `${id}: box fits the canvas`);
      assert.strictEqual(render(svg).width, s.w);
    }
  }
});
