// sfxcues.test.mjs - P1.8: R3 spec -> audio_reel.py cues: an unknown FX name is an error, <= 6 hits per second, existing audio_spec keys win over the Stage
// profile, structure cues (sting at 0.05 s and on the CTA, riser ending on each chapter flip, hush before reveal beats), every stage event gets a hit.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fxNames, specEvents, structureCues, toCues, cueEntries, mergeSpec, coverage, BEDS } from '../../src/reels/engine/lib/sfxcues.mjs';
import { runSfxCues, AUDIO_REEL } from '../../src/reels/engine/sfx-cues.mjs';
import { loadFixture, variant } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { DEMO } from './helpers/v13.mjs';
import { BAR_V2 } from '../../src/reels/engine/bar-v2.mjs';
import * as SC from '../../src/reels/engine/lib/sfxcues.mjs';   // P06 C4: namespace import, so a missing new export fails ITS test with "not a function", not the whole file

const NAMES = new Set(['whoosh', 'click', 'pop', 'sting', 'riser_short', 'ting']);

test('fxNames reads the FX table of audio_reel.py (LF or CRLF); a file without the table is an error', (t) => {
  const d = makeTmp(t, 'fx-');
  const lf = path.join(d, 'a.py'); fs.writeFileSync(lf, "FX = {\n    'pop': lambda i: 1, 'click': lambda i: 2,\n}\nBEDS = {}\n");
  const crlf = path.join(d, 'b.py'); fs.writeFileSync(crlf, "FX = {\r\n    'pop': lambda i: 1,\r\n}\r\nBEDS = {}\r\n");
  assert.deepEqual([...fxNames(lf)].sort(), ['click', 'pop']); assert.deepEqual([...fxNames(crlf)], ['pop']);
  const none = path.join(d, 'c.py'); fs.writeFileSync(none, 'x = 1\n');
  assert.throws(() => fxNames(none), /FX table not found/);
  if (fs.existsSync(AUDIO_REEL)) { const real = fxNames(AUDIO_REEL); for (const n of ['whoosh', 'click', 'pop', 'sting', 'riser_short']) assert.ok(real.has(n), n); }
});

test('an unknown FX name is an error, never a silent drop', () => {
  assert.throws(() => toCues([{ t: 1, sfx: 'kaboom', lvl: -10 }], { names: NAMES }), /unknown FX name\(s\): kaboom/);
  assert.throws(() => toCues([{ t: 1, sfx: 'pop' }], { names: new Set() }), /FX names/);
});

test('at most 6 hits in any second (beds exempt); hits closer than 0.09 s collapse to the louder one', () => {
  const dense = Array.from({ length: 20 }, (_, i) => ({ t: i * 0.1, sfx: 'click', lvl: -16 }));
  const c = toCues([...dense, { t: 0.5, sfx: 'riser_short', lvl: -16 }], { names: NAMES });
  const hits = c.filter((x) => !BEDS.has(x.sfx));
  for (const h of hits) assert.ok(hits.filter((x) => x.t >= h.t && x.t < h.t + 1).length <= 6);
  assert.ok(c.some((x) => x.sfx === 'riser_short'), 'the bed is kept');
  const near = toCues([{ t: 1, sfx: 'click', lvl: -16 }, { t: 1.05, sfx: 'pop', lvl: -10 }], { names: NAMES });
  assert.deepEqual(near.map((x) => [x.t, x.sfx]), [[1.05, 'pop']]);
});

test('existing audio_spec keys win over the Stage profile; cues are rebuilt; extra_cues kept', () => {
  const m = mergeSpec({ music_db: -18, sections: { c1: 'hook' }, extra_cues: [['t:9.000', 'ting', -12, 0]], cues: [['old']] }, [['t:1.000', 'pop', -16, 0]], [[3, 0.3]]);
  assert.equal(m.music_db, -18); assert.equal(m.duck_db, 9); assert.equal(m.sfx_gain_db, 6); assert.equal(m.sfx_vary, true);
  assert.deepEqual(m.sections, { c1: 'hook' }); assert.deepEqual(m.cues, [['t:1.000', 'pop', -16, 0], ['t:9.000', 'ting', -12, 0]]); assert.deepEqual(m.hushes, [[3, 0.3]]);
});

