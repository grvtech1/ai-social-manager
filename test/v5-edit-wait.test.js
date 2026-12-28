// The Edit page of a recording whose words are not there yet: three steps from his saved files to his first edit, about how long it may still
// take, and that he may close the page. Every claim is one the server made; Home's side of the promise is checked here too. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { statePageView } from '../public/v5/features/edit/edit.view.js';
import { createUploadPart } from '../public/v5/features/edit/edit.upload.route.js';
import { waitSteps } from '../public/v5/features/edit/edit.upload.model.js';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { oneItem } from '../public/v5/features/home/next.model.js';
import { wordsOf } from '../public/v5/features/home/now.view.js';

const NOW = Date.parse('2026-12-28T10:00:00.000Z');
const THREE = [{ seconds: 60.4 }, { seconds: 83 }, { seconds: 69.6 }];
const HERE = { step: 'hear', where: 'here', file: 2, files: 3, minutes: 4, late: false };
const answer = (transcribe, takes = THREE) => ({ takes, jobs: { transcribe }, kaggle: false, reader: 'none' });
const running = (progress) => answer({ status: 'running', progress });
const queued = (seconds) => answer({ status: 'queued', startsAt: new Date(NOW + seconds * 1000).toISOString() });
const steps = (takes, more = {}) => waitSteps({ takes, now: NOW, ...more });
const said = (...asked) => steps(...asked).map((s) => [s.state, `${s.text}${s.left ?? ''}`]);
const page = (takes, { kind = 'recording', reason = '', laptop = true } = {}) => String(statePageView({ mode: 'waiting', kind, id: 'cnt_1',
  ...createUploadPart({ calls: {}, id: 'cnt_1', laptop, redraw() {}, reload: async () => {}, now: () => NOW }).page({ mode: 'waiting', kind, reason, raw: { takes } }) }));
const plain = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const CLOSE = 'You can close this page. Home says when it is ready.';

test('heard on this laptop: what is saved, which file it is at and about how long, and what comes then', () => {
  assert.deepEqual(said(running(HERE)), [['done', 'Saved 3 files, 3:33 long'], ['now', 'Finding your words on this laptop: file 2 of 3, about 4 min left'], ['next', 'Making your first edit']]);
  assert.equal(said(running({ ...HERE, minutes: null, late: true }))[1][1], 'Finding your words on this laptop: file 2 of 3, a little longer than usual');
  assert.equal(said(running({ ...HERE, file: 1, files: 1, minutes: 1 }))[1][1], 'Finding your words on this laptop, about 1 min left');
  assert.equal(said(running(HERE), { laptop: false })[1][1], 'Finding your words on the laptop: file 2 of 3, about 4 min left', 'the phone is not that laptop');
});

test('what is not known is not said: a length, the file, or any minutes on Kaggle', () => {
  assert.equal(said(answer(null, [{ seconds: 60 }, { seconds: null }]))[0][1], 'Saved 2 files');
  assert.equal(said(answer(null, [{ seconds: 65 }]))[0][1], 'Saved 1 file, 1:05 long');
  assert.equal(said(running({ step: 'hear', where: 'kaggle', file: null, files: 3, minutes: null, late: false }))[1][1], 'Finding your words on Kaggle');
  assert.equal(said(running(null))[1][1], 'Finding your words');
});

test('the words are there and the edit is being made', () => {
  assert.deepEqual(said(running({ step: 'edit', where: null, file: null, files: null, minutes: null, late: false })).slice(1), [['done', 'Your words are found'], ['now', 'Making your first edit']]);
});

test('it has not started: when it does, in whole words; "soon" is said for a job that waits in the line', () => {
  assert.equal(said(queued(120))[1][1], 'Finding your words starts in about 2 minutes');
  assert.equal(said(queued(50))[1][1], 'Finding your words starts in about 1 minute');
  assert.equal(said(queued(-5))[1][1], 'Finding your words starts when the app is free');
});

test('nothing runs: the second step says why, with the button it names, and nothing claims to work', () => {
  const out = page(answer({ status: 'failed', error: 'The disk is full' }));
  assert.deepEqual(steps(answer({ status: 'failed', error: 'The disk is full' })).map((s) => s.state), ['done', 'stop', 'next']);
  assert.match(plain(out), /Saved 3 files, 3:33 long Finding your words did not finish: The disk is full\. Press Find my words to try again\. Making your first edit/);
  assert.match(out, /data-find>Find my words</);
  assert.ok(!plain(out).includes(CLOSE));
  assert.match(plain(page(answer(null))), /The app has not listened to your files yet\./);
});

test('the page: three steps as a list, the one that goes on marked, and he may close the page while the app works', () => {
  const out = page(running(HERE));
  assert.match(out, /<ol class="es-steps"/);
  assert.equal((out.match(/aria-current="step"/g) ?? []).length, 1);
  assert.match(out, /<span role="status">Finding your words on this laptop: file 2 of 3<\/span>/, 'the minutes are not read out again and again');
  assert.ok(plain(out).includes(CLOSE));
  assert.doesNotMatch(out, /data-find|data-start/);
  assert.match(page(queued(120)), /data-start>Start now</);
  assert.ok(plain(page(queued(120))).includes(CLOSE));
});

test('a video from a script has its own way on, not these steps', () => {
  const out = page(answer(null), { kind: 'lines', reason: 'The words of this take are missing.' });
  assert.doesNotMatch(out, /es-steps|Making your first edit/);
  assert.match(plain(out), /The words of this take are missing\..*Open Your takes/);
});

test('"Home says when it is ready" is true: while the app works Home does not offer the video, then it does, also while only his face is looked for', () => {
  const home = (...types) => oneItem(buildVideos({ items: [{ id: 'cnt_1', title: 'Three clips', state: 'scripted', editable: true, fromRecording: true }], jobs: types.map((type, i) => ({ id: `job_${i}`, type, status: 'running', payload: { contentId: 'cnt_1' } })) })[0]);
  assert.equal(home('takes.transcribe'), null);
  assert.equal(home('takes.transcribe', 'takes.face'), null);
  for (const now of [home(), home('takes.face')]) {
    assert.equal(now?.to, 'edit');
    assert.match(wordsOf(now).line, /waiting for you on the Edit screen/);
  }
});
