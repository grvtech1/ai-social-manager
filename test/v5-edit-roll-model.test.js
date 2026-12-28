// A video made of several takes, as the Edit screen reads it (public/v5/features/edit/roll.model.js, roll.plan.model.js):
// the words in the video's order on one clock, and back to each take's own numbers. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GAP, createRoll, takesUsed } from '../public/v5/features/edit/roll.model.js';
import { readable, readableEditor, sendable, TWO_TAKES } from '../public/v5/features/edit/roll.plan.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { selectionOf } from '../public/v5/features/edit/selection.model.js';
import { A, B, C, TAKES, PKG, ROLL, madeUp, said } from './v5-edit-roll-fixture.js';

const roll = createRoll({ pkg: PKG, takes: TAKES, roll: ROLL });
const text = (r) => r.take.words.map((w) => w.text).join(' ');
const close = (a, b) => Math.abs(a - b) < 0.0015;

test('one take in use: no roll at all, so the screen keeps the take it has today', () => {
  const one = { takePlan: { lines: PKG.takePlan.lines.filter((l) => l.takeId === 'ta') } };
  assert.equal(createRoll({ pkg: one, takes: TAKES, roll: ROLL }), null);
  assert.equal(createRoll({ pkg: PKG, takes: TAKES, roll: undefined }), null);
  assert.deepEqual(takesUsed(PKG), ['ta', 'tb', 'tc']);
});

test('the words stand in the order of the video; words in no line follow the line before them in their take', () => {
  assert.equal(text(roll), 'Hello friends today. Umm wait. Here is the old intro. Open the settings page. Last tip here. Then press the green button. Thanks for watching. See you soon.');
  assert.equal(roll.take.id, 'roll');
  assert.ok(Object.isFrozen(roll.take.words));
});

test('screen time runs on: a piece keeps its own inner times, two places stand 0.3 s apart', () => {
  const w = roll.take.words;
  w.slice(1).forEach((word, i) => assert.ok(word.start > w[i].start, `word ${i + 1} rises`));
  // words 0-9 are one piece of take A; word 10 is the first word of take B
  assert.ok(close(w[9].start - w[0].start, A[9].start - A[0].start));
  assert.ok(close(w[10].start - w[9].end, GAP));
  assert.ok(close(w[14].start - w[13].end, GAP)); // B to A's last tip, said long before
  assert.equal(roll.pieces.length, 5);
  assert.ok(roll.take.seconds >= w.at(-1).end);
});

test('a screen time finds its own place on the roll and comes back; a telling used elsewhere plays from its own take', () => {
  const tip = roll.take.words[14]; // "Last", take A, third in the video
  assert.ok(close(roll.toRoll(tip.start), ROLL.takes[0].from + A[10].start));
  assert.ok(close(roll.toScreen(roll.toRoll(tip.start), roll.pieceAt(tip.start)), tip.start));
  const first = roll.take.words[10]; // "Open", take B
  assert.ok(close(roll.toRoll(first.start), ROLL.takes[1].from + B[0].start));
  const k = roll.pieceAt(first.start);
  // a roll time past the piece never leaves the piece
  assert.ok(close(roll.toScreen(9999, k), roll.pieces[k].at + roll.pieces[k].b - roll.pieces[k].a));
});

test('between two pieces nothing plays: such a time is the next piece\'s start', () => {
  // words that touch: a piece has no room before or after them
  const takes = [{ id: 'x', words: said([['one', 0], ['two', 0]]) }, { id: 'y', words: said([['three', 0]]) }];
  const line = (id, takeId, start, end) => ({ id, takeId, status: 'kept', start, end });
  const pkg = { takePlan: { lines: [line('s:0', 'x', 0.5, 0.8), line('s:1', 'y', 0.5, 0.8), line('s:2', 'x', 0.8, 1.1)] } };
  const r = createRoll({ pkg, takes, roll: { state: 'ready', url: '/files/uploads/r.mp4', takes: [{ id: 'x', from: 0, seconds: 2 }, { id: 'y', from: 2, seconds: 1 }] } });
  const [, second] = r.pieces;
  assert.ok(close(r.toRoll(second.at - 0.1), 2 + second.a));
  assert.ok(close(second.at - (r.pieces[0].at + r.pieces[0].b - r.pieces[0].a), GAP - 0.15));
});