test('structure: sting at 0.05 s and on the CTA, a riser that ends on every chapter flip, a 0.3 s hush before each reveal beat', () => {
  const S = variant((raw) => { raw.beats[7].cta = true; raw.beats[4].reveal = true; });
  const st = structureCues(S);
  assert.deepEqual(st.cues.filter((c) => c.sfx === 'sting').map((c) => +c.t.toFixed(2)), [0.05, 10.55]);
  assert.deepEqual(st.cues.filter((c) => c.sfx === 'riser_short').map((c) => +(c.t + 0.42).toFixed(2)), [6]);
  assert.deepEqual(st.hushes, [[6, 0.3]]);
});

test('every stage event of the demo gets a hit (beat cuts, events, tracker landings); cue entries are audio_reel rows', () => {
  const S = loadFixture(), ev = specEvents(S);
  assert.ok(ev.some((e) => e.kind === 'beat') && ev.some((e) => e.kind === 'event') && ev.some((e) => e.kind === 'slot'));
  const cues = toCues([...ev, ...structureCues(S).cues], { names: NAMES });
  assert.ok(coverage(ev, cues) >= 0.9, `${coverage(ev, cues)}`);
  assert.match(cueEntries(cues)[0][0], /^t:\d+\.\d{3}$/);
});

test('sfx-cues CLI merges into an existing audio_spec.json (its keys win) and refuses broken JSON', (t) => {
  if (!fs.existsSync(AUDIO_REEL)) { t.skip(`audio_reel.py not here (${AUDIO_REEL})`); return; }
  const d = makeTmp(t, 'sfx-'), f = path.join(d, 'audio_spec.json');
  fs.writeFileSync(f, JSON.stringify({ music_db: -20, sections: { c1: 'hook' } }));
  const r = runSfxCues([DEMO, f], { log: () => {} });
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(j.music_db, -20); assert.equal(j.duck_db, 9); assert.deepEqual(j.sections, { c1: 'hook' }); assert.ok(j.cues.length >= 10);
  assert.ok(r.coverage >= 0.9);
  fs.writeFileSync(f, '{broken');
  assert.throws(() => runSfxCues([DEMO, f], { log: () => {} }), /not valid JSON/);
});

// ---- P06 C4 (S2): actions and sound on one list. An event keeps its id, a pinned event is never collapsed or capped,
// toCuesWithReport says what was dropped and why, cueEntries carries the id as a 5th element. toCues stays the old wrapper. ----
const ev = (id, t, lvl, extra = {}) => ({ id, t, sfx: 'click', lvl, kind: 'event', ...extra });

test('guard (green before and after): events without an id give the exact old cue shape {t, sfx, lvl, kind} and 4-element cue entries', () => {
  const c = toCues([{ t: 1, sfx: 'click', lvl: -10, kind: 'event' }, { t: 2, sfx: 'pop', kind: 'beat' }], { names: NAMES });
  assert.deepStrictEqual(c, [{ t: 1, sfx: 'click', lvl: -10, kind: 'event' }, { t: 2, sfx: 'pop', lvl: -14, kind: 'beat' }]);
  assert.deepStrictEqual(cueEntries(c), [['t:1.000', 'click', -10, 0], ['t:2.000', 'pop', -14, 0]]);
});

test('toCues carries the id of every event that has one; an unpinned cue never gets a pin key; a pinned cue keeps pin: true', () => {
  const c = toCues([ev('a', 1, -10), ev('b', 2, -10, { pin: true })], { names: NAMES });
  assert.deepEqual(c.map((x) => x.id), ['a', 'b']);
  assert.equal('pin' in c[0], false);
  assert.equal(c[1].pin, true);
});

