// B1 / S5b (screen side): the lines the Edit screen's insert panel shows when a card is not, or may not be, in the video
// (the server says which in the draft's `insertNotes`; section 2A of the plan). One test per sentence, word for word,
// plus: only the chosen card's own line, nothing when there is no note, and the approved-video line only on this panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STRINGS } from '../public/v5/strings/en.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { dockView } from '../public/v5/features/edit/dock.view.js';
import { noteLine } from '../public/v5/features/edit/insert-note.model.js';
import { screenState, withDraft } from '../public/v5/features/edit/edit.data.js';
import { PKG, TAKE, RULES, TAKE_ID, WORDS, deepFreeze } from './v5-edit-fixture.js';

const E = STRINGS.edit;
const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const clock = outputClock(doc, { rules: RULES, speed: 1 });
const [first, second] = doc.inserts;
const noteFor = (insert, code, extra = {}) => ({ takeId: insert.takeId, fromWord: insert.fromWord, code, ...extra });
const panel = (notes, selected = { insert: first.n }) => String(dockView({ doc, clock, selected, notes }));
const SIX = 'Making a new version needs a new OK. A scheduled post will stop.';

const SENTENCES = [
  ['line 1, the switch is off', noteFor(first, 'off'), 'Cards are off, so Insert 1 is not in the video. In Settings, turn on: Show editor cards in the video.'],
  ['line 2, the split layout', noteFor(first, 'split'), 'Insert 1 is not shown: this line uses the split layout. Use the face layout to show it.'],
  ['line 3, a clip made before cards', noteFor(first, 'no-geometry'), 'Insert 1 is not shown: this clip was made before cards were supported. Make the clip again.'],
  ['line 4, approved or scheduled, one insert', noteFor(first, 'approved', { count: 1 }), `This video has 1 insert that is not in the approved video. Make a new version to add it. ${SIX}`],
  ['line 4, approved or scheduled, many inserts', noteFor(first, 'approved', { count: 3 }), `This video has 3 inserts that are not in the approved video. Make a new version to add them. ${SIX}`],
  ['line 5a, the take is gone', noteFor(first, 'take-gone'), 'Insert 1 is not shown: the take it was made on is no longer in this video.'],
  ['line 5b, the line is left out or moved', noteFor(first, 'line-out'), 'Insert 1 is not shown: its line is left out, or now comes from another take.'],
  ['line 5c, every word cut', noteFor(first, 'all-cut'), 'Insert 1 is not shown: every word under it was cut.'],
];

for (const [name, note, sentence] of SENTENCES) {
  test(`${name}: "${sentence.slice(0, 48)}..." word for word, in the insert panel`, () => {
    assert.equal(noteLine(note, first), sentence);
    assert.ok(panel([note]).replace(/<[^>]+>/g, '').includes(sentence), 'shown in the panel (a link inside it adds no words)');
  });
}

test('the card number is the one the screen shows for that card (the second card says Insert 2)', () => {
  assert.equal(second.n, 2);
  assert.equal(noteLine(noteFor(second, 'all-cut'), second), 'Insert 2 is not shown: every word under it was cut.');
  assert.ok(panel([noteFor(second, 'split')], { insert: second.n }).includes('Insert 2 is not shown: this line uses the split layout.'));
});

test('a 3D, screen or paper card was never drawn: its row says that itself, so the note of the server adds no second line', () => {
  for (const code of ['waits-3d', 'waits-screen', 'waits-paper']) assert.equal(noteLine(noteFor(second, code), second), '');
  assert.equal(panel([noteFor(second, 'waits-3d')], { insert: second.n }).match(/not in the video/g).length, 1);
});

test('a file of his over the words has its own sentences; what already stands there comes in the words of the app', () => {
  const file = { n: 3, look: 'file' };
  assert.match(noteLine({ code: 'file-gone' }, file), /^This file is gone from this computer/);
  assert.equal(noteLine({ code: 'cold-open', say: 'The opening stands here.' }, file), 'The opening stands here.');
  assert.equal(noteLine({ code: 'something-new' }, file), '');
});

