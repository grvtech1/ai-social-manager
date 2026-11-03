// count-up-3d: a lit extruded-number slab drawn by the HTML (three.js) engine.
// These tests run in plain Node (no browser): the move is a pure function of t that returns a scene description.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { move, formatCount, UNIT_GLYPHS } from '../src/moves/lib/count-up-3d.js';
import { sanitizeText } from '../src/moves/shared/text-safe.js';
import { normaliseSceneDesc } from '../src/moves/html/scene-desc.js';
import { registry } from '../src/moves/registry.js';
import { move as countUp } from '../src/moves/lib/count-up.js';

const SRC = path.join(import.meta.dirname, '..', 'src', 'moves', 'lib', 'count-up-3d.js');
const D = 3;
const PARAMS = { from: 0, to: 0.24, decimals: 2, unit: 'Wh' };

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
}
const numberOf = (label) => Number(label.replace(/[^0-9.]/g, ''));

// ── contract ────────────────────────────────────────────────────────────────

test('contract: id, version, engine and the five functions', () => {
  assert.equal(move.id, 'count-up-3d');
  assert.equal(typeof move.version, 'number');
  assert.equal(move.engine, 'html');
  assert.equal(typeof move.defaults, 'object');
  for (const fn of ['validate', 'size', 'frame', 'spans']) assert.equal(typeof move[fn], 'function', fn);
  assert.deepEqual(move.size(PARAMS), { w: 1080, h: 600 });
});

test('the existing SVG count-up is untouched (id and version)', () => {
  assert.equal(countUp.id, 'count-up');
  assert.equal(countUp.version, 3);
  assert.notEqual(countUp.engine, 'html');
});

// ── purity ──────────────────────────────────────────────────────────────────