test('cueEntries adds the id as the 5th element, only for a cue that has one', () => {
  assert.deepStrictEqual(cueEntries([{ t: 1.5, sfx: 'click', lvl: -10, kind: 'event', id: 'release' }, { t: 2, sfx: 'pop', lvl: -12, kind: 'event' }]),
    [['t:1.500', 'click', -10, 0, 'release'], ['t:2.000', 'pop', -12, 0]]);
});

test('two pinned events 0.05 s apart both survive (a pin skips the collapse); two unpinned ones still collapse to one', () => {
  const pinned = toCues([ev('release', 1, -16, { pin: true }), ev('impact', 1.05, -10, { pin: true })], { names: NAMES });
  assert.deepEqual(pinned.map((x) => x.t), [1, 1.05]);
  assert.equal(toCues([ev('a', 1, -16), ev('b', 1.05, -10)], { names: NAMES }).length, 1);
});

test('pinned events skip the per-second cap: 8 pinned hits 0.11 s apart all survive', () => {
  const eight = Array.from({ length: 8 }, (_, i) => ev(`p${i}`, i * 0.11, -12, { pin: true }));
  assert.equal(toCues(eight, { names: NAMES }).length, 8);
});

test('a pinned cue 0.02 s from an unpinned one: both kept, in either order (a pin neither collapses nor is collapsed)', () => {
  for (const order of [[ev('p', 1, -16, { pin: true }), ev('u', 1.02, -10)], [ev('u', 1, -10), ev('p', 1.02, -16, { pin: true })]]) {
    assert.equal(toCues(order, { names: NAMES }).length, 2);
  }
});

test('collapse and the per-second cap are computed among unpinned cues only: pinned cues are not counted and never displace one', () => {
  const unpinned = Array.from({ length: 7 }, (_, i) => ev(`u${i}`, i * 0.15, -16));              // t 0, .15, ... .9
  const pinned = [ev('p0', 0.02, -16, { pin: true }), ev('p1', 0.5, -16, { pin: true })];       // inside minGap of / among the unpinned
  const all = [...unpinned, ...pinned];
  assert.deepEqual(toCues(all, { names: NAMES }).map((c) => +c.t.toFixed(2)), [0, 0.02, 0.15, 0.3, 0.45, 0.5, 0.6, 0.75]);   // exactly 6 unpinned + both pins
  assert.deepStrictEqual(SC.toCuesWithReport(all, { names: NAMES }).dropped, [{ id: 'u6', droppedBy: 'rate' }]);
});

test('toCuesWithReport returns { cues, dropped }; toCues is its wrapper and returns exactly .cues; an unknown FX name is still an error', () => {
  const input = [ev('a', 1, -10), ev('b', 3, -12), { id: 'c', t: 5, sfx: 'pop', lvl: -9, kind: 'beat' }];
  const r = SC.toCuesWithReport(input, { names: NAMES });
  assert.deepEqual(Object.keys(r).sort(), ['cues', 'dropped', 'droppedAnon']);                 // droppedAnon: P06 Codex review H1, the losers that have no id to be named by
  assert.deepStrictEqual(r.cues, toCues(input, { names: NAMES }));
  assert.deepStrictEqual(r.dropped, []);
  assert.throws(() => SC.toCuesWithReport([{ t: 1, sfx: 'kaboom' }], { names: NAMES }), /unknown FX name\(s\): kaboom/);
  assert.throws(() => SC.toCuesWithReport([{ t: 1, sfx: 'pop' }], { names: new Set() }), /FX names/);
});

test('two unpinned events inside minGap collapse and the report names the loser with droppedBy "collapse" (either order)', () => {
  const quietFirst = SC.toCuesWithReport([ev('a', 1, -16), ev('b', 1.05, -10)], { names: NAMES });
  assert.deepEqual(quietFirst.cues.map((x) => x.id), ['b']);
  assert.deepStrictEqual(quietFirst.dropped, [{ id: 'a', droppedBy: 'collapse' }]);
  const loudFirst = SC.toCuesWithReport([ev('a', 1, -10), ev('b', 1.05, -16)], { names: NAMES });
  assert.deepEqual(loudFirst.cues.map((x) => x.id), ['a']);
  assert.deepStrictEqual(loudFirst.dropped, [{ id: 'b', droppedBy: 'collapse' }]);
});

