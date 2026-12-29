// His heard words, spelled right, on the screens (pure parts and the routes): what stands in his words, where else a word can be changed in
// one press, and the list in Settings. Made-up words only.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerWordFixes } from '../src/web/api-word-fixes.js';
import { createRecording } from '../src/content/recording-start.js';
import { routeCall } from './route-call.js';
import { learnWords, wordPairs } from '../src/content/word-fixes.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { diffDocView } from '../public/v5/features/edit/doc.patch.js';
import { captionRows, slipsOf } from '../public/v5/features/edit/cap.model.js';
import { morePlaces } from '../public/v5/features/edit/words.model.js';
import { moreView } from '../public/v5/features/edit/words.view.js';
import { WORDS } from '../public/v5/strings/en.words.js';
import { wordsCard } from '../public/v5/features/settings/words.view.js';

const texts = ['nimbora', 'app', 'phila', 'delfia', 'mein', 'hai'];
const words = texts.map((text, i) => ({ text, start: i / 2, end: i / 2 + 0.4 }));
const line = { id: 'hook:1', sceneId: 'hook', text: 'nimbora app phila delfia mein hai', status: 'kept', takeId: 'tk', start: 0, end: 2.9 };
const pkg = (wordCuts = []) => ({ takePlan: { engine: 'lines', lines: [line], wordCuts }, generation: { method: 'manual', provider: 'recording' } });
const doc = (row, wordCuts) => buildDoc({ pkg: pkg(wordCuts), take: { id: 'tk', words }, rules: { long: 1, keep: 0.3 }, captionLines: { lines: [{ id: 'hook:1', text: 'Nimbura app Philadelphia mein hai', said: line.text, ...row }] } });
const clockOf = (d) => outputClock(d, { rules: d.rules, speed: 1 });
const view = (d) => String(docView(d, { clock: clockOf(d) }));

test('a corrected word stands in his words as it is spelled right, on that word only', () => {
  const d = doc({ spelled: [[0, 'nimbora', 'Nimbura'], [1, 'something else', 'Wrong']] });
  assert.deepEqual(d.words.map((w) => w.spelled), ['Nimbura', undefined, undefined, undefined, undefined, undefined], 'a word that was not heard there gets nothing');
  assert.match(view(d), />Nimbura<\/button>/);
  assert.doesNotMatch(view(d), />nimbora<\/button>/);
  const cut = doc({ spelled: [[1, 'phila', 'Phila']] }, [{ takeId: 'tk', ranges: [{ firstWord: 0, lastWord: 0, from: 0, to: 0.4 }] }]);
  assert.equal(cut.words[2].spelled, 'Phila', 'counted without the words he cut');
});

test('the text is drawn again when only the spelling changed', () => {
  const args = (d) => ({ doc: d, clock: clockOf(d) });
  const ops = diffDocView(args(doc({})), args(doc({ spelled: [[0, 'nimbora', 'Nimbura']] })));
  assert.ok(ops === null || ops.length > 0);
});

test('a correction needs no paper slip; a word joined of two says what it is now', () => {
  const slips = (row) => { const d = doc(row); return slipsOf(captionRows(d, { lines: [{ id: 'hook:1', text: line.text, said: line.text, ...row }] })); };
  assert.deepEqual(slips({ mark: 'Nimbura', fix: [{ heard: 'nimbora', right: 'Nimbura' }] }), {});
  assert.deepEqual(slips({ mark: 'Philadelphia', fix: [], joined: 'Philadelphia' }), { 0: { kind: 'mark', text: 'On screen: Philadelphia' } });
  assert.deepEqual(slips({ joined: 'Philadelphia' }), { 0: { kind: 'mark', text: 'On screen: Philadelphia' } });
  assert.deepEqual(slips({ mark: 'kuch aur' }), { 0: { kind: 'mark', text: 'On screen: kuch aur' } });
});

test('the same words in other sentences are changed in one step', () => {
  const lines = [{ id: 'a:1', text: 'x', fix: [{ heard: 'nimbora', right: 'Nimbura' }], more: [{ lineId: 'b:1', text: 'Nimbura aur Nimbura', places: 2 }, { lineId: 'c:1', text: 'Nimbura', places: 1 }] }, { id: 'b:1', text: 'y' }];
  const found = morePlaces({ lines }, 'a:1');
  assert.equal(found.name, 'Change it in 3 more places');
  assert.equal(found.now, 'nimbora is Nimbura now.');
  assert.deepEqual(found.commands, [{ type: 'caption.line', lineId: 'b:1', text: 'Nimbura aur Nimbura' }, { type: 'caption.line', lineId: 'c:1', text: 'Nimbura' }]);
  assert.match(String(moreView(found)), /data-words="more"/);
  assert.equal(morePlaces({ lines: [{ ...lines[0], more: [lines[0].more[1]] }] }, 'a:1').name, 'Change it in 1 more place');
  assert.equal(morePlaces({ lines }, 'b:1'), null);
  assert.equal(morePlaces(null, 'a:1'), null);
});

test('the list of his corrections, and Remove', async () => {
  const db = freshDb();
  const { contentId } = createRecording(db, settingsFor(db), { title: 'Made up', language: 'hinglish' });
  learnWords(db, contentId, { pairs: [{ heard: 'nimbora', right: 'Nimbura' }, { heard: 'zentari', right: 'Zentary' }] });
  const router = createRouter();
  registerWordFixes(router, { db });
  const got = await routeCall(router, 'GET', '/api/word-fixes');
  assert.deepEqual(got.data.words.map((w) => w.heard), ['zentari', 'nimbora'], 'the newest first');
  const left = await routeCall(router, 'POST', '/api/word-fixes/remove', { id: got.data.words[0].id });
  assert.deepEqual(left.data.words.map((w) => w.heard), ['nimbora']);
  assert.equal(wordPairs(db).length, 1);
  await assert.rejects(() => routeCall(router, 'POST', '/api/word-fixes/remove', { id: 'wfx_gone' }));
  await assert.rejects(() => routeCall(router, 'POST', '/api/word-fixes/remove', { id: 'x', more: 1 }), /which word/);
});

test('the card in Settings: reading, empty, the list, a failure, and no Remove where nothing can be changed', () => {
  const words = [{ id: 'w1', heard: 'nimbora', right: 'Nimbura <b>' }];
  assert.match(String(wordsCard({ status: 'loading' })), /Reading your words/);
  assert.match(String(wordsCard({ status: 'ready', words: [] })), /Nothing here yet/);
  const list = String(wordsCard({ status: 'ready', words }));
  assert.match(list, /aria-label="Remove: nimbora, written Nimbura &lt;b&gt;"/);
  assert.doesNotMatch(String(wordsCard({ status: 'ready', words }, { readOnly: true })), /data-wordfix=/);
  assert.match(String(wordsCard({ status: 'failed', why: 'No reply.' })), /could not be read: No reply\.[\s\S]*Try again/);
});

test('in Settings a word that he wrote in two ways says that the app asks', () => {
  const words = [{ id: 'a', heard: 'nimbora', right: 'Nimbura' }, { id: 'b', heard: 'nimbora', right: 'Nimbooda' }, { id: 'c', heard: 'velkari', right: 'Velkary' }];
  assert.equal(String(wordsCard({ status: 'ready', words })).split(WORDS.listTwo).length, 3);
  assert.ok(String(wordsCard({ status: 'ready', words: [{ id: 'd', heard: 'rita', right: 'Ritu', ask: 1 }] })).includes(WORDS.listMaybe));
});
