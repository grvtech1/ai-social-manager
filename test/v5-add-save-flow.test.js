// Saving the videos of the list one after the other (public/v5/features/add/save.flow.js), each through the one upload the Edit
// screen uses, and the start of a new recording around it (start.flow.js). Fakes only: no DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../public/v5/features/add/list.model.js';
import { saveFiles } from '../public/v5/features/add/save.flow.js';
import { problemWords } from '../public/v5/features/add/problems.model.js';
import { createStart } from '../public/v5/features/add/start.flow.js';

const KEYS = Object.freeze({ camera: 'kaggle|true', voice: 'pc|true|true' });
const TRUTH = Object.freeze({ soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, why: null, keys: KEYS });
const refused = (code, message, status = 409) => Object.assign(new Error(message), { code, status });
const lost = () => Object.assign(new Error('the connection dropped'), { status: 0 });
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A list of files a, b, c … and everything saveFiles needs; `answers` = per file name what the app does with it, in turn. */
function rig(names, answers = {}, { had = [], keys = KEYS } = {}) {
  let list = L.addFiles(L.EMPTY, names.map((name, i) => ({ name, size: 5e6, lastModified: i + 1 }))).list;
  const seen = [];
  const sent = [];
  const kept = []; // what the app really has
  const truth = { at: keys, read: 0, keys: () => truth.at, refresh: async () => { truth.read += 1; truth.at = truth.next === undefined ? KEYS : truth.next; return truth.at; }, answer: () => TRUTH };
  const store = { get: () => list, set: (next) => { list = next; seen.push(L.savingWords(next)); } };
  const upload = async (file, opts) => {
    sent.push([file.name, opts.truthKey, opts.consent]);
    const step = (answers[file.name] ??= []).shift();
    opts.onProgress?.(0.5);
    if (step instanceof Error) throw step;
    if (step?.keptBut) { kept.push(file.name); throw step.keptBut; }
    kept.push(file.name);
    return step ?? { id: `ast_${file.name}`, aiEditStarts: new Date(Date.now() + 120_000).toISOString() };
  };
  const run = (over = {}) => saveFiles({ store, upload, takes: async () => [...had, ...kept], had, truth, consent: true, ...over });
  return { run, store, upload, truth, sent, kept, seen, states: () => list.rows.map((r) => r.state), problems: () => list.rows.map((r) => r.problem?.key ?? null) };
}

test('the files are saved one after the other in their order, each with the key of what the page said', async () => {
  const r = rig(['a.mp4', 'b.mov', 'c.webm']);
  const out = await r.run();
  assert.equal(out.end, 'done');
  assert.equal(out.last.state, 'queued');
  assert.match(out.last.text, /about 2 minutes/);
  assert.deepEqual(r.sent, [['a.mp4', 'kaggle|true', true], ['b.mov', 'kaggle|true', true], ['c.webm', 'kaggle|true', true]]);
  assert.deepEqual(r.states(), ['saved', 'saved', 'saved']);
  assert.deepEqual([...new Set(r.seen.filter(Boolean))], ['Saving 1 of 3', 'Saving 2 of 3', 'Saving 3 of 3']);
});

test('nothing is sent without his tick, or without an answer about where it goes', async () => {
  const r = rig(['a.mp4']);
  assert.equal((await r.run({ consent: false })).end, 'consent');
  const blind = rig(['a.mp4'], {}, { keys: null });
  assert.equal((await blind.run()).end, 'changed', 'it was read now: he reads the note first');
  assert.equal(blind.truth.read, 1);
  const none = rig(['a.mp4'], {}, { keys: null });
  none.truth.next = null;
  assert.equal((await none.run()).end, 'unchecked');
  assert.deepEqual([r.sent, blind.sent, none.sent], [[], [], []]);
  assert.deepEqual([r.states(), blind.states(), none.states()], [['ready'], ['ready'], ['ready']]);
});

