// Phase 1d: the v5 Edit screen's "Speed of this part" (public/v5/features/edit/speed.model.js, speed.view.js) and the
// speed in its document, its times after cuts and speed (clock.model.js) and its player (play.model.js, edit.player.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, insertSpan } from '../public/v5/features/edit/clock.model.js';
import { playSpans, rateAt } from '../public/v5/features/edit/play.model.js';
import { createPlayer } from '../public/v5/features/edit/edit.player.js';
import { SPEEDS, lineSpeed, speedCommand, speedLine } from '../public/v5/features/edit/speed.model.js';
import { speedView } from '../public/v5/features/edit/speed.view.js';
import { dockView, dockLine } from '../public/v5/features/edit/dock.view.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { PKG, TAKE, TAKE_ID, RULES, WORDS, withPlan } from './v5-edit-fixture.js';

const sped = (first, last, speed) => ({ takeId: TAKE_ID, firstWord: first, lastWord: last, from: WORDS[first].start, to: WORDS[last].end, speed });
const docWith = (ranges) => buildDoc({ pkg: withPlan((p) => ({ ...p, speedRanges: ranges })), take: TAKE, rules: RULES });
const plain = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const L2 = 2; // doc line of l2 (words 9-12); line 1 is the retake (words 7-8)

test('doc: each word knows its speed (null = Normal); a range whose words changed marks the doc stale', () => {
  const doc = docWith([sped(9, 12, 1.2)]);
  assert.deepEqual(doc.words.map((w) => w.speed), WORDS.map((_, i) => (i >= 9 && i <= 12 ? 1.2 : null)));
  assert.equal(doc.stale, false);
  assert.ok(plain.words.every((w) => w.speed === null));
  assert.equal(docWith([{ ...sped(9, 12, 1.2), from: 0.01 }]).stale, true);
});

test('speed model: the speeds are 1.15, 1.2 and 1.25; a sentence or an insert names the sentence it is in', () => {
  assert.deepEqual([...SPEEDS], [1.15, 1.2, 1.25]);
  assert.equal(speedLine(plain, { line: L2 }).id, 'l2');
  assert.equal(speedLine(plain, { insert: 1 }).id, 'l2', 'insert 1 is over l2');
  assert.equal(speedLine(plain, { line: 1 }), null, 'a retake has no speed');
  assert.equal(speedLine(plain, null), null);
  assert.equal(lineSpeed(plain, plain.lines[L2]), null);
  assert.equal(lineSpeed(docWith([sped(9, 12, 1.25)]), plain.lines[L2]), 1.25);
});

test('speedCommand: the sentence\'s first to last word at the speed; Normal clears it; the same speed again sends nothing', () => {
  assert.deepEqual(speedCommand(plain, { line: L2 }, 1.2), { command: { type: 'speed.range', takeId: TAKE_ID, firstWord: 9, lastWord: 12, speed: 1.2 } });
  assert.equal(speedCommand(plain, { line: L2 }, null), null, 'already Normal');
  const fast = docWith([sped(9, 12, 1.2)]);
  assert.equal(speedCommand(fast, { line: L2 }, 1.2), null);
  assert.deepEqual(speedCommand(fast, { insert: 1 }, null).command.speed, null);
  assert.deepEqual(speedCommand(fast, { line: L2 }, 1.15).command.speed, 1.15);
  assert.equal(speedCommand(plain, { line: 1 }, 1.2), null, 'a retake');
  assert.equal(speedCommand(plain, { line: L2 }, 1.3), null, 'a speed he cannot choose');
  const est = buildDoc({ pkg: PKG, take: { ...TAKE, words: WORDS.map((w, i) => (i === 10 ? { ...w, est: true } : w)) }, rules: RULES });
  assert.ok(speedCommand(est, { line: L2 }, 1.2).error, 'estimated words: a plain error, nothing sent');
});

test('clock: times after cuts and speed; the sped sentence is shorter by its speed, later words come earlier', () => {
  const before = outputClock(plain, { rules: RULES, speed: 1 });
  const fast = docWith([sped(9, 12, 1.25)]);
  const after = outputClock(fast, { rules: RULES, speed: 1 });
  const spanBefore = before.starts[12] - before.starts[9];
  const spanAfter = after.starts[12] - after.starts[9];
  assert.ok(Math.abs(spanAfter - spanBefore / 1.25) < 1e-9, `${spanAfter} vs ${spanBefore / 1.25}`);
  assert.equal(after.starts[9], before.starts[9], 'a word before the range does not move');
  const saved = (WORDS[12].end - WORDS[9].start) * (1 - 1 / 1.25);
  assert.ok(Math.abs((before.starts[13] - after.starts[13]) - saved) < 1e-9);
  assert.ok(Math.abs((before.end - after.end) - saved) < 1e-9);
  const span = insertSpan(fast, after, fast.inserts[0]);
  assert.ok(Math.abs(span.to - span.from - (WORDS[12].end - WORDS[9].start) / 1.25) < 1e-9, 'the insert over it is shorter too');
  outputClock(plain, { rules: RULES, speed: 1.04 }).starts.forEach((s, i) => (s === null ? assert.equal(before.starts[i], null) : assert.ok(Math.abs(s - before.starts[i] / 1.04) < 1e-9, 'no range: as before')));
});

test('clock: a pause is sped only inside one range; two separate ranges at the same speed keep the pause between them at the pace', () => {
  const one = outputClock(docWith([sped(3, 6, 1.2)]), { rules: RULES, speed: 1 });
  const two = outputClock(docWith([sped(3, 4, 1.2), sped(5, 6, 1.2)]), { rules: RULES, speed: 1 });
  const gap = WORDS[5].start - WORDS[4].end;
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(one.starts[5] - one.starts[4], (WORDS[4].end - WORDS[4].start + gap) / 1.2);
  near(two.starts[5] - two.starts[4], (WORDS[4].end - WORDS[4].start) / 1.2 + gap);
  near(two.starts[4] - two.starts[3], (WORDS[3].end - WORDS[3].start + (WORDS[4].start - WORDS[3].end)) / 1.2);
});