test('hits over the per-second cap are reported with droppedBy "rate"; kept + dropped is every event once', () => {
  const dense = Array.from({ length: 20 }, (_, i) => ev(`e${i}`, i * 0.1, -16));
  const r = SC.toCuesWithReport(dense, { names: NAMES });
  assert.ok(r.dropped.length > 0 && r.dropped.every((d) => d.droppedBy === 'rate'), JSON.stringify(r.dropped));
  const kept = r.cues.map((x) => x.id), lost = r.dropped.map((d) => d.id);
  assert.deepEqual([...kept, ...lost].sort(), dense.map((x) => x.id).sort());
  assert.equal(new Set([...kept, ...lost]).size, 20);
  assert.deepStrictEqual(r.cues, toCues(dense, { names: NAMES }));
});

// ---- P06 C4 (S2) review fixes: item 4 (pin as the 6th cue field), item 5 (never { id: undefined }), item 8c (JS side of the canonical vector) ----
test('cueEntries adds pin: true as the 6th element for a pinned cue (a pinned cue with no id has null as the 5th); 4- and 5-element rows stay as they were', () => {
  assert.deepStrictEqual(cueEntries([
    { t: 1.5, sfx: 'click', lvl: -10, kind: 'event', id: 'release', pin: true },
    { t: 2, sfx: 'pop', lvl: -12, kind: 'event', id: 'tap' },
    { t: 2.5, sfx: 'pop', lvl: -12, kind: 'event' },
    { t: 3, sfx: 'click', lvl: -9, kind: 'event', pin: true }]),
  [['t:1.500', 'click', -10, 0, 'release', true], ['t:2.000', 'pop', -12, 0, 'tap'], ['t:2.500', 'pop', -12, 0], ['t:3.000', 'click', -9, 0, null, true]]);
});

test('an event with no id never produces a dropped entry with an undefined id (a receipt is keyed by id): it is left out of the report', () => {
  const noId = (t, lvl) => ({ t, sfx: 'click', lvl, kind: 'event' });
  const collapsed = SC.toCuesWithReport([noId(1, -16), noId(1.05, -10)], { names: NAMES });
  assert.equal(collapsed.cues.length, 1);                                        // the collapse itself is unchanged
  assert.deepStrictEqual(collapsed.dropped, []);
  const capped = SC.toCuesWithReport(Array.from({ length: 20 }, (_, i) => noId(i * 0.1, -16)), { names: NAMES });
  assert.ok(capped.cues.length < 20);
  assert.deepStrictEqual(capped.dropped, []);
  const mixed = SC.toCuesWithReport([ev('a', 1, -16), noId(1.05, -10)], { names: NAMES });   // the id-less one wins; 'a' lost and has an id to name it
  assert.deepStrictEqual(mixed.dropped, [{ id: 'a', droppedBy: 'collapse' }]);
  for (const r of [collapsed, capped, mixed]) assert.ok(r.dropped.every((d) => typeof d.id === 'string'), JSON.stringify(r.dropped));
});

