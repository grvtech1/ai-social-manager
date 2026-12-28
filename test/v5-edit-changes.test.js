// "What changed" on the Edit screen (public/v5/features/edit/changes.model.js and changes.view.js) and the speed of the whole video
// (sound.model.js, sound.view.js): pure, no page and no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PKG, TAKE, TAKE_ID, WORDS, RULES, withPlan } from './v5-edit-fixture.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { actionOf, detailOf, goBackCount, linesOfSpots, rowsOf, stepKey, whenText } from '../public/v5/features/edit/changes.model.js';
import { changesPanel } from '../public/v5/features/edit/changes.view.js';
import { speedRows, speedSetCommand } from '../public/v5/features/edit/sound.model.js';
import { soundPanel } from '../public/v5/features/edit/sound.view.js';
import { dockView } from '../public/v5/features/edit/dock.view.js';

const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const step = (type, extra = {}) => ({ type, at: '2026-12-27T11:55:00.000Z', applied: true, by: 'owner', why: null, commandKinds: [type], ...extra });

test('the rows: newest first, what it was, at which sentence, when and who, and how many changes going back takes', () => {
  const history = [
    step('words.cut', { spots: [{ takeId: TAKE_ID, word: 1 }], by: 'rules', at: '2026-12-27T09:00:00.000Z' }),
    step('line.decision', { spots: [{ lineId: 'l2' }, { lineId: 'l3' }, { lineId: 'gone' }], by: 'ai', why: 'It repeats.' }),
    step('pace.set', { applied: false, at: '2026-12-27T11:59:40.000Z' }),
  ];
  const rows = rowsOf({ history, doc, now: NOW });
  assert.deepEqual(rows.map((r) => [r.index, r.what, r.who, r.when, r.count, r.applied]), [
    [2, 'Changed the speed of the video', 'You', 'just now', 0, false],
    [1, 'Cut a sentence', 'AI', '5 min ago', 1, true],
    [0, 'Cut words', 'The app', '3 h ago', 2, true],
  ]);
  assert.equal(rows[0].place, null, 'a change of the whole video names no sentence');
  assert.deepEqual(rows[1].place, { k: doc.lines.findIndex((l) => l.id === 'l2'), quote: 'Ye galti aapki hai.', more: 'and 1 more sentence' });
  assert.equal(rows[1].why, 'It repeats.');
  assert.equal(rows[2].place.quote, 'Hi dosto, toh ChatGPT se PDF nahi.');
});

test('a long sentence is named by its first words', () => {
  const long = withPlan((plan) => ({ ...plan, lines: [{ ...plan.lines[0], end: WORDS[17].end }] }));
  const one = buildDoc({ pkg: long, take: TAKE, rules: RULES });
  assert.equal(rowsOf({ history: [step('line.decision', { spots: [{ lineId: 'l1' }] })], doc: one, now: NOW })[0].place.quote, 'Hi dosto, toh ChatGPT se PDF nahi…');
});

test('a word of another take names no sentence; a video of several takes is told in screen words', () => {
  assert.deepEqual(linesOfSpots([{ takeId: 'ast_other', word: 1 }, { takeId: TAKE_ID, word: 400 }], doc), []);
  const roll = { toWords: (takeId, first) => (takeId === 'ast_two' ? [first + 9] : []) };
  assert.deepEqual(linesOfSpots([{ takeId: 'ast_two', word: 0 }, { takeId: 'ast_two', word: 1 }], doc, roll), [doc.words[9].line]);
});

test('what one press did: its own name, putting back, a clean up, several things at once', () => {
  assert.equal(actionOf(step('words.cut', { back: true })), 'Put words back');
  assert.equal(actionOf(step('words.cut', { commandKinds: ['words.cut', 'words.cut'] })), 'Cut words');
  assert.equal(actionOf(step('words.cut', { kind: 'cleanup', commandKinds: ['words.cut', 'speed.range'] })), 'Cleaned up the recording');
  assert.equal(actionOf(step('words.cut', { kind: 'roll' })), 'Cut words');
  assert.equal(actionOf(step('pace.set', { commandKinds: ['pace.set', 'music.set'] })), '2 changes: changed the speed of the video, changed the music');
  assert.equal(actionOf(step('new.thing')), 'A change');
});

