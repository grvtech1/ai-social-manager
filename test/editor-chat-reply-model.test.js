// R5 P5b: when the chat answer is a "draft" answer (the switch is on) it is drawn as a card; any other answer keeps today's line.
// Pure model, no DOM.  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-chat-reply-model.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { chatReplyModel } from '../public/js/editor-chat-reply-model.js';

const applied = { by: 'rules', reply: 'Point 3 shown full screen: added to your draft. You can undo it in the editor under Changes.', changed: [3], errors: [], draftRev: 5 };
const proposal = { by: 'ai', reply: 'Preparing suggestions. Suggestions will appear in the editor under Changes. Nothing changes until you tick the ones you want.', changed: [], errors: [], proposal: { jobId: 'j1', status: 'queued', alreadyRunning: false } };

test('a draft answer: the sentence, a See changes link and the storyboard note, no suggestions link', () => {
  const card = chatReplyModel(applied);
  assert.equal(card.text, applied.reply);
  assert.deepEqual(card.errors, []);
  assert.equal(card.seeChanges, true);
  assert.equal(card.seeSuggestions, false);
  assert.equal(card.storyboardNote, true);
});

test('a proposal answer: a See suggestions link; nothing was changed, so no storyboard note and no changes link', () => {
  const card = chatReplyModel(proposal);
  assert.equal(card.seeSuggestions, true);
  assert.equal(card.seeChanges, false);
  assert.equal(card.storyboardNote, false);
  assert.equal(chatReplyModel({ ...proposal, proposal: { jobId: 'j1', status: 'running', alreadyRunning: true } }).seeSuggestions, true);
});

test('a takes request drafted (draftRev, nothing in changed) is still a draft answer', () => {
  const card = chatReplyModel({ by: 'rules', reply: 'Faster: added to your draft.', changed: [], errors: [], draftRev: 9 });
  assert.equal(card.seeChanges, true);
});

test('the old shape (flag off) and answers with neither draftRev nor proposal are not cards', () => {
  assert.equal(chatReplyModel({ by: 'ai:gemini/m', reply: 'Changed point 3.', changed: [3], errors: [], versionNo: 4, queued: true }), null);
  assert.equal(chatReplyModel({ by: 'rules', reply: 'Nothing was changed.', changed: [], errors: ['point 9 does not exist'] }), null);
  assert.equal(chatReplyModel({ by: 'rules', reply: 'Point 2 is already shown full screen.', changed: [], errors: [] }), null);
  for (const bad of [null, undefined, 'x', 3, [], {}, { reply: 'x', draftRev: 'no' }, { draftRev: 4 }, { reply: 7, draftRev: 4 }, { reply: 'x', proposal: 'no' }]) assert.equal(chatReplyModel(bad), null);
});

test('errors are plain strings, at most five, each cut to 300; the sentence is cut to 400; the input is not changed', () => {
  const input = Object.freeze({ ...applied, reply: 'r'.repeat(900), errors: Object.freeze(['<img src=x onerror=alert(1)>', ...Array.from({ length: 9 }, (_, i) => 'e'.repeat(500) + i), 7, null]) });
  const card = chatReplyModel(input);
  assert.equal(card.text.length, 400);
  assert.equal(card.errors.length, 5);
  assert.equal(card.errors[0], '<img src=x onerror=alert(1)>', 'kept as text: the view escapes it');
  assert.ok(card.errors.every((e) => typeof e === 'string' && e.length <= 300));
});
