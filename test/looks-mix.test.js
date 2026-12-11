// P1D D1: "Mix looks for me" and "One look for all": the pure rules. No database, no random numbers.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-mix.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS, LOOK_KEYS } from '../src/looks/catalog.js';
import { CLIPS_PER_MIX, LIMITS } from '../src/looks/limits.js';
import { mixLooks, oneLook, ROLE_PREFERENCES } from '../src/looks/mix.js';
import { allAvailable, onlyAvailable, lines, finalLooks, deepFreeze, labelOf, seeded } from './looks-rules-helpers.js';

const mix = (over = {}) => mixLooks({ looks: LOOKS, availability: allAvailable(), locked: [], limits: LIMITS, ...over });
const seq = (result, lineList, locked = []) => finalLooks(lineList, result.assignments, locked);
const ROLES = ['hook', 'context', 'demo', 'explanation', 'takeaway', 'cta'];

test('tables: every look named in the role preferences is a real look of the catalog', () => {
  for (const [role, keys] of Object.entries(ROLE_PREFERENCES)) {
    assert.ok(ROLES.includes(role), role);
    for (const key of keys) assert.ok(LOOK_KEYS.includes(key), `${role}: ${key}`);
  }
});

test('mix: the role preferences are followed (hook face, demo screen, takeaway text)', () => {
  const ls = lines('hook', 'demo', 'takeaway');
  const result = mix({ lines: ls });
  assert.deepEqual(seq(result, ls), ['face', 'screen', 'text']);
  assert.equal(result.assignments.length, 3);
  for (const a of result.assignments) assert.ok(a.reason.length > 0);
});

test('mix: a role that is a built-in object name is just an unknown role (no error)', () => {
  for (const role of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', undefined, null, 7]) {
    const ls = deepFreeze([{ lineId: 's1', role, look: null, source: null }, { lineId: 's2', role, look: null, source: null }]);
    const looks = seq(mix({ lines: ls }), ls);
    assert.equal(looks.length, 2, String(role));
    assert.ok(looks.every(Boolean), String(role));
    assert.notEqual(looks[0], looks[1], String(role));
  }
});

test('mix: with the first look missing, the next one in the role list is used', () => {
  const ls = lines('hook');
  assert.deepEqual(seq(mix({ lines: ls, availability: allAvailable({ face: false }) }), ls), ['clip']);
  assert.deepEqual(seq(mix({ lines: ls, availability: allAvailable({ face: false, clip: false }) }), ls), ['3d']);
});

test('mix: the look the script plan already gave a line is its first choice', () => {
  const ls = deepFreeze([{ lineId: 's1', role: 'explanation', look: 'text', source: 'ai' }, { lineId: 's2', role: 'explanation', look: null, source: null }]);
  assert.deepEqual(seq(mix({ lines: ls }), ls), ['text', '3d']);
});

test('mix: of the top two choices the look used least so far wins', () => {
  const ls = lines('explanation', 'explanation', 'explanation');
  // preferences 3d, screen, text: 3d, then screen (3d is the neighbour), then 3d or text, and text is used less
  assert.deepEqual(seq(mix({ lines: ls }), ls), ['3d', 'screen', 'text']);
});

test('mix: Paper drawing is never picked, even when it can be made', () => {
  const ls = lines(...ROLES, ...ROLES);
  const result = mix({ lines: ls, availability: allAvailable({ riso: true }) });
  assert.ok(!seq(result, ls).includes('riso'));
  assert.ok(!result.skipped.some((s) => s.look === 'riso'), 'a look that is never mixed is not listed as left out');
});

test('mix: 3D is picked only when it can be made now (Q8)', () => {
  const ls = lines('explanation', 'explanation', 'explanation', 'explanation');
  assert.ok(seq(mix({ lines: ls }), ls).includes('3d'));
  const off = mix({ lines: ls, availability: allAvailable({ '3d': false }) });
  assert.ok(!seq(off, ls).includes('3d'));
  const unknown = mix({ lines: ls, availability: allAvailable({ '3d': null }) });
  assert.ok(!seq(unknown, ls).includes('3d'));
});

test('mix: no Your face for a video made fully by AI', () => {
  const ls = lines('hook', 'cta', 'hook', 'cta', 'takeaway');
  const result = mix({ lines: ls, madeAs: 'ai' });
  assert.ok(!seq(result, ls).includes('face'));
  assert.ok(result.skipped.some((s) => s.look === 'face'));
  const fromAvailability = mix({ lines: ls, availability: allAvailable({ face: false }) });
  assert.ok(!seq(fromAvailability, ls).includes('face'));
});

