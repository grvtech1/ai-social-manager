// "What worked", the one line at Ideas: it says a clear answer of the ready questions (own-questions.js), or nothing.
// Made-up videos and numbers. No network.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVideo, appFor, at, face, statements, voice } from './results-helpers.js';
import { QUESTIONS } from '../src/learning/own-questions.js';
import { workedLine } from '../public/v5/features/ideas/worked.model.js';
import { headView, workedView } from '../public/v5/features/ideas/frame.view.js';
import { loadWorked } from '../public/v5/features/ideas/ideas.api.js';

const arm = (variant, n, value) => ({ variant, n, value });
const on = (platform, metric, leader, arms, state = 'ahead') => ({ platform, metric, leader, arms, state });
const question = (key, ...platforms) => ({ key, platforms });
const camera = (platform = 'youtube', state = 'ahead') => question('speaker', on(platform, 'views', state === 'ahead' ? 'face' : null, [arm('face', 9, 280), arm('ai', 52, 37)], state));
const length = (leader, under, from) => question('length', on('instagram', 'views', leader, [arm('under:71', 25, under), arm('from:71', 29, from)]));

test('the sentence names the side that is ahead first, whichever side that is', () => {
  assert.deepEqual(workedLine([camera()]), { key: 'speaker', text: 'On YouTube your own camera videos were seen more: typically 280 views against 37 in the first 3 days (9 and 52 videos).' });
  assert.equal(workedLine([length('from:71', 1200, 2400)]).text, 'On Instagram videos of 71 s or longer were seen more: typically 2,400 views against 1,200 in the first 3 days (29 and 25 videos).');
});

test('a line only for a clear side on YouTube or Instagram', () => {
  assert.equal(workedLine([]), null);
  for (const state of ['same', 'need', 'unseen']) assert.equal(workedLine([camera('youtube', state)]), null, state);
  assert.equal(workedLine([camera('facebook')]), null, 'Facebook is not said here');
});

test('one line only: the largest difference first, wherever it stands in the list', () => {
  const small = length('under:71', 160, 76);
  assert.equal(workedLine([small, camera()]).key, 'speaker');
  assert.equal(workedLine([camera(), small]).key, 'speaker');
  assert.match(workedLine([question('speaker', small.platforms[0], camera().platforms[0])]).text, /^On YouTube/, 'between platforms too');
});

test('two numbers that read the same are a tie: no line', () => {
  assert.equal(workedLine([question('opening', on('instagram', 'skip_rate', 'asks', [arm('asks', 27, 57.2), arm('tells', 17, 57.4)]))]), null);
});

test('a number about staying is said as what people did', () => {
  const skip = question('length', on('instagram', 'skip_rate', 'from:60', [arm('under:60', 19, 73), arm('from:60', 26, 57)]));
  assert.equal(workedLine([skip]).text, 'On Instagram fewer people swiped past videos of 60 s or longer at the start: typically 57% against 73% in the first 3 days (26 and 19 videos).');
});

test('every side of every ready question and each of its numbers has words, and none says why', () => {
  for (const spec of Object.values(QUESTIONS)) {
    const [a, b] = spec.sides([{ contentId: 1, durationSeconds: 40 }]);
    for (const metric of spec.metrics) {
      for (const leader of [a, b]) {
        const { text } = workedLine([question(spec.key, on('youtube', metric, leader, [arm(a, 9, 20), arm(b, 9, 80)]))]);
        assert.doesNotMatch(text, /undefined|null|NaN|[{}]|because/, `${spec.key} ${metric}`);
      }
    }
  }
});

test('the view: one quiet line with the way to the numbers, or nothing at all', () => {
  assert.equal(String(workedView(null)), '');
  assert.equal(String(workedView(workedLine([camera()]))),
    '<p class="id-worked">On YouTube your own camera videos were seen more: typically 280 views against 37 in the first 3 days (9 and 52 videos). <a class="link" href="#/learned/ask/speaker" data-focus="worked">See the numbers</a></p>');
  assert.match(String(headView({ worked: workedLine([camera()]) })), /<\/div><p class="id-worked">[\s\S]*<\/p>\s*<button /, 'in the head, between the title and its button');
  assert.doesNotMatch(String(headView({})), /id-worked/);
});

test('the screen asks with one reading call, answered as the questions are, and no kept question is counted again', async () => {
  const calls = [];
  await loadWorked(async (...args) => { calls.push(args); });
  assert.deepEqual(calls, [['GET', '/api/learning/worked']]);

  const app = appFor('worked-read');
  const made = (content, views) => views.forEach((v) => addVideo(app.db, { platform: 'youtube', content: content(), readings: [at('views', v, 72)] }));
  made(face, Array.from({ length: 8 }, (_, i) => 280 + i));
  made(voice, Array.from({ length: 9 }, (_, i) => 30 + i));
  assert.equal((await app.post('/api/learning/questions/speaker/keep')).status, 201);
  made(voice, [31]);
  const row = () => app.db.get("SELECT result_json, updated_at FROM experiments WHERE variable = 'own_speaker'");
  const before = row();
  const answers = await app.get('/api/learning/worked');
  assert.deepEqual(row(), before, 'nothing was written');
  assert.equal(workedLine(answers).text, 'On YouTube your own camera videos were seen more: typically 284 views against 34 in the first 3 days (8 and 10 videos).');
  assert.deepEqual(answers, await app.get('/api/learning/questions'));

  // The read takes a second on a long history and the server does one thing at a time: the same numbers are not worked out twice.
  const looks = () => statements(app.db, () => app.get('/api/learning/worked'));
  assert.equal(await looks(), 2, 'only the looks whether anything changed');
  const watched = (await app.get('/api/learning/worked')).find((q) => q.key === 'speaker');
  assert.equal((await app.post(`/api/experiments/${watched.id}/status`, { status: 'stopped' })).status, 200);
  assert.equal((await app.get('/api/learning/worked')).find((q) => q.key === 'speaker').watching, false, 'he stopped watching it: seen at once');
  made(face, [999]);
  assert.ok(await looks() > 1, 'a new number is read');
});
