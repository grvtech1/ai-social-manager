// "Earlier" and "Later" under a sentence in Edit, Captions and sound (row 5.11): the move is kept with the sentence (never a
// typed time), so it lasts through a cut and a new join; the captions on each side give way, never two on screen at once.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { validatePackage } from '../src/content/package-schema.js';
import { captionLinesFor, withCaptions } from '../src/content/caption-lines.js';
import { besideHidden, moveShifted, markShifts, onScreenWords, pointAt } from '../src/edit/captions.js';
import { diffSummary } from '../public/js/editor-diff-lines.js';
import { buildAss, mergeShortCues } from '../src/media/captions.js';
import { splitFrame } from '../src/media/slides.js';
import { defaultSettings } from '../src/core/settings.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import * as M from '../public/v5/features/edit/cap.model.js';
import { captionCues } from '../public/v5/features/edit/cap.cues.js';
import { onScreenView } from '../public/v5/features/edit/cap.view.js';
import { detailOf } from '../public/v5/features/edit/changes.model.js';
import { measure } from '../src/media/fonts.js';
import { afterCommands, baseContext, baseProject, takeWords } from './edit-diff-helpers.js';
import { diffProjects } from '../src/content/edit-diff/index.js';

const words = takeWords(48);
const run = (pkg, command) => applyEditorCommand({ package: pkg }, command, { takeWords: words, takeLimit: 30 }).project.package;
const fresh = () => baseProject().package;
const linesOf = (pkg) => pkg.editSettings?.captions?.lines ?? [];
const move = (pkg, shift, lineId = 'hook:1') => run(pkg, { type: 'caption.line', lineId, shift });

test('the move is stored with the sentence in tenths, beside his words and the hidden mark; put back removes it', () => {
  const moved = move(fresh(), -2);
  assert.deepEqual(linesOf(moved).map((e) => [e.lineId, e.shift, e.text]), [['hook:1', -2, undefined]]);
  const typed = run(moved, { type: 'caption.line', lineId: 'hook:1', text: 'My own words' });
  assert.deepEqual([linesOf(typed)[0].shift, linesOf(typed)[0].text], [-2, 'My own words']);
  const said = run(typed, { type: 'caption.line', lineId: 'hook:1', text: null });
  assert.deepEqual([linesOf(said)[0].shift, linesOf(said)[0].text], [-2, undefined], 'his words go, the move stays');
  assert.deepEqual(linesOf(move(moved, 0)), []);
  for (const bad of [6, -6, 1.5]) assert.throws(() => move(fresh(), bad), undefined, String(bad));
});

test('the saved package takes only a whole step from 0.1 to 0.5 s, and keeps it through a round trip', () => {
  const moved = move(fresh(), 5);
  const again = validatePackage(JSON.parse(JSON.stringify(moved)));
  assert.equal(again.ok, true);
  assert.equal(linesOf(again.value)[0].shift, 5);
  for (const bad of [0, 6, -6, 0.5, '1']) {
    const pkg = structuredClone(moved);
    pkg.editSettings.captions.lines[0].shift = bad;
    assert.equal(validatePackage(pkg).ok, false, String(bad));
  }
});

test('a video without a move is written exactly as before', () => {
  const pkg = run(fresh(), { type: 'caption.line', lineId: 'hook:1', hide: true });
  assert.equal('shift' in linesOf(pkg)[0], false);
});

test('the screen is told the move, and the render is told where the sentence lies on the clip it cuts now', () => {
  const pkg = move(fresh(), -3);
  assert.equal(captionLinesFor(pkg, { tk_a: words }).lines[0].shift, -3);
  const narration = 'One two three four. Five six seven eight.';
  const heard = (from) => narration.split(' ').map((text, i) => ({ text, start: from + i * 0.5, end: from + i * 0.5 + 0.4 }));
  const plan = { takePlan: { lines: [{ id: 'a:1', text: 'One two three four.' }, { id: 'a:2', text: 'Five six seven eight.' }] }, editSettings: { captions: { lines: [{ lineId: 'a:2', was: 'Five six seven eight.', shift: -3 }] } } };
  // The clip is joined again after a cut before these sentences: everything lies 4 s earlier, and the move goes with its sentence.
  for (const from of [10, 6]) {
    const lines = withCaptions([{ id: 'a:1', sceneId: 'a', start: from, end: from + 1.95 }, { id: 'a:2', sceneId: 'a', start: from + 2, end: from + 3.95 }], plan, (l) => l);
    assert.deepEqual([lines[1].shift, lines[1].caption, lines[0].shift], [-3, undefined, undefined]);
    const [point] = onScreenWords({ scenes: [{ id: 'a', narration }], lines, words: heard(from) });
    assert.deepEqual(point.shifted, [{ start: from + 2, end: from + 3.95, shift: -3 }]);
    assert.deepEqual(point.changed, []);
    assert.equal(point.words.length, 8);
  }
});