test('play: a sped run is its own span with its rate; rateAt gives the rate at a time, else the pace', () => {
  const spans = playSpans(docWith([sped(9, 12, 1.2)]));
  assert.deepEqual(spans.map((s) => [s.from, s.to, s.rate ?? 1]), [
    [WORDS[3].start, WORDS[6].end, 1], [WORDS[9].start, WORDS[12].end, 1.2], [WORDS[12].end, WORDS[15].end, 1], [WORDS[17].start, WORDS[17].end, 1],
  ], 'the pause after the sped part is played (at the pace), never skipped');
  const entering = playSpans(docWith([sped(10, 12, 1.2)]));
  assert.deepEqual(entering.slice(1, 3).map((s) => [s.from, s.to, s.rate ?? 1]), [[WORDS[9].start, WORDS[10].start, 1], [WORDS[10].start, WORDS[12].end, 1.2]]);
  assert.equal(rateAt(spans, WORDS[10].start), 1.2);
  assert.equal(rateAt(spans, WORDS[4].start), 1);
  assert.equal(rateAt(playSpans(plain, 1.05), WORDS[4].start), 1.05, 'the pace where a part has no speed of its own');
  assert.equal(rateAt(spans, 0), 1, 'outside every span');
});

test('player: the video plays each span at its rate and keeps his pitch', () => {
  const listeners = {};
  const video = { paused: true, currentTime: WORDS[10].start, playbackRate: 1, preservesPitch: false, addEventListener: (n, f) => { listeners[n] = f; }, play() { this.paused = false; listeners.play(); return Promise.resolve(); }, pause() { this.paused = true; } };
  let frame = null;
  const frames = { requestAnimationFrame: (f) => { frame = f; return 1; }, cancelAnimationFrame: () => { frame = null; } };
  const spans = playSpans(docWith([sped(9, 12, 1.2)]));
  const player = createPlayer({ video, spans: () => spans, onTime: () => {}, onState: () => {}, signal: undefined, frames });
  player.toggle();
  frame();
  assert.equal(video.playbackRate, 1.2);
  assert.equal(video.preservesPitch, true);
  assert.equal(video.webkitPreservesPitch, true, 'the older WebKit name too');
  video.currentTime = WORDS[14].start;
  frame();
  assert.equal(video.playbackRate, 1);
});

test('view: four visible buttons under "Speed of this part", the current one pressed; CSS classes only', () => {
  const out = String(speedView({ current: 1.2 }));
  assert.match(out, /Speed of this part/);
  for (const [key, label] of [['1.15', '1.15x'], ['1.2', '1.2x'], ['1.25', '1.25x'], ['normal', 'Normal']]) {
    assert.match(out, new RegExp(`data-speed="${key.replace('.', '\\.')}"[^>]*>${label.replace('.', '\\.')}<`));
  }
  assert.match(out, /data-speed="1\.2" aria-pressed="true"/);
  assert.match(out, /data-speed="normal" aria-pressed="false"/);
  assert.doesNotMatch(out, /style=/);
  assert.match(String(speedView({ current: null })), /data-speed="normal" aria-pressed="true"/);
});

test('panel: a chosen sentence or insert shows the speed buttons; nothing chosen does not', () => {
  const fast = docWith([sped(9, 12, 1.25)]);
  const clock = outputClock(fast, { rules: RULES, speed: 1 });
  assert.match(String(dockView({ doc: fast, clock, selected: { insert: 1 } })), /data-speed="1\.25" aria-pressed="true"/);
  assert.match(String(dockView({ doc: plain, clock: outputClock(plain, { rules: RULES }), selected: { line: 0 } })), /data-speed="normal" aria-pressed="true"/);
  assert.doesNotMatch(String(dockView({ doc: plain, clock, selected: null })), /data-speed/);
});

test('panel: the speed buttons come before what stands over the words, for a sentence and for an insert', () => {
  const clock = outputClock(plain, { rules: RULES });
  for (const selected of [{ line: 0 }, { insert: 1 }]) {
    const out = String(dockView({ doc: plain, clock, selected }));
    assert.ok(out.indexOf('class="spd"') > 0, JSON.stringify(selected));
    assert.ok(out.indexOf('class="spd"') < out.indexOf('class="ov-row"'), `speed above it for ${JSON.stringify(selected)}`);
  }
});

test('doc: the speed row is in the dock right under the chosen sentence, at every width (there is no panel on the right)', () => {
  const fast = docWith([sped(9, 12, 1.25)]);
  const clock = outputClock(fast, { rules: RULES, speed: 1 });
  const sel = { insert: 1 };
  const out = String(docView(fast, { clock, selected: sel, after: { [dockLine(fast, sel)]: String(dockView({ doc: fast, selected: sel })) } }));
  assert.equal((out.match(/class="spd"/g) || []).length, 1);
  assert.match(out, new RegExp(`data-line="${L2}"(?:(?!data-line=)[^])*</p><div class="edock"`), 'directly after the sentence the insert is in');
  assert.match(out, /class="edock"[^]*data-speed="1\.25" aria-pressed="true"/);
  assert.doesNotMatch(String(docView(plain, { clock, selected: null })), /data-speed/, 'nothing chosen');
  assert.equal(dockLine(plain, { line: 1 }), null, 'a retake has no speed, so no dock');
});