test('a file that fails keeps its row and its reason, and the others go on; again, only that one is sent', async () => {
  const r = rig(['a.mp4', 'b.mov', 'c.webm'], { 'b.mov': [refused('invalid', 'FFmpeg could not read this media file', 422)] });
  const out = await r.run();
  assert.equal(out.end, 'done');
  assert.deepEqual(r.states(), ['saved', 'failed', 'saved']);
  assert.deepEqual(r.problems(), [null, 'unreadable', null]);
  r.store.set(L.again(r.store.get(), 2));
  assert.equal((await r.run()).end, 'done');
  assert.deepEqual(r.sent.map((s) => s[0]), ['a.mp4', 'b.mov', 'c.webm', 'b.mov']);
  assert.equal(r.store.get().rows[1].late, true);
});

test('"A setting changed" stops the list: the new note is read, and nothing more goes until he presses again', async () => {
  const r = rig(['a.mp4', 'b.mov', 'c.webm'], { 'b.mov': [refused('record_changed', 'What happens to this take has changed since the page was opened.')] });
  const next = { ...KEYS, camera: 'nowhere|true' };
  r.truth.next = next;
  assert.equal((await r.run()).end, 'changed');
  assert.deepEqual(r.states(), ['saved', 'ready', 'ready']);
  assert.deepEqual(r.sent.map((s) => s[0]), ['a.mp4', 'b.mov']);
  assert.equal(r.truth.read, 1);
  await r.run();
  assert.deepEqual(r.sent.slice(2), [['b.mov', 'nowhere|true', true], ['c.webm', 'nowhere|true', true]]);
});

test('a setting that changes while a file is on its way: that file is saved, and the list stops', async () => {
  const r = rig(['a.mp4', 'b.mov'], { 'a.mp4': [{ id: 'ast_a', promiseBroken: true }] });
  const out = await r.run();
  assert.deepEqual([out.end, out.last.state], ['changed', 'held']);
  assert.deepEqual(r.states(), ['saved', 'ready']);
  assert.equal(r.truth.read, 1);
  const last = rig(['a.mp4'], { 'a.mp4': [{ id: 'ast_a', promiseBroken: true }] });
  assert.deepEqual([(await last.run()).end, last.states()], ['done', ['saved']], 'none is left to send');
});

test('a lost answer: the app is asked what it has, and a file it has is never sent twice', async () => {
  const r = rig(['a.mp4', 'b.mov'], { 'a.mp4': [{ keptBut: lost() }] }, { had: ['old.mp4'] });
  assert.equal((await r.run()).end, 'done');
  assert.deepEqual(r.states(), ['saved', 'saved']);
  assert.deepEqual(r.sent.map((s) => s[0]), ['a.mp4', 'b.mov']);
  const gone = rig(['a.mp4'], { 'a.mp4': [lost()] });
  await gone.run();
  assert.deepEqual([gone.states(), gone.problems()], [['failed'], ['offline']], 'the app says it does not have it');
  gone.kept.push('a.mp4'); // it was still checking the file
  gone.store.set(L.again(gone.store.get(), 1));
  let asked = null;
  await gone.run({ takes: async () => { asked = [gone.states(), L.savingWords(gone.store.get())]; return gone.kept; } });
  assert.deepEqual([gone.states(), gone.sent.length], [['saved'], 1], 'asked again before it is sent again');
  assert.deepEqual(asked, [['sending'], 'Saving 1 of 1'], 'while the app is asked the button does not say that it is saved');
});