const cue = (start, end, text, more = {}) => ({ start, end, text, ...more });

test('earlier: the sentence comes sooner and the caption before it goes sooner; never two on screen', () => {
  const cues = [cue(0, 2, 'one'), cue(2, 3, 'two', { wordTimes: [{ start: 2, end: 2.5 }] }), cue(3, 4, 'three')];
  const out = moveShifted(markShifts(cues, [{ start: 2, end: 2.9, shift: -3 }]));
  assert.deepEqual(out.map((c) => [c.start, c.end]), [[0, 1.7], [1.7, 3], [3, 4]]);
  assert.deepEqual(out[1].wordTimes, [{ start: 1.7, end: 2.2 }]);
  assert.equal(out.some((c) => 'shift' in c), false);
});

test('later: the caption before stays until it comes, and it gives way to none after it', () => {
  const cues = [cue(0, 2, 'one'), cue(2, 3, 'two'), cue(3, 4, 'three')];
  const out = moveShifted(markShifts(cues, [{ start: 2, end: 2.9, shift: 5 }]));
  assert.deepEqual(out.map((c) => [c.start, c.end]), [[0, 2.5], [2.5, 3], [3, 4]]);
  assert.equal(moveShifted(markShifts(cues, [])), cues, 'nothing moved: the list is not touched');
});

test('a short caption beside another keeps its place in line, also at the start of the video', () => {
  const out = moveShifted(markShifts([cue(0, 0.2, 'a'), cue(0.2, 0.3, 'b'), cue(0.3, 1, 'c')], [{ start: 0.2, end: 0.29, shift: -5 }]));
  assert.ok(out.every((c) => c.end > c.start));
  assert.ok(out.every((c, i) => i === 0 || c.start >= out[i - 1].end - 1e-9), JSON.stringify(out));
});

test('a short caption moved later keeps the time it had: the one after it gives way, not the short one', () => {
  const out = moveShifted(markShifts([cue(1, 1.3, 'b'), cue(1.3, 3, 'c')], [{ start: 1, end: 1.29, shift: 5 }]));
  assert.deepEqual(out.map((c) => [c.start, c.end]), [[1.5, 1.8], [1.8, 3]]);
});

test('a moved sentence starts its own caption, also when the one before has no full stop', () => {
  const words = 'Free tool hai Isse time bachta hai.'.split(' ').map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.3 }));
  const moved = [{ start: 1.2, end: 2.7, shift: 5 }];
  assert.deepEqual(besideHidden(words, [], moved).map((part) => part.map((w) => w.text).join(' ')), ['Free tool hai', 'Isse time bachta hai.']);
  const middle = [{ start: 0.4, end: 0.7, shift: -2 }];
  assert.equal(besideHidden(words, [], middle).length, 3, 'the words after a moved sentence do not join the ones before it');
  assert.deepEqual(besideHidden(words, []).map((part) => part.length), [7]);
});

test('the older look says a move in words, not as an empty line', () => {
  const item = { kind: 'captions_text', labelKey: 'diff.captions.time', before: { shift: 0 }, after: { shift: -2 } };
  const said = diffSummary(item).lines.join(' | ');
  assert.match(said, /When a caption shows: as it is spoken to 0\.2 s earlier/);
  assert.doesNotMatch(said, /Caption  /);
});

/** A seeded made-up video: n captions of one to five words, one after another, some ran together, about half moved by `step`. */
function madeUp(step, n = 400) {
  let seed = 1000 + step;
  const rand = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const r3 = (x) => Math.round(x * 1000) / 1000;
  let t = 0;
  const cues = Array.from({ length: n }, (_, c) => {
    t += rand() < 0.5 ? 0 : rand() * 0.5;
    const words = Array.from({ length: 1 + Math.floor(rand() * 5) }, (_u, w) => {
      const start = r3(t);
      t += 0.08 + rand() * 0.3;
      const end = r3(t);
      t += rand() * 0.06;
      return { text: `c${c}w${w}`, start, end };
    });
    return { start: words[0].start, end: words.at(-1).end, text: words.map((w) => w.text).join(' '), wordTimes: words.map(({ start, end }) => ({ start, end })), ...(rand() < 0.5 ? { shift: step } : {}) };
  });
  return cues;
}

