// "Add videos" without a page: what his presses do (public/v5/features/add/add.control.js) and what each state says
// (add.view.js). Fakes only: no DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAddControl } from '../public/v5/features/add/add.control.js';
import { filesView, frameView, goView, goWords, leaveView, whereView } from '../public/v5/features/add/add.view.js';
import { ADD as A } from '../public/v5/strings/en.add.js';

const KEYS = Object.freeze({ camera: 'kaggle|true', voice: 'pc|true|true' });
const TRUTH = Object.freeze({ soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, why: null, reader: 'google', keys: KEYS });
const refused = (code, message, status = 409) => Object.assign(new Error(message), { code, status });
const file = (name, at, size = 5e6) => ({ name, size, lastModified: at });
const settle = () => new Promise((r) => setTimeout(r, 5));
const words = (view) => String(view).replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

/** A part for a new recording, or for `video`; `answers` = per file name what the app does with it, in turn. */
async function part({ video = null, answers = {}, takes = [], truth = TRUTH } = {}) {
  const did = [];
  const finished = [];
  const freed = [];
  const at = { truth, takes, down: 0, drawn: 0, shares: [] }; // down = how many questions about the takes get no answer
  const calls = {
    truth: async () => at.truth, truthOf: async () => at.truth,
    takes: async () => { if (at.takes === null || at.down-- > 0) throw new Error('down'); return at.takes; },
    create: async (title) => { did.push(['create', title]); return { contentId: 'cnt_1' }; },
    upload: async (id, f, opts) => {
      did.push(['upload', id, f.name, opts.truthKey]);
      if (at.hold) await at.hold;
      opts.onProgress(0.42);
      const step = (answers[f.name] ??= []).shift();
      if (step instanceof Error) throw step;
      at.takes = [...at.takes, f.name];
      if (step?.keptBut) throw step.keptBut;
      return step ?? { id: `ast_${f.name}`, aiEditStarts: new Date(Date.now() + 120_000).toISOString() };
    },
    drop: async (id) => { did.push(['drop', id]); }, start: async (id) => { did.push(['start', id]); },
  };
  const ctl = createAddControl({ calls, video, look: async (f) => ({ seconds: 60, picture: f.name === 'hevc.mov' ? '' : `blob:${f.name}` }), free: (url) => freed.push(url), draw: () => { at.drawn += 1; }, share: (row) => at.shares.push(row.share), done: (out) => finished.push(out) });
  await ctl.read();
  return { ctl, did, finished, freed, at, state: () => ctl.state(), sent: () => did.filter((d) => d[0] === 'upload').map((d) => d[2]) };
}

test('from three files to the edit: one press, in the order he filmed them', async () => {
  const p = await part();
  p.ctl.add([file('c.mp4', 3), file('a.mp4', 1), file('notes.txt', 9), file('b.mov', 2)]);
  await settle();
  assert.deepEqual(p.state().list.rows.map((r) => [r.name, r.seconds, r.picture]), [['a.mp4', 60, 'blob:a.mp4'], ['b.mov', 60, 'blob:b.mov'], ['c.mp4', 60, 'blob:c.mp4']]);
  assert.match(words(filesView(p.state())), /^3 videos, 3:00 long In the order you filmed them Add more a\.mp4 .*notes\.txt is not an MP4, MOV or WEBM video\./);
  p.ctl.tick(true);
  await p.ctl.press('  Shop talk ');
  assert.deepEqual(p.sent(), ['a.mp4', 'b.mov', 'c.mp4']);
  assert.deepEqual([p.did[0], p.did.at(-1)], [['create', 'Shop talk'], ['start', 'cnt_1']]);
  assert.equal(p.finished[0].id, 'cnt_1');
  assert.deepEqual(p.at.shares, [0.42, 0.42, 0.42]);
});

