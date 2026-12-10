// P1C PR C2: word cuts reach the join as piece cut-outs AFTER the line finder, so a cut "umm" never makes its line
// "in no take" (finding 1 of the plan: take.exclude drops every telling that touches an excluded range).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { withWordCuts, EDITOR_CUT_WHY } from '../src/edit/word-cuts.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { baseProject, deepFreeze } from './edit-diff-helpers.js';

// --- withWordCuts on a hand-made story ---

const WORDS = deepFreeze(['Seeds', 'umm', 'need', 'water', 'to', 'grow.'].map((text, i) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 })));
const story = () => deepFreeze({
  lines: [{ id: 'hook:1', sceneId: 'hook', text: 'Seeds umm need water to grow.', status: 'kept', takeId: 'tk', start: 0, end: 2.9, coverage: 1, why: 'the only telling' }],
  pieces: [{ takeId: 'tk', start: 0, end: 2.9, lineIds: ['hook:1'], cutouts: [] }],
  leftOut: [],
});
const range = (firstWord, lastWord, takeId = 'tk') => ({ takeId, ranges: [{ firstWord, lastWord, from: WORDS[firstWord].start, to: WORDS[lastWord].end }] });

test('a mid-line "umm" cut lands in its piece\'s cut-outs and the line stays kept', () => {
  const before = story();
  const next = withWordCuts(before, [range(1, 1)], { tk: WORDS });
  assert.deepEqual(next.pieces[0].cutouts, [{ start: 0.5, end: 0.9, text: 'umm', why: EDITOR_CUT_WHY }]);
  assert.equal(EDITOR_CUT_WHY, 'cut in the editor');
  assert.deepEqual(next.pieces[0].start, 0);
  assert.deepEqual(next.lines, before.lines);
  assert.ok(next.lines.every((l) => l.status === 'kept'));
  assert.deepEqual(before.pieces[0].cutouts, [], 'the input story is unchanged');
});

test('a cut at a piece edge moves the edge instead of cutting out', () => {
  const start = withWordCuts(story(), [range(0, 1)], { tk: WORDS });
  assert.deepEqual([start.pieces[0].start, start.pieces[0].end, start.pieces[0].cutouts], [1, 2.9, []]);
  const end = withWordCuts(story(), [range(5, 5)], { tk: WORDS });
  assert.deepEqual([end.pieces[0].start, end.pieces[0].end, end.pieces[0].cutouts], [0, 2.4, []]);
  // without the take's words the edge moves to the cut's own end
  const bare = withWordCuts(story(), [range(0, 0)]);
  assert.equal(bare.pieces[0].start, 0.4);
});

test('no cuts, cuts of another take and cuts outside every piece leave the story unchanged', () => {
  const s = story();
  assert.deepEqual(withWordCuts(s, undefined), s);
  assert.deepEqual(withWordCuts(s, []), s);
  assert.deepEqual(withWordCuts(s, [range(1, 1, 'tk_other')], { tk: WORDS }), s);
  assert.deepEqual(withWordCuts(s, [{ takeId: 'tk', ranges: [{ firstWord: 9, lastWord: 9, from: 10, to: 10.4 }] }], { tk: WORDS }), s);
});

test('a cut that would empty a whole piece (words changed since) is not applied', () => {
  const s = story();
  assert.deepEqual(withWordCuts(s, [range(0, 5)], { tk: WORDS }), s);
});

test('editor cut-outs join the line finder\'s own cut-outs, all in time order', () => {
  const withSlip = deepFreeze({ ...story(), pieces: [{ ...story().pieces[0], cutouts: [{ start: 1.5, end: 1.9, text: 'water', why: 'a slip' }] }] });
  const cuts = [{ takeId: 'tk', ranges: [...range(4, 4).ranges, ...range(1, 1).ranges] }];
  const next = withWordCuts(withSlip, cuts, { tk: WORDS });
  assert.deepEqual(next.pieces[0].cutouts.map((c) => [c.text, c.why]), [['umm', EDITOR_CUT_WHY], ['water', 'a slip'], ['to', EDITOR_CUT_WHY]]);
});

// --- planStoryJoin: the verify of PR C2 (a ~60 s recording, 10 word cuts) ---

const WORD_SECONDS = 0.3;
const WORD_GAP = 0.1;
const LINE_GAP = 0.6;
const LINE_WORDS = 12;
const VOCAB = ['seeds', 'roots', 'water', 'leaves', 'garden', 'morning', 'little', 'plant', 'gently', 'soil', 'sunlight', 'finger', 'grows', 'tiny', 'patient', 'green', 'pot', 'daily'];