const drawnSettings = (more = {}) => {
  const s = defaultSettings();
  return { ...s, production: { ...s.production, captions: { ...s.production.captions, highlightWord: true, popScale: false, ...more } } };
};
const seconds = (clock) => clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
/** Every drawn event of the burned-in captions: which caption it belongs to, from when to when. */
const drawn = (cues) => buildAss(cues, { settings: drawnSettings(), frame: { w: 1080, captionBottom: 1500 } }).ass.split('\n')
  .filter((l) => l.startsWith('Dialogue'))
  .map((l) => { const [, start, end] = l.split(','); return { of: Number(/c(\d+)w/.exec(l)[1]), start: seconds(start), end: seconds(end) }; });

test('400 made-up captions for every step: no two drawn words of different captions are on screen together', () => {
  for (const step of [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]) {
    const events = drawn(moveShifted(madeUp(step)));
    assert.equal(new Set(events.map((e) => e.of)).size, 400, `step ${step}: every caption is drawn`);
    assert.deepEqual(events.filter((e) => !(e.end > e.start)).slice(0, 3), [], `step ${step}: every word is on screen for a time`);
    const clashes = events.filter((e, i) => i && e.start < events[i - 1].end - 1e-9);
    assert.deepEqual(clashes.slice(0, 3), [], `step ${step}: ${clashes.length} words drawn over the one before`);
  }
});

test('the words of a moved video stay inside their caption, in order; an unmoved video is the same list', () => {
  for (const step of [-5, 5]) {
    for (const cue of moveShifted(madeUp(step))) {
      assert.ok(cue.wordTimes.every((w, i) => w.start >= cue.start && w.end <= cue.end && w.end > w.start && (!i || w.start > cue.wordTimes[i - 1].start)), JSON.stringify(cue));
    }
  }
  const still = madeUp(0).map(({ shift: _s, ...cue }) => cue);
  assert.equal(moveShifted(still), still);
});

// The place of a caption follows the point it was said in, also when it was moved across the change to the next one.
const TIMINGS = [{ start: 0, end: 4 }, { start: 4, end: 8 }];
const word = (text, start) => ({ start, end: start + 0.5, text, wordTimes: [{ start, end: start + 0.5 }] });
/** What render.js does: a caption of a half-screen point sits on the seam, one of a full-face point under the face. */
function placed(cues, perScene, settings) {
  const seam = 1920 - splitFrame(settings, 'faceTop').captionBottom;
  const ready = cues.map((cue) => (perScene[pointAt(TIMINGS, cue)] === 'split' ? { ...cue, marginV: seam } : { ...cue, faceTop: 300, faceBottom: 1100 }));
  return buildAss(ready, { settings, frame: { w: 1080, captionBottom: 1500 } });
}
const moved = (cues, at, shift) => moveShifted(markShifts(cues, [{ start: at, end: at + 1, shift }]));

test('a full-face sentence moved earlier keeps its place under the face', () => {
  const cues = moved([word('one two', 3), word('three four', 4)], 4, -5);
  assert.equal(cues[1].start, 3.5, 'it now starts in the half-screen point');
  const { placements } = placed(cues, ['split', 'full'], drawnSettings());
  assert.ok(placements[1].bottom - placements[1].height >= 1100, JSON.stringify(placements[1]));
});

test('a half-screen sentence moved earlier stays on the seam and makes no header, with his own caption place', () => {
  const cues = moved([word('one two', 3), word('three four', 4)], 4, -5);
  const own = drawnSettings({ position: { x: 0.5, y: 0.4, scale: 1 } });
  const out = placed(cues, ['full', 'split'], own);
  const unmoved = placed([word('one two', 3), word('three four', 4)], ['full', 'split'], own);
  assert.equal(out.headerHeight, unmoved.headerHeight);
  assert.equal(out.placements[1].bottom, unmoved.placements[1].bottom);
});

