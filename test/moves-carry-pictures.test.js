// R5 final review, finding 1: an approved effects timeline is carried only when the PICTURES are the same too. Which points
// show his face, which have footage or a card, and the presenter's layout decide where effects may be drawn; the spoken
// words alone (speechKey) do not say that. A style, pace or pause change does not move any picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as carryModule from '../src/moves/carry.js';

const { carryTimeline } = carryModule;
const compositionKey = (pkg) => carryModule.compositionKey(pkg);

const scene = (id, extra = {}) => ({ id, narration: `Point ${id} is here`, visual: { type: 'title', headline: 'H' }, ...extra });
const base = () => ({
  scenes: [scene('p1'), scene('p2'), scene('p3')],
  presenter: { mode: 'camera', assetId: 'ast_cam', layout: 'face', focusY: 0.4 },
  takePlan: { engine: 'lines', speed: 1, pauseScale: 1, points: [{ sceneId: 'p1', takeId: 't1' }] },
});
const withScene = (pkg, i, extra) => ({ ...pkg, scenes: pkg.scenes.map((s, n) => (n === i ? { ...s, ...extra } : s)) });
const approved = { status: 'approved', moves: [{ uid: 'a', anchor: { phrase: 'Point p2', wordIdx: 4 } }] };
const carry = (oldPackage, newPackage) => carryTimeline(approved, { oldPackage, newPackage });

test('the same package has the same pictures key; an unreadable one has none', () => {
  assert.equal(compositionKey(base()), compositionKey(base()));
  assert.equal(compositionKey(null), null);
  assert.equal(compositionKey('x'), null);
  assert.equal(compositionKey([]), null);
});

test('face to cutaway on one point, a half-screen point, footage added, a card removed or a motion card added: the key differs', () => {
  const key = compositionKey(base());
  assert.notEqual(key, compositionKey(withScene(base(), 1, { shot: 'cutaway' })));
  assert.notEqual(key, compositionKey(withScene(base(), 1, { layout: 'split' })));
  assert.notEqual(key, compositionKey(withScene(base(), 2, { broll: { kind: 'stock', assetId: 'ast_s1' } })));
  assert.notEqual(key, compositionKey(withScene(base(), 2, { broll: { kind: 'motion', motion: { type: 'big', value: '18 July' } } })));
  const card = withScene(base(), 1, { visual: { type: 'prompt', label: 'L', text: 'T' } });
  assert.notEqual(compositionKey(card), compositionKey(withScene(card, 1, { visual: { type: 'title', headline: 'H' } })));
});

test('which footage it is, and which picture a media point shows, are part of the key', () => {
  const a = withScene(base(), 2, { broll: { kind: 'stock', assetId: 'ast_s1' } });
  assert.notEqual(compositionKey(a), compositionKey(withScene(base(), 2, { broll: { kind: 'stock', assetId: 'ast_s2' } })));
  assert.notEqual(compositionKey(a), compositionKey(withScene(base(), 2, { broll: { kind: 'recording', assetId: 'ast_s1' } })));
  const media = withScene(base(), 0, { visual: { type: 'media', assetId: 'ast_m1', label: 'Illustration' } });
  assert.notEqual(compositionKey(media), compositionKey(withScene(base(), 0, { visual: { type: 'media', assetId: 'ast_m2', label: 'Illustration' } })));
  const motion = withScene(base(), 2, { broll: { kind: 'motion', motion: { type: 'big', value: 'a' } } });
  assert.notEqual(compositionKey(motion), compositionKey(withScene(base(), 2, { broll: { kind: 'motion', motion: { type: 'quote', text: 'a' } } })));
});

test('the presenter layout and which half is on top are part of the key', () => {
  const key = compositionKey(base());
  assert.notEqual(key, compositionKey({ ...base(), presenter: { ...base().presenter, layout: 'split' } }));
  assert.notEqual(key, compositionKey({ ...base(), presenter: { ...base().presenter, layout: undefined } }));
  assert.notEqual(key, compositionKey({ ...base(), presenter: { ...base().presenter, splitOrder: 'clipTop' } }));
});

