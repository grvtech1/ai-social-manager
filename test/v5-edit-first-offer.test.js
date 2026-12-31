// Following the job of a first edit (public/v5/features/edit/first.offer.js): "not made" is said only when it is known.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOffer } from '../public/v5/features/edit/first.offer.js';
import { offerView } from '../public/v5/features/edit/first.view.js';

const S = { approved: false, draft: { stale: false, canUndo: false }, raw: { editor: { firstEdit: { takes: 3, ai: 'google' } } } };
const timers = { setTimeout: (fn) => { queueMicrotask(fn); } };
async function press({ start = async () => ({ job: { id: 'j1' } }), job }) {
  let opened = 0;
  const offer = createOffer({ make: { start, job, done: async () => { opened += 1; } }, state: () => ({ s: S }), draw() {}, signal: { aborted: false }, timers });
  await offer.press(true);
  return { opened, ...offer.state() };
}
const lost = () => Promise.reject(new TypeError('Failed to fetch'));
const refused = (status, message) => Promise.reject(Object.assign(new Error(message), { status }));

test('made: the edit is opened again', async () => {
  const end = await press({ job: async () => ({ status: 'succeeded' }) });
  assert.deepEqual([end.opened, end.error], [1, '']);
});

test('the job failed or was stopped: it was not made', async () => {
  for (const status of ['failed', 'cancelled']) assert.match((await press({ job: async () => ({ status }) })).error, /^The first edit was not made\./);
});

test('after twenty minutes the job still runs: it is still being made, and how to see it; a plain note, for nothing went wrong', async () => {
  const says = 'The first edit is still being made. Open this video again later to see it.';
  const { opened, ...end } = await press({ job: async () => ({ status: 'running' }) });
  assert.deepEqual([opened, end], [0, { making: false, error: '', note: says }]);
  const offer = { takes: 3, ai: 'google' };
  const line = (state) => /<p class="say.*?<\/p>/.exec(String(offerView(offer, state)))?.[0];
  assert.equal(line(end), `<p class="say" role="status">${says}</p>`);
  assert.equal(line({ error: 'It was not made.' }), '<p class="say bad" role="alert">It was not made.</p>', 'an error stays red');
  assert.equal(line({ making: true }), undefined);
});

test('a lost answer: it may still be being made', async () => {
  const says = 'The app did not answer. The first edit may still be being made. Open this video again to see it.';
  assert.equal((await press({ start: lost, job: lost })).error, says);
  assert.equal((await press({ job: lost })).error, says);
});

test('asked for the short version and still made by rules alone: said in one line, and he can press again', async () => {
  const said = async (after) => {
    let firstEdit = { takes: 2, ai: 'google', short: true };
    const state = () => ({ s: { ...S, raw: { editor: { firstEdit } } } });
    const offer = createOffer({ make: { start: async () => ({ job: { id: 'j1' } }), job: async () => ({ status: 'succeeded' }), done: async () => { firstEdit = after; } }, state, draw() {}, signal: { aborted: false }, timers });
    await offer.press(true);
    return offer.state().note;
  };
  assert.match(await said({ takes: 2, ai: 'google', short: true }), /^The AI gave no clear answer\. This is still the full version\./);
  assert.equal(await said(null), '');
});

test('one lost look is only tried again', async () => {
  let n = 0;
  assert.equal((await press({ job: () => { n += 1; return n === 1 ? lost() : Promise.resolve({ status: 'succeeded' }); } })).opened, 1);
});

test('a refusal of the server is said in its words; its own fault is "not made"', async () => {
  assert.equal((await press({ start: () => refused(409, 'A first edit is being made now.') })).error, 'A first edit is being made now.');
  assert.match((await press({ start: () => refused(500, 'boom') })).error, /^The first edit was not made\./);
});

test('something changed since the press: he reads why in the app\'s own words, on the video as it is now', async () => {
  const why = 'Your takes changed while this waited. Ask again.';
  const failed = await press({ job: async () => ({ status: 'failed', last_error: why }) });
  assert.deepEqual([failed.opened, failed.error, failed.making], [1, why, false]);
  const before = 'Your takes changed since this page was opened. Nothing was sent.';
  const atOnce = await press({ start: () => refused(409, before) });
  assert.deepEqual([atOnce.opened, atOnce.error], [1, before]);
  const other = await press({ job: async () => ({ status: 'failed', last_error: 'SQLITE_BUSY: database is locked' }) });
  assert.deepEqual([other.opened, /^The first edit was not made\./.test(other.error)], [0, true]);
});
