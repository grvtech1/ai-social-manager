// UI3 step 9 (S1): Picture posts, the list model. Synthetic rows in the shape of GET /api/image-posts (src/web/api-imageposts.js summary()).
import test from 'node:test';
import assert from 'node:assert/strict';
import { listModel, listPollMs, stateWord, waitingCount } from '../public/v5/features/pictures/pictures.list.model.js';

const row = (id, state, over = {}) => ({ id, kind: 'news', template: 'classic', title: `Post ${id}`, state, slides: 6, cover: `/files/image-posts/${id}/1.png`, slideImages: [`/files/image-posts/${id}/1.jpg`],
  publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {}, lastError: null, ...over });

test('every server state has one state word; an unknown state is shown as written, never dropped', () => {
  const keys = Object.fromEntries(['generating', 'review', 'approved', 'publishing', 'published', 'failed', 'rejected'].map((s) => [s, stateWord(s).key]));
  assert.deepEqual(keys, { generating: 'making', review: 'review', approved: 'approved', publishing: 'publishing', published: 'posted', failed: 'failed', rejected: 'rejected' });
  assert.equal(stateWord('review').text, 'Your turn');
  assert.equal(stateWord('published').text, 'Posted');
  const odd = stateWord('parked_for_legal');
  assert.deepEqual({ key: odd.key, text: odd.text }, { key: 'other', text: 'parked_for_legal' });
  assert.equal(stateWord(undefined).text, '');
  assert.equal(stateWord(null).key, 'other');
});

test('the list keeps every row, puts what needs him first, and keeps the server order inside a group', () => {
  const rows = [row('ip_a', 'published'), row('ip_b', 'review'), row('ip_c', 'failed'), row('ip_d', 'approved'), row('ip_e', 'review'), row('ip_f', 'mystery'), row('ip_g', 'generating'), row('ip_h', 'rejected')];
  const m = listModel(rows);
  assert.equal(m.total, 8);
  assert.deepEqual(m.rows.map((r) => r.id), ['ip_b', 'ip_e', 'ip_d', 'ip_g', 'ip_c', 'ip_a', 'ip_h', 'ip_f']);
  assert.equal(m.waiting, 3, 'review and approved wait for him');
  assert.equal(m.empty, false);
  assert.equal(m.capped, false);
});

test('a row links to its own page and says its one next step', () => {
  const [r] = listModel([row('ip_x1', 'review', { title: 'Claude <b>news</b>' })]).rows;
  assert.equal(r.href, '#/pictures/ip_x1');
  assert.equal(r.title, 'Claude <b>news</b>', 'the view escapes it, the model does not change it');
  assert.equal(r.action, 'Look and approve');
  assert.equal(r.word, 'Your turn');
  assert.equal(r.tone, 'warn');
  assert.equal(r.count, 6);
  assert.equal(r.countText, '6 pictures');
  assert.equal(listModel([row('ip_y', 'approved')]).rows[0].action, 'Post it');
  assert.equal(listModel([row('ip_y', 'failed')]).rows[0].action, 'See why');
  assert.equal(listModel([row('ip_y', 'mystery')]).rows[0].action, 'Open');
});

test('the thumbnail is the first stored picture, only from the app\u2019s own files', () => {
  assert.equal(listModel([row('ip_a', 'review')]).rows[0].thumb, '/files/image-posts/ip_a/1.png');
  assert.equal(listModel([row('ip_a', 'review', { cover: null })]).rows[0].thumb, '/files/image-posts/ip_a/1.jpg');
  assert.equal(listModel([row('ip_a', 'review', { cover: 'https://example.com/x.png', slideImages: ['//evil/x.jpg'] })]).rows[0].thumb, null);
  assert.equal(listModel([row('ip_a', 'review', { cover: '/files/../secret.png', slideImages: [] })]).rows[0].thumb, null);
  assert.equal(listModel([row('ip_a', 'review', { cover: null, slideImages: null })]).rows[0].thumb, null);
});

test('a post with no pictures, no title or odd fields still gets a row', () => {
  const [r] = listModel([{ id: 'ip_z', state: 'review' }]).rows;
  assert.equal(r.title, 'Picture post with no title');
  assert.equal(r.count, 0);
  assert.equal(r.countText, 'No pictures yet');
  assert.equal(r.thumb, null);
  assert.equal(r.lang, null);
  assert.equal(listModel([row('ip_one', 'review', { slides: 1 })]).rows[0].countText, '1 picture');
});

test('Hinglish titles get a language mark for screen readers', () => {
  assert.equal(listModel([row('ip_h', 'review', { title: 'AI ke baare mein ye sab jaano' })]).rows[0].lang, 'hi-Latn');
  assert.equal(listModel([row('ip_h', 'review', { title: 'यह एक पोस्ट है' })]).rows[0].lang, 'hi');
});

test('a post live on one platform and missing on another says so in the row', () => {
  const [r] = listModel([row('ip_p', 'published', { publishStatus: 'partial', publishLive: ['instagram'], publishMissing: ['facebook'] })]).rows;
  assert.match(r.line, /Instagram is live/);
  assert.match(r.line, /Facebook is not yet/);
  assert.equal(listModel([row('ip_p', 'published')]).rows[0].line, null);
});

test('empty, not a list, and the cap of 60 that the server keeps', () => {
  assert.equal(listModel([]).empty, true);
  assert.equal(listModel(null).empty, true);
  assert.equal(listModel(undefined).total, 0);
  const sixty = Array.from({ length: 60 }, (_, i) => row(`ip_${i}`, 'published'));
  assert.equal(listModel(sixty).capped, true);
  assert.equal(listModel(sixty.slice(0, 59)).capped, false);
});

test('Home counts what waits for him with the same rule as the list', () => {
  const rows = [row('ip_a', 'review'), row('ip_b', 'approved'), row('ip_c', 'published'), row('ip_d', 'generating')];
  assert.equal(waitingCount(rows), 2);
  assert.equal(waitingCount(null), 0);
  assert.equal(waitingCount(rows), listModel(rows).waiting);
});

test('the list asks again only while a post is being made: often at first, slower after five minutes, never after an hour (a row does not say that its making stopped)', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  const ago = (min, state = 'generating') => ({ ...row('ip_g', state), updatedAt: new Date(now - min * 60_000).toISOString() });
  assert.equal(listPollMs([ago(0), ago(300)], now), 4000);
  assert.equal(listPollMs([ago(12)], now), 30_000);
  assert.equal(listPollMs([ago(61)], now), null);
  assert.equal(listPollMs([ago(1, 'review'), ago(1, 'published')], now), null);
  for (const none of [[], null, [{ id: 'ip_x', state: 'generating' }]]) assert.equal(listPollMs(none, now), null);
});

test('rows without an id are dropped (there is nothing to open)', () => {
  assert.equal(listModel([{ state: 'review' }, null, row('ip_ok', 'review')]).rows.length, 1);
});
