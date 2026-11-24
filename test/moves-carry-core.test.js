// R5 P6: carryTimeline, the pure rule that decides whether an approved effects timeline survives a new cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { carryTimeline, countChanges, speechKey, wordsFromPackage } from '../src/moves/carry.js';

const words = (text) => text.split(/\s+/).filter(Boolean).map((t, idx) => ({ idx, text: t }));
const move = (uid, phrase, wordIdx, extra = {}) => ({ uid, move: 'info-card', status: 'keep', params: { title: 'T' }, anchor: { phrase, wordIdx }, duration: 2.5, ...extra });
const approved = (...moves) => ({ status: 'approved', director: 'baseline', moves });
const pkg = (...narrations) => ({ scenes: narrations.map((narration, i) => ({ id: `p${i + 1}`, narration })), takePlan: null, presenter: { mode: 'none', assetId: null } });
const deepFreeze = (v) => { if (v && typeof v === 'object') { Object.values(v).forEach(deepFreeze); Object.freeze(v); } return v; };
const kinds = (r) => r.changes.map((c) => c.kind);

const OLD = 'point one is here . the second idea is clear . point three ends it all now';
const OLD_WORDS = words(OLD);

test('same words: every effect is kept as it is and the timeline stays approved', () => {
  const t = approved(move('a', 'second idea', 6), move('b', 'point three', 11));
  const r = carryTimeline(t, { oldWords: OLD_WORDS, newWords: words(OLD) });
  assert.equal(r.status, 'approved');
  assert.equal(r.recheck, false);
  assert.deepEqual(kinds(r), ['kept', 'kept']);
  assert.deepEqual(r.timeline, t);
  assert.deepEqual(r.changes[0], { moveUid: 'a', kind: 'kept', old: { wordIdx: 6, phrase: 'second idea' }, new: { wordIdx: 6, phrase: 'second idea' } });
});

test('the same script and take plan means the same words: kept and approved even without word lists', () => {
  const t = approved(move('a', 'no such phrase', 3));
  const r = carryTimeline(t, { oldPackage: pkg('one two three four'), newPackage: { ...pkg('one two three four'), cardStyle: 'neo' } });
  assert.equal(r.status, 'approved');
  assert.deepEqual(kinds(r), ['kept']);
});

test('points reordered: a phrase that now sits somewhere else is moved to its new place and the timeline needs a re-check', () => {
  const newWords = words('point three ends it all now . point one is here . the second idea is clear');
  const r = carryTimeline(approved(move('a', 'second idea', 6), move('b', 'point three', 11)), { oldWords: OLD_WORDS, newWords });
  assert.equal(r.status, 'draft');
  assert.equal(r.recheck, true);
  assert.deepEqual(kinds(r), ['moved', 'moved']);
  assert.deepEqual(r.timeline.moves.map((m) => m.anchor.wordIdx), [newWords.findIndex((w) => w.text === 'second'), 0]);
  assert.deepEqual(r.changes[1].old, { wordIdx: 11, phrase: 'point three' });
  assert.deepEqual(r.changes[1].new, { wordIdx: 0, phrase: 'point three' });
});

test('a cut that shifts the word indexes: the effect follows its phrase, status draft', () => {
  const newWords = words('the second idea is clear . point three ends it all now');
  const r = carryTimeline(approved(move('a', 'second idea', 6)), { oldWords: OLD_WORDS, newWords });
  assert.deepEqual(kinds(r), ['moved']);
  assert.equal(r.timeline.moves[0].anchor.wordIdx, 1);
  assert.equal(r.status, 'draft');
});

test('a removed anchor phrase is dropped from the place but stays in the timeline, listed, and the timeline is a draft', () => {
  const r = carryTimeline(approved(move('a', 'second idea', 6), move('b', 'point three', 11)), { oldWords: OLD_WORDS, newWords: words('point one is here . point three ends it all now') });
  assert.deepEqual(kinds(r), ['dropped', 'moved']);
  assert.equal(r.timeline.moves.length, 2, 'nothing is deleted silently');
  assert.deepEqual(r.timeline.moves[0].anchor, { phrase: 'second idea', wordIdx: 6 });
  assert.equal(r.changes[0].new, null);
  assert.equal(r.status, 'draft');
});

test('an ambiguous phrase (twice in the new cut, neither at the old place) is listed and never guessed', () => {
  const newWords = words('say hello now . say hello again . bye');
  const r = carryTimeline(approved(move('a', 'say hello', 20)), { oldWords: words('x '.repeat(20) + 'say hello'), newWords });
  assert.deepEqual(kinds(r), ['ambiguous']);
  assert.equal(r.timeline.moves[0].anchor.wordIdx, 20, 'the old anchor is left as it was');
  assert.equal(r.changes[0].new, null);
  assert.equal(r.status, 'draft');
});