test('what is missing is said beside the button, and nothing is made', async () => {
  const p = await part();
  assert.match(words(goView(p.state())), /^Start my edit Choose your videos first\.$/);
  assert.doesNotMatch(String(goView(p.state())), /btn k|disabled/, 'Choose videos is the black button now; this one can be pressed');
  assert.match(String(filesView(p.state())), /class="btn k"[^>]*data-add="choose"/);
  assert.equal(await p.ctl.press(''), 'files');
  p.ctl.add([file('a.mp4', 1)]);
  assert.match(String(goView(p.state())), /btn k/);
  assert.match(words(goView(p.state())), /Tick the box first\.$/);
  assert.doesNotMatch(String(filesView(p.state())), /btn k/, 'one black button at a time');
  assert.equal(await p.ctl.press(''), 'consent');
  assert.deepEqual(p.did, []);
});

test('two quick presses start one upload; while files are on their way none is added or sent twice', async () => {
  const p = await part();
  p.ctl.add([file('a.mp4', 1), file('b.mov', 2)]);
  p.ctl.tick(true);
  let go;
  p.at.hold = new Promise((r) => { go = r; });
  const pressed = Promise.all([p.ctl.press(''), p.ctl.press('')]);
  await settle();
  assert.equal(p.ctl.onWay(), 2);
  assert.equal(goWords(p.state()), 'Saving 1 of 2');
  assert.match(String(goView(p.state())), /aria-disabled="true" aria-busy="true"/);
  p.ctl.add([file('c.mp4', 3)]);
  assert.equal(p.state().list.rows.length, 2);
  assert.match(words(goView(p.state())), new RegExp(A.notes.busy));
  go();
  await pressed;
  assert.deepEqual(p.sent(), ['a.mp4', 'b.mov']);
  assert.equal(p.did.filter((d) => d[0] === 'create').length, 1);
  assert.equal(p.ctl.onWay(), 0);
});

test('one file fails: its row says why, Try again sends only that one, and then the edit starts', async () => {
  const p = await part({ answers: { 'b.mov': [refused('invalid', 'FFmpeg could not read this media file', 422)] } });
  p.ctl.add([file('a.mp4', 1), file('b.mov', 2), file('c.mp4', 3)]);
  p.ctl.tick(true);
  await p.ctl.press('');
  assert.deepEqual(p.finished, []);
  assert.match(words(filesView(p.state())), /b\.mov .*Not saved: the app cannot read this file\..* Try again .*Leave it out/);
  assert.match(words(goView(p.state())), /^Saved: 2 of 3\. Try the other one again, or leave it out\. Go on with 2 videos$/);
  await p.ctl.again(2);
  assert.deepEqual(p.sent(), ['a.mp4', 'b.mov', 'c.mp4', 'b.mov']);
  assert.equal(p.finished.length, 1);
  assert.match(words(filesView(p.state())), /Saved later, so it comes after the others/);
});

test('he leaves the failed one out, or goes on without it: what is saved is his edit', async () => {
  for (const way of ['out', 'on']) {
    const p = await part({ answers: { 'b.mov': [refused('invalid', 'FFmpeg could not read this media file', 422)] } });
    p.ctl.add([file('a.mp4', 1), file('b.mov', 2)]);
    p.ctl.tick(true);
    await p.ctl.press('');
    if (way === 'out') { p.ctl.out(2); assert.equal(goWords(p.state()), A.page.go); assert.doesNotMatch(words(goView(p.state())), /1 of 2/, 'the old note goes with the row'); }
    await p.ctl.press('');
    assert.deepEqual([p.sent(), p.finished.length, p.did.at(-1)], [['a.mp4', 'b.mov'], 1, ['start', 'cnt_1']], way);
  }
});

test('two failed: the note names them together, and he can go on with the one that is saved', async () => {
  const p = await part({ answers: { 'b.mov': [new Error('no')], 'c.mp4': [new Error('no')] } });
  p.ctl.add([file('a.mp4', 1), file('b.mov', 2), file('c.mp4', 3)]);
  p.ctl.tick(true);
  await p.ctl.press('');
  assert.match(words(goView(p.state())), /^Saved: 1 of 3\. Try the others again, or leave them out\. Go on with 1 video$/);
});