test('which file arrived is told by its name: never by counting, so none is lost and none is there twice', async () => {
  const down = async () => { throw lost(); };
  const two = rig(['a.mp4', 'my take 2.mp4'], { 'a.mp4': [{ keptBut: lost() }], 'my take 2.mp4': [lost()] });
  await two.run({ takes: down });
  two.store.set(L.again(two.store.get(), 2)); // he tries the second one first: the app has only the first
  await two.run();
  assert.deepEqual([two.states(), two.sent.map((s) => s[0])], [['failed', 'saved'], ['a.mp4', 'my take 2.mp4', 'my take 2.mp4']]);
  two.kept[1] = 'my_take_2.mp4'; // the name the app keeps
  two.store.set(L.again(two.store.get(), 1));
  await two.run();
  assert.deepEqual([two.states(), two.sent.length], [['saved', 'saved'], 3]);
  // The takes of the video change while his list is open: one was taken out on Takes, one came from the phone.
  const out = rig(['a.mp4'], { 'a.mp4': [{ keptBut: lost() }] }, { had: ['x.mp4', 'y.mp4'] });
  await out.run({ takes: async () => ['y.mp4', ...out.kept] });
  assert.deepEqual(out.states(), ['saved']);
  const more = rig(['a.mp4'], { 'a.mp4': [lost()] });
  await more.run({ takes: async () => ['from_the_phone.mp4'] });
  assert.deepEqual(more.states(), ['failed']);
  const same = rig(['a.mp4'], { 'a.mp4': [lost()] }, { had: ['a.mp4'] });
  await same.run();
  assert.deepEqual(same.states(), ['failed'], 'an older take with the same name is not this file');
});

test('the app answers that something in it went wrong: the row says that, not that the app is down', async () => {
  const fault = Object.assign(new Error('Unexpected error. See the job history or logs for details.'), { status: 500, code: 'internal_error' });
  const r = rig(['a.mp4', 'b.mov'], { 'a.mp4': [fault] });
  assert.equal((await r.run()).end, 'done');
  assert.deepEqual([r.states(), r.problems()], [['failed', 'saved'], ['fault', null]]);
  const kept = rig(['a.mp4'], { 'a.mp4': [{ keptBut: fault }] });
  await kept.run();
  assert.deepEqual(kept.states(), ['saved'], 'it has the file after all');
});

test('a lost answer of an app that cannot be asked: tried again, it is asked first', async () => {
  const r = rig(['a.mp4'], { 'a.mp4': [{ keptBut: lost() }] });
  const down = async () => { throw lost(); };
  await r.run({ takes: down });
  assert.deepEqual([r.states(), r.store.get().rows[0].unsure], [['failed'], true]);
  r.store.set(L.again(r.store.get(), 1));
  await r.run({ takes: down });
  assert.deepEqual([r.states(), r.sent.length], [['failed'], 1], 'still no answer: it is not sent blindly');
  r.store.set(L.again(r.store.get(), 1));
  await r.run();
  assert.deepEqual([r.states(), r.sent.length], [['saved'], 1], 'it was there all the time');
});

test('he leaves: nothing more is sent', async () => {
  const r = rig(['a.mp4', 'b.mov']);
  const stop = new AbortController();
  const upload = async (file, opts) => { assert.equal(opts.signal, stop.signal); stop.abort(); throw Object.assign(new Error('stopped'), { name: 'AbortError' }); };
  assert.equal((await r.run({ upload, signal: stop.signal })).end, 'stopped');
  assert.deepEqual(r.sent, []);
});

test('every reason a file was not saved is said in plain words with what to do', () => {
  const say = (key, why = '') => problemWords({ key, why });
  for (const key of ['full', 'tooBig', 'offline', 'fault', 'phone', 'unreadable']) assert.match(say(key), /^Not saved: .+\.$/, key);
  assert.equal(say('failed', 'The app is being updated.'), 'Not saved: The app is being updated.');
  assert.doesNotMatch(say('unreadable'), /FFmpeg/);
});

// ── "Start my edit" ───────────────────────────────────────────────────────────

/** The new page's calls, and what the app has: videos made, taken back and started. */
function starting(names, answers = {}) {
  const r = rig(names, answers);
  const did = [];
  const calls = {
    create: async (title) => { did.push(['create', title]); return { contentId: `cnt_${did.filter((d) => d[0] === 'create').length}` }; },
    upload: async (id, file, opts) => { did.push(['upload', id, file.name]); return r.upload(file, opts); },
    takes: async () => [...r.kept],
    drop: async (id) => { did.push(['drop', id]); },
    start: async (id) => { did.push(['start', id]); return { started: true }; },
  };
  const start = createStart({ calls, store: r.store, truth: r.truth });
  return { ...r, did, calls, start, press: (over = {}) => start.press({ title: 'Shop talk', consent: true, ...over }) };
}