test('H1 (Codex review) an event with no id that loses its cue is never silent: it is reported in droppedAnon as { t, sfx, droppedBy }, never in dropped; a pinned cue is in neither', () => {
  const noId = (t, lvl) => ({ t, sfx: 'click', lvl, kind: 'event' });
  const collapsed = SC.toCuesWithReport([noId(1, -16), noId(1.05, -10)], { names: NAMES });
  assert.deepStrictEqual(collapsed.droppedAnon, [{ t: 1, sfx: 'click', droppedBy: 'collapse' }]);
  assert.deepStrictEqual(collapsed.dropped, []);
  const dense = Array.from({ length: 20 }, (_, i) => noId(i * 0.1, -16)), capped = SC.toCuesWithReport(dense, { names: NAMES });
  assert.ok(capped.droppedAnon.length > 0 && capped.droppedAnon.every((d) => d.droppedBy === 'rate' && d.sfx === 'click' && typeof d.t === 'number'), JSON.stringify(capped.droppedAnon));
  assert.equal(capped.cues.length + capped.droppedAnon.length, 20, 'every event is a cue or reported once');
  const pinned = SC.toCuesWithReport([ev('p', 1, -16, { pin: true }), noId(1.02, -10)], { names: NAMES });
  assert.deepStrictEqual([pinned.dropped, pinned.droppedAnon], [[], []]);
  const mixed = SC.toCuesWithReport([ev('a', 1, -16), noId(1.05, -10)], { names: NAMES });
  assert.deepStrictEqual([mixed.dropped, mixed.droppedAnon], [[{ id: 'a', droppedBy: 'collapse' }], []]);
});

// The canonical receipt bytes (test_audio_receipt.py holds the same literal and checks audio_receipt.canonical_bytes against it). The literal is what
// node's JSON.stringify writes for the same object with its keys sorted, and its sha256.
const CANONICAL_VECTOR = String.raw`{"durationS":2,"events":[{"appliedDb":-6.020599913279624,"attackSample":7200,"big":1e+21,"clipped":"none","frame":5,"id":"e1","mid":123456789012345680000,"name":"click","neg":0,"pin":true,"placedSamples":[7200,7680],"requestedDb":-6,"small":0.00001,"source":{"fallbackFrom":"interface-sounds/क्लिक.ogg","fallbackReason":"a\"b\\c\n","kind":"synth","licence":"x"},"tS":0.15,"tiny":1e-7}],"fps":30,"masterGain":0.5,"sampleRate":48000,"schema":"aipop.sfx-receipt/1","stems":{"mix":null,"sfxDry":null}}`;
const CANONICAL_VECTOR_SHA256 = '3cc04a90d071c316a8e2a2792777dee019341827a5ddb6d87ad36f0b99cce20b';
const sortDeep = (v) => Array.isArray(v) ? v.map(sortDeep) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep(v[k])])) : v;

test('known-answer vector (green before and after): JSON.stringify of the sorted receipt object gives the pinned bytes and sha256 that audio_receipt.py must also write', () => {
  const receipt = {
    stems: { mix: null, sfxDry: null }, schema: 'aipop.sfx-receipt/1', fps: 30, sampleRate: 48000, durationS: 2, masterGain: 0.5,
    events: [{ id: 'e1', tS: 0.15, frame: 5, name: 'click', requestedDb: -6, appliedDb: -6.020599913279624, pin: true,
      source: { kind: 'synth', licence: 'x', fallbackFrom: 'interface-sounds/क्लिक.ogg', fallbackReason: 'a"b\\c\n' },
      placedSamples: [7200, 7680], attackSample: 7200, clipped: 'none', small: 0.00001, tiny: 1e-7, big: 1e21, mid: 123456789012345680000, neg: -0 }],
  };
  assert.equal(JSON.stringify(sortDeep(receipt)), CANONICAL_VECTOR);
  assert.equal(JSON.stringify(sortDeep(JSON.parse(CANONICAL_VECTOR))), CANONICAL_VECTOR);   // reading the bytes back and writing them again changes nothing
  assert.equal(crypto.createHash('sha256').update(CANONICAL_VECTOR, 'utf8').digest('hex'), CANONICAL_VECTOR_SHA256);
});
// ---- P06 kit fixes, item 1: the cues come back in time order even when a pinned cue sits inside a collapse. The cue index seeds the Kenney file choice / sfx_vary
// in audio_reel.py, so an out-of-order list changes the variation. ----
test('item 1: a pin inside a collapse: A 1.00, P 1.02 (pinned), B 1.05 (louder) -> cues in time order [P, B], and dropped is still A by collapse', () => {
  const r = SC.toCuesWithReport([ev('A', 1, -16), ev('P', 1.02, -16, { pin: true }), ev('B', 1.05, -10)], { names: NAMES });
  assert.deepEqual(r.cues.map((c) => [c.id, c.t]), [['P', 1.02], ['B', 1.05]]);
  assert.deepStrictEqual(r.dropped, [{ id: 'A', droppedBy: 'collapse' }]);
  assert.equal(r.cues.find((c) => c.id === 'B').sfx, 'click');
});