test('a point added, removed or reordered changes the key', () => {
  const key = compositionKey(base());
  assert.notEqual(key, compositionKey({ ...base(), scenes: base().scenes.slice(0, 2) }));
  assert.notEqual(key, compositionKey({ ...base(), scenes: [...base().scenes, scene('p4')] }));
  const cut = withScene(base(), 1, { shot: 'cutaway' });
  assert.notEqual(compositionKey(cut), compositionKey({ ...cut, scenes: [cut.scenes[0], cut.scenes[2], cut.scenes[1]] }));
});

test('words, card text, style, pace, pauses, focus and the cutout look are not pictures: the key stays the same', () => {
  const key = compositionKey(base());
  const edited = withScene(base(), 1, { narration: 'Something else entirely', visual: { type: 'title', headline: 'Another headline' }, beats: [{ word: 'x', text: 'y', kind: 'keyword' }] });
  assert.equal(key, compositionKey({ ...edited, cardStyle: 'neo', takePlan: { ...base().takePlan, speed: 1.04, pauseScale: 0.5, pauseScales: { face: 0.7 } } }));
  assert.equal(key, compositionKey({ ...base(), presenter: { ...base().presenter, focusY: 0.7, look: 'polish', background: 'studio', studioGrade: 'warm' } }));
});

test('an approved timeline is carried approved when only style, pace or pauses changed', () => {
  const style = { ...base(), cardStyle: 'neo' };
  assert.equal(carry(base(), style).status, 'approved');
  assert.equal(carry(base(), style).picturesChanged, false);
  const pace = { ...base(), takePlan: { ...base().takePlan, speed: 1.03, pauseScales: { broll: 0.4 } } };
  assert.equal(carry(base(), pace).status, 'approved');
  assert.equal(carry(base(), pace).recheck, false);
});

test('an approved timeline becomes a draft that says re-check when any picture changed, and the reason is its own', () => {
  for (const next of [
    withScene(base(), 1, { shot: 'cutaway' }),
    withScene(base(), 1, { layout: 'split' }),
    withScene(base(), 2, { broll: { kind: 'stock', assetId: 'ast_s1' } }),
    { ...base(), presenter: { ...base().presenter, layout: 'split' } },
  ]) {
    const result = carry(base(), next);
    assert.equal(result.status, 'draft');
    assert.equal(result.recheck, true);
    assert.equal(result.picturesChanged, true);
    assert.equal(result.timeline.status, 'draft');
    assert.deepEqual(result.changes.map((c) => c.kind), ['kept'], 'the words did not change: the effect keeps its place');
  }
});

test('a draft stays a draft with no re-check when its pictures changed; an unreadable old package is a draft too', () => {
  const result = carryTimeline({ status: 'draft', moves: approved.moves }, { oldPackage: base(), newPackage: withScene(base(), 1, { shot: 'cutaway' }) });
  assert.equal(result.status, 'draft');
  assert.equal(result.recheck, false);
  assert.equal(carry(null, base()).status, 'draft');
});

test('without packages (words only) nothing is known about pictures and the old rule decides', () => {
  const words = [{ idx: 0, text: 'a' }, { idx: 1, text: 'b' }];
  const result = carryTimeline({ status: 'approved', moves: [] }, { oldWords: words, newWords: words });
  assert.equal(result.status, 'approved');
  assert.equal(result.picturesChanged, false);
});

test('the counts are marked as an estimate when the words were guessed from the script, not when they are exact', () => {
  const cut = withScene(base(), 1, { narration: 'Point p2' });
  assert.equal(carry(base(), cut).estimated, true);
  assert.equal(carry(base(), { ...base(), cardStyle: 'neo' }).estimated, false, 'same words: the counts are exact');
  const exact = [{ idx: 0, text: 'Point' }, { idx: 1, text: 'p1' }];
  assert.equal(carryTimeline(approved, { oldWords: exact, newWords: [...exact, { idx: 2, text: 'x' }], oldPackage: base(), newPackage: cut }).estimated, false, 'a render gave the exact words');
});

test('pictures: the function never throws and never changes what it is given', () => {
  const frozen = JSON.parse(JSON.stringify(base()));
  const deep = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && deep(v)); return Object.freeze(o); };
  deep(frozen);
  assert.doesNotThrow(() => compositionKey(frozen));
  for (const odd of [{}, { scenes: 'x' }, { scenes: [null, 3, 'a', { visual: 5, broll: 'z' }] }, { presenter: 'p', scenes: [] }]) assert.doesNotThrow(() => compositionKey(odd));
});