test('a piece never takes in a word that stands elsewhere', () => {
  roll.pieces.forEach((p) => {
    const list = TAKES.find((t) => t.id === p.takeId).words;
    const mine = new Set(roll.take.words.slice(p.first, p.last + 1).map((_, i) => roll.toTake(p.first + i).word));
    list.forEach((w, i) => { if (!mine.has(i)) assert.ok(w.end <= p.a + 1e-9 || w.start >= p.b - 1e-9, `${p.takeId} word ${i}`); });
  });
});

test('word numbers go to the take and come back', () => {
  assert.deepEqual(roll.toTake(14), { takeId: 'ta', word: 10 });
  assert.deepEqual(roll.toWords('ta', 10, 12), [14, 15, 16]);
  assert.deepEqual(roll.toWords('tc', 0, 1), [22, 23]);
});

test('the frame of the timeline and the outline of a picture are asked in the real take', () => {
  const at = roll.at(roll.take.words[14].start);
  assert.equal(at.takeId, 'ta');
  assert.ok(close(at.time, A[10].start));
  assert.equal(roll.frame(roll.take.words[10].start), `/api/takes/tb/frame?t=${Math.round(B[0].start * 10) / 10}`);
  assert.equal(roll.fromTake('tc', C[0].start).toFixed(3), roll.take.words[22].start.toFixed(3));
});

test('the preview that is still being made has no address and needs no places yet', () => {
  const making = createRoll({ pkg: PKG, takes: TAKES, roll: { state: 'making', takes: [] } });
  assert.equal(making.state, 'making');
  assert.equal(making.url, null);
  assert.equal(text(making), text(roll));
  // a take the roll does not hold yet: the words stay, the preview counts as being made again
  const older = createRoll({ pkg: PKG, takes: TAKES, roll: { ...ROLL, takes: ROLL.takes.slice(0, 2) } });
  assert.equal(older.state, 'making');
  assert.equal(text(older), text(roll));
  assert.equal(createRoll({ pkg: PKG, takes: TAKES, roll: { ...ROLL, url: 'https://elsewhere.example/x.mp4' } }), null, 'an address of elsewhere, and no file of a take');
});

test('the plan is read in screen numbers: one screen take, no pause chip over a border', () => {
  const pkg = readable(PKG, roll);
  const doc = buildDoc({ pkg, take: roll.take, rules: { long: 0.48, keep: 0.18 } });
  assert.equal(doc.stale, false);
  assert.deepEqual(doc.lines.map((l) => [l.id, l.kind]), [['hook:0', 'kept'], [null, 'retake'], ['p1:0', 'kept'], ['p1:1', 'kept'], ['p1:2', 'kept'], ['p2:0', 'kept'], ['p2:1', 'dropped']]);
  for (const p of roll.pieces.slice(1)) assert.ok(!doc.pauses.some((x) => x.afterWord === p.first - 1));
});

test('a cut over two takes is one command per take, with each take\'s own numbers', () => {
  const doc = buildDoc({ pkg: readable(PKG, roll), take: roll.take, rules: { long: 0.8, keep: 0.3 } });
  const [command, ...more] = selectionOf(doc, { from: 16, to: 18 }).step.commands; // "here." of take A and "Then press" of take B
  assert.deepEqual(more, []);
  assert.deepEqual(command, { type: 'words.cut', takeId: 'roll', ranges: [{ firstWord: 16, lastWord: 18 }], cut: true });
  assert.deepEqual(sendable(command, roll, PKG), [
    { type: 'words.cut', takeId: 'ta', ranges: [{ firstWord: 12, lastWord: 12 }], cut: true },
    { type: 'words.cut', takeId: 'tb', ranges: [{ firstWord: 4, lastWord: 5 }], cut: true },
  ]);
});