test('the recording is made when he presses, not before; then every file, then the app starts at once', async () => {
  const s = starting(['a.mp4', 'b.mov']);
  assert.deepEqual(s.did, []);
  const out = await s.press();
  assert.deepEqual([out.end, out.id], ['done', 'cnt_1']);
  assert.deepEqual(s.did, [['create', 'Shop talk'], ['upload', 'cnt_1', 'a.mp4'], ['upload', 'cnt_1', 'b.mov'], ['start', 'cnt_1']]);
});

test('no tick or no answer about where it goes: no recording is made', async () => {
  const s = starting(['a.mp4']);
  assert.equal((await s.press({ consent: false })).end, 'consent');
  s.truth.at = null;
  assert.equal((await s.press()).end, 'changed');
  assert.deepEqual(s.did, []);
});

test('two quick presses start one upload and make one video', async () => {
  const s = starting(['a.mp4']);
  const [one, two] = await Promise.all([s.press(), s.press()]);
  assert.equal(one.end, 'done');
  assert.equal(two, null);
  assert.equal(s.did.filter((d) => d[0] === 'create').length, 1);
  assert.equal(s.did.filter((d) => d[0] === 'upload').length, 1);
});

test('the first file fails and no other is saved: the empty recording is taken back, and a new try makes a new one', async () => {
  const s = starting(['a.mp4'], { 'a.mp4': [refused('invalid', 'FFmpeg could not read this media file', 422)] });
  const out = await s.press();
  assert.deepEqual([out.end, out.id], ['none', null]);
  assert.deepEqual(s.did.map((d) => d[0]), ['create', 'upload', 'drop']);
  s.store.set(L.again(s.store.get(), 1));
  assert.equal((await s.press()).id, 'cnt_2');
});

test('it cannot be taken back (the app does not answer): the next try goes on with the same recording', async () => {
  const s = starting(['a.mp4'], { 'a.mp4': [lost()] });
  s.calls.drop = async () => { throw lost(); };
  assert.equal((await s.press()).id, 'cnt_1');
  s.store.set(L.again(s.store.get(), 1));
  assert.deepEqual([(await s.press()).id, s.did.filter((d) => d[0] === 'create').length], ['cnt_1', 1]);
});

test('a later file fails: the saved ones stay, nothing starts by itself, and he may go on with them', async () => {
  const s = starting(['a.mp4', 'b.mov'], { 'b.mov': [refused('invalid', 'FFmpeg could not read this media file', 422)] });
  const out = await s.press();
  assert.deepEqual([out.end, out.id], ['some', 'cnt_1']);
  assert.deepEqual(s.did.map((d) => d[0]), ['create', 'upload', 'upload']);
  assert.deepEqual(await s.press(), { end: 'done', id: 'cnt_1', last: null }, 'he goes on with what is saved');
  assert.deepEqual(s.did.at(-1), ['start', 'cnt_1']);
});

test('the app cannot start at once: he still goes to his edit, where the two minutes run', async () => {
  const s = starting(['a.mp4']);
  s.calls.start = async () => { throw lost(); };
  assert.equal((await s.press()).end, 'done');
});

test('he leaves while the first file is on its way: the empty recording is taken back', async () => {
  const s = starting(['a.mp4', 'b.mov']);
  let gone;
  s.calls.upload = (id, file, { signal }) => new Promise((resolve, reject) => { gone = () => reject(Object.assign(new Error('stopped'), { name: 'AbortError' })); signal.addEventListener('abort', gone); });
  const pressed = s.press();
  await tick();
  s.start.leave();
  assert.equal((await pressed).end, 'stopped');
  assert.deepEqual(s.did.map((d) => d[0]), ['create', 'drop']);
});
