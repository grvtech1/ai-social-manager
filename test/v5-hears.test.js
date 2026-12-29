// While a file of his is heard again: Check has no "Make the video", Home does not say that nothing needs him without a word about it, and Edit gives the
// minutes. The sentence is the server's (src/content/hears.js, test/hears.test.js). Pure: made-up answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { waitsForWords, workingOn } from '../public/v5/features/home/side.model.js';
import { workingView } from '../public/v5/features/home/side.view.js';
import { homePlan } from '../public/v5/features/home/next.model.js';
import { calmView } from '../public/v5/features/home/now.view.js';
import { noWordsRow } from '../public/v5/features/edit/nowords.view.js';
import { barOf, makingPage } from '../public/v5/features/review/making.model.js';
import { makingView } from '../public/v5/features/review/making.view.js';
import { home as W } from '../public/v5/strings/en.home.js';

const LINE = 'The app is listening to b.mp4 again. Your edit gets it when that is done, about 3 min.';
const text = (markup) => String(markup).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const busy = (says) => ({ item: { id: 'c1' }, noWords: { files: 2, names: ['b.mp4'] }, making: { state: 'busy', doing: 'takes.transcribe', says, work: { state: 'running', seconds: 5 }, ahead: 0, paused: false } });
const videos = (hears, status = 'running') => buildVideos({ items: [{ id: 'c1', title: 'My week', state: 'scripted', hears }], jobs: status ? [{ id: 'j', type: 'takes.transcribe', status, payload: { contentId: 'c1' } }] : [] });

test('Check says the sentence and has no button that makes the video; the way to his edit stays', () => {
  const p = makingPage(busy(LINE), { workshop: 'edit' });
  assert.equal(p.lines[0], LINE);
  assert.deepEqual([p.go, p.main, p.to.href], [null, null, '#/edit/c1']);
  assert.deepEqual(barOf(p, 'c1'), { done: [0, 1], links: { 2: '#/edit/c1' } });
  assert.doesNotMatch(String(makingView(p)), /data-mv-do="go"|btn k/);
  assert.doesNotMatch(makingPage(busy(null), { workshop: 'edit' }).lines.join(' '), /listening/, 'the first hearing reads as before');
});

test('Home: the card says it, and the list beside it does not say it twice; with something else on the card the list does', () => {
  const [v] = videos(LINE);
  assert.equal(waitsForWords([v]), v);
  const card = String(calmView(true, v));
  assert.ok(text(card).includes(LINE));
  assert.ok(!text(card).includes(W.nothing.title));
  assert.match(card, /href="#\/edit\/c1"/);
  assert.ok(!text(workingView(workingOn([v]), '', { said: 'c1' })).includes(LINE));
  assert.ok(text(workingView(workingOn([v]))).includes(LINE));
});

test('Home says what runs beside his own edit too, and not that the edit waits', () => {
  const own = 'The app is listening to b.mp4 again. Your own edit stays as it is.';
  const [v] = buildVideos({ items: [{ id: 'c1', title: 'My week', state: 'scripted', hears: null, hearsBeside: own }], jobs: [{ id: 'j', type: 'takes.transcribe', status: 'running', payload: { contentId: 'c1' } }] });
  assert.equal(homePlan({ videos: [v] }).first, null);
  const card = text(calmView(true, waitsForWords([v])));
  assert.ok(card.includes(own));
  assert.ok(!card.includes(W.nothing.title) && !card.includes(W.hears.title));
  assert.ok(text(workingView(workingOn([v]))).includes(own));
});

test('Home: over, or nothing heard: the calm card as it was', () => {
  assert.equal(waitsForWords(videos(LINE, null)), null, 'the job has ended, the list is older');
  assert.equal(waitsForWords(videos(null)), null);
  assert.ok(text(calmView(true, null)).includes(W.nothing.title));
});

test('Edit: the row gives the minutes when the app knows them', () => {
  const row = (progress) => text(noWordsRow({ info: { files: 2, without: [{ id: 'b', name: 'b.mp4', why: 'x.' }] }, job: { status: 'running', progress } }));
  assert.match(row({ minutes: 3 }), /^The app is finding the words in b\.mp4 now, about 3 min left\. If you/);
  assert.match(row({ late: true, minutes: null }), /now, a little longer than usual\. If you/);
  assert.match(row(null), /b\.mp4 now\. If you/);
});