// a cheap deterministic generator (an LCG), so the random event sets are the same on every run
const lcg = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const SFX_POOL = ['whoosh', 'click', 'pop', 'click', 'pop', 'sting', 'riser_short', 'ting'];
const randomEvents = (rnd, { pins = false, ids = false } = {}) => Array.from({ length: 4 + Math.floor(rnd() * 28) }, (_, i) => ({
  t: Math.round(rnd() * 400) / 100, sfx: SFX_POOL[Math.floor(rnd() * SFX_POOL.length)], kind: ['beat', 'event', 'slot', 'chip'][Math.floor(rnd() * 4)],
  ...(rnd() < 0.8 ? { lvl: -8 - Math.floor(rnd() * 5) * 2 } : {}),
  ...(ids ? { id: `e${i}` } : {}), ...(pins && rnd() < 0.3 ? { pin: true } : {}),
}));
// the loop of toCues before P06 C4 (commit 3b1dae7), copied here as the reference
function referenceToCues(events, { names, minGap, maxPerSec }) {
  const withSfx = events.filter((e) => e.sfx).sort((a, b) => a.t - b.t);
  const out = [];
  for (const e of withSfx) {
    const lvl = e.lvl ?? -14, prev = out[out.length - 1];
    if (prev && !BEDS.has(e.sfx) && !BEDS.has(prev.sfx) && e.t - prev.t < minGap) { if (lvl > prev.lvl) out[out.length - 1] = { t: e.t, sfx: e.sfx, lvl, kind: e.kind }; continue; }
    const inSec = out.filter((c) => !BEDS.has(c.sfx) && e.t - c.t < 1 && e.t >= c.t).length;
    if (!BEDS.has(e.sfx) && inSec >= maxPerSec) continue;
    out.push({ t: e.t, sfx: e.sfx, lvl, kind: e.kind });
  }
  return out;
}

test('item 1 (green before and after): 300 seeded random event sets without id or pin give exactly the cues of the old algorithm', () => {
  const rnd = lcg(20261221), opts = { names: NAMES, minGap: BAR_V2.sfx.minGapS, maxPerSec: BAR_V2.sfx.maxPerS };
  for (let n = 0; n < 300; n++) {
    const events = randomEvents(rnd);
    assert.deepStrictEqual(toCues(events, { names: NAMES }), referenceToCues(events, opts), `set ${n}: ${JSON.stringify(events)}`);
    assert.deepStrictEqual(SC.toCuesWithReport(events, { names: NAMES }).dropped, [], `set ${n}: no ids, nothing to report`);
  }
});

test('item 1: 300 seeded random event sets with ids and pins always come back in time order; every id is kept or dropped once; pins are never dropped', () => {
  const rnd = lcg(1221), nonDecreasing = (cues) => cues.every((c, i) => i === 0 || cues[i - 1].t <= c.t);
  for (let n = 0; n < 300; n++) {
    const events = randomEvents(rnd, { pins: true, ids: true }), r = SC.toCuesWithReport(events, { names: NAMES });
    assert.ok(nonDecreasing(r.cues), `set ${n}: ${JSON.stringify(r.cues.map((c) => [c.id, c.t]))}`);
    assert.deepEqual([...r.cues.map((c) => c.id), ...r.dropped.map((d) => d.id)].sort(), events.map((e) => e.id).sort(), `set ${n}`);
    for (const e of events.filter((x) => x.pin === true)) assert.ok(r.cues.some((c) => c.id === e.id), `set ${n}: pinned ${e.id} lost`);
  }
});
