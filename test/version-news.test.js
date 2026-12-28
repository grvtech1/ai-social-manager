// "New since version 4: 1 sentence less, 1 caption changed.": what two versions of a video from his recordings tell for sure, and nothing else.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { newsBetween, versionNews } from '../src/content/version-news.js';
import { newsText } from '../public/v5/features/review/news.model.js';

const line = (id, status = 'kept', text = `words of ${id}`) => ({ id, status, text });
const pkg = ({ lines = [line('a'), line('b'), line('c')], cutouts = [], captions, effects, inserts } = {}) => ({
  takePlan: { lines, pieces: [{ takeId: 't1', cutouts }] }, editSettings: { ...(captions ? { captions: { lines: captions } } : {}), ...(effects ? { effects } : {}), ...(inserts ? { inserts } : {}) },
});
const text = (before, after, since = 4) => { const news = newsBetween(before, after); return newsText(news && { since, ...news }); };

test('one sentence left out and one caption changed: exactly that', () => {
  const after = pkg({ lines: [line('a'), line('b', 'dropped'), line('c')], captions: [{ lineId: 'c', was: 'words of c', text: 'better words' }] });
  assert.equal(text(pkg(), after), 'New since version 4: 1 sentence less, 1 caption changed.');
  assert.equal(text(after, pkg()), 'New since version 4: 1 sentence more, 1 caption changed.', 'and back');
});

test('cuts, effects and his own clips are counted too', () => {
  const after = pkg({ cutouts: [{ start: 1, end: 2 }, { start: 5, end: 6 }], effects: [{ id: 'e1', effect: 'zoom' }], inserts: [{ look: 'file', takeId: 't1', fromWord: 3 }, { look: 'paper', takeId: 't1', fromWord: 9 }] });
  assert.equal(text(pkg(), after), 'New since version 4: 2 cuts more, 1 effect more, 1 clip or picture more.');
});

test('a cut inside a sentence that went is not counted beside it, one in a sentence that stays is', () => {
  const at = (id, start, status = 'kept') => ({ ...line(id, status), takeId: 't1', start, end: start + 4 });
  const before = pkg({ lines: [at('a', 0), at('b', 10)], cutouts: [{ start: 1, end: 2 }, { start: 11, end: 12 }] });
  assert.equal(text(before, pkg({ lines: [at('a', 0), at('b', 10, 'dropped')], cutouts: [{ start: 1, end: 2 }] })), 'New since version 4: 1 sentence less.');
  assert.equal(text(before, pkg({ lines: [at('a', 0), at('b', 10, 'dropped')] })), 'New since version 4: 1 sentence less, 1 cut less.');
});

test('nothing that can be counted: no line. The caption of a sentence that went is not counted beside it', () => {
  assert.equal(text(pkg(), pkg()), '');
  const captions = [{ lineId: 'b', was: 'words of b', hide: true }];
  assert.equal(text(pkg({ captions }), pkg({ lines: [line('a'), line('c')] })), 'New since version 4: 1 sentence less.');
  assert.equal(newsText(null), '');
});

test('against the newest version that was made into a video; the first video, and one without a plan of takes, say nothing', () => {
  const asked = [];
  const db = { get: (_sql, ...args) => { asked.push(args); return { version_no: 4, package_json: JSON.stringify(pkg()) }; } };
  const now = { version_no: 6, package: pkg({ lines: [line('a')] }) };
  assert.deepEqual([versionNews(db, 'c1', now).since, versionNews(db, 'c1', now).sentences.less], [4, 2]);
  assert.deepEqual(asked[0], ['c1', 6]);
  assert.equal(versionNews({ get: () => undefined }, 'c1', now), null);
  assert.equal(versionNews(db, 'c1', { version_no: 2, package: {} }), null);
  assert.equal(versionNews(db, 'c1', null), null);
});
