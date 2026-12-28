// Check while there is no finished video to check: what the page says, from what the server says (GET content/:id `making`). Pure: no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { barOf, makingPage, spanOf, timesOf } from '../public/v5/features/review/making.model.js';
import { plainWhy } from '../public/v5/features/review/making.why.js';
import { MAKING as M } from '../public/v5/strings/en.making.js';
import { deepFreeze } from './v5-edit-fixture.js';

const steps = (over = {}) => [
  { id: 'edit', state: 'done' }, { id: 'join', state: 'running', seconds: 20, about: 30 }, { id: 'video', state: 'later', about: 104 }, { id: 'check', state: 'later', about: 19 },
].map((s) => ({ ...s, ...over[s.id] }));
const making = (over = {}, step = {}) => ({ state: 'making', steps: steps(step), seconds: 50, where: 'laptop', ahead: 0, paused: false, stop: null, ...over });
const page = (m) => makingPage(deepFreeze({ item: { id: 'cnt 1' }, making: m }), { plain: plainWhy });
const row = (p, id) => p.rows.find((r) => r.id === id);
const busy = (doing, over = {}) => ({ state: 'busy', doing, work: { state: 'running', seconds: 4 }, ahead: 0, paused: false, ...over });

test('being made: every step in order, the done ones ticked, the running one marked, the coming ones with how long they take', () => {
  const p = page(making());
  assert.equal(p.kind, 'making');
  assert.equal(p.title, 'Your video is being made');
  assert.deepEqual(p.rows.map((r) => [r.name, r.look, r.say]), [
    ['Your edit is saved', 'done', ''], ['Joining your takes', 'now', ''], ['Making the picture and sound', 'next', 'about 1 min 40 s'], ['Checking it', 'next', 'about 20 s'],
  ]);
  assert.deepEqual(p.lines, ['It is 50 s long.', 'You can leave this page. It shows here when it is ready, and on Home.']);
  assert.deepEqual(p.notes, [M.keepOn, M.noStop]);
  assert.deepEqual([p.go, p.to, p.stop], [null, { href: '#/edit/cnt%201', label: 'Open the Edit screen' }, null]);
});

test('the time goes on between two answers of the server, and never below zero', () => {
  const m = making();
  assert.deepEqual(timesOf(m, 0), { ready: 'Ready in about 2 min 10 s.', now: '20 s so far, about 10 s left' });
  assert.deepEqual(timesOf(m, 5), { ready: 'Ready in about 2 min 10 s.', now: '25 s so far, about 10 s left' });
  assert.deepEqual(timesOf(m, 11), { ready: '', now: '31 s so far. Longer than usual. It is still working.' });
  assert.equal(timesOf(making({}, { join: { state: 'done' }, video: { state: 'running', seconds: 75, about: 700 } }), 0).now, '1 min 15 s so far, about 10 min left');
});

test('no finished run of the same kind: no number, and the page says so in plain words', () => {
  const m = making({}, { join: { about: null }, video: { about: null }, check: { about: null } });
  assert.deepEqual(timesOf(m, 4), { ready: '', now: '24 s so far' });
  const p = page(m);
  assert.deepEqual(p.notes, [M.noTime, M.keepOn, M.noStop]);
  assert.equal(M.noTime, 'The app has not made one like this here yet, so it cannot say how long it takes.');
  assert.deepEqual(p.rows.map((r) => r.say), ['', '', '', '']);
  assert.equal(timesOf(making({}, { check: { about: null } }), 0).ready, '', 'one step without a number: no sum');
});

test('a step that waits says for what; then nothing is promised about when it is ready', () => {
  const waits = (over, step = {}) => { const m = making(over, { join: { state: 'waiting', seconds: undefined, ...step } }); return [row(page(m), 'join').say, timesOf(m, 9).ready]; };
  assert.deepEqual(waits({}), ['Starts in a moment', 'Ready in about 2 min 30 s.']);
  assert.deepEqual(waits({ ahead: 1 }), ['Waits for 1 other thing the app does first', '']);
  assert.deepEqual(waits({ ahead: 3 }), ['Waits for 3 other things the app does first', '']);
  assert.deepEqual(waits({}, { again: true }), ['It stopped once. The app tries again by itself.', '']);
  const at = new Date(2026, 11, 28, 12, 28, 58); // on the clock of this device
  assert.deepEqual(waits({}, { again: true, againAt: at.toISOString() }), ['It stopped once. It goes on by itself at 12:28 pm.', '']);
});

test('while it is joined or made there is no Stop: one line says so; with a Stop, or while it waits, none does', () => {
  assert.ok(page(making()).notes.includes(M.noStop));
  assert.ok(!page(making({ stop: 'job_7' })).notes.includes(M.noStop));
  assert.ok(!page(making({}, { join: { state: 'waiting', seconds: undefined } })).notes.includes(M.noStop));
});