test('only the chosen card shows its own line; a sentence, or nothing chosen, shows none', () => {
  const notes = [noteFor(first, 'all-cut'), noteFor(second, 'split')];
  const one = panel(notes);
  assert.ok(one.includes('Insert 1 is not shown: every word under it was cut.'));
  assert.equal(one.includes('Insert 2 is not shown'), false);
  assert.equal(panel(notes, { line: 0 }).includes('is not shown'), false);
  assert.equal(panel(notes, null).includes('is not shown'), false);
});

test('no note, no line: the panel is exactly what it was', () => {
  const plain = String(dockView({ doc, clock, selected: { insert: first.n } }));
  assert.equal(panel([]), plain);
  assert.equal(panel(undefined), plain);
  assert.equal(panel([noteFor(second, 'split')]), plain, 'a note for another card');
});

test('an unknown code shows nothing (an older screen with a newer server)', () => {
  assert.equal(noteLine(noteFor(first, 'something-new'), first), '');
});

test('the line is plain text in a paragraph (no markup from the note), and the panel has no style attribute', () => {
  const out = panel([noteFor(first, 'off')]);
  assert.match(out, /<p class="muted pickline"[^>]*>Cards are off/);
  assert.doesNotMatch(out, /\sstyle\s*=/i);
});

// ---- where the notes come from and where they do not go ----

const raw = () => deepFreeze({
  detail: { item: { id: 'cnt_1', title: 'T', language: 'hinglish', state_reason: 'r', current_version_id: 'ver_2', targetPlatforms: ['instagram'] }, version: { id: 'ver_2', package: PKG } },
  accounts: { instagram: { status: 'connected' } }, settings: { publishing: { platforms: ['instagram'] } }, posts: [],
  editor: { rev: 2, baseVersionId: 'ver_2', project: { package: PKG }, canUndo: false, canRedo: false, dirty: false, stale: false, history: [], takes: [{ id: TAKE_ID, name: 'rec.mp4', seconds: 12, clock: 'file', words: WORDS }] },
  takes: { takes: [{ id: TAKE_ID, url: TAKE.url, seconds: 12 }], pauses: { face: 1.4, broll: 1 }, speed: 1 },
  preflight: null,
});

test('the screen state keeps the draft\'s notes; an answer without notes clears them (a command answer is the whole truth)', () => {
  const answers = raw();
  const notes = [noteFor(first, 'off')];
  const s = screenState({ ...answers, editor: { ...answers.editor, insertNotes: notes } });
  assert.deepEqual(s.draft.insertNotes, notes);
  assert.deepEqual(screenState(answers).draft.insertNotes, [], 'none when the server sent none');
  const next = withDraft(s, { rev: 3, project: { package: PKG }, dirty: true, stale: false, canUndo: true, canRedo: false, history: [] });
  assert.deepEqual(next.draft.insertNotes, [], 'the new answer had none: the old ones do not stay');
  assert.deepEqual(withDraft(s, { rev: 3, project: { package: PKG }, insertNotes: [noteFor(second, 'split')] }).draft.insertNotes, [noteFor(second, 'split')]);
});

test('the approved-video line is on the Edit screen\'s insert panel only: no other screen reads it', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'v5');
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.js$/.test(e.name) ? [path.join(dir, e.name)] : []));
  const users = files(root).filter((f) => /cardApproved|insertNotes/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f).replaceAll('\\', '/')).sort();
  // roll.plan.model.js puts the notes of several takes under one another for the same panel; over.route.js is the panel of a file over his words
  assert.deepEqual(users, ['features/edit/edit.data.js', 'features/edit/edit.route.js', 'features/edit/insert-note.model.js', 'features/edit/over.route.js', 'features/edit/roll.plan.model.js', 'strings/en.js']);
});
