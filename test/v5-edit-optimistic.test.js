// UI3 step 8 S3: the optimistic model (public/v5/features/edit/optimistic.model.js) and the pending list (pending.model.js). Pure.
// The model predicts the document a words.cut command will give, so a cut shows at once. The server stays the only truth: a seeded random test runs
// the REAL server command function (src/content/edit-project.js applyEditorCommand) next to the prediction, over many sequences of cuts, restores,
// ranges and refused commands, and the predicted document must equal the document built from the server's own answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { buildDoc, toggleWord, rangeCommand } from '../public/v5/features/edit/doc.model.js';
import { predict } from '../public/v5/features/edit/optimistic.model.js';
import { entryOf, addPending, dropPending, replay } from '../public/v5/features/edit/pending.model.js';
import { baseProject } from './edit-diff-helpers.js';
import { PKG, TAKE, TAKE_ID, RULES, WORDS, withPlan } from './v5-edit-fixture.js';

const FIX = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const cut = (ranges, flag = true, takeId = TAKE_ID) => ({ type: 'words.cut', takeId, ranges, cut: flag });
const one = (i) => ({ firstWord: i, lastWord: i });

// ---- unit: the prediction of one command, on the small recording of v5-edit-fixture.js ----
test('cutting a kept word marks it cut and not kept, and counts one more cut; the input document is not changed', () => {
  const next = predict(FIX, cut([one(4)]));
  assert.equal(next.words[4].cut, true);
  assert.equal(next.words[4].kept, false);
  assert.deepEqual(next.cutRanges, [{ firstWord: 0, lastWord: 2 }, { firstWord: 4, lastWord: 4 }, { firstWord: 16, lastWord: 16 }]);
  assert.equal(next.counts.cuts, FIX.counts.cuts + 1, 'one more cut range; the pause chip after "PDF" is still there');
  assert.equal(FIX.words[4].cut, false, 'the input is not touched');
  assert.ok(Object.isFrozen(next) && Object.isFrozen(next.words));
});

test('restoring a cut word, and a restore inside a cut range splits it in two', () => {
  const back = predict(FIX, cut([one(16)], false));
  assert.equal(back.words[16].cut, false);
  assert.equal(back.words[16].kept, true);
  const split = predict(FIX, cut([one(1)], false));
  assert.deepEqual(split.cutRanges, [{ firstWord: 0, lastWord: 0 }, { firstWord: 2, lastWord: 2 }, { firstWord: 16, lastWord: 16 }]);
});

test('a range touching a cut merges; unchanged words keep the very same objects', () => {
  const next = predict(FIX, cut([{ firstWord: 3, lastWord: 4 }]));
  assert.deepEqual(next.cutRanges, [{ firstWord: 0, lastWord: 4 }, { firstWord: 16, lastWord: 16 }]);
  assert.equal(next.words[10], FIX.words[10], 'a word that did not change is the same object (the patch compares by identity)');
  assert.notEqual(next.words[3], FIX.words[3]);
});

test('a cut that makes a pause chip appear or go away is followed', () => {
  assert.deepEqual(FIX.pauses.map((p) => p.afterWord), [5]);
  const gone = predict(FIX, cut([one(5)]));
  assert.deepEqual(gone.pauses, [], 'the word before the gap is cut: no chip');
  assert.deepEqual(predict(gone, cut([one(5)], false)).pauses, FIX.pauses, 'and back');
});

test('what the server would refuse is not predicted: the document comes back as it was', () => {
  const same = (command, why) => assert.equal(predict(FIX, command), FIX, why);
  same(cut([one(7)]), 'a retake word is in no kept sentence');
  same(cut([{ firstWord: 9, lastWord: 12 }]), 'every word of a sentence');
  same(cut([{ firstWord: 3, lastWord: 99 }]), 'a word that is not there');
  same(cut([{ firstWord: 4, lastWord: 3 }]), 'a range that ends before it starts');
  same(cut([one(4)], true, 'other_take'), 'another take');
  same({ type: 'insert.clear', takeId: TAKE_ID, fromWord: 9 }, 'any other command waits for the server');
  same(null, 'nothing');
  const est = buildDoc({ pkg: PKG, take: { ...TAKE, words: WORDS.map((w) => (w.index === 4 ? { ...w, est: true } : w)) }, rules: RULES });
  assert.equal(predict(est, cut([one(4)])), est, 'an estimated word is never cut');
  const buried = buildDoc({ pkg: withPlan((p) => ({ ...p, wordCuts: [] })), take: TAKE, rules: RULES });
  assert.equal(predict(buried, cut([{ firstWord: 13, lastWord: 15 }])), buried, 'all the words of an insert');
});

test('a document the screen already knows is stale gets no prediction', () => {
  assert.equal(predict({ ...FIX, stale: true }, cut([one(4)])).words[4].cut, false);
});

// ---- the pending list ----
test('the pending list is replayed on the server document in order; dropping one entry leaves the others', () => {
  const a = entryOf(cut([one(4)]));
  const b = entryOf(cut([one(5)]));
  const c = entryOf(cut([one(4)], false));
  const list = [a, b, c].reduce(addPending, []);
  assert.equal(list.length, 3);
  const all = replay(FIX, list);
  assert.equal(all.words[4].cut, false, 'cut then restored');
  assert.equal(all.words[5].cut, true);
  const noB = replay(FIX, dropPending(list, b));
  assert.equal(noB.words[5].cut, false, 'its own prediction is gone');
  assert.equal(dropPending(list, b).length, 2);
  assert.equal(list.length, 3, 'the list was not changed');
  assert.equal(replay(FIX, []), FIX);
});