test('nothing could be saved: no video is left behind, and the same button tries again', async () => {
  const p = await part({ answers: { 'a.mp4': [refused('invalid', 'FFmpeg could not read this media file', 422)] } });
  p.ctl.add([file('a.mp4', 1)]);
  p.ctl.tick(true);
  await p.ctl.press('');
  assert.deepEqual(p.did.at(-1), ['drop', 'cnt_1']);
  assert.equal(p.state().locked, false, 'the name can be changed again');
  assert.match(words(goView(p.state())), /Nothing was saved\. .* Start my edit$/);
  await p.ctl.press('');
  assert.equal(p.finished.length, 1);
});

test('a setting changed: the list stops, his tick was for the old note, and nothing goes before he presses again', async () => {
  const p = await part({ answers: { 'a.mp4': [refused('record_changed', 'What happens to this take has changed since the page was opened.')] } });
  p.ctl.add([file('a.mp4', 1), file('b.mov', 2)]);
  p.ctl.tick(true);
  p.at.truth = { ...TRUTH, soundGoes: 'nowhere', why: 'off', keys: { ...KEYS, camera: 'nowhere|true' } };
  await p.ctl.press('');
  assert.deepEqual([p.sent(), p.state().consent, p.finished], [['a.mp4'], false, []]);
  assert.match(words(whereView(p.state())), /your edit does not start by itself/);
  assert.match(words(goView(p.state())), /^A setting changed, .*press Save 2 videos\. Save 2 videos Tick the box first\.$/, 'the button does not promise an edit that will not start');
  p.ctl.tick(true);
  await p.ctl.press('');
  assert.deepEqual(p.did.filter((d) => d[0] === 'upload').slice(1).map((d) => [d[2], d[3]]), [['a.mp4', 'nowhere|true'], ['b.mov', 'nowhere|true']]);
  assert.equal(goWords(p.state()), A.savedRow, 'nor is one said to start');
});

test('a setting changed after a lost answer: the file that did arrive is not counted as an older take, and is not sent again', async () => {
  const p = await part({ video: 'cnt_9', answers: { 'a.mp4': [{ keptBut: refused('', 'the connection dropped', 0) }], 'b.mov': [refused('record_changed', 'What happens to this take has changed since the page was opened.')] } });
  p.ctl.add([file('a.mp4', 1), file('b.mov', 2)]);
  p.ctl.tick(true);
  p.at.down = 1;
  await p.ctl.press('');
  assert.deepEqual(p.state().list.rows.map((r) => r.state), ['failed', 'ready']);
  p.ctl.tick(true);
  await p.ctl.again(1);
  assert.deepEqual([p.sent(), p.finished.length], [['a.mp4', 'b.mov', 'b.mov'], 1]);
});

test('it cannot be checked where they would go: said, with Check again, and nothing is sent', async () => {
  const p = await part({ truth: null });
  p.ctl.add([file('a.mp4', 1)]);
  p.ctl.tick(true);
  assert.match(String(whereView(p.state())), /data-add="check"/);
  await p.ctl.press('');
  assert.deepEqual([p.did, p.state().note], [[], 'unchecked']);
  p.at.truth = TRUTH;
  await p.ctl.read();
  assert.doesNotMatch(String(whereView(p.state())), /data-add="check"/);
  assert.equal(p.state().note, '');
});

test('files for a video that is there: nothing is made or started, its takes count, and the app says what happens now', async () => {
  const p = await part({ video: 'cnt_9', takes: Array.from({ length: 29 }, (_, i) => `old_${i}.mp4`) });
  p.ctl.add([file('a.mp4', 1), file('b.mov', 2)]);
  assert.deepEqual(p.state().left, [{ name: 'b.mov', key: 'many' }]);
  assert.equal(goWords(p.state()), 'Save this video');
  p.ctl.tick(true);
  await p.ctl.press('');
  assert.deepEqual(p.did, [['upload', 'cnt_9', 'a.mp4', KEYS.camera]]);
  assert.match(p.finished[0].last.text, /about 2 minutes the sound of your recording goes to Kaggle/);
  const blind = await part({ video: 'cnt_9', takes: null });
  assert.match(String(whereView(blind.state())), /data-add="check"/, 'how many takes it has could not be read: nothing goes yet');
});