test('an insert or an effect over two takes is refused with a sentence; a speed is one per take', () => {
  const over = (type, extra) => () => sendable({ type, takeId: 'roll', ...extra }, roll, PKG);
  for (const run of [over('insert.set', { fromWord: 12, toWord: 15, look: 'text' }), over('effect.set', { effect: 'stamp', firstWord: 12, lastWord: 15 }), over('effect.move', { id: 'fx1', firstWord: 12, lastWord: 15 })]) {
    assert.throws(run, (err) => err.message === TWO_TAKES && err.status === 400);
  }
  assert.deepEqual(over('speed.range', { firstWord: 12, lastWord: 15, speed: 1.2 })(), [
    { type: 'speed.range', takeId: 'tb', firstWord: 2, lastWord: 3, speed: 1.2 },
    { type: 'speed.range', takeId: 'ta', firstWord: 10, lastWord: 11, speed: 1.2 },
  ]);
  assert.deepEqual(over('insert.clear', { fromWord: 14 })(), [{ type: 'insert.clear', takeId: 'ta', fromWord: 10 }]);
});

test('a command with no take in it goes as it is', () => {
  for (const command of [{ type: 'line.decision', lineId: 'p1:0', decision: 'drop' }, { type: 'effect.set', id: 'fx1', params: { size: 2 } }, { type: 'mix.set', voice: 1 }]) {
    assert.deepEqual(sendable(command, roll, PKG), [command]);
  }
});

test('500 made-up videos: every word comes back, sendable(readable(x)) changes nothing, screen times rise', () => {
  const tried = { videos: 0, cuts: 0, inserts: 0, effects: 0 };
  for (let seed = 1; seed <= 500; seed += 1) {
    const { takes, roll: given, pkg } = madeUp(seed);
    const r = createRoll({ pkg, takes, roll: given });
    if (!r) { assert.ok(takesUsed(pkg).length < 2, `seed ${seed}`); continue; }
    tried.videos += 1;
    const say = (what) => `seed ${seed}: ${what}`;
    const w = r.take.words;
    assert.equal(w.length, takes.reduce((n, t) => n + t.words.length, 0), say('every word once'));
    w.forEach((word, i) => {
      const { takeId, word: n } = r.toTake(i);
      const own = takes.find((t) => t.id === takeId).words[n];
      assert.equal(word.text, own.text, say(`text ${i}`));
      assert.deepEqual(r.toWords(takeId, n, n), [i], say(`back ${i}`));
      assert.ok(close(word.end - word.start, own.end - own.start), say(`length ${i}`));
      assert.ok(i === 0 || word.start >= w[i - 1].start, say(`rises ${i}`));
      const k = r.pieceAt(word.start);
      assert.ok(i >= r.pieces[k].first && i <= r.pieces[k].last, say(`piece of ${i}`));
      assert.ok(close(r.toScreen(r.toRoll(word.start), k), word.start), say(`time ${i}`));
      assert.ok(close(r.toRoll(word.start), given.takes.find((t) => t.id === takeId).from + own.start), say(`roll time ${i}`));
    });
    r.pieces.forEach((p, k) => assert.ok(k === 0 || p.at >= r.pieces[k - 1].at + (r.pieces[k - 1].b - r.pieces[k - 1].a) - 1e-9, say(`piece ${k} does not go back`)));

    const seen = readable(pkg, r);
    const doc = buildDoc({ pkg: seen, take: r.take, rules: { long: 0.8, keep: 0.3 } });
    assert.equal(doc.stale, false, say('not stale'));
    const sorted = (list) => [...list].sort((a, b) => a.takeId.localeCompare(b.takeId) || a.firstWord - b.firstWord);
    const cuts = seen.takePlan.wordCuts?.[0]?.ranges ?? [];
    if (cuts.length) {
      const back = sendable({ type: 'words.cut', takeId: 'roll', ranges: cuts.map(({ firstWord, lastWord }) => ({ firstWord, lastWord })), cut: true }, r, pkg);
      const got = sorted(back.flatMap((c) => c.ranges.map((x) => ({ takeId: c.takeId, ...x }))));
      const had = sorted(pkg.takePlan.wordCuts.flatMap((c) => c.ranges.map(({ firstWord, lastWord }) => ({ takeId: c.takeId, firstWord, lastWord }))));
      assert.deepEqual(got, had, say('cuts'));
    }
    const speeds = (seen.takePlan.speedRanges ?? []).flatMap((x) => sendable({ type: 'speed.range', takeId: 'roll', firstWord: x.firstWord, lastWord: x.lastWord, speed: x.speed }, r, pkg));
    const covered = (list) => sorted(list.flatMap((x) => Array.from({ length: x.lastWord - x.firstWord + 1 }, (_, n) => ({ takeId: x.takeId, firstWord: x.firstWord + n }))));
    assert.deepEqual(covered(speeds), covered(pkg.takePlan.speedRanges ?? []), say('speeds'));
    tried.cuts += cuts.length;
    tried.inserts += seen.editSettings.inserts.length;
    tried.effects += seen.editSettings.effects.length;
    for (const x of seen.editSettings.inserts) {
      const [sent] = sendable({ type: 'insert.set', takeId: 'roll', fromWord: x.fromWord, toWord: x.toWord, look: x.look }, r, pkg);
      assert.ok(pkg.editSettings.inserts.some((o) => o.takeId === sent.takeId && o.fromWord === sent.fromWord && o.toWord === sent.toWord), say('insert'));
    }
    assert.equal(seen.editSettings.inserts.length, pkg.editSettings.inserts.length, say('no insert lost'));
    for (const e of seen.editSettings.effects) {
      const [sent] = sendable({ type: 'effect.move', id: e.id, takeId: 'roll', firstWord: e.anchor.firstWord, lastWord: e.anchor.lastWord }, r, pkg);
      const o = pkg.editSettings.effects.find((x) => x.id === e.id).anchor;
      assert.deepEqual([sent.takeId, sent.firstWord, sent.lastWord], [o.takeId, o.firstWord, o.lastWord], say('effect'));
    }
  }
  // the made-up videos really hold what is checked above
  assert.ok(tried.videos > 450 && tried.cuts > 500 && tried.inserts > 300 && tried.effects > 300, JSON.stringify(tried));
});

