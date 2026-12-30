// The number on the Carousel tab, and the parts of the list: which post stands under which heading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { askWaiting, sayWaiting } from '../public/v5/features/pictures/pictures.waiting.js';
import { listModel } from '../public/v5/features/pictures/pictures.list.model.js';
import { shellState } from '../public/v5/core/shell-state.js';

const posts = (...states) => states.map((state, i) => ({ id: `ip_${i}`, title: `Post ${i}`, state, slides: 4 }));
const waiting = () => shellState.get().waiting;

test('a list that was just read sets the number: his turn and approved count, the others do not', () => {
  sayWaiting(posts('review', 'approved', 'published', 'generating', 'failed', 'rejected'));
  assert.equal(waiting(), 2);
  sayWaiting([]);
  assert.equal(waiting(), 0);
});

test('a read that fails keeps the last number', async () => {
  sayWaiting(posts('review', 'review', 'review'));
  await askWaiting(async () => { throw Error('The app is starting again'); });
  assert.equal(waiting(), 3);
});

test('an older answer that comes late does not take the place of a newer one', async () => {
  let answerOld;
  const old = askWaiting(() => new Promise((done) => { answerOld = done; }));
  await askWaiting(async () => posts('review'));
  assert.equal(waiting(), 1);
  answerOld(posts('review', 'review', 'review', 'review'));
  await old;
  assert.equal(waiting(), 1);
});

test('every state has its heading, in this order, and no post is lost', () => {
  const states = ['rejected', 'published', 'failed', 'publishing', 'generating', 'approved', 'review', 'something new'];
  const { groups, total } = listModel(posts(...states));
  assert.deepEqual(groups.map((g) => [g.title, g.rows.map((r) => states[Number(r.id.slice(3))])]), [
    ['Waiting for you', ['review', 'approved']],
    ['On the way', ['generating', 'publishing']],
    ['Did not work', ['failed']],
    ['Posted', ['published']],
    ['Put away', ['rejected', 'something new']],
  ]);
  assert.equal(groups.flatMap((g) => g.rows).length, total);
  assert.deepEqual(listModel(posts('published')).groups.map((g) => g.title), ['Posted'], 'a part with nothing in it is not drawn');
});