test('purity: no Date, Math.random, fetch, CSS animation, timers or frame loops in the move source', () => {
  const code = fs.readFileSync(SRC, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, '');
  const banned = [
    [/\bDate\b/, 'Date'], [/Math\.random\b/, 'Math.random'], [/\bfetch\b/, 'fetch'],
    [/animation\s*:/i, 'CSS animation'], [/keyframe/i, '@keyframes'],
    [/\bperformance\s*\./, 'performance clock'], [/requestAnimationFrame|setAnimationLoop/, 'frame loop'],
    [/\bsetTimeout\b|\bsetInterval\b/, 'timer'], [/\bClock\b|\bTimer\b/, 'three Clock/Timer'],
    [/\beval\s*\(|new Function\b/, 'eval'], [/\binnerHTML\b/, 'innerHTML'],
  ];
  for (const [re, label] of banned) assert.doesNotMatch(code, re, `count-up-3d.js uses ${label}`);
});

test('purity: every import is relative and stays inside src/moves/lib or src/moves/shared', () => {
  const src = fs.readFileSync(SRC, 'utf8');
  const roots = ['lib', 'shared'].map((d) => path.join(path.dirname(SRC), '..', d) + path.sep);
  const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  for (const spec of imports) {
    assert.ok(spec.startsWith('./') || spec.startsWith('../'), `${spec} must be relative`);
    const resolved = path.resolve(path.dirname(SRC), spec.endsWith('.js') ? spec : `${spec}.js`);
    assert.ok(roots.some((r) => resolved.startsWith(r)), `${spec} leaves lib/shared`);
  }
});

test('frame(t) is pure: same arguments give an equal description, inputs are never changed', () => {
  const params = deepFreeze({ ...PARAMS });
  const style = deepFreeze({ accent: '#3A5BFF', ink: '#0E1330' });
  for (const t of [0, 0.1, 0.4, 0.9, 1.5, 2.2, 2.9, 3]) {
    const a = move.frame(t, D, params, style);
    const b = move.frame(t, D, params, style);
    assert.deepEqual(a, b, `t=${t}`);
  }
  // calling in a different order does not change any answer (no hidden state)
  const first = move.frame(1.2, D, PARAMS, {});
  move.frame(0.1, D, PARAMS, {});
  move.frame(2.9, D, PARAMS, {});
  assert.deepEqual(move.frame(1.2, D, PARAMS, {}), first);
});

test('frame(t) output is plain JSON data that the engine accepts at every 1/30 s', () => {
  for (let i = 0; i <= D * 30; i += 1) {
    const desc = move.frame(i / 30, D, PARAMS, { accent: '#22D3EE' });
    assert.deepEqual(JSON.parse(JSON.stringify(desc)), desc);
    assert.doesNotThrow(() => normaliseSceneDesc(desc), `frame ${i}`);
  }
});

// ── number formatting ───────────────────────────────────────────────────────

test('Indian digit grouping: 1,20,000 and 12,34,567', () => {
  assert.equal(formatCount(120000, 0, null), '1,20,000');
  assert.equal(formatCount(1234567, 0, null), '12,34,567');
  assert.equal(formatCount(40000, 0, null), '40,000');
  assert.equal(formatCount(999, 0, null), '999');
});

test('decimals and unit: 0.24 Wh, 2.50 GB, 75%', () => {
  assert.equal(formatCount(0.24, 2, 'Wh'), '0.24 Wh');
  assert.equal(formatCount(2.5, 2, 'GB'), '2.50 GB');
  assert.equal(formatCount(75, 0, '%'), '75%');
  assert.equal(formatCount(1234567.891, 1, 'kWh'), '12,34,567.9 kWh');
});

test('frame labels: the fit label is the final value, the first label is the start value', () => {
  const first = move.frame(0, D, PARAMS, {});
  const last = move.frame(D - 0.3, D, PARAMS, {});
  assert.equal(first.fitLabel, '0.24 Wh');
  assert.equal(last.fitLabel, '0.24 Wh');
  assert.equal(first.label, '0.00 Wh');
  assert.equal(last.label, '0.24 Wh');
});

test('the count only goes up and lands exactly on the final value', () => {
  let prev = -1;
  for (let i = 0; i <= D * 30; i += 1) {
    const n = numberOf(move.frame(i / 30, D, PARAMS, {}).label);
    assert.ok(n >= prev, `frame ${i}: ${n} < ${prev}`);
    prev = n;
  }
  assert.equal(prev, 0.24);
  const big = move.frame(2, D, { from: 0, to: 120000, decimals: 0, unit: null }, {});
  assert.equal(big.fitLabel, '1,20,000');
  assert.equal(big.label, '1,20,000');
});

// ── validate: numbers and strings ───────────────────────────────────────────

test('validate accepts good params', () => {
  for (const p of [PARAMS, { to: 120000 }, { from: 10, to: 20, decimals: 0, unit: '%' }, { to: 5, unit: 'GB' }, { to: 3, unit: null }]) {
    assert.deepEqual(move.validate(p), { ok: true }, JSON.stringify(p));
  }
});

test('validate rejects bad numbers with a reason', () => {
  const bad = [
    [{ to: 'x' }, /to/], [{ to: NaN }, /to/], [{ to: Infinity }, /to/], [{}, /to/], [undefined, /to/],
    [{ from: 'a', to: 1 }, /from/], [{ from: 5, to: 1 }, /from/], [{ from: -1, to: 1 }, /from/],
    [{ to: 1e13 }, /to/], [{ to: 1, decimals: 5 }, /decimals/], [{ to: 1, decimals: -1 }, /decimals/], [{ to: 1, decimals: 1.5 }, /decimals/],
  ];
  for (const [p, re] of bad) {
    const r = move.validate(p);
    assert.equal(r.ok, false, JSON.stringify(p));
    assert.match(r.reason, re, JSON.stringify(p));
  }
});

test('validate rejects units that are too long, money signs and letters the font does not have', () => {
  assert.equal(move.validate({ to: 1, unit: 'abcdefghi' }).ok, false);          // 9 > 8
  assert.match(move.validate({ to: 1, unit: 'abcdefghi' }).reason, /unit/);
  assert.equal(move.validate({ to: 1, unit: '₹' }).ok, false);
  assert.match(move.validate({ to: 1, unit: '₹' }).reason, /money|font/i);
  assert.equal(move.validate({ to: 1, unit: '$' }).ok, false);
  assert.equal(move.validate({ to: 1, unit: '<b>' }).ok, false);
  assert.equal(move.validate({ to: 1, unit: 42 }).ok, false);
  assert.equal(move.validate({ to: 1, unit: 'Wh' }).ok, true);
  assert.ok(UNIT_GLYPHS.includes('W') && UNIT_GLYPHS.includes('%'));
});

test('control characters are stripped from the unit before it reaches a label', () => {
  const dirty = 'W\u0000h\u0007\u001b[31m'.replace('[31m', '');
  assert.equal(sanitizeText(dirty, 8), 'Wh');
  assert.equal(sanitizeText('  a\tb\nc d\u007fe  ', 20), 'abcde');
  assert.deepEqual(move.validate({ to: 1, unit: 'W\u0000h\u0007' }), { ok: true });
  const desc = move.frame(2, D, { to: 1, decimals: 0, unit: 'W\u0000h\u0007' }, {});
  assert.equal(desc.label, '1 Wh');
  assert.doesNotMatch(JSON.stringify(desc), /\\u00[01]/);
});

test('a hostile unit never becomes markup: it fails validation and is plain text if it ever reaches a label', () => {
  const r = move.validate({ to: 1, unit: '<img src=x onerror=alert(1)>' });
  assert.equal(r.ok, false);
  assert.equal(sanitizeText('<img src=x>', 40), '<img src=x>'); // data stays data; it is never given to the page as HTML
});

// ── spans: only the moving frames are drawn ─────────────────────────────────

test('spans are [start,end] pairs inside 0..d and cover the entrance, the count and the exit', () => {
  const spans = move.spans(D, PARAMS);
  assert.ok(Array.isArray(spans) && spans.length >= 2);
  for (const [a, b] of spans) {
    assert.ok(Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b <= D + 1e-9 && b >= a, `${a}..${b}`);
  }
  assert.equal(spans[0][0], 0);
  assert.equal(spans.at(-1)[1], D);
});

test('between the spans the picture does not change (so one hold frame is exact)', () => {
  const spans = move.spans(D, PARAMS);
  const gapStart = spans[0][1];
  const gapEnd = spans.at(-1)[0];
  assert.ok(gapEnd - gapStart > 0.3, 'a 3 s clip has a still hold');
  const ref = move.frame(gapStart, D, PARAMS, {});
  for (let t = gapStart; t < gapEnd; t += 1 / 30) assert.deepEqual(move.frame(t, D, PARAMS, {}), ref, `t=${t.toFixed(3)}`);
});

test('the slab leaves: scale is 0 at the end and 0 at the start', () => {
  assert.equal(move.frame(0, D, PARAMS, {}).pose.scale, 0);
  assert.ok(move.frame(D, D, PARAMS, {}).pose.scale < 0.001);
  assert.equal(move.frame(2, D, PARAMS, {}).pose.scale, 1, 'still hold');
});

// ── colours ─────────────────────────────────────────────────────────────────

test('rim light follows the style accent; a bad accent falls back to cyan', () => {
  assert.equal(move.frame(1, D, PARAMS, { accent: '#3A5BFF' }).colors.rim, '#3A5BFF');
  assert.equal(move.frame(1, D, PARAMS, { accent: 'url(javascript:1)' }).colors.rim, '#22D3EE');
  assert.equal(move.frame(1, D, PARAMS, undefined).colors.rim, '#22D3EE');
});

// ── registry, settings, and the SVG path stays safe ─────────────────────────

test('registry: the move is registered at startup (index.js) next to the SVG moves', async () => {
  await import('../src/moves/index.js');
  assert.equal(registry.get('count-up-3d', move.version).id, 'count-up-3d');
  assert.equal(registry.get('count-up', 3).id, 'count-up');
});

test('settings: moves.html3d is false by default and only a boolean is accepted', async () => {
  const { freshDb, settingsFor, defaultSettings } = await import('./helpers.js');
  const { updateSettings } = await import('../src/core/settings.js');
  assert.equal(defaultSettings().moves.html3d, false);
  const db = freshDb('html3d-settings');
  assert.equal(settingsFor(db).moves.html3d, false);
  assert.equal(settingsFor(db, { moves: { html3d: true } }).moves.html3d, true);
  assert.throws(() => updateSettings(db, { moves: { html3d: 'yes' } }), /./);
});

test('renderMoveOverlays: a saved 3D move is dropped with a warning, never sent to the SVG engine (render stays safe)', async () => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const { addVersion, createContentItem } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { newId, nowIso } = await import('../src/core/util.js');
  const { renderMoveOverlays } = await import('../src/moves/index.js');
  const { ensureDataDirs, paths } = await import('../src/config.js');
  const db = freshDb('html3d-guard');
  const settings = settingsFor(db, { production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'html3d guard', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('counter-arguments'), settings), { createdBy: 'test' });
  const movesJson = JSON.stringify([{ uid: 'c3d-1', move: 'count-up-3d', moveVersion: move.version, params: PARAMS, place: { zone: 'top', layer: 'above' }, start: 0.5, end: 3.5 }]);
  db.run('INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    newId('mt'), item.id, ver.id, 'approved', 'baseline', movesJson, '{}', nowIso(), nowIso());
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'c3d-guard-'));
  try {
    const { overlays, moveQcWarning } = await renderMoveOverlays(db, ver.id, dir, null, null, {});
    assert.deepEqual(overlays, []);
    assert.match(moveQcWarning, /c3d-1/);
    assert.match(moveQcWarning, /3D/);
    assert.deepEqual(fs.readdirSync(dir), [], 'no frames written');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