/** Twelve spoken lines (two per point) of 12 words, one "umm" inside each of the first ten: about 150 words, 60 s. */
function recording() {
  const lines = Array.from({ length: 12 }, (_, k) => Array.from({ length: LINE_WORDS }, (_, j) => (j === 5 && k < 10 ? 'umm' : `${VOCAB[(k * 5 + j) % VOCAB.length]}${k}${j}`)));
  const words = [];
  let t = 0.5;
  for (const line of lines) {
    line.forEach((text, j) => {
      words.push({ text: j === line.length - 1 ? `${text}.` : text, start: Math.round(t * 1000) / 1000, end: Math.round((t + WORD_SECONDS) * 1000) / 1000 });
      t += WORD_SECONDS + WORD_GAP;
    });
    t += LINE_GAP;
  }
  return { lines, words, seconds: Math.ceil(t + 1) };
}

/** 10 ms levels: his voice at -20 dB on each word, the room at -60 dB between. */
function levelsFor(words, seconds) {
  const levels = new Float64Array(seconds * 100).fill(-60);
  for (const w of words) levels.fill(-20, Math.round(w.start * 100), Math.round(w.end * 100));
  return levels;
}

test('verify: a 60 s recording with 10 word cuts plans a join with 10 cut-outs, every line kept and 0 missing', async () => {
  const db = freshDb('word-cuts-join');
  const settings = settingsFor(db);
  const { lines, words, seconds } = recording();
  assert.ok(words.length >= 140 && words.length <= 160, `${words.length} words`);
  assert.ok(seconds >= 55 && seconds <= 70, `${seconds} s`);
  const base = baseProject().package;
  const scenes = base.scenes.map((s, i) => ({ ...s, narration: [lines[2 * i], lines[2 * i + 1]].map((l) => `${l.join(' ')}.`).join(' ') }));
  const umms = words.map((w, i) => [w, i]).filter(([w]) => w.text === 'umm').map(([, i]) => i);
  assert.equal(umms.length, 10);
  const wordCuts = [{ takeId: 'tk_rec', ranges: umms.map((i) => ({ firstWord: i, lastWord: i, from: words[i].start, to: words[i].end })) }];
  const pkg = deepFreeze({ ...base, scenes, takePlan: { madeAt: '2026-12-10T00:00:00Z', by: 'test', engine: 'lines', points: [], wordCuts } });
  const takeRows = { tk_rec: { id: 'tk_rec', path: 'tk_rec.mp4', original_name: 'rec.mp4', meta: { takeLook: { seconds } } } };
  const levels = levelsFor(words, seconds);
  const { story, edit } = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: () => ({ words }), levelsOf: async () => levels, shiftOf: async () => 0 });
  assert.equal(story.lines.length, 12);
  assert.equal(story.lines.filter((l) => l.status !== 'kept').length, 0, '0 missing lines');
  const editorCuts = story.pieces.flatMap((p) => p.cutouts.filter((c) => c.why === EDITOR_CUT_WHY));
  assert.equal(editorCuts.length, 10, 'story cut-outs');
  assert.equal(story.pieces.flatMap((p) => p.cutouts).length, 10, 'no other cut-outs');
  const joinedCuts = edit.pieces.flatMap((p) => p.cuts.filter((c) => c.why === EDITOR_CUT_WHY));
  assert.equal(joinedCuts.length, 10, 'cut-outs placed on his sound');
  assert.equal(edit.words.filter((w) => w.text === 'umm').length, 0, 'no cut word is in the joined clip');
  assert.equal(edit.lines.length, 12);
  db.close();
});

test('the same recording without word cuts joins with no cut-outs and keeps every "umm"', async () => {
  const db = freshDb('word-cuts-join-none');
  const settings = settingsFor(db);
  const { lines, words, seconds } = recording();
  const base = baseProject().package;
  const scenes = base.scenes.map((s, i) => ({ ...s, narration: [lines[2 * i], lines[2 * i + 1]].map((l) => `${l.join(' ')}.`).join(' ') }));
  const pkg = { ...base, scenes, takePlan: { madeAt: '2026-12-10T00:00:00Z', by: 'test', engine: 'lines', points: [] } };
  const takeRows = { tk_rec: { id: 'tk_rec', path: 'tk_rec.mp4', original_name: 'rec.mp4', meta: { takeLook: { seconds } } } };
  const levels = levelsFor(words, seconds);
  const { story, edit } = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: () => ({ words }), levelsOf: async () => levels, shiftOf: async () => 0 });
  assert.equal(story.pieces.flatMap((p) => p.cutouts).length, 0);
  assert.equal(edit.words.filter((w) => w.text === 'umm').length, 10);
  db.close();
});