test('a file the app could not read says one thing: no line above it says that the app can read it', () => {
  const row = { id: 1, name: 'half.mp4', size: 9e6, seconds: 0, picture: '', share: 0, state: 'failed', problem: { key: 'unreadable', why: '' } };
  const p = words(filesView({ list: { rows: [row], total: 0 }, left: [], busy: false }));
  assert.match(p, /the app cannot read this file/);
  assert.doesNotMatch(p, /The app can read it|tries to read it|can still read it/);
});

test('a picture of a file he leaves out is let go, also when it is read later', async () => {
  const p = await part();
  p.ctl.add([file('a.mp4', 1), file('hevc.mov', 2)]);
  p.ctl.out(1);
  await settle();
  assert.deepEqual([p.freed, p.state().list.rows.map((r) => r.name)], [['blob:a.mp4'], ['hevc.mov']]);
  assert.match(words(filesView(p.state())), /No picture: this browser cannot show it/);
  p.ctl.out(2);
  assert.match(words(filesView(p.state())), /^Drop your videos here/);
});

test('his tick is for the files he saw: another file needs a fresh one, the same file again does not', async () => {
  const p = await part({ answers: { 'a.mp4': [refused('invalid', 'FFmpeg could not read this media file', 422)] } });
  p.ctl.add([file('a.mp4', 1)]);
  p.ctl.tick(true);
  p.ctl.add([file('a.mp4', 1), file('notes.txt', 2)]);
  assert.equal(p.state().consent, true, 'nothing new came in');
  await p.ctl.press('');
  assert.equal(p.state().consent, true);
  p.ctl.add([file('b.mov', 2)]);
  assert.equal(p.state().consent, false);
});

test('the frame: his tick is empty, only videos the app takes are offered, and the name is asked for a new one only', () => {
  const out = String(frameView({ fresh: true }));
  assert.match(out, /<input type="checkbox" name="consent">This is me, or I have the person&#39;s written consent\./);
  assert.deepEqual(out.match(/accept="([^"]*)"/)[1].split(','), ['video/mp4', 'video/quicktime', 'video/webm', '.mp4', '.mov', '.webm']);
  assert.match(out, /type="file"[^>]* multiple hidden/);
  assert.match(words(out), /^What is it about\? It is only a name: you can change it on Post, or leave it empty\./);
  assert.doesNotMatch(String(frameView({ fresh: false })), /name="about"/);
  assert.doesNotMatch(out, / style=/);
});

test('the long name of a phone breaks at its joints on a narrow page, not inside a number', async () => {
  const p = await part();
  p.ctl.add([file('VID_20261222_1015.mp4', 1)]);
  assert.match(String(filesView(p.state())), />VID_<wbr>20261222_<wbr>1015\.mp4/);
});

test('leaving while files are on their way asks, in words that fit the number', () => {
  assert.match(words(leaveView(1)), /1 video is not saved yet\. If you leave now, it is not added\. Keep saving Leave$/);
  assert.match(words(leaveView(3)), /3 videos are not saved yet\. If you leave now, they are not added\./);
});

test('on a phone: a new recording starts on the laptop; for a video that is there his files are saved as today, and wait for the laptop', async () => {
  const truth = { ...TRUTH, soundGoes: 'nowhere', why: 'phone' };
  assert.equal((await part({ truth })).state().phone, true);
  const wait = 'Your recording was added from the phone. Press Transcribe on the laptop to start.';
  const p = await part({ truth, video: 'cnt_7', answers: { 'a.mp4': [{ id: 'ast_a', aiEditWaits: wait }] } });
  assert.equal(p.state().phone, false);
  assert.match(words(whereView(p.state())), /Nothing is sent anywhere.*phone/);
  p.ctl.add([file('a.mp4', 1)]);
  p.ctl.tick(true);
  assert.equal(await p.ctl.press(''), 'done');
  assert.match(p.finished[0].last.text, /^Saved, but not started\. Your recording was added from the phone\./);
});