test('mix: never two neighbours the same, over many different videos', () => {
  const rnd = seeded(20261211);
  const sets = [['face', '3d', 'screen', 'text', 'clip'], ['face', '3d', 'text'], ['face', 'text'], ['3d', 'screen', 'text'], ['screen', 'text'], ['face', 'screen', 'clip', 'text'], ['3d', 'text', 'clip']];
  let checked = 0;
  for (let n = 0; n < 150; n += 1) {
    const set = sets[Math.floor(rnd() * sets.length)];
    const count = 2 + Math.floor(rnd() * 9);
    const ls = lines(...Array.from({ length: count }, () => ROLES[Math.floor(rnd() * ROLES.length)]));
    const nonClip = set.filter((k) => k !== 'clip');
    const locked = nonClip.length >= 3 ? ls.filter(() => rnd() < 0.25).map((l) => ({ lineId: l.lineId, look: set[Math.floor(rnd() * set.length)] })) : [];
    const free = ls.filter((l) => !locked.some((k) => k.lineId === l.lineId));
    if (nonClip.length < 2 || !free.length) continue;
    const result = mix({ lines: ls, availability: onlyAvailable(...set), locked });
    const looks = seq(result, ls, locked);
    const lockedIds = new Set(locked.map((k) => k.lineId));
    for (let i = 1; i < looks.length; i += 1) {
      if (lockedIds.has(ls[i].lineId) && lockedIds.has(ls[i - 1].lineId)) continue; // two of his own picks: his call
      assert.notEqual(looks[i], looks[i - 1], `run ${n}: lines ${i} and ${i + 1} are both ${looks[i]} (${looks.join(',')})`);
    }
    assert.ok(result.notes.every((note) => !/neighbour/.test(note)), `run ${n}: ${result.notes}`);
    checked += 1;
  }
  assert.ok(checked > 80, `only ${checked} fixtures were checked`);
});

test('mix: the lines he chose by hand are kept and not written again', () => {
  const ls = lines('hook', 'demo', 'explanation', 'takeaway');
  const locked = deepFreeze([{ lineId: 's2', look: 'face' }, { lineId: 's3', look: 'text' }]);
  const result = mix({ lines: ls, locked });
  assert.deepEqual(result.assignments.map((a) => a.lineId), ['s1', 's4']);
  const looks = seq(result, ls, locked);
  assert.equal(looks[1], 'face');
  assert.equal(looks[2], 'text');
  assert.notEqual(looks[0], 'face', 'the line before a locked Your face must differ from it');
  assert.notEqual(looks[3], 'text');
  assert.ok(result.notes.includes('Kept 2 you chose.'), result.notes.join('|'));
});

test('mix: a line marked as his pick in the lines list is kept even when `locked` is empty', () => {
  const ls = deepFreeze([{ lineId: 's1', role: 'hook', look: null, source: null }, { lineId: 's2', role: 'hook', look: 'riso', source: 'owner' }]);
  const result = mix({ lines: ls });
  assert.deepEqual(result.assignments.map((a) => a.lineId), ['s1']);
  assert.ok(result.notes.includes('Kept 1 you chose.'));
});

test('mix: a locked entry with no look is not a pick: its line is mixed and not counted as kept', () => {
  const ls = lines('hook', 'demo');
  const locked = deepFreeze([{ lineId: 's1', look: null }, { lineId: 's2', look: '' }, { lineId: 's9' }]);
  const result = mix({ lines: ls, locked });
  assert.deepEqual(result.assignments.map((a) => a.lineId), ['s1', 's2']);
  assert.ok(!result.notes.some((n) => n.startsWith('Kept')), result.notes.join('|'));
  const own = deepFreeze([{ lineId: 's1', role: 'hook', look: null, source: 'owner' }, { lineId: 's2', role: 'hook', look: null, source: null }]);
  assert.deepEqual(mix({ lines: own }).assignments.map((a) => a.lineId), ['s1', 's2']);
});

test('mix: only one look can be made, so neighbours match and a note says so (never an error)', () => {
  const ls = lines('hook', 'demo', 'takeaway');
  const result = mix({ lines: ls, availability: onlyAvailable('text') });
  assert.deepEqual(seq(result, ls), ['text', 'text', 'text']);
  assert.ok(result.notes.some((n) => n.includes(labelOf('text')) && /neighbour/.test(n)), result.notes.join('|'));
  assert.ok(result.notes.some((n) => n.startsWith('Only ')));
});

test('mix: a look that can be made is not a note when neighbours already differ', () => {
  const ls = lines('hook', 'cta');
  const result = mix({ lines: ls, availability: onlyAvailable('face', 'text') });
  assert.deepEqual(result.notes, []);
});

test('mix: no look at all can be made gives no assignments and a note', () => {
  const ls = lines('hook');
  const result = mix({ lines: ls, availability: onlyAvailable() });
  assert.deepEqual(result.assignments, []);
  assert.equal(result.notes.length, 1);
});

