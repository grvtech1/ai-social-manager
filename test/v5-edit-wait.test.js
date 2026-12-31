// The Edit page of a recording whose words are not there yet: three steps from his saved files to his first edit, about how long it may still
// take, and that he may close the page. Every claim is one the server made; Home's side of the promise is checked here too. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { statePageView } from '../public/v5/features/edit/edit.view.js';
import { createUploadPart } from '../public/v5/features/edit/edit.upload.route.js';
import { waitSteps } from '../public/v5/features/edit/edit.upload.model.js';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { oneItem } from '../public/v5/features/home/next.model.js';
import { wordsOf } from '../public/v5/features/home/now.view.js';
import { filmed, reasonOf } from './heard-here-helpers.js';

const NOW = Date.parse('2026-12-28T10:00:00.000Z');
const THREE = [{ seconds: 60.4 }, { seconds: 83 }, { seconds: 69.6 }];
const HERE = { step: 'hear', where: 'here', file: 2, files: 3, minutes: 4, late: false };
const answer = (transcribe, takes = THREE) => ({ takes, jobs: { transcribe }, kaggle: false, reader: 'none' });
const running = (progress) => answer({ status: 'running', progress });
const queued = (seconds) => answer({ status: 'queued', startsAt: new Date(NOW + seconds * 1000).toISOString() });
const steps = (takes, more = {}) => waitSteps({ takes, now: NOW, ...more });
const said = (...asked) => steps(...asked).map((s) => [s.state, `${s.text}${s.left ?? ''}`]);
const page = (takes, { kind = 'recording', reason = '', laptop = true, detail } = {}) => String(statePageView({ mode: 'waiting', kind, id: 'cnt_1',
  ...createUploadPart({ calls: {}, id: 'cnt_1', laptop, redraw() {}, reload: async () => {}, now: () => NOW }).page({ mode: 'waiting', kind, reason, raw: { takes, detail } }) }));
const plain = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const CLOSE = 'You can close this page. Home says when it is ready.';
/** His words are there and he has no edit; `making`: the job he asked it with. */
const noEdit = (making = null, job = null) => ({ ...answer(job), reader: 'google', firstEdit: { ready: true, making } });
const OVER = { status: 'succeeded', result: { transcribed: 0 } };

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
  assert.match(said(running({ step: 'ask', where: null, file: null, files: null, minutes: null, late: false })).at(-1)[1], /^The free AI is still reading your words/);
  assert.deepEqual(said(running({ step: 'edit', where: null, file: null, files: null, minutes: null, late: false })).slice(1), [['done', 'Your words are found'], ['now', 'Making your first edit']]);
});

test('it has not started: when it does, in whole words; "soon" is said for a job that waits in the line', () => {
  assert.equal(said(queued(120))[1][1], 'Finding your words starts in about 2 minutes');
  assert.equal(said(queued(50))[1][1], 'Finding your words starts in about 1 minute');
  assert.equal(said(queued(-5))[1][1], 'Finding your words starts when the app is free');
});