test('a moved caption is never joined with one that stays', () => {
  const cues = markShifts([cue(0, 0.3, 'one'), cue(0.3, 1.5, 'two')], [{ start: 0.3, end: 1.5, shift: 2 }]);
  assert.equal(mergeShortCues(cues, { fits: () => true }).length, 2);
  assert.equal(mergeShortCues([cue(0, 0.3, 'one'), cue(0.3, 1.5, 'two')], { fits: () => true }).length, 1);
});

test('the player moves the same sentence by the same time, at once', () => {
  const look = M.captionStyle(fresh(), { production: { captions: { fontSize: 76, maxWordsPerChunk: 2 } } });
  const cuesFor = (pkg) => {
    const doc = buildDoc({ pkg, take: { id: 'tk_a', words }, rules: pauseRules(1) });
    return captionCues(doc, M.captionRows(doc, captionLinesFor(pkg, { tk_a: words })), look, { clock: outputClock(doc), width: (text) => measure(text, look.size, 800), room: 1047 });
  };
  const before = cuesFor(fresh());
  const k = before.find((c) => c.k > 0).k;
  const at = before.findIndex((c) => c.k === k);
  const lineId = M.captionRows(buildDoc({ pkg: fresh(), take: { id: 'tk_a', words }, rules: pauseRules(1) }), captionLinesFor(fresh(), { tk_a: words })).find((r) => r.k === k).id;
  const after = cuesFor(move(fresh(), -4, lineId));
  assert.equal(after.length, before.length);
  assert.ok(Math.abs(after[at].from - (before[at].from - 0.4)) < 1e-9, `${after[at].from} ${before[at].from}`);
  assert.ok(after.every((c, i) => i === 0 || c.from >= after[i - 1].to - 1e-9), 'never two at once');
  assert.ok(Math.abs(after[at].words[0].from - (before[at].words[0].from - 0.4)) < 1e-9, 'the colour follows too');
});

test('beside the caption: Earlier and Later, and under it how far it stands; the ends of the range are held', () => {
  const row = { id: 'hook:1', k: 0, text: 'Seeds need water.', said: 'Seeds need water.' };
  const plain = String(onScreenView(row));
  assert.match(plain, /data-cs="earlier"[^>]*>Earlier</);
  assert.match(plain, /data-cs="later"[^>]*>Later</);
  assert.match(plain, /Shows as it is spoken\.<span class="cap-voice"> Your voice stays as it is\.<\/span>/);
  assert.match(String(onScreenView({ ...row, shift: -2 })), /Shows 0\.2 s earlier\./);
  assert.match(String(onScreenView({ ...row, shift: 5 })), /Shows 0\.5 s later\./);
  assert.match(String(onScreenView({ ...row, shift: 5 })), /data-cs="later"[^>]*aria-disabled="true"/);
  assert.match(String(onScreenView({ ...row, shift: -5 })), /data-cs="earlier"[^>]*aria-disabled="true"/);
  assert.deepEqual(M.shiftCommand(row, -1), { type: 'caption.line', lineId: 'hook:1', shift: -1 });
  assert.deepEqual(M.shiftCommand({ ...row, shift: -1 }, 1), { type: 'caption.line', lineId: 'hook:1', shift: 0 });
  assert.equal(M.shiftCommand({ ...row, shift: 5 }, 1), null);
  assert.equal(M.shiftCommand(undefined, 1), null);
});

test('what changed says the move by itself, not as new words', () => {
  const before = baseProject();
  const line = before.package.takePlan.lines.find((l) => l.status === 'kept');
  const moved = afterCommands(before, { type: 'caption.line', lineId: line.id, shift: -2 });
  const [item, ...rest] = diffProjects(before, moved, baseContext());
  assert.deepEqual(rest, []);
  assert.deepEqual([item.kind, item.labelKey, item.command, item.before, item.after], ['captions_text', 'diff.captions.time', 'caption.line', { shift: 0 }, { shift: -2 }]);
});

test('the change card names the move in words', () => {
  const { cards: [card] } = detailOf({ summary: { items: [{ kind: 'captions_text', labelKey: 'diff.captions.time', command: 'caption.line', before: { shift: 0 }, after: { shift: -2 } }] } }, { doc: {} });
  assert.match(JSON.stringify(card), /When the caption shows/);
  assert.match(JSON.stringify(card), /as it is spoken/);
  assert.match(JSON.stringify(card), /0\.2 s earlier/);
});