test('caption times move with their own sentence, also where two sentences of a take touch and swap places', () => {
  const takes = [{ id: 'x', words: said([['one', 0], ['two', 0]]) }, { id: 'y', words: said([['three', 0]]) }];
  const line = (id, takeId, start, end) => ({ id, takeId, status: 'kept', start, end });
  const plan = { takePlan: { lines: [line('s:0', 'x', 0.8, 1.1), line('s:1', 'x', 0.5, 0.8), line('s:2', 'y', 0.5, 0.8)] } };
  const r = createRoll({ pkg: plan, takes, roll: { state: 'ready', url: '/files/uploads/r.mp4', takes: [{ id: 'x', from: 0, seconds: 2 }, { id: 'y', from: 2, seconds: 1 }] } });
  const { captionLines } = readableEditor({ captionLines: { lines: [{ id: 's:1', text: 'ONE', at: [[0.5, 0.8]] }] } }, r, plan);
  const own = r.take.words[r.toWords('x', 0, 0)[0]];
  const [[from, to]] = captionLines.lines[0].at;
  assert.ok(close(from, own.start) && close(to, own.end), `${from}-${to} for ${own.start}-${own.end}`);
});

test('the given answers are not changed', () => {
  const before = JSON.stringify([PKG, TAKES, ROLL]);
  sendable({ type: 'words.cut', takeId: 'roll', ranges: [{ firstWord: 0, lastWord: 20 }], cut: true }, roll, readable(PKG, roll));
  readable(PKG, roll);
  assert.equal(JSON.stringify([PKG, TAKES, ROLL]), before);
});