test('how many changes going back takes: the ones from there on that are in the video', () => {
  const history = [step('a'), step('b'), step('c', { applied: false })];
  assert.equal(goBackCount(history, 0), 2);
  assert.equal(goBackCount(history, 1), 1);
  assert.equal(goBackCount(history, 2), 0);
  assert.notEqual(stepKey(history[0]), stepKey(history[1]));
  assert.equal(whenText('2026-12-25T10:00:00.000Z', NOW), '25 Dec');
  assert.equal(whenText('nonsense', NOW), '');
});

const words = (side) => side.words.map((w) => (w.mark ? `[${w.mark}:${w.text}]` : w.text)).join(' ');
const cutItem = (action, ...list) => ({ kind: 'cut', labelKey: `diff.cut.${action}`, takeRange: { takeId: TAKE_ID, from: WORDS[list[0]].start, to: WORDS[list.at(-1)].end }, words: list.map((i) => WORDS[i]) });
const cutDoc = (...ranges) => buildDoc({ pkg: withPlan((plan) => ({ ...plan, wordCuts: [{ takeId: TAKE_ID, ranges: ranges.map(([a, b]) => ({ firstWord: a, lastWord: b, from: WORDS[a].start, to: WORDS[b].end })) }] })), take: TAKE, rules: RULES });

test('a word cut: the sentence without that change and the sentence now; other cuts stay out of both', () => {
  const after = cutDoc([0, 2], [4, 4]);
  const got = detailOf({ summary: { items: [cutItem('cut_words', 4)] } }, { doc: after });
  assert.equal(got.cards.length, 1);
  assert.deepEqual(got.cards[0].sides.map((s) => s.label), ['Without this change', 'Now']);
  assert.equal(words(got.cards[0].sides[0]), 'ChatGPT [del:se] PDF nahi.');
  assert.equal(words(got.cards[0].sides[1]), 'ChatGPT PDF nahi.');
});

test('the same step once it is taken back: now is the side without it, the other says "With this change"', () => {
  const got = detailOf({ summary: { items: [cutItem('cut_words', 4)] } }, { doc: cutDoc([0, 2]), applied: false });
  assert.deepEqual(got.cards[0].sides.map((s) => s.label), ['Now', 'With this change']);
  assert.equal(words(got.cards[0].sides[0]), 'ChatGPT [del:se] PDF nahi.');
  assert.equal(words(got.cards[0].sides[1]), 'ChatGPT PDF nahi.');
});

test('words put back are marked on the side that has them', () => {
  const got = detailOf({ summary: { items: [cutItem('restore_words', 16)] } }, { doc: cutDoc([0, 2]) });
  assert.equal(words(got.cards[0].sides[0]), 'Fix number one likho.');
  assert.equal(words(got.cards[0].sides[1]), 'Fix number one [ins:umm] likho.');
});

test('a sentence cut, a caption, the speed, and the length last; a long list is cut short and says how much is left', () => {
  const items = [
    { kind: 'length', lengthBefore: 62, lengthAfter: 58 },
    { kind: 'cut', labelKey: 'diff.cut.drop_line', after: { status: 'dropped', text: 'Ye galti aapki hai.' } },
    { kind: 'captions_text', labelKey: 'diff.captions.text', before: { text: 'galti' }, after: null },
    { kind: 'timing', labelKey: 'diff.timing.speed', before: { speed: 1 }, after: { speed: 1.05 } },
  ];
  const got = detailOf({ summary: { items } }, { doc });
  assert.deepEqual(got.cards.map((c) => [c.title, ...c.sides.map(words)]), [
    ['Sentence', '[del:Ye galti aapki hai.]', 'Not in the video'],
    ['Caption', 'galti', 'No caption'],
    ['Speed of the whole video', 'As recorded', 'Faster'],
    ['Video length', '1:02', 'about 0:58'],
  ]);
  assert.equal(got.more, '');
  const many = Array.from({ length: 9 }, (_, i) => ({ kind: 'captions_text', labelKey: 'diff.captions.text', before: { text: `a${i}` }, after: { text: `b${i}` } }));
  const short = detailOf({ summary: { items: [...many, items[0]] } }, { doc });
  assert.equal(short.cards.length, 7);
  assert.equal(short.cards.at(-1).title, 'Video length');
  assert.equal(short.more, 'and 3 more places');
});