test('it is paused: the headline says so, why it is, and the black button leads to the switch', () => {
  const see = (over, step) => { const m = making({ stop: 'job_7', ...over }, { join: { state: 'waiting', seconds: undefined, ...step } }); const p = page(m); return [p.title, p.lines, row(p, 'join').say, p.notes, p.main, timesOf(m, 0).ready, p.stop]; };
  const page_ = (line) => ['Making your video is paused', [line], 'Paused', [], { href: '#/settings/safety', label: 'Open Stop and pause' }, '', 'job_7'];
  assert.deepEqual(see({ paused: true }), page_('Background work is paused. Nothing runs until you switch it back on.'));
  assert.deepEqual(see({}, { state: 'held', why: 'Paid AI and voice is paused' }), page_('Paid AI and voice is paused'));
  assert.deepEqual(see({}, { state: 'held', why: 'Error: job.payload is undefined' }), page_('It goes on when you switch it back on.'), 'never the words of the builder');
  const runs = page(making({ paused: true }));
  assert.deepEqual([runs.title, runs.main], ['Your video is being made', null], 'one that runs already is not held by the pause');
});

test('made on Kaggle: it says where, and gives no number', () => {
  const p = page(making({ where: 'kaggle' }, { join: { state: 'done' }, video: { state: 'running', seconds: 40, about: null } }));
  assert.deepEqual(p.notes, [M.kaggle]);
});

test('Stop is there only while the server names what it can take back', () => {
  assert.equal(page(making({ stop: 'job_7' })).stop, 'job_7');
});

test('it failed: which step, why in plain words, and one button that goes on from there', () => {
  const failed = (id, why) => page({ ...making({}, { join: { state: id === 'join' ? 'failed' : 'done', why }, ...(id === 'join' ? {} : { [id]: { state: 'failed', why } }) }), state: 'failed' });
  const p = failed('join', 'The stock clip for scene 3 is missing');
  assert.deepEqual([p.kind, p.title, p.why, p.go], ['failed', 'Your video was not made', 'What stopped it: The stock clip for scene 3 is missing', { stage: 'render', label: 'Make it again' }]);
  assert.deepEqual(p.rows.map((r) => [r.look, r.say]), [['done', ''], ['bad', 'It stopped here'], ['next', ''], ['next', '']], 'no times on a page where nothing runs');
  assert.deepEqual([p.lines, p.notes], [[], []]);
  assert.deepEqual(failed('video', null).go, { stage: 'render', label: 'Make it again' });
  assert.deepEqual(failed('check', null).go, { stage: 'qc', label: 'Check it again' });
  assert.equal(failed('check', null).why, 'The reason is not clear.');
});

test('the reason has no path, no code and no word of the builder', () => {
  assert.equal(plainWhy('The studio photo for this video is missing'), 'The studio photo for this video is missing');
  for (const raw of ['ffmpeg exited with code 1: Invalid argument', 'No take has a transcript yet: transcribe the takes first', 'The editor version changed before the join started', 'Cannot read properties of undefined (reading \'path\')',
    'Could not read the recording: no such file <path>', 'Rendering is locked while content is "approved"', 'ENOENT: no such file or directory, open C:/x/y.mp4', 'Retry its editor join in Operations', 'ffmpeg timed out after 900s', '', null]) assert.equal(plainWhy(raw), '', String(raw));
  assert.equal(plainWhy('This laptop has no room left on the disk. — Free some space, then try again.'), 'This laptop has no room left on the disk. Free some space, then try again.');
  assert.equal(plainWhy('The clip for scene 2 is missing — Choose another one'), 'The clip for scene 2 is missing. Choose another one');
});

test('nothing was made and nothing runs: the words are ready, one black button makes it', () => {
  const p = page({ ...making({}, { join: { state: 'later' } }), state: 'notMade' });
  assert.deepEqual([p.kind, p.title, p.lines, p.go, p.to.label, p.rows], ['notMade', 'This video is not made yet', ['Your edit is saved. Make the video, then check it here.'], { stage: 'render', label: 'Make the video' }, 'Open the Edit screen', []]);
  const script = page({ ...making(), steps: [{ id: 'script', state: 'done' }, { id: 'video', state: 'later', about: null }, { id: 'check', state: 'later', about: null }], state: 'notMade' });
  assert.deepEqual([script.lines, script.to], [['Your script is ready. Make the video, then check it here.'], { href: '#/make/cnt%201', label: 'Open the Make screen' }]);
});

