// The Takes screen's models (pure): real-shaped rows of GET /api/content/:id/takes, its words and the jobs list. All made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { takesModel } from '../public/v5/features/takes/takes.model.js';
import { numbersText, partFor, partsOf, partsUnder, withOut, withPart, withoutOut, withoutPart, wordsOf, MAX_PARTS } from '../public/v5/features/takes/marks.model.js';

const said = (text) => text.split(' ').map((w, i) => ({ text: w, start: i, end: i + 0.8 }));
const take = (id, extra = {}) => ({
  id, name: `${id}.mp4`, url: `/files/uploads/${id}.mp4`, proxyUrl: null, createdAt: '2026-12-20T10:00:00.000Z', seconds: 42, clipped: false, measured: true,
  transcript: { words: 4, source: 'Whisper', text: 'x' }, exclude: [], unheard: null, ...extra,
});
const PLAN = {
  engine: 'lines', madeAt: '2026-12-21T10:00:00.000Z', by: 'lines', points: [{ sceneId: 'hook', takeId: 'ast_b', start: 0, end: 4 }],
  lines: [
    { id: 'hook:1', sceneId: 'hook', status: 'kept', takeId: 'ast_b', start: 0, end: 1.8 }, { id: 'hook:2', sceneId: 'hook', status: 'kept', takeId: 'ast_b', start: 2, end: 3.8 },
    { id: 'ctx:1', sceneId: 'ctx', status: 'kept', takeId: 'ast_a', start: 0, end: 1.8 }, { id: 'cta:1', sceneId: 'cta', status: 'kept', takeId: 'ast_b', start: 4, end: 5.8 },
  ],
  pieces: [], leftOut: [],
};
const answerOf = (over = {}) => ({
  takes: [take('ast_a'), take('ast_b', { createdAt: '2026-12-20T11:00:00.000Z' })], total: 2, maxTakes: 30, plan: PLAN, joined: { madeAt: '2026-12-21T10:05:00.000Z' },
  jobs: { from_recording: null, transcribe: null, plan: null, join: null, face: null }, kaggle: true, offlineSpeech: false, ...over,
});
const wordsAnswer = (says = { ast_a: [3], ast_b: [1, 2, 4] }) => ({ lines: 4, takes: Object.keys(says).map((id) => ({ id, words: said('one two three four'), says: says[id] })) });
const model = (over = {}, more = {}) => takesModel({ answer: answerOf(over), words: wordsAnswer(), jobs: [], video: { approved: false }, changed: null, ...more });
const strip = (m, id) => m.strips.find((s) => s.id === id);

test('the take used most is first; each says what it holds, what it is used for and what the app knows of its sound', () => {
  const m = model();
  assert.deepEqual(m.strips.map((s) => [s.id, s.label]), [['ast_b', 'Take 2'], ['ast_a', 'Take 1']]);
  assert.equal(m.first, 'ast_b');
  const b = strip(m, 'ast_b');
  assert.equal(b.used.text, 'Used for lines 1 and 3'); // the two sentences of line 1 name it once
  assert.equal(b.saysText, 'Says 3 of 4 sentences');
  assert.equal(b.sound, 'The sound is not too loud.');
  assert.equal(b.length, '0:42');
  assert.equal(b.state, 'ready');
  assert.equal(b.frames.length, 6);
  assert.equal(b.frames[0], '3.50');
  assert.equal(strip(m, 'ast_a').used.text, 'Used for line 2');
});

test('a take with no words yet, one that could not be read (and why) and an old take without measures', () => {
  const answer = answerOf({
    plan: null, joined: null,
    takes: [take('ast_a', { transcript: null }), take('ast_b', { transcript: null, measured: false, seconds: null }), take('ast_c', { createdAt: '2026-12-20T12:00:00.000Z' })],
    jobs: { transcribe: { status: 'succeeded', at: '2026-12-22T10:00:00.000Z', result: { transcribed: 1, notKept: ['ast_a.mp4: no words were heard'] } } },
  });
  const m = takesModel({ answer, words: wordsAnswer({ ast_c: [] }), jobs: [], video: {}, changed: null });
  assert.equal(m.first, 'ast_a', 'the one that could not be read is on top');
  assert.equal(strip(m, 'ast_a').state, 'failed');
  assert.equal(strip(m, 'ast_a').why, 'no words were heard');
  assert.equal(strip(m, 'ast_b').state, 'unheard');
  assert.deepEqual([strip(m, 'ast_b').length, strip(m, 'ast_b').frames, strip(m, 'ast_b').sound], ['', [], '']);
  assert.equal(strip(m, 'ast_c').saysText, 'Says 0 of 4 sentences');
  assert.deepEqual([m.choice.first, m.choice.text], [true, 'The app has not chosen a take for each line yet.'], 'words but no choice: the way to choose');
  assert.equal(m.notInVideo, false);
});