test('mix: AI clips are at most CLIPS_PER_MIX and at most one line in four', () => {
  const ls = lines('hook', 'context', 'context', 'hook', 'context', 'hook', 'context', 'context', 'hook', 'context');
  const looks = seq(mix({ lines: ls }), ls);
  assert.ok(looks.filter((k) => k === 'clip').length <= CLIPS_PER_MIX);
  for (let i = 0; i + 4 <= looks.length; i += 1) assert.ok(looks.slice(i, i + 4).filter((k) => k === 'clip').length <= 1, looks.join(','));
  const one = seq(mix({ lines: ls, limits: { ...LIMITS, CLIPS_PER_MIX: 1 } }), ls);
  assert.ok(one.filter((k) => k === 'clip').length <= 1);
  const none = seq(mix({ lines: ls, limits: { ...LIMITS, CLIPS_PER_MIX: 0 } }), ls);
  assert.ok(!none.includes('clip'));
});

test('mix: a clip is used where the roles ask for one (at least one in a long video)', () => {
  const ls = lines('hook', 'context', 'context', 'context', 'context', 'context');
  assert.ok(seq(mix({ lines: ls, availability: allAvailable({ face: false }) }), ls).includes('clip'));
});

test('mix: a look left out is named with the reason, in plain words', () => {
  const availability = allAvailable({ '3d': false, clip: null });
  const merged = { ...availability, '3d': { available: false, reason: 'The D: drive is not connected.', fix: 'Plug it in.', waits: 'drive' } };
  const result = mix({ lines: lines('hook', 'demo'), availability: deepFreeze(merged) });
  const d3 = result.skipped.find((s) => s.look === '3d');
  assert.equal(d3.reason, '3D left out: the D: drive is not connected.');
  const clip = result.skipped.find((s) => s.look === 'clip');
  assert.match(clip.reason, /^AI clip left out: /);
  assert.deepEqual(result.skipped.map((s) => s.look).sort(), ['3d', 'clip']);
});

test('mix: the same input twice gives the same answer; the inputs are not changed; the answer is frozen', () => {
  const ls = lines('hook', 'context', 'demo', 'explanation', 'takeaway', 'cta');
  const input = { lines: ls, looks: LOOKS, availability: allAvailable(), locked: deepFreeze([{ lineId: 's3', look: 'screen' }]), limits: LIMITS };
  const a = mixLooks(input);
  const b = mixLooks(input);
  assert.deepEqual(a, b);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.assignments) && Object.isFrozen(a.assignments[0]) && Object.isFrozen(a.skipped) && Object.isFrozen(a.notes));
});

test('mix: no lines gives an empty answer', () => {
  const result = mix({ lines: [] });
  assert.deepEqual({ ...result }, { assignments: [], skipped: result.skipped, notes: [] });
});

test('oneLook: every line gets the look, his picks included', () => {
  const ls = deepFreeze([{ lineId: 's1', role: 'hook', look: 'face', source: 'owner' }, { lineId: 's2', role: 'demo', look: null, source: null }]);
  const result = oneLook({ lines: ls, look: 'text', availability: allAvailable() });
  assert.deepEqual(result.assignments.map((a) => [a.lineId, a.look]), [['s1', 'text'], ['s2', 'text']]);
  assert.deepEqual([...result.skipped], []);
  assert.deepEqual([...result.notes], []);
  assert.ok(result.assignments.every((a) => a.reason.length > 0));
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.assignments[0]));
});

test('oneLook: Paper drawing is allowed because he picked it (Q2)', () => {
  const ls = lines('hook', 'demo');
  const result = oneLook({ lines: ls, look: 'riso', availability: allAvailable() });
  assert.deepEqual(result.assignments.map((a) => a.look), ['riso', 'riso']);
});

test('oneLook: a look that cannot be made throws look_unavailable with the reason and the fix', () => {
  const availability = deepFreeze({ ...allAvailable(), '3d': { available: false, reason: 'The D: drive is not connected.', fix: 'Plug in the D: drive.', waits: 'drive' } });
  assert.throws(() => oneLook({ lines: lines('hook'), look: '3d', availability }), (err) => {
    assert.equal(err.code, 'look_unavailable');
    assert.equal(err.status, 409);
    assert.equal(err.message, 'The D: drive is not connected.');
    assert.equal(err.details.reason, 'The D: drive is not connected.');
    assert.equal(err.details.fix, 'Plug in the D: drive.');
    assert.equal(err.details.look, '3d');
    return true;
  });
});

test('oneLook: a look that was not checked, or is not a look, is refused too', () => {
  assert.throws(() => oneLook({ lines: lines('hook'), look: 'clip', availability: allAvailable({ clip: null }) }), (err) => err.code === 'look_unavailable');
  assert.throws(() => oneLook({ lines: lines('hook'), look: 'banana', availability: allAvailable() }), (err) => err.code === 'look_unavailable');
});

test('oneLook: Your face is refused for a video made fully by AI', () => {
  assert.throws(() => oneLook({ lines: lines('hook'), look: 'face', availability: allAvailable(), madeAs: 'ai' }), (err) => err.code === 'look_unavailable' && err.details.reason.length > 0);
});
