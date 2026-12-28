// Another opening in the words of the app: "What changed" on the Edit screen, and what Check says is new since the last video. Another opening moves the names
// of the sentences on (their places in the text): no line of the two may name a sentence he did not touch.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { shop } from './opening-helpers.js';
import { redoEditorDraft, undoEditorDraft, getEditorHistoryItem } from '../src/content/edit-drafts.js';
import { withCorrections } from '../src/content/caption-truth.js';
import { newsBetween } from '../src/content/version-news.js';
import { detailOf } from '../public/v5/features/edit/changes.model.js';
import { CHANGES } from '../public/v5/strings/en.edit-changes.js';

const doc = { lines: [], words: [] };

test('"What changed": the step names its own sentence, and an older step names the sentence it was about, by its name of now', () => {
  const v = shop();
  const spots = () => v.draft().history.map((h) => h.spots?.map((s) => s.lineId ?? 'word') ?? null);
  v.send({ type: 'caption.line', lineId: v.idOf('printer'), text: 'Printer band' });
  v.send({ type: 'words.cut', takeId: v.wordsOf('chai').takeId, ranges: [{ firstWord: 0, lastWord: 0 }], cut: true });
  assert.deepEqual(spots(), [['hook:2'], ['word']]);
  const chai = v.idOf('chai');
  v.use('chai');
  assert.deepEqual(spots(), [['hook:3'], ['word'], ['hook:1']]);
  v.send({ type: 'caption.line', lineId: v.idOf('grahak'), hide: true });
  assert.deepEqual(spots(), [['hook:3'], ['word'], ['hook:1'], ['hook:4']]);
  v.use('naya');
  assert.deepEqual(spots(), [['hook:4'], ['word'], ['hook:2'], ['hook:5'], ['hook:1']]);
  undoEditorDraft(v.db, v.id, v.draft().rev);
  assert.deepEqual(spots(), [['hook:3'], ['word'], ['hook:1'], ['hook:4'], ['p2:2']]);
  undoEditorDraft(v.db, v.id, v.draft().rev);
  undoEditorDraft(v.db, v.id, v.draft().rev);
  assert.deepEqual(spots(), [['hook:2'], ['word'], [chai], null, null], 'a step he took back after it is about names the draft does not have');
  redoEditorDraft(v.db, v.id, v.draft().rev);
  assert.deepEqual(spots()[2], ['hook:1']);
});

test('the step as he reads it: the first sentence before and after, and nothing else', () => {
  const v = shop();
  v.use('chai');
  const { cards } = detailOf(getEditorHistoryItem(v.db, v.id, 0), { doc });
  assert.deepEqual(cards.map((c) => c.title), [CHANGES.cards.opening]);
  assert.deepEqual(cards[0].sides.map((s) => s.words.map((w) => w.text).join(' ')), ['Namaste dosto, meri dukaan ka hisaab roz gadbad hota tha.', 'chai garam rakhna mat bhoolo.']);
  assert.ok(CHANGES.actions['opening.use']);
  v.use('namaste');
  assert.equal(detailOf(getEditorHistoryItem(v.db, v.id, 1), { doc }).cards.length, 1);
});

test('Check says nothing is new when only the opening is another one, and counts what really changed', () => {
  const v = shop();
  v.send({ type: 'caption.line', lineId: v.idOf('printer'), text: 'Printer band' });
  const before = v.pkg();
  v.use('chai');
  assert.equal(newsBetween(before, v.pkg()), null);
  v.send({ type: 'line.decision', lineId: v.idOf('grahak'), decision: 'drop' });
  v.send({ type: 'caption.line', lineId: v.idOf('printer'), text: 'Printer band tha' });
  const news = newsBetween(before, v.pkg());
  assert.deepEqual([news.sentences, news.captions.changed], [{ more: 0, less: 1, changed: 0 }, 1]);
});

test('a caption he corrected before is not learned a second time because its sentence has another name', () => {
  const v = shop();
  v.send({ type: 'caption.line', lineId: v.idOf('printer'), text: 'Printor subah chalta hi nahi tha.' });
  const before = v.pkg();
  assert.equal(withCorrections(before, v.wordsByTake, null).pairs.length, 1);
  v.use('chai');
  assert.deepEqual(withCorrections(v.pkg(), v.wordsByTake, before).pairs, []);
});