test('a listening job that failed says why on the takes with no words', () => {
  const m = model({ takes: [take('ast_a', { transcript: null })], plan: null, jobs: { transcribe: { status: 'failed', error: 'The disk is full.' } } }, { words: { lines: 4, takes: [] } });
  assert.equal(strip(m, 'ast_a').state, 'failed');
  assert.equal(strip(m, 'ast_a').why, 'The disk is full.');
  assert.equal(m.failed[0], 'The app could not finish writing down what your takes say: The disk is full.');
});

test('12 takes: one strip each, numbered in the order recorded, the first one open', () => {
  const takes = Array.from({ length: 12 }, (_, i) => take(`ast_${String(i).padStart(2, '0')}`, { createdAt: `2026-12-20T10:${String(i).padStart(2, '0')}:00.000Z` }));
  const m = takesModel({ answer: answerOf({ takes, total: 40, plan: null }), words: null, jobs: [], video: {}, changed: null });
  assert.equal(m.strips.length, 12);
  assert.equal(m.first, 'ast_11', 'no plan and nothing wrong: the newest');
  assert.deepEqual(m.strips.slice(0, 3).map((s) => s.label), ['Take 12', 'Take 1', 'Take 2']);
  assert.match(m.older, /40 takes/);
});

test('a running job: the take it hears, nothing to stop; a waiting one can be stopped; the automatic one says when', () => {
  const jobs = { transcribe: { status: 'running' } };
  const running = model({ jobs, takes: [take('ast_a'), take('ast_b', { transcript: null })] }, { jobs: [{ id: 'job_1', type: 'takes.transcribe', status: 'running', payload: { contentId: 'c', again: ['ast_a'] } }] });
  assert.deepEqual([strip(running, 'ast_a').state, strip(running, 'ast_b').state], ['hearing', 'hearing']);
  assert.equal(running.work.stop, null);
  assert.match(running.work.text, /^Now writing down what your takes say\./);
  assert.match(running.work.note, /cannot be stopped/);
  assert.match(running.work.where, /Kaggle/);
  const waiting = model({ jobs: { plan: { status: 'queued' } } }, { jobs: [{ id: 'job_2', type: 'takes.plan', status: 'queued', payload: { contentId: 'c' } }] });
  assert.deepEqual([waiting.work.stop, waiting.work.text], ['job_2', 'Waiting to start: choosing the takes.']);
  const auto = model({ jobs: { transcribe: { status: 'queued', id: 'job_3', startsAt: '2026-12-26T12:30:00.000Z' } } });
  assert.equal(auto.work.stop, 'job_3');
  assert.match(auto.work.text, /^At \d{1,2}:\d{2}/);
  assert.equal(model().work, null);
  for (const [type, payload] of [['takes.from_recording', {}], ['takes.join', { editorVersionId: 'ver_1' }]]) {
    const kept = model({ jobs: {} }, { jobs: [{ id: 'job_9', type, status: 'queued', payload }] });
    assert.equal(kept.work.stop, null, `${type}: a stop could not be undone from here`);
    assert.match(kept.work.note, /cannot be stopped/);
  }
});

