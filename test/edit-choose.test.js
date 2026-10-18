// Editor v2, choosing the story line by line (src/edit/choose.js). On review 104's real takes the engine must make the
// hand edit's choices: the same take for each line, neighbouring lines kept as one piece, his stumble "ki kya hua hai",
// his slip "ka case" and his afterthought "form ko" cut out, a misheard "partner CJ" (he said "personal cheez") kept,
// and the closing ask he never recorded reported missing, never invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokensOf } from '../src/edit/tokens.js';
import { scriptLines } from '../src/edit/lines.js';
import { chooseStory, chooseStoryFromTranscripts } from '../src/edit/choose.js';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104.json', import.meta.url), 'utf8'));
const takes = FX.takes.map((t) => ({ id: t.id, words: t.words.flatMap((w) => tokensOf(w.w).map((tk) => ({ t: tk, s: w.s, e: w.e }))) }));
const lines = scriptLines({ scenes: FX.scenes });

test('choose: on 104 every line he said is kept from the take the hand edit used; the ask he never said is missing', () => {
  const plan = chooseStory(lines, takes);
  const kept = plan.lines.filter((l) => l.status === 'kept');
  assert.equal(kept.length, 22);
  for (const l of kept) {
    assert.ok(FX.handPieces.some((p) => p.take === l.take && l.start >= p.from - 1.2 && l.start <= p.to), `${l.id} from ${l.take} at ${l.start}`);
  }
  assert.deepEqual(plan.lines.filter((l) => l.status === 'missing').map((l) => [l.id, l.why]), [['cta:1', 'not said in any take'], ['cta:2', 'not said in any take']]);
});

test('choose: neighbouring lines stay one piece; his stumble, slip and afterthought are cut; a misheard phrase is kept', () => {
  const plan = chooseStory(lines, takes);
  assert.equal(plan.pieces.length, 7, plan.pieces.map((p) => p.lineIds.join(',')).join(' | '));
  assert.deepEqual(plan.pieces.map((p) => p.lineIds.length), [1, 4, 7, 4, 3, 1, 2]);
  const cuts = plan.pieces.flatMap((p) => p.cutouts.map((c) => c.text));
  assert.deepEqual(cuts.sort(), ['case ka', 'form ko', 'ki kya hua hai'].sort());
  assert.ok(!cuts.some((c) => /partner|cj/.test(c)), 'what he said ("personal cheez", heard as "partner CJ") stays');
  const slip = plan.pieces.flatMap((p) => p.cutouts).find((c) => c.text === 'case ka');
  assert.equal(slip.why, 'a slip');
});

test('choose: a false start before the full line is left out as one; a line said twice keeps the better telling', () => {
  const w = (text, t0) => tokensOf(text).map((t, i) => ({ t, s: t0 + i * 0.35, e: t0 + i * 0.35 + 0.3 }));
  const one = [{ id: 'hook', narration: 'AI ne police ko jhoothi tip bheji. Kisi ko pata nahi chala.' }];
  const words = [...w('AI ne police', 0), ...w('AI ne police ko jhoothi tip bheji', 3), ...w('kisi ko pata nahi chala', 7)];
  const plan = chooseStory(scriptLines({ scenes: one }), [{ id: 'take1', words }]);
  assert.deepEqual(plan.lines.map((l) => [l.status, l.start]), [['kept', 3], ['kept', 7]]);
  assert.deepEqual(plan.leftOut.map((x) => [x.lineId, x.why]), [['hook:1', 'a false start']]);
  assert.equal(plan.pieces.length, 1, 'the two lines follow each other: one piece');
});

test('choose: a stretch he excluded is never used; transcripts in the app\'s shape work the same', () => {
  const one = [{ id: 'p', narration: 'Ye abhi ka case hai.' }];
  const said = [{ text: 'ये', start: 1, end: 1.2 }, { text: 'अभी', start: 1.25, end: 1.5 }, { text: 'का', start: 1.55, end: 1.7 }, { text: 'case', start: 1.75, end: 2.1 }, { text: 'है', start: 2.15, end: 2.4 },
    { text: 'ये', start: 5, end: 5.2 }, { text: 'अभी', start: 5.25, end: 5.5 }, { text: 'का', start: 5.55, end: 5.7 }, { text: 'case', start: 5.75, end: 6.1 }, { text: 'है', start: 6.15, end: 6.4 }];
  const plan = chooseStoryFromTranscripts(scriptLines({ scenes: one }), [{ id: 't', words: said, exclude: [{ from: 4.5, to: 7 }] }], tokensOf);
  assert.deepEqual(plan.lines.map((l) => [l.status, l.start]), [['kept', 1]]);
  const none = chooseStoryFromTranscripts(scriptLines({ scenes: one }), [{ id: 't', words: said, exclude: [{ from: 0, to: 9 }] }], tokensOf);
  assert.equal(none.lines[0].status, 'missing');
});

test('choose: words between two lines that may be the next line\'s own (misheard) are never cut, however few there are', () => {
  const w = (text, t0) => tokensOf(text).map((t, i) => ({ t, s: t0 + i * 0.35, e: t0 + i * 0.35 + 0.3 }));
  const one = [{ id: 'hook', narration: 'AI ne police ko jhoothi tip di. Kisi ko yeh pata nahi chala do mahine tak.' }];
  // The second line's first three words were not heard; two words sit between the lines.
  const words = [...w('AI ne police ko jhoothi tip di', 0), ...w('um aaa', 2.6), ...w('pata nahi chala do mahine tak', 3.4)];
  const plan = chooseStory(scriptLines({ scenes: one }), [{ id: 'take1', words }]);
  assert.deepEqual(plan.lines.map((l) => l.status), ['kept', 'kept']);
  assert.equal(plan.pieces.length, 1);
  assert.deepEqual(plan.pieces[0].cutouts, [], 'they may be "kisi ko yeh", misheard: kept');
});
