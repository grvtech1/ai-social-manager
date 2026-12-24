// P1D D6: Paper drawing is a look he picks by hand. Now that it has a shot maker (so it can be made), the mix and the AI must still
// never pick it, "Pick by hand" must still come last, and Next: Check must still refuse it. The rule lives in four places; each is pinned.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-riso-never-mixed.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_LOOKS, LOOKS, LOOK_KEYS } from '../src/looks/catalog.js';
import { SHOT_ADAPTERS, VIDEO_LOOKS, looksAvailability } from '../src/looks/availability.js';
import { LIMITS } from '../src/looks/limits.js';
import { mixLooks } from '../src/looks/mix.js';
import { applyPlan } from '../src/looks/line-looks.js';
import { unsupportedMessage, unsupportedShots } from '../src/looks/apply-looks.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { deepFreeze, seeded } from './looks-rules-helpers.js';
import { SCENES, SHA, risoWorld } from './looks-riso-helpers.js';

const ROLES = ['hook', 'context', 'demo', 'explanation', 'takeaway', 'cta', undefined];
const check = (id) => ({ id, ok: true, level: 'ok', message: id, fix: '' });
// A PC where Paper drawing can be made: the switch on, a pack, D: there. No `shotAdapters` in the signals: the real maker list decides.
const READY = deepFreeze({
  checks: [check('disk'), check('drive-d'), check('kaggle')],
  settings: { engineReels: { enabled: true }, risoReels: { enabled: true } },
  signals: { madeAs: 'presenter', hasFace: true, engineMissing: [], risoPack: { sha12: SHA }, clipsToken: true, kaggleOver: false, hasSource: true, hasBrowser: true },
});
const availableNow = () => looksAvailability(READY);

test('the catalog: Paper drawing is the one look the mix may not use, and the AI planner cannot answer it', () => {
  assert.deepEqual(LOOKS.filter((l) => !l.mixable).map((l) => l.key), ['riso']);
  assert.ok(!AI_LOOKS.includes('riso'));
  assert.ok(LOOK_KEYS.includes('riso'), 'he can still pick it');
});

test('with a maker, Paper drawing is available on a ready PC: the rule below is not just "it cannot be made"', () => {
  assert.ok(SHOT_ADAPTERS.includes('riso'));
  assert.equal(availableNow().riso.available, true);
});

test('mix: over many videos, with Paper drawing available, no line ever gets it and it is not named as left out', () => {
  const rand = seeded(61);
  for (let run = 0; run < 60; run += 1) {
    const size = 2 + Math.floor(rand() * 9);
    const lines = deepFreeze(Array.from({ length: size }, (_, i) => ({ lineId: `s${i + 1}`, role: ROLES[Math.floor(rand() * ROLES.length)], look: null, source: null })));
    const result = mixLooks({ lines, looks: LOOKS, availability: availableNow(), locked: [], limits: LIMITS });
    assert.equal(result.assignments.length, size);
    assert.ok(result.assignments.every((a) => a.look !== 'riso'), `run ${run}`);
    assert.ok(result.skipped.every((s) => s.look !== 'riso'), `run ${run}`);
  }
});

test('mix: a plan line that says Paper drawing (a damaged plan) is not kept, and a line he locked to it stays his', () => {
  const lines = deepFreeze([
    { lineId: 's1', role: 'hook', look: 'riso', source: 'ai' },
    { lineId: 's2', role: 'demo', look: null, source: null },
    { lineId: 's3', role: 'cta', look: 'riso', source: 'owner' },
  ]);
  const result = mixLooks({ lines, looks: LOOKS, availability: availableNow(), locked: [], limits: LIMITS });
  const byLine = Object.fromEntries(result.assignments.map((a) => [a.lineId, a.look]));
  assert.ok(byLine.s1 && byLine.s1 !== 'riso');
  assert.ok(byLine.s2 && byLine.s2 !== 'riso');
  assert.equal(byLine.s3, undefined, 'his own pick is left as it is, not rewritten');
});

test('writes: a pick written by the AI refuses Paper drawing; the same pick by him is written', () => {
  const { db, video } = risoWorld('riso-never-mixed');
  const scene = SCENES[0];
  const entry = { lineId: scene.id, look: 'riso', reason: '', textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev: 0 };
  const write = (source) => applyPlan(db, { contentId: video.contentId, versionId: video.versionId, entries: [entry], source, actor: source });
  assert.throws(() => write('ai'), (err) => err.status === 422 && /Paper drawing/.test(err.message));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM line_looks').n, 0, 'nothing was written');
  assert.equal(write('owner').after[0].look, 'riso');
});

test('Next: Check still refuses a Paper drawing line (a maker is not a place in the video)', () => {
  assert.ok(SHOT_ADAPTERS.includes('riso') && !VIDEO_LOOKS.includes('riso'));
  assert.deepEqual(unsupportedShots([{ lineId: 'a', n: 1, look: 'riso' }, { lineId: 'b', n: 2, look: 'face' }]).map((l) => l.lineId), ['a']);
  assert.equal(
    unsupportedMessage(unsupportedShots([{ lineId: 'a', n: 3, look: 'riso' }])),
    'Shot 3 uses Paper drawing, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.',
  );
});
