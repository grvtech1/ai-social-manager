// App v5 P1A (PR 2): the cover on the Post screen. Candidates come from GET /api/renders/:id/covers; picking one is PUT .../cover;
// when the AI picked the cover (chosenBy 'ai': the Paper drawing importer chooses as 'claude-code') the AI PICK note shows with Undo
// = DELETE .../cover (clearCover). A cover changed after approval holds the post at publish time (publisher.js), so it warns first too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { coverChoices, coverUndo } from '../public/v5/features/post/cover.model.js';
import { coverView } from '../public/v5/features/post/post.view.js';

const cand = (run, id) => ({ id, look: 'pro', t: 3, issues: [], url: `/files/r/covers/${run}/cover-${id}-pro.png`, edgesUrl: null });
const ANSWER = Object.freeze({
  renderId: 'rnd_1',
  chosen: { run: 'R2', id: '1B', look: 'pro', url: '/files/r/covers/R2/cover-1B-pro.png' },
  chosenBy: 'ai',
  runs: [
    { run: 'R2', candidates: [cand('R2', '1A'), cand('R2', '1B'), cand('R2', '1C'), cand('R2', '2A'), cand('R2', '2B'), cand('R2', '2C')] },
    { run: 'R1', candidates: [cand('R1', '1A')] },
  ],
});

test('the newest set of covers, at most 5, with the chosen one marked', () => {
  const m = coverChoices(ANSWER);
  assert.equal(m.renderId, 'rnd_1');
  assert.deepEqual(m.items.map((c) => `${c.run}/${c.id}`), ['R2/1A', 'R2/1B', 'R2/1C', 'R2/2A', 'R2/2B']);
  assert.deepEqual(m.items.filter((c) => c.on).map((c) => c.id), ['1B']);
  assert.ok(Object.isFrozen(m) && Object.isFrozen(m.items));
});

test('a chosen cover from an older set is shown first, so it is never hidden', () => {
  const m = coverChoices({ ...ANSWER, chosen: { run: 'R1', id: '1A', url: '/files/r/covers/R1/cover-1A-pro.png' } });
  assert.equal(`${m.items[0].run}/${m.items[0].id}`, 'R1/1A');
  assert.equal(m.items[0].on, true);
  assert.equal(m.items.length, 5);
});

test('AI PICK only when the AI chose the cover; his own pick or no pick shows none', () => {
  assert.deepEqual(coverChoices(ANSWER).aiPick, { reason: 'The AI picked this cover from the frames of your video.' });
  assert.equal(coverChoices({ ...ANSWER, chosenBy: 'owner' }).aiPick, null);
  assert.equal(coverChoices({ ...ANSWER, chosen: null, chosenBy: null }).aiPick, null);
});

test('no covers, or a broken answer, gives an empty list (the page says so) and never a candidate without a picture', () => {
  assert.deepEqual(coverChoices(null).items, []);
  assert.deepEqual(coverChoices({ renderId: 'r', runs: [{ run: 'R', candidates: [{ id: '1A', url: null }] }] }).items, []);
});

test('the cover view: picture buttons (pressed = chosen), the AI PICK note with Undo, and an empty state', () => {
  const html = String(coverView(coverChoices(ANSWER), { canUndo: true }));
  assert.equal((html.match(/class="cv/g) ?? []).length, 5);
  assert.match(html, /<button type="button" class="cv on"[^>]*data-run="R2" data-id="1B"[^>]*aria-pressed="true"/);
  assert.match(html, /<img src="\/files\/r\/covers\/R2\/cover-1B-pro\.png" alt=""/);
  assert.match(html, /class="pick"/);
  assert.match(html, /The AI picked this cover from the frames of your video\./);
  assert.match(html, /data-undo="cover"[^>]*>.*Undo<\/button>/);
  assert.doesNotMatch(String(coverView(coverChoices({ ...ANSWER, chosenBy: 'owner' }))), /class="pick"/);
  assert.match(String(coverView(coverChoices(null))), /No covers made for this video yet\./);
  assert.doesNotMatch(html, /style=/);
});

const PICK = (over = {}) => ({ id: 'pck_cover00001', kind: 'cover', reason: 'r', undone: false, undoable: true, revokesApproval: false, before: null, after: { run: 'R2', id: '1B', look: 'pro' }, ...over });

test('coverUndo: the open AI pick that made the cover now chosen, else null (then Undo clears the cover as before)', () => {
  assert.deepEqual(coverUndo([PICK()], ANSWER), { pickId: 'pck_cover00001', revokesApproval: false });
  assert.deepEqual(coverUndo([PICK({ revokesApproval: true })], ANSWER), { pickId: 'pck_cover00001', revokesApproval: true });
  assert.equal(coverUndo([PICK({ after: { run: 'R1', id: '1A' } })], ANSWER), null, 'a pick for another cover');
  assert.equal(coverUndo([PICK({ undoable: false })], ANSWER), null);
  assert.equal(coverUndo([PICK({ undone: true })], ANSWER), null);
  assert.equal(coverUndo([PICK({ kind: 'look' })], ANSWER), null);
  assert.equal(coverUndo([PICK({ id: '../x' })], ANSWER), null, 'an id that is not a pick id');
  assert.equal(coverUndo([PICK()], { ...ANSWER, chosenBy: 'owner' }), null, 'his own cover has no AI pick');
  assert.equal(coverUndo(null, ANSWER), null);
  assert.equal(coverUndo([PICK()], null), null);
});

test('the cover view: Undo carries the pick id when there is one, else the word cover', () => {
  assert.match(String(coverView(coverChoices(ANSWER), { pickId: 'pck_cover00001', canUndo: true })), /data-undo="pck_cover00001"/);
  assert.match(String(coverView(coverChoices(ANSWER), { pickId: null, canUndo: true })), /data-undo="cover"/);
  assert.doesNotMatch(String(coverView(coverChoices({ ...ANSWER, chosenBy: 'owner' }), { pickId: 'pck_cover00001' })), /data-undo/);
});

test('the cover view on the phone: the AI PICK note stays, but there is no Undo (it changes what is published)', () => {
  const phone = String(coverView(coverChoices(ANSWER), { canUndo: false, pickId: 'pck_cover00001' }));
  assert.match(phone, /class="pick"/);
  assert.match(phone, /The AI picked this cover/);
  assert.doesNotMatch(phone, /data-undo|Undo/);
  assert.match(String(coverView(coverChoices(ANSWER), { canUndo: true })), /data-undo="cover"/);
  assert.doesNotMatch(String(coverView(coverChoices(ANSWER))), /data-undo/, 'no answer about the laptop yet: no Undo (fails closed)');
});

test('the cover view: the warning before a change on an approved video', () => {
  const html = String(coverView(coverChoices(ANSWER), { step: 'warn' }));
  assert.match(html, /role="alert"/);
  assert.match(html, /Changing the cover needs a new OK/);
  assert.match(html, /data-cv="confirm"[^>]*>Change the cover</);
  assert.match(html, /data-cv="cancel"[^>]*>Keep this cover</);
});