test('the choice is old after a part it uses is left out, a newer take, hearing one again, or his own change', () => {
  assert.equal(model().choice, null);
  const out = model({ takes: [take('ast_a', { exclude: [{ from: 0, to: 42 }] }), take('ast_b')] });
  assert.match(out.choice.text, /still uses a part you left out/);
  assert.equal(model({ joined: null, takes: [take('ast_a', { exclude: [{ from: 0, to: 42 }] }), take('ast_b')] }).notInVideo, true, 'never put in: that way stays');
  // An old choice is chosen again first. Only when it still uses a left out part, which choosing again may not cure, is the video offered too.
  const changedOnly = model({ joined: null }, { changed: { planAt: PLAN.madeAt, excludes: { ast_a: [{ from: 30, to: 31 }] } } });
  assert.deepEqual([Boolean(changedOnly.choice), changedOnly.notInVideo], [true, false]);
  assert.equal(model({ joined: null, takes: [take('ast_a', { exclude: [{ from: 0, to: 42 }] }), take('ast_b')] }).choice.stuck, true);
  assert.equal(model().editsDropped, false);
  assert.equal(model({ plan: { ...PLAN, takeExcludes: [{ takeId: 'ast_a', ranges: [] }] } }).editsDropped, true);
  assert.equal(strip(out, 'ast_a').out, true);
  assert.equal(strip(out, 'ast_a').outText, 'Left out. The video still uses line 2 from it.');
  const newer = model({ takes: [take('ast_a'), take('ast_b'), take('ast_c', { createdAt: '2026-12-22T10:00:00.000Z' })] });
  assert.match(newer.choice.text, /newer take/);
  const late = '2026-12-22T10:00:00.000Z';
  const jobs = { transcribe: { status: 'succeeded', at: late, result: { transcribed: 1 } } };
  assert.match(model({ jobs, takes: [take('ast_a', { heardAt: late }), take('ast_b')] }).choice.text, /written again/);
  assert.equal(model({ jobs }).choice, null, 'work ran after the choice, and no words of a take were written');
  const silent = take('ast_c', { transcript: null, heardAt: null, exclude: [{ from: 0, to: 42 }] });
  assert.equal(model({ jobs, takes: [take('ast_a'), take('ast_b'), silent] }).choice, null, 'he only left out a take without words');
  const here = { changed: { planAt: PLAN.madeAt, excludes: { ast_c: [] } } };
  assert.equal(model({ jobs, takes: [take('ast_a'), take('ast_b'), silent] }, here).choice, null, 'also when he left it out on this page: no words, so nothing to choose anew');
  const was = { planAt: PLAN.madeAt, excludes: { ast_a: [{ from: 30, to: 31 }], ast_b: [] } };
  assert.match(model({}, { changed: was }).choice.text, /you changed a take/);
  assert.equal(model({}, { changed: { planAt: PLAN.madeAt, excludes: { ast_a: [], ast_b: [] } } }).choice, null, 'put back as it was: not old');
  assert.equal(model({}, { changed: { ...was, planAt: '2026-12-01T00:00:00.000Z' } }).choice, null, 'a change before the newest choice does not count');
  assert.equal(model({ jobs: { transcribe: { status: 'running' } } }, { changed: was }).choice, null, 'nothing is asked of him while work runs');
  assert.equal(model({}, { keepFirst: 'ast_a' }).strips[0].id, 'ast_a', 'the one on top stays on top');
});

test('the new choice not yet in the video; lines in no take stop that; an approved video is said', () => {
  const later = { ...PLAN, madeAt: '2026-12-23T10:00:00.000Z' };
  assert.equal(model({ plan: later }).notInVideo, true);
  assert.equal(model({ plan: later }, { video: { approved: true } }).approved, true);
  const missing = model({ plan: { ...later, lines: [...later.lines, { id: 'cta:2', status: 'missing' }] } });
  assert.deepEqual([missing.notInVideo, missing.missing], [false, '1 line is in no take. Record it, then come back.']);
});

test('remove only for a take no choice names; hearing again only where the app can; nothing while work runs', () => {
  const m = model({ takes: [take('ast_a'), take('ast_b'), take('ast_c')] });
  assert.equal(strip(m, 'ast_c').canRemove, true);
  assert.equal(strip(m, 'ast_a').canRemove, false);
  assert.equal(strip(m, 'ast_a').canHear, true);
  assert.equal(strip(model({ kaggle: false }), 'ast_a').canHear, false, 'the laptop keeps the words it has');
  assert.equal(strip(model({ kaggle: false, offlineSpeech: true }), 'ast_a').canHear, true);
  assert.equal(strip(model({ kaggle: false, takes: [take('ast_a', { transcript: null })] }), 'ast_a').canHear, true);
  const busy = model({ takes: [take('ast_c')], jobs: { transcribe: { status: 'running' } } });
  assert.deepEqual([strip(busy, 'ast_c').canRemove, strip(busy, 'ast_c').canHear, busy.busy], [false, false, true]);
});

