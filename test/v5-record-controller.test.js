// UI3 step 6: the Record screen's controller with fakes: place, keys, size, modes, Use this take, the leave question, level updates, full screen.
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as C from '../public/v5/features/record/capture.model.js';
import { lineCues } from '../public/v5/features/record/read.model.js';
import { createRecordController } from '../public/v5/features/record/record.controller.js';

const detail = { item: { title: 'T' }, version: { package: { scenes: [{ narration: 'One.' }, { narration: 'Two.' }, { narration: 'Three.' }] } } };
const press = (key, extra = {}) => ({ key, target: { closest: () => null }, preventDefault() { this.prevented = true; }, ...extra });

function rig({ recheck, truth = null, storage = null, fullOk = true, uploadResult = { ok: true, source: 'camera', response: { aiEditStarts: '2099-01-01T00:02:00.000Z' } } } = {}) {
  const calls = [];
  let state = C.ready(C.asking(C.withSource(C.initial(), 'camera')), { mics: [], cams: [], micId: '', camId: '' }); // a camera take belongs to the line on screen
  const session = {
    state: () => state, setState(s) { state = s; },
    open: async () => { calls.push('open'); }, recover: () => calls.push('recover'), setSource: (s) => calls.push(`source:${s}`), release: () => calls.push('release'),
    begin: (l) => calls.push(`begin:${l}`), cancelCount: () => calls.push('cancel'), stop: async () => { calls.push('stop'); }, pick: (l, id) => calls.push(`pick:${l}:${id}`), remove: (l, id) => calls.push(`remove:${l}:${id}`),
    choose: async (k, id) => calls.push(`choose:${k}:${id}`), clearSaveProblem: () => calls.push('clearSave'), canRecord: () => true,
  };
  const prompter = { toggle: () => calls.push('p:toggle'), faster: () => calls.push('p:faster'), slower: () => calls.push('p:slower'), mirror: () => calls.push('p:mirror'), page: (d) => calls.push(`p:page:${d}`), top: () => calls.push('p:top'), stop: () => calls.push('p:stop'), state: () => ({ running: false, pos: 0, speed: 2, mirror: false, atEnd: false, reduced: false }) };
  const painted = [];
  const mem = new Map();
  const store = storage ?? { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const uploads = [];
  const ctl = createRecordController({
    id: 'v1', truth, recheck, model: lineCues(detail), storage: store, session, prompter, wake: { hold: () => calls.push('wake') },
    upload: async (line, takeId) => { uploads.push([line, takeId]); return uploadResult; }, fullscreen: { supported: () => fullOk, active: () => false, toggle: async () => { calls.push('full'); } },
    paint: (parts) => painted.push(parts), live: () => calls.push('live'), say: (t) => calls.push(`say:${t}`), box: () => ({}), addFiles: () => calls.push('addFiles'),
  });
  return { ctl, calls, painted, session, uploads, mem, setState: (s) => session.setState(s) };
}

test('it opens on the saved line and keeps the place on every move', () => {
  const r = rig();
  r.ctl.act('next');
  r.ctl.act('next');
  assert.equal(r.ctl.pos().index, 2);
  const again = rig({ storage: { getItem: (k) => r.mem.get(k) ?? null, setItem: () => {} } });
  assert.equal(again.ctl.pos().index, 2, 'a reload brings him back to this line');
  r.ctl.act('next');
  r.ctl.act('next');
  assert.equal(r.ctl.pos().index, 3, 'past the last line is the finished state and stays');
  r.ctl.act('back');
  assert.equal(r.ctl.pos().index, 2);
});

test('Back stops at the first line', () => {
  const r = rig();
  r.ctl.act('back');
  assert.equal(r.ctl.pos().index, 0);
});

test('a move of line redraws the script and the recorder (the recorder is for the line on screen)', () => {
  const r = rig();
  r.ctl.act('next');
  assert.deepEqual(r.painted.at(-1), ['script', 'side']);
});

test('keys: Space and arrows move, plus and minus size, R records then stops, typing is left alone', async () => {
  const r = rig();
  r.ctl.key(press(' '));
  assert.equal(r.ctl.pos().index, 1);
  r.ctl.key(press('ArrowLeft'));
  assert.equal(r.ctl.pos().index, 0);
  r.ctl.key(press('+'));
  assert.equal(r.ctl.ui().sizeStep, 3);
  r.ctl.key(press('-'));
  r.ctl.key(press('-'));
  assert.equal(r.ctl.ui().sizeStep, 1);
  r.ctl.key(press('r'));
  assert.ok(r.calls.includes('begin:0'));
  r.session.setState(C.recording(r.session.state()));
  r.ctl.key(press('r'));
  assert.ok(r.calls.includes('stop'));
  const n = r.calls.length;
  r.ctl.key(press(' ', { target: { closest: (s) => (s.includes('input') ? {} : null) } }));
  assert.equal(r.calls.length, n);
  assert.equal(r.ctl.pos().index, 0);
});

test('R before the devices are open opens them; Space while recording is not "next"', () => {
  const r = rig();
  r.session.setState(C.initial());
  r.ctl.key(press('r'));
  assert.ok(r.calls.includes('open'));
  r.session.setState(C.recording(C.withSource(C.initial(), 'camera')));
  r.ctl.key(press(' '));
  assert.equal(r.ctl.pos().index, 0, 'a camera take is of one line: the line stays');
});

test('the prompter mode takes its own keys and stops when he goes back to lines', () => {
  const r = rig();
  r.ctl.act('mode', { mode: 'prompter' });
  assert.equal(r.ctl.ui().mode, 'prompter');
  r.ctl.key(press(' '));
  r.ctl.key(press('ArrowUp'));
  r.ctl.key(press('m'));
  assert.deepEqual(r.calls.filter((c) => c.startsWith('p:')), ['p:toggle', 'p:faster', 'p:mirror']);
  r.ctl.act('mode', { mode: 'lines' });
  assert.ok(r.calls.includes('p:stop'));
});

test('Use this take needs his tick, then sends the take of the line and clears the tick', async () => {
  const r = rig();
  r.setState(C.addTake(r.session.state(), 0, { id: 't1', url: 'blob:1', seconds: 3, bytes: 9, source: 'voice' }));
  await r.ctl.act('use');
  assert.equal(r.uploads.length, 0);
  assert.equal(r.ctl.ui().consentMsg, true);
  r.ctl.setConsent(true);
  assert.equal(r.ctl.ui().consentMsg, false);
  await r.ctl.act('use');
  assert.deepEqual(r.uploads, [[0, 't1']]);
  assert.equal(r.ctl.ui().consent, false, 'a new tick for the next file');
});

test('a take of the whole script is sent under the whole-script key', async () => {
  const r = rig();
  r.ctl.act('mode', { mode: 'prompter' });
  r.setState(C.addTake(r.session.state(), C.WHOLE, { id: 'w1', url: 'blob:w', seconds: 30, bytes: 9, source: 'camera' }));
  r.ctl.setConsent(true);
  await r.ctl.act('use');
  assert.deepEqual(r.uploads, [[C.WHOLE, 'w1']]);
});

test('Delete this take and Pick act on the line on screen', () => {
  const r = rig();
  r.ctl.act('pick', { take: 'a' });
  r.ctl.act('del', { take: 'a' });
  assert.deepEqual(r.calls.filter((c) => /^(pick|remove)/.test(c)), ['pick:0:a', 'remove:0:a']);
});

test('the leave question: unsaved takes are counted, the answer comes from Stay or Leave, Escape means Stay', async () => {
  const r = rig();
  assert.equal(r.ctl.unsavedCount(), 0);
  r.setState(C.addTake(C.addTake(r.session.state(), 0, { id: 'a', url: 'u', seconds: 3, bytes: 9, source: 'voice' }), 1, { id: 'b', url: 'u', seconds: 3, bytes: 9, source: 'voice' }));
  assert.equal(r.ctl.unsavedCount(), 2);
  const asked = r.ctl.askLeave(2);
  assert.equal(r.ctl.ui().leave, 2);
  assert.deepEqual(r.painted.at(-1), ['side']);
  r.ctl.act('leaveGo');
  assert.equal(await asked, true);
  assert.equal(r.ctl.ui().leave, 0);
  const second = r.ctl.askLeave(1);
  r.ctl.key(press('Escape'));
  assert.equal(await second, false);
});

test('a second question while one is open gets the same answer, not a second box', async () => {
  const r = rig();
  const a = r.ctl.askLeave(1);
  const b = r.ctl.askLeave(1);
  r.ctl.act('leaveStay');
  assert.equal(await a, false);
  assert.equal(await b, false);
});

test('level and clock changes patch the page; anything else redraws the recorder', () => {
  const r = rig();
  r.ctl.sessionChanged();
  const base = r.painted.length;
  r.setState(C.setLevel(r.session.state(), 0.5));
  r.ctl.sessionChanged();
  assert.equal(r.painted.length, base, 'no redraw for a level change');
  assert.ok(r.calls.includes('live'));
  r.setState(C.counting(r.session.state(), 3));
  r.ctl.sessionChanged();
  assert.deepEqual(r.painted.at(-1), ['side']);
});

test('the size growing every second only patches the clock text: the Stop button is never rebuilt under a press', () => {
  const r = rig();
  r.setState(C.recording(C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' })));
  r.ctl.sessionChanged();
  const base = r.painted.length;
  for (const bytes of [1e6, 2e6, 55e6]) { r.setState(C.progress(r.session.state(), 3, bytes)); r.ctl.sessionChanged(); }
  assert.equal(r.painted.length, base);
});

test('a hidden page lets the camera and microphone go unless it is recording; leaving the page always does', () => {
  const r = rig();
  r.ctl.hidden(false);
  assert.ok(!r.calls.includes('release'), 'visible: nothing');
  r.ctl.hidden(true);
  assert.equal(r.calls.filter((c) => c === 'release').length, 1, 'hidden and idle: off');
  r.setState(C.recording(C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' })));
  r.ctl.hidden(true);
  assert.equal(r.calls.filter((c) => c === 'release').length, 1, 'hidden while recording: kept on');
  r.setState(C.counting(r.session.state(), 3));
  r.ctl.hidden(true);
  assert.equal(r.calls.filter((c) => c === 'release').length, 1, 'hidden during the count: kept on');
  r.ctl.pageHide();
  assert.equal(r.calls.filter((c) => c === 'release').length, 2, 'pagehide: always off');
});

test('source choice, device choice and the fix buttons call the session', async () => {
  const r = rig();
  r.ctl.act('source', { source: 'camera' });
  await r.ctl.act('device', { device: 'mic', value: 'm2' });
  r.ctl.act('fix');
  r.ctl.act('voice');
  r.ctl.act('release');
  r.ctl.act('stop');
  r.ctl.act('cancel');
  assert.deepEqual(r.calls.filter((c) => !c.startsWith('wake')), ['source:camera', 'choose:mic:m2', 'recover', 'source:voice', 'open', 'release', 'stop', 'cancel']);
});

test('full screen: where the browser has none it says so; where it fails it says so', async () => {
  const no = rig({ fullOk: false });
  assert.equal(no.ctl.ui().fullOk, false);
  await no.ctl.act('pfull');
  assert.ok(!no.calls.includes('full'));
  const ok = rig();
  await ok.ctl.act('pfull');
  assert.ok(ok.calls.includes('full'));
});

test('the screen-awake lock is asked again on his first press or key', () => {
  const r = rig();
  r.ctl.gesture();
  assert.ok(r.calls.includes('wake'));
});

test('a recording being made counts as something to lose when he leaves', () => {
  const r = rig();
  assert.equal(r.ctl.unsavedCount(), 0);
  r.setState(C.recording(r.session.state()));
  assert.equal(r.ctl.unsavedCount(), 1);
});

test('full screen is taken on the script box, which a redraw does not replace', () => {
  const src = fs.readFileSync('public/v5/features/record/record.route.js', 'utf8');
  assert.match(src, /box: \(\) => view\.querySelector\('#rec-script'\)/);
});

test('a voice-only take is of the whole script: the keys move through the lines while recording, and the take is the whole one', async () => {
  const r = rig();
  r.setState(C.recording(C.withSource(C.initial(), 'voice')));
  r.ctl.key(press(' '));
  assert.equal(r.ctl.pos().index, 1, 'he reads on while the take runs');
  r.setState(C.addTake(C.withSource(r.session.state(), 'voice'), C.WHOLE, { id: 'v1', url: 'u', seconds: 40, bytes: 9, source: 'voice' }));
  r.ctl.setConsent(true);
  await r.ctl.act('use');
  assert.deepEqual(r.uploads, [[C.WHOLE, 'v1']]);
  r.ctl.act('pick', { take: 'v1' });
  assert.ok(r.calls.includes('pick:all:v1'));
});

test('after a save the screen keeps what the server did, for that take, with the place the truth he read named', async () => {
  const r = rig({ truth: { soundGoes: 'kaggle', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'a', voice: 'b' }, why: null } });
  r.setState(C.addTake(r.session.state(), 0, { id: 't1', url: 'u', seconds: 3, bytes: 9, source: 'camera' }));
  r.ctl.setConsent(true);
  await r.ctl.act('use');
  assert.match(r.ctl.ui().notes.t1, /goes to Kaggle in about/);
});

test('the mode cannot change while a take is being made', () => {
  const r = rig();
  r.setState(C.recording(r.session.state()));
  r.ctl.act('mode', { mode: 'prompter' });
  assert.equal(r.ctl.ui().mode, 'lines');
});

test('the way on follows what was saved', () => {
  const r = rig();
  assert.deepEqual(r.ctl.ui().wayOn, { make: false, edit: false });
  const s = r.session.state();
  r.setState(C.saved(C.addTake(s, 0, { id: 'x', url: 'u', seconds: 3, bytes: 9, source: 'camera' }), 0, 'x'));
  assert.deepEqual(r.ctl.ui().wayOn, { make: false, edit: true });
});

test('what the server says leaves the laptop is passed to the views as it is', () => {
  const said = { soundGoes: 'pc', rendersInCloud: false, voiceHeard: 'pc', why: null };
  assert.equal(rig({ truth: said }).ctl.args().ui.truth, said);
  assert.equal(rig().ctl.args().ui.truth, null, 'no answer stays no answer');
});

test('a newer answer about what leaves the laptop replaces the old one and redraws the recorder side only when it differs', () => {
  const first = { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'a', voice: 'b' }, why: 'off' };
  const r = rig({ truth: first });
  assert.equal(r.ctl.truthNow(), first);
  const base = r.painted.length;
  r.ctl.setTruth({ ...first });
  assert.equal(r.painted.length, base, 'the same keys: no redraw');
  const second = { ...first, soundGoes: 'kaggle', keys: { camera: 'c', voice: 'b' }, why: null };
  r.ctl.setTruth(second);
  assert.equal(r.ctl.truthNow(), second);
  assert.deepEqual(r.painted.at(-1), ['side']);
  r.ctl.setTruth(null);
  assert.deepEqual(r.painted.at(-1), ['side'], 'an answer that cannot be read is shown as unknown');
  assert.equal(r.ctl.args().ui.truth, null);
});

test('a newer answer never redraws the recorder under a take being recorded', () => {
  const r = rig({ truth: null });
  r.setState(C.recording(C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' })));
  const base = r.painted.length;
  r.ctl.setTruth({ soundGoes: 'kaggle', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'x', voice: 'y' }, why: null });
  assert.equal(r.painted.length, base);
  assert.equal(r.ctl.truthNow().keys.camera, 'x', 'it is still remembered for the next press');
});

test('Check again reads the truth again and clears the problem, keeping the take', async () => {
  let reads = 0;
  const r = rig({ recheck: async () => { reads += 1; } });
  r.setState(C.saveFailed(C.addTake(r.session.state(), 0, { id: 't1', url: 'u', seconds: 3, bytes: 9, source: 'camera' }), 'unchecked', ''));
  await r.ctl.act('recheck');
  assert.equal(reads, 1);
  assert.ok(r.calls.includes('clearSave'));
  assert.deepEqual(r.painted.at(-1), ['side']);
});

test('his tick is cleared when the key changes (it was for the old note), and kept when it does not', () => {
  const t = (camera) => ({ soundGoes: 'kaggle', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera, voice: 'v' }, why: null });
  const r = rig({ truth: t('a') });
  r.ctl.setConsent(true);
  r.ctl.setTruth(t('a'));
  assert.equal(r.ctl.ui().consent, true, 'same key: kept');
  r.ctl.setTruth(t('b'));
  assert.equal(r.ctl.ui().consent, false, 'new key: he ticks again after reading the new note');
});

test('Add the files opens the sheet; when they are saved the page says so once and the way on is Edit', () => {
  const r = rig();
  r.ctl.act('addFiles');
  assert.ok(r.calls.includes('addFiles'));
  assert.equal(r.ctl.ui().added, '');
  r.ctl.setAdded('Saved. In about 2 minutes the words are found.');
  assert.equal(r.ctl.ui().added, 'Saved. In about 2 minutes the words are found.');
  assert.deepEqual(r.ctl.ui().wayOn, { make: false, edit: true });
  assert.ok(r.calls.includes('say:Saved. In about 2 minutes the words are found.'));
  assert.deepEqual(r.painted.at(-1), ['side']);
});