test('something comes first: the page names it and has one button to the place that puts it right', () => {
  const places = { script: '#/script/', recording: '#/record/', words: '#/edit/', clip: '#/how/', plan: '#/plan/', voice: '#/make/', animated: '#/make/' };
  for (const [needs, place] of Object.entries(places)) {
    const p = page({ state: 'needs', needs });
    assert.deepEqual([p.kind, p.title, p.go, p.rows.length], ['needs', 'This video is not made yet', null, 0], needs);
    assert.equal(p.main.href, `${place}cnt%201`, needs);
    assert.ok(p.main.label && p.lines.length === 1 && p.lines[0].endsWith('.'), needs);
    assert.equal(p.to, null, 'one button, not two');
  }
});

test('the app works on what comes first: it says so in the words Home uses, and nothing is to be pressed', () => {
  const p = page(busy('takes.transcribe'));
  assert.deepEqual([p.kind, p.title, p.rows.map((r) => [r.name, r.look]), p.go], ['busy', 'The app is working on this video', [['Writing down what you say', 'now']], null]);
  for (const doing of ['content.script', 'content.storyboard', 'takes.plan', 'takes.from_recording', 'voice.run', 'aiclips.run', 'takes.join', 'reels.render']) assert.doesNotMatch(page(busy(doing)).rows[0].name, /undefined|Working on it/, doing);
  assert.deepEqual(page(busy('takes.plan', { work: { state: 'waiting' }, ahead: 2 })).rows[0], { id: 'busy', name: 'Choosing your best takes', look: 'wait', say: 'Waits for 2 other things the app does first' });
});

test('what comes first is paused: it does not say that it goes on by itself, and the black button leads to the switch', () => {
  const see = (over) => { const p = page(busy('takes.transcribe', over)); return [p.title, p.lines, p.rows.map((r) => [r.look, r.say]), p.main]; };
  const paused = (line) => ['The work on this video is paused', [line], [['wait', 'Paused']], { href: '#/settings/safety', label: 'Open Stop and pause' }];
  assert.deepEqual(see({ work: { state: 'waiting' }, paused: true }), paused('Background work is paused. Nothing runs until you switch it back on.'));
  assert.deepEqual(see({ work: { state: 'held', why: null } }), paused('It goes on when you switch it back on.'));
  assert.deepEqual(see({ paused: true })[0], 'The app is working on this video', 'what runs already is not stopped by the pause');
});

test('a finished video, or one that is not to be made now, has no such page', () => {
  assert.equal(page(null), null);
  assert.equal(page(making({ state: 'made' })), null);
  assert.equal(makingPage({ item: { id: 'a' } }), null);
});

test('the step bar: what happened before Check is ticked; his edit is linked', () => {
  const bar = (m) => barOf(page(m), 'cnt 1');
  assert.deepEqual(bar(making()), { done: [0, 1, 2], links: { 2: '#/edit/cnt%201' } });
  assert.deepEqual(bar({ ...making(), state: 'notMade' }).done, [0, 1, 2]);
  const script = [{ id: 'script', state: 'done' }, { id: 'video', state: 'running', seconds: 3, about: null }];
  assert.deepEqual(bar(making({ steps: script })), { done: [0, 1], links: {} });
  assert.deepEqual(bar({ ...making({ steps: script }), state: 'notMade' }).done, [0]);
  assert.deepEqual([bar({ state: 'needs', needs: 'script' }).done, bar({ state: 'needs', needs: 'plan' }).done, bar(busy('content.script')).done], [[], [0], []]);
  assert.deepEqual([bar({ state: 'needs', needs: 'words' }).done, bar(busy('takes.transcribe')).done], [[0, 1], [0, 1]], 'he has filmed: only the words are missing');
  const joins = makingPage({ item: { id: 'cnt 1' }, making: busy('takes.join') }, { workshop: 'edit', plain: plainWhy });
  assert.deepEqual(barOf(joins, 'cnt 1'), { done: [0, 1, 2], links: { 2: '#/edit/cnt%201' } }, 'his edit is there: only its takes are joined');
});

test('a length in his words', () => {
  assert.deepEqual([0, 59, 60, 95, 3600, 3725].map(spanOf), ['0 s', '59 s', '1 min', '1 min 35 s', '1 h', '1 h 2 min']);
});

test('a hearing beside his own edit is named under the button that makes the video, and when the video was not made', () => {
  const beside = 'The app is listening to b.mp4 again. Your own edit stays as it is.';
  const made = page(making({ state: 'notMade', steps: [{ id: 'edit', state: 'done' }, { id: 'video', state: 'later', about: null }], beside }));
  assert.deepEqual([made.lines.at(-1), made.go.stage], [beside, 'render']);
  assert.ok(page(making({ state: 'failed', steps: [{ id: 'edit', state: 'done' }, { id: 'video', state: 'failed', why: null }], beside })).lines.includes(beside));
  assert.equal(page(making({ state: 'notMade', steps: [{ id: 'edit', state: 'done' }], beside: null })).lines.length, 1);
});