test('parts and whole take: ranges come from the first and last word, earlier parts stay when the whole take is left out', () => {
  const words = said('one two three four five');
  assert.deepEqual(partFor(words, 3, 1), { from: 1, to: 3.8 }, 'either order');
  const parts = withPart([], partFor(words, 1, 2));
  const out = withOut(parts, 42);
  assert.deepEqual(out, [{ from: 1, to: 2.8 }, { from: 0, to: 42 }]);
  assert.deepEqual(withoutOut(out, 42), parts, 'putting it back keeps the parts');
  assert.deepEqual(withOut([], null), [{ from: 0, to: 86400 }], 'a take not measured yet');
  assert.deepEqual(withoutPart([{ from: 1, to: 2 }, { from: 0, to: 42 }, { from: 3, to: 4 }], { from: 3, to: 4 }), [{ from: 1, to: 2 }, { from: 0, to: 42 }]);
  assert.deepEqual(wordsOf(words, parts).map((w) => w.out), [false, true, true, false, false]);
  const listed = partsOf(words, [{ from: 1, to: 2.8 }, { from: 0, to: 42 }, { from: 90, to: 95 }], 42);
  assert.deepEqual(listed.map((p) => [p.index, p.label]), [[0, '“two three”'], [2, 'From 1:30 to 1:35, no words']]);
  assert.equal(MAX_PARTS, 9, 'one of the server\'s ten is kept for leaving the whole take out');
});

test('numbers are said as runs', () => {
  assert.equal(numbersText([1]), '1');
  assert.equal(numbersText([1, 2, 3, 4]), '1 to 4');
  assert.equal(numbersText([1, 2, 3, 4, 6]), '1 to 4 and 6');
  assert.equal(numbersText([1, 3, 5]), '1, 3 and 5');
});

test('a short word he marked, or one between two lines, still counts while it plays; one cut out does not', () => {
  const plan = { ...PLAN, pieces: [{ takeId: 'ast_b', start: 0, end: 5.8, lineIds: [], cutouts: [] }] };
  const choiceOf = (range, over = {}, shift = 0) => takesModel({
    answer: answerOf({ plan: { ...plan, ...over }, takes: [take('ast_a'), take('ast_b', { exclude: [range] })] }),
    words: { lines: 4, takes: [{ id: 'ast_b', words: said('one two'), says: [1], shift }] }, jobs: [], video: {}, changed: null,
  }).choice;
  assert.match(choiceOf({ from: 0.5, to: 0.68 }).text, /still uses a part you left out/, 'a word of 0.18 s');
  assert.match(choiceOf({ from: 1.85, to: 1.98 }).text, /still uses/, 'between two lines of one piece');
  assert.equal(choiceOf({ from: 1.85, to: 1.98 }, { pieces: [{ ...plan.pieces[0], cutouts: [{ start: 1.85, end: 1.98 }] }] }), null, 'already cut out');
  assert.equal(choiceOf({ from: 5.83, to: 6.01 }), null);
  assert.match(choiceOf({ from: 5.83, to: 6.01 }, {}, 0.15).text, /still uses/, 'an older transcript: its clock runs behind the file\'s');
  assert.equal(partsUnder([{ start: 0, end: 2 }], { from: 1, to: 1.18 }).length, 1);
  assert.equal(partsUnder([{ start: 0, end: 2 }], { from: 1.95, to: 2.5 }).length, 0, 'only touching');
});

test('a choice made point by point is never offered to the video while it uses a left out part: that join keeps it', () => {
  const points = { engine: 'points', madeAt: PLAN.madeAt, points: [{ sceneId: 'hook', takeId: 'ast_b', start: 0, end: 4 }] };
  const m = model({ joined: null, plan: points, takes: [take('ast_a'), take('ast_b', { exclude: [{ from: 1, to: 2 }] })] });
  assert.deepEqual([Boolean(m.choice), m.notInVideo], [true, false]);
});

test('a recording before its first edit: nothing is chosen or put in here, and no count of lines he never wrote', () => {
  const before = { plan: null, joined: null };
  assert.equal(model(before).choice?.first, true, 'a video with a script keeps the button');
  for (const ready of [true, false]) {
    const m = model({ ...before, firstEdit: { ready, making: null } });
    assert.deepEqual([m.choice, m.notInVideo, m.missing, m.firstEdit], [null, false, '', true]);
    assert.deepEqual(m.strips.map((s) => s.saysText), ['', '']);
  }
  const hears = model({ ...before, firstEdit: { ready: false, making: null }, jobs: { transcribe: { status: 'running' } } });
  assert.deepEqual([hears.firstEdit, Boolean(hears.work)], [false, true], 'while the app works, what it does stands there');
  assert.equal(model({ firstEdit: null }).firstEdit, false, 'its first edit is there');
});