// ---- the seeded random test against the real server ----
const mulberry32 = (seed) => () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const LINE_SECONDS = 4; // test/fixtures/edit-diff-package.json: six lines of tk_a, 4 s each; words 48.. are outside every line
const DURATIONS = [0.4, 0.4, 0.3, 0.2, 0.1, 0];
const RANDOM_RULES = Object.freeze({ long: 0.3, keep: 0.1 });

/** A take of 56 words: eight per 4-second sentence with varied lengths (some pauses, a few zero-length and estimated words), then eight outside any sentence. */
function takeWordsFor(rand) {
  return Array.from({ length: 56 }, (_, i) => {
    const line = Math.floor(i / 8);
    const start = line < 6 ? line * LINE_SECONDS + (i % 8) * 0.5 : 24 + (i - 48) * 0.5;
    const duration = DURATIONS[Math.floor(rand() * DURATIONS.length)];
    return { text: `w${i}`, start, end: start + duration, ...(rand() < 0.04 ? { est: true } : {}) };
  });
}

const asked = (project, words) => (command) => {
  try {
    return applyEditorCommand(project, command, { takeWords: words, takeLimit: 60 }).project;
  } catch {
    return null;
  }
};

/** A random command, the way a click makes one (toggle, Shift+click range) or a wild one (any ranges, a word that is not there). */
function pick(rand, doc) {
  // a click on a left-out sentence makes a line.decision: not predicted, it waits for the server
  const n = doc.words.length;
  const word = () => Math.floor(rand() * (n + 4));
  const roll = rand();
  if (roll < 0.4) return toggleWord(doc, word())?.command ?? null;
  if (roll < 0.65) { const r = rangeCommand(doc, word(), word()); return r?.command ?? r?.offer?.command ?? null; }
  const ranges = Array.from({ length: 1 + Math.floor(rand() * 4) }, () => { const a = word(); return { firstWord: a, lastWord: a + Math.floor(rand() * 4) - (rand() < 0.1 ? 2 : 0) }; });
  return cut(ranges.map((r) => ({ firstWord: Math.max(0, r.firstWord), lastWord: Math.max(0, r.lastWord) })), rand() < 0.6, 'tk_a');
}

/** A starting project: some sentences left out and some inserts, all made by the real server (a refusal is just skipped). */
function startProject(rand, words) {
  let project = baseProject();
  const apply = (command) => { project = asked(project, words)(command) ?? project; };
  for (let k = 0; k < 6; k += 1) if (rand() < 0.2) apply({ type: 'line.decision', lineId: ['hook:1', 'hook:2', 's2:1', 's2:2', 's3:1', 's3:2'][k], decision: 'drop' });
  for (let k = 0; k < 2; k += 1) {
    const from = Math.floor(rand() * 40);
    if (rand() < 0.5) apply({ type: 'insert.set', takeId: 'tk_a', fromWord: from, toWord: from + 2 + Math.floor(rand() * 4), look: 'text', text: 'Card' });
  }
  return project;
}

test('seeded random sequences: the predicted document equals the document built from the real server answer (300+ sequences, refusals included)', () => {
  const SEQUENCES = 320;
  const seen = { changed: 0, refused: 0, same: 0, other: 0, predictedRefusal: 0 };
  for (let seed = 1; seed <= SEQUENCES; seed += 1) {
    const rand = mulberry32(seed);
    const words = takeWordsFor(rand);
    let project = startProject(rand, words);
    const take = { id: 'tk_a', words };
    const build = (p) => buildDoc({ pkg: p.package, take, rules: RANDOM_RULES });
    let doc = build(project);
    const steps = 6 + Math.floor(rand() * 20);
    for (let step = 0; step < steps; step += 1) {
      const command = pick(rand, doc);
      if (!command) continue;
      const predicted = predict(doc, command);
      const answer = asked(project, words)(command);
      if (answer) project = answer;
      const truth = build(project);
      if (command.type !== 'words.cut') {
        assert.equal(predicted, doc, 'only words.cut is predicted');
        seen.other += 1;
        doc = truth;
        continue;
      }
      const at = `seed ${seed}, step ${step}, ${JSON.stringify(command)}`;
      assert.deepEqual(predicted, truth, at);
      if (!answer) seen.refused += 1;
      else if (truth.cutRanges.length === doc.cutRanges.length && JSON.stringify(truth.cutRanges) === JSON.stringify(doc.cutRanges)) seen.same += 1;
      else seen.changed += 1;
      doc = truth;
    }
  }
  // the random test must really have made accepted changes and refusals, or it proves nothing
  assert.ok(seen.changed >= 600, `changed ${seen.changed}`);
  assert.ok(seen.refused >= 300, `refused ${seen.refused}`);
  assert.ok(seen.same >= 100, `no-ops ${seen.same}`);
  assert.ok(seen.other >= 20, `other commands ${seen.other}`);
});

test('the same prediction chain without ever reading the server between commands (pending cuts replayed) ends where the server ends', () => {
  for (let seed = 1; seed <= 120; seed += 1) {
    const rand = mulberry32(seed * 7919);
    const words = takeWordsFor(rand);
    let project = startProject(rand, words);
    const take = { id: 'tk_a', words };
    const server = baseline(project, take);
    let shown = server;
    let list = [];
    for (let step = 0; step < 12; step += 1) {
      const command = pick(rand, shown);
      if (!command || command.type !== 'words.cut') continue;
      const entry = entryOf(command);
      list = addPending(list, entry);
      shown = replay(server, list);
      project = asked(project, words)(command) ?? project;
    }
    assert.deepEqual(shown, baseline(project, take), `seed ${seed}`);
  }
});

function baseline(project, take) {
  return buildDoc({ pkg: project.package, take, rules: RANDOM_RULES });
}
