// The two lists over his words on the Edit screen: what the app corrected (each can be put back, and stays so), and what he
// should listen to; "It is right" is kept for this video. Made-up words only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingVideo } from './heard-words-helpers.js';
import { registerEditorLoose } from '../src/web/api-editor-loose.js';
import { createRouter } from '../src/web/http.js';
import { putBack } from '../src/content/word-fixes.js';
import { standing } from '../src/edit/respelled.js';
import { routeCall } from './route-call.js';

const LINES = ['maine aaj nimbora app khola tha', 'ye krta hai poora kaam mera', 'dost zentari ne mujhe bataya tha', 'raju nahi dost ko paise diye', 'agle hafte phir milenge dosto'];
const video = (lines = LINES) => recordingVideo(lines, { title: 'Raju and the Nimbora app', finish: true });
const word = (c) => c.now[1];

test('words that stand in both texts, by number', () => {
  assert.deepEqual(standing(['a', 'b', 'c', 'd'], ['a', 'x', 'y', 'c', 'd']), [[0, 0], [2, 3], [3, 4]]);
  assert.deepEqual(standing(['a', 'b'], ['a', 'b']), [[0, 0], [1, 1]]);
});

test('what the app corrected is listed with what it heard, and one press puts it back for good', () => {
  const v = video();
  const { changed } = v.list();
  assert.deepEqual(changed.map((c) => [c.heard, c.now]), [['krta', 'karta']]);
  assert.match(changed[0].back, /ye krta hai/i);
  v.send({ type: 'caption.line', lineId: changed[0].lineId, text: changed[0].back });
  assert.deepEqual(v.list().changed, [], 'it left the list');
  assert.ok(!v.list().checks.some((c) => word(c) === 'krta'), 'and is not asked');
  v.undo();
  assert.equal(v.list().changed.length, 1, 'one Undo');
  v.send({ type: 'caption.line', lineId: changed[0].lineId, text: changed[0].back });
  v.save();
  assert.match(v.line('krta').text, /krta/);
  assert.deepEqual(putBack(v.db, v.contentId), ['krta'], 'never proposed again for this video');
  assert.deepEqual([v.list().changed, v.list().checks.some((c) => word(c) === 'krta')], [[], false]);
});

test('a word in no list is asked with its place, and one that turns the meaning with the other reading', () => {
  const v = video();
  const { checks } = v.list();
  assert.deepEqual(checks.map((c) => [word(c), c.why]), [['zentari', 'unknown'], ['nahi', 'turns']]);
  const [name, turn] = checks;
  assert.deepEqual(name.text.split(' ').slice(name.at[0], name.at[1] + 1), ['zentari']);
  assert.deepEqual(turn.offers.map((o) => o.words), [['raju', 'ne', 'dost ko']]);
  assert.match(turn.offers[0].text, /^raju ne dost ko paise diye/);
});

test('a word he corrects or a sentence he writes himself is asked no more', () => {
  const v = video();
  const [name] = v.list().checks;
  v.send({ type: 'caption.line', lineId: name.lineId, text: name.text.replace('zentari', 'Zentary') });
  assert.deepEqual(v.list().checks.map(word), ['nahi']);
  v.save();
  assert.deepEqual(v.list().checks.map(word), ['nahi'], 'also once it is the script');
  const turn = v.list().checks[0];
  v.send({ type: 'caption.line', lineId: turn.lineId, text: 'Yeh meri apni nimdora wali baat hai bilkul alag' });
  assert.deepEqual(v.list().checks, [], 'his own text is his');
});

test('"It is right" is kept: the same word is not asked again in this video, and the draft does not change', async () => {
  const v = video([...LINES, 'phir zentari ne dukaan kholi']);
  const router = createRouter();
  registerEditorLoose(router, { db: v.db });
  const url = `/api/content/${v.contentId}/editor/words/fine`;
  assert.equal(v.list().checks.filter((c) => word(c) === 'zentari').length, 2);
  const { data } = await routeCall(router, 'POST', url, { key: 'zentari' });
  assert.deepEqual(data.heardWords.checks.map(word), ['nahi']);
  assert.deepEqual(v.list().checks.map(word), ['nahi']);
  await routeCall(router, 'POST', url, { key: 'something never asked' });
  assert.equal(v.db.get("SELECT COUNT(*) AS n FROM word_fixes WHERE kind = 'fine'").n, 1, 'only what was asked is kept');
  await assert.rejects(() => routeCall(router, 'POST', url, { key: '' }), /which word/);
  await assert.rejects(() => routeCall(router, 'POST', '/api/content/none/editor/words/fine', { key: 'x' }));
});

test('several captions changed together are one step', () => {
  const v = video([...LINES, 'phir zentari ne dukaan kholi']);
  const [first] = v.list().checks;
  v.send({ type: 'caption.line', lineId: first.lineId, text: first.text.replace('zentari', 'Zentary') });
  const { more } = v.screen().find((r) => r.fix);
  v.all(more.map((m) => ({ type: 'caption.line', lineId: m.lineId, text: m.text })));
  assert.deepEqual(v.list().checks.map(word), ['nahi']);
  v.undo();
  assert.deepEqual(v.list().checks.map(word), ['nahi', 'zentari']);
});