test('he paused background work: nothing is said to start when the app is free or in some minutes, but what starts it, with the way there; a file that is being heard goes on', () => {
  const detail = { making: { state: 'busy', paused: true } };
  const waits = 'Background work is paused. This starts when you switch it back on in Settings, under Stop and pause';
  for (const seconds of [-5, 120]) {
    const out = page(queued(seconds), { detail });
    assert.ok(plain(out).includes(waits), plain(out));
    assert.match(out, /<a class="tlink" href="#\/settings\/safety/);
    assert.doesNotMatch(plain(out), /when the app is free|starts in about/);
    assert.ok(plain(page(queued(seconds), { kind: 'lines', detail })).includes(waits), 'a video with a script says it in one sentence');
  }
  assert.ok(plain(page(noEdit({ status: 'queued', error: null }), { detail })).includes(waits), 'his first edit waits the same way');
  assert.match(plain(page(running(HERE), { detail })), /Finding your words on this laptop: file 2 of 3/);
  assert.match(plain(page(queued(-5), { detail: { making: { state: 'busy', paused: false } } })), /Finding your words starts when the app is free/);
});

test('nothing runs: the second step says why, with the button it names, and nothing claims to work', () => {
  const out = page(answer({ status: 'failed', error: 'The disk is full' }));
  assert.deepEqual(steps(answer({ status: 'failed', error: 'The disk is full' })).map((s) => s.state), ['done', 'stop', 'next']);
  assert.match(plain(out), /Saved 3 files, 3:33 long Finding your words did not finish: The disk is full\. Press Find my words to try again\. Making your first edit/);
  assert.match(out, /data-find>Find my words</);
  assert.ok(!plain(out).includes(CLOSE));
  assert.match(plain(page(answer(null))), /The app has not listened to your files yet\./);
});

test('what the app wrote when the video was made is no reason: the job says why, or that nothing has started', () => {
  const reason = reasonOf(filmed());
  assert.ok(reason, 'a new recording has one');
  assert.deepEqual(said(answer({ status: 'failed', error: 'The disk is full' }), { reason })[1], ['stop', 'Finding your words did not finish: The disk is full. Press Find my words to try again.']);
  assert.deepEqual(said(answer({ status: 'cancelled' }), { reason })[1], ['stop', 'The app has not listened to your files yet.']);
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

test('his words are there and nobody made an edit of them: the page says so and has the button that makes it', () => {
  for (const reason of ['', 'Your edit already exists, so your lines were not made again.', 'Turn on Kaggle in Setup to transcribe your recording.']) {
    const out = page(noEdit(null, OVER), { reason });
    assert.deepEqual(said(noEdit(null, OVER), { reason }).slice(1), [['done', 'Your words are found'], ['stop', 'Your first edit is not made yet.']], 'an old reason is not said');
    assert.match(out, /data-make>Make my first edit</);
    assert.doesNotMatch(out, /data-find|data-start/);
    assert.match(plain(out), /The words go to Google(?:'|&#39;)s free AI, as text only\./);
    assert.doesNotMatch(plain(out), /The sound|You can close/, 'only the words are read, and nothing runs yet');
  }
  const phone = page(noEdit(), { laptop: false });
  assert.doesNotMatch(phone, /data-make/);
  assert.match(plain(phone), /This starts on the laptop only\. Open this page there\./);
});

test('the hearing broke off after some of his files: it goes on with Find my words, and no edit is offered without the others', () => {
  const some = { ...noEdit(null, { status: 'failed', error: 'The disk is full' }), withoutWords: { files: 3, without: [{ id: 'c', name: 'c.mp4', why: 'Not heard yet.' }] } };
  assert.deepEqual(said(some).slice(1), [['stop', 'Finding your words did not finish: The disk is full. Press Find my words to try again.'], ['next', 'Making your first edit']]);
  assert.match(page(some), /data-find>/);
  assert.doesNotMatch(page(some), /data-make/);
  const whole = { ...some, jobs: { transcribe: OVER } };
  assert.deepEqual(said(whole).slice(1), [['done', 'Your words are found'], ['stop', 'Your first edit is not made yet.']], 'heard to the end: a file without words does not hold up the others');
  assert.match(page(whole), /data-make>/);
});

test('it is being made: no button, and he may close the page; not made: why, and the button again', () => {
  assert.deepEqual(said(noEdit({ status: 'queued', error: null }))[2], ['now', 'Your first edit starts when the app is free']);
  const now = page(noEdit({ status: 'running', error: null }));
  assert.deepEqual(said(noEdit({ status: 'running', error: null }))[2], ['now', 'Making your first edit']);
  assert.doesNotMatch(now, /data-make|data-find/);
  assert.ok(plain(now).includes(CLOSE));
  const failed = noEdit({ status: 'failed', error: 'This recording is too short: say at least three words' });
  assert.deepEqual(said(failed)[2], ['stop', 'Your first edit was not made: This recording is too short: say at least three words.']);
  assert.match(page(failed), /data-make/);
  assert.equal(said(noEdit({ status: 'failed', error: null }))[2][1], 'Your first edit was not made: No reason was given.');
  const reason = 'Your edit could not be made: Your recording has no words yet: transcribe it first';
  assert.equal(said(noEdit(null, OVER), { reason })[2][1], 'Your edit could not be made: Your recording has no words yet: transcribe it first.', 'what the app said when it tried by itself');
});

test('another file is still being heard: that is what the page says, and the edit comes after it', () => {
  const more = noEdit(null, { status: 'running', progress: HERE });
  assert.deepEqual(said(more).map(([state]) => state), ['done', 'now', 'next']);
  assert.doesNotMatch(page(more), /data-make|data-find/);
});

test('the press asks for the edit once, with the AI his settings name, and the page is read again', async () => {
  const asked = [];
  let read = 0;
  const part = createUploadPart({ calls: { makeFirst: async (...args) => { asked.push(args); } }, id: 'cnt_1', redraw() {}, reload: async () => { read += 1; } });
  const button = { closest: () => ({ dataset: { make: '' } }) };
  assert.equal(part.click({ target: button }), true);
  part.click({ target: button });
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  assert.deepEqual([asked, read], [[['cnt_1', true, undefined, undefined, undefined]], 1]); // nothing read yet: no reader, no takes and no mark of them to name
});

test('a recording without its first edit shows this page, also when the app matched one of its own lines to something he said', () => {
  const pkg = { generation: { method: 'manual', provider: 'recording' }, scenes: [{ id: 'p1', narration: 'Your words make this point.' }],
    takePlan: { engine: 'lines', lines: [{ id: 'p1:1', sceneId: 'p1', text: 'Your words make this point.', status: 'kept', takeId: 'ast_1', start: 0, end: 2 }] } };
  const raw = (firstEdit) => ({ detail: { item: { id: 'cnt_1' }, version: { id: 'ver_1', package: pkg } }, settings: {}, posts: [],
    editor: { project: { package: pkg }, takes: [{ id: 'ast_1', words: [{ text: 'your', start: 0, end: 1 }, { text: 'words', start: 1, end: 2 }] }] }, takes: { ...noEdit(), takes: [{ id: 'ast_1', seconds: 60 }], firstEdit } });
  assert.equal(screenState(raw({ ready: true, making: null })).mode, 'waiting');
  assert.equal(screenState(raw(null)).mode, 'ready');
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
  assert.equal(home('editor.first-edit'), null, 'made on his press');
  for (const now of [home(), home('takes.face')]) {
    assert.equal(now?.to, 'edit');
    assert.match(wordsOf(now).line, /waiting for you on the Edit screen/);
  }
});