test('a phrase that occurs twice but also sits at its old place is kept', () => {
  const newWords = words('say hello now . say hello again');
  const r = carryTimeline(approved(move('a', 'say hello', 4)), { oldWords: words('a b c d say hello'), newWords });
  assert.deepEqual(kinds(r), ['kept']);
});

test('a phrase must match whole and in order: one changed word means missing', () => {
  const r = carryTimeline(approved(move('a', 'point three begins', 11)), { oldWords: OLD_WORDS, newWords: words('point three ends it all now') });
  assert.deepEqual(kinds(r), ['dropped']);
});

test('case and punctuation are ignored in the match, as the render does', () => {
  const r = carryTimeline(approved(move('a', 'Point, Three', 0)), { oldWords: words('x'), newWords: [{ idx: 0, text: 'POINT' }, { idx: 1, text: 'three.' }] });
  assert.deepEqual(kinds(r), ['kept']);
});

test('words are found by their idx, and a phrase cannot span a gap in the idx numbers', () => {
  const newWords = [{ idx: 0, text: 'a' }, { idx: 1, text: 'say' }, { idx: 5, text: 'hello' }, { idx: 9, text: 'say' }, { idx: 10, text: 'hello' }];
  const r = carryTimeline(approved(move('a', 'say hello', 1)), { oldWords: words('a say hello'), newWords });
  assert.deepEqual(kinds(r), ['moved']);
  assert.equal(r.timeline.moves[0].anchor.wordIdx, 9);
});

test('a timeline that was only a draft stays a draft, with no re-check, but its changes are still listed', () => {
  const r = carryTimeline({ status: 'draft', moves: [move('a', 'second idea', 6)] }, { oldWords: OLD_WORDS, newWords: words('the second idea is clear') });
  assert.equal(r.status, 'draft');
  assert.equal(r.recheck, false);
  assert.deepEqual(kinds(r), ['moved']);
});

test('without an exact word list of the new cut, a changed script can never stay approved', () => {
  const r = carryTimeline(approved(move('a', 'three', 2)), { oldWords: words('one two three'), oldPackage: pkg('one two three'), newPackage: pkg('one two three four') });
  assert.deepEqual(kinds(r), ['kept'], 'the phrase is where it was in the words of the new script');
  assert.equal(r.status, 'draft', 'but those words are an estimate, not the spoken ones');
  assert.equal(r.recheck, true);
});

test('the pace and the time stamps of a take plan do not change the words', () => {
  const a = { ...pkg('one two'), takePlan: { points: [{ sceneId: 'p1', takeId: 't1' }], madeAt: '2026-01-01', by: 'x', speed: 1 } };
  const b = { ...pkg('one two'), takePlan: { points: [{ sceneId: 'p1', takeId: 't1' }], madeAt: '2026-02-02', by: 'y', speed: 1.03, pauseScales: { face: 1.1 } } };
  assert.equal(speechKey(a), speechKey(b));
  assert.notEqual(speechKey(a), speechKey({ ...b, takePlan: { ...b.takePlan, points: [{ sceneId: 'p1', takeId: 't2' }] } }));
  assert.notEqual(speechKey(a), speechKey(pkg('one two three')));
  assert.notEqual(speechKey(a), speechKey({ ...a, presenter: { mode: 'camera', assetId: 'ast_1' } }));
});

test('wordsFromPackage lists the script words of every point in order with sequential idx', () => {
  assert.deepEqual(wordsFromPackage(pkg('a b', 'c')), [{ idx: 0, text: 'a' }, { idx: 1, text: 'b' }, { idx: 2, text: 'c' }]);
  assert.deepEqual(wordsFromPackage({ scenes: [{ text: 'x y' }] }), [{ idx: 0, text: 'x' }, { idx: 1, text: 'y' }]);
  assert.deepEqual(wordsFromPackage(null), []);
});

test('countChanges counts the four kinds', () => {
  const changes = [{ kind: 'kept' }, { kind: 'moved' }, { kind: 'moved' }, { kind: 'dropped' }, { kind: 'ambiguous' }];
  assert.deepEqual(countChanges(changes), { kept: 1, moved: 2, dropped: 1, ambiguous: 1 });
  assert.deepEqual(countChanges(undefined), { kept: 0, moved: 0, dropped: 0, ambiguous: 0 });
});

test('deterministic and immutable: frozen inputs are accepted, equal inputs give equal results, inputs are unchanged', () => {
  const t = deepFreeze(approved(move('a', 'second idea', 6), move('b', 'point three', 11)));
  const ctx = deepFreeze({ oldWords: OLD_WORDS, newWords: words('the second idea is clear . point three ends it all now') });
  const first = carryTimeline(t, ctx);
  assert.deepEqual(carryTimeline(t, ctx), first);
  assert.equal(t.moves[0].anchor.wordIdx, 6);
  first.timeline.moves[0].anchor.wordIdx = 99;
  assert.equal(t.moves[0].anchor.wordIdx, 6, 'the result does not share its anchors with the input');
});