test('a file of his over the words: its place, from where it plays and for how long; another file is called another', () => {
  const side = (over = {}, times = {}) => ({ look: 'file', from: 7, to: 9.9, file: { assetId: 'ast_clip', start: 0, place: 'full', ...over }, ...times });
  const card = (labelKey, before, after) => detailOf({ summary: { items: [{ kind: 'other', field: 'insert', labelKey, before, after }] } }, { doc }).cards.map((c) => [c.title, ...c.sides.map(words)])[0];
  assert.deepEqual(card('diff.insert.add', null, side()), ['Over your words', 'Nothing', 'Your file: fills the picture (2.9 s)']);
  assert.deepEqual(card('diff.insert.change', side(), side({ start: 12.5, place: 'above' }, { to: 9 })), ['Over your words', 'Your file: fills the picture (2.9 s)', 'Your file: above, you below (2 s, from 0:12.5)']);
  assert.equal(card('diff.insert.change', side(), side({ assetId: 'ast_other' }))[2], 'Another file of yours: fills the picture (2.9 s)');
});

test('the panel: the empty list says so, the way back says how many, a taken back line has its stamp, his words are escaped', () => {
  assert.match(String(changesPanel({ rows: [] })), /Nothing has changed since your last save\./);
  const rows = rowsOf({ history: [step('words.cut', { why: '<b>x</b>' }), step('pace.set'), step('music.set', { applied: false })], doc, now: NOW });
  const open = String(changesPanel({ rows, open: 0, detail: { cards: [], more: '' } }));
  assert.match(open, /Takes back this change and the newer ones, 2 in all\. Redo brings them again until you change something else\./);
  assert.match(open, /data-chg="back:0"/);
  assert.match(open, /Since your last save, newest first\./);
  assert.match(open, /Taken back/);
  assert.match(open, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(open, /style=/);
  assert.match(String(changesPanel({ rows, open: 2, detail: null })), /Redo brings it again\./);
  assert.match(String(changesPanel({ rows, open: 1, detail: { failed: 'The app is busy' } })), /could not be read\. The app is busy/);
});

test('the speed of the whole video: three choices with the length each gives, only for a video cut from takes', () => {
  const clock = { end: 76, pace: 1, pieces: [{ from: 0, to: 76, at: 0, rate: 1 }] };
  const rows = speedRows({ pkg: PKG, clock, speed: 1.02 });
  assert.deepEqual(rows.map((r) => [r.name, r.on]), [['made', false], ['little', true], ['faster', false]]);
  assert.deepEqual(rows.map((r) => r.length), ['1:16', '1:14', '1:12']);
  assert.equal(speedRows({ pkg: PKG, clock: { ...clock, about: true }, speed: 1 })[2].length, 'about 1:12');
  assert.equal(speedRows({ pkg: { generation: {} }, clock, speed: 1 }), null);
  assert.deepEqual(speedSetCommand('faster', 1), { type: 'pace.set', speed: 1.05 });
  assert.deepEqual(speedSetCommand('made', 1.02), { type: 'pace.set', speed: 1 });
  assert.equal(speedSetCommand('made', 1), null);
  assert.equal(speedSetCommand('toString', 1), null);
});

test('the Sound panel draws the speed beside the pauses, and nothing for a video without one', () => {
  const base = { tunes: [], mix: { voice: 0, music: 0, sfx: 0 }, on: { music: false, sfx: true } };
  const with3 = String(soundPanel({ ...base, speeds: speedRows({ pkg: PKG, clock: { end: 76, pace: 1, pieces: [{ from: 0, to: 76, at: 0, rate: 1 }] }, speed: 1 }) }));
  assert.match(with3, /Speed of the whole video/);
  assert.match(with3, /data-cs="speed:made" aria-pressed="true"/);
  assert.match(with3, /A little faster/);
  assert.doesNotMatch(String(soundPanel(base)), /Speed of the whole video/);
});

// ---- the ways out of a sentence ----
const dockOf = (video) => String(dockView({ doc, selected: { line: 0 }, video }));

test('a sentence leads to a web page on it; with changes not saved the page waits for Next', () => {
  const video = { id: 'cnt_1', lines: PKG.takePlan.lines, unsaved: false };
  assert.match(dockOf(video), /href="#\/page\/cnt_1\/s1\?from=edit"[^>]*>Show a web page</);
  assert.doesNotMatch(dockOf(video), /#\/files/, 'his files stand over the words from "Show over these words", so no link leads away to them');
  const waiting = dockOf({ ...video, unsaved: true });
  assert.doesNotMatch(waiting, /#\/page\//);
  assert.match(waiting, /Show a web page: press Next first, it saves your changes/);
  assert.doesNotMatch(dockOf(null), /#\/page/);
});
