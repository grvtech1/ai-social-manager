// Polish round, the Record screen: the step bar with 2 lit, one black button (the one that leads to recording), camera already
// chosen for a face video, and the printed sheet's line kept quietly under the words.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../public/v5/features/record/capture.model.js';
import { lineCues, start, presetSource, saveSource } from '../public/v5/features/record/read.model.js';
import { prompterStart } from '../public/v5/features/record/prompter.model.js';
import { recordView } from '../public/v5/features/record/record.view.js';
import { foundView } from '../public/v5/features/record/found.view.js';
import { beforeView, sheetView } from '../public/v5/features/record/before.view.js';
import { createSession } from '../public/v5/features/record/capture.session.js';
import { createRecordController } from '../public/v5/features/record/record.controller.js';

const detail = (mode) => ({ item: { title: 'Made up video' }, version: { package: { presenter: { mode }, scenes: [{ narration: 'One line.' }, { narration: 'Two lines.' }] } } });
const model = lineCues(detail('camera'));
const ui = { mode: 'lines', sizeStep: 2, sizeTop: 4, wake: 'on', consent: false, consentMsg: false, full: false, fullOk: true, fullMsg: '', leave: 0 };
const draw = (over = {}) => recordView({ id: 'vid-1', model, st: over.st ?? C.initial(), p: prompterStart({ reduced: false }), pos: over.pos ?? start(model.lines.length), ui: { ...ui, ...(over.ui ?? {}) } });
const ready = () => C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' });
const take = (id, extra = {}) => ({ id, url: `blob:${id}`, seconds: 5, bytes: 100, source: 'voice', ...extra });
const blacks = (markup) => [...String(markup).matchAll(/<(?:button|a)\b[^>]*class="btn(?: sm)? (?:k|y)"[^>]*>/g)].map((m) => m[0]);
const memory = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }; };

test('a video made with his face starts on Camera and voice; another starts on his last choice, else Voice only', () => {
  const store = memory();
  assert.equal(presetSource(detail('camera'), store), 'camera');
  assert.equal(presetSource(detail('none'), store), 'voice');
  saveSource(store, 'camera');
  assert.equal(presetSource(detail('none'), store), 'camera');
  saveSource(store, 'voice');
  assert.equal(presetSource(detail('camera'), store), 'camera', 'the video written for a face asks for the camera');
  saveSource(store, 'nonsense');
  assert.equal(presetSource(detail('none'), store), 'voice');
});

test('the recorder opens with the source it was given, and the camera is not opened before the press', () => {
  const opened = [];
  const session = createSession({ devices: { open: async (o) => { opened.push(o); } }, recorder: {}, meter: {}, timers: {}, now: () => 0, makeUrl: () => '', revokeUrl: () => {}, makeId: () => 'x', source: 'camera' });
  assert.equal(session.state().source, 'camera');
  assert.equal(opened.length, 0);
});

test('choosing what to record is remembered in this browser', async () => {
  const store = memory();
  const session = { state: () => C.initial(), setSource: () => {} };
  const ctl = createRecordController({ id: 'v1', model, storage: store, session, prompter: { state: () => ({}), stop: () => {} }, wake: { hold: () => {} }, fullscreen: { supported: () => false, active: () => false }, paint: () => {}, live: () => {}, say: () => {}, box: () => ({}) });
  await ctl.act('source', { source: 'camera' });
  assert.equal(presetSource(detail('none'), store), 'camera');
});

test('one black button in every state, and it is the one that leads to recording', () => {
  const cases = [
    [C.initial(), 'open'],
    [ready(), 'record'],
    [C.recording(ready(), 'r'), 'stop'],
    [C.addTake(ready(), C.WHOLE, take('a')), 'use'],
  ];
  for (const [st, act] of cases) {
    const found = blacks(draw({ st }));
    assert.equal(found.length, 1, `${act}: ${found.join(' ')}`);
    assert.match(found[0], new RegExp(`data-act="${act}"`));
  }
  assert.equal(blacks(draw({ st: C.counting(ready(), 3) })).length, 0, 'while it counts there is nothing to press but Cancel');
  assert.equal(blacks(draw({ pos: { index: 2, total: 2 }, ui: { wayOn: { make: true, edit: true } } })).filter((b) => /href=/.test(b)).length, 0, 'the end of the reading links on quietly');
  assert.equal(blacks(draw({ ui: { mode: 'prompter' } })).length, 1, 'Start scrolling is not black');
});

test('the button that records stands in its own bar (the phone keeps it at the bottom) in every state before a take', () => {
  for (const [st, act] of [[C.initial(), 'open'], [ready(), 'record'], [C.counting(ready(), 3), 'cancel'], [C.recording(ready(), 'r'), 'stop']]) {
    assert.match(String(draw({ st })), new RegExp(`<div class="rec-go">(?:(?!</div>)[\\s\\S])*data-act="${act}"`), act);
  }
});

test('with a take that waits and the microphone closed, only Use this take is black', () => {
  const out = blacks(draw({ st: C.addTake(C.initial(), C.WHOLE, take('a')) }));
  assert.equal(out.length, 1);
  assert.match(out[0], /data-act="use"/);
});

test('the step bar of the other screens stands on Record with step 2 lit, and Script is a way back', () => {
  const out = draw();
  assert.match(out, /<li class="st now" aria-current="step"><b>2<\/b>/);
  assert.match(out, /<a class="st-link" href="#\/script\/vid-1">/);
});

test('the two ways to show the words are named as that', () => {
  assert.match(draw(), /class="rec-modes-name"[^>]*>How to read</);
});

test('the sheet line has its own place under the words, not above the page', () => {
  const out = draw();
  assert.match(out, /id="rec-script"[\s\S]*id="rec-sheet"[\s\S]*id="rec-side"/);
  assert.match(sheetView('failed'), /data-before="retry"/);
  assert.match(sheetView('ready'), /data-before="print"/);
  assert.equal(sheetView('reading'), '');
  assert.doesNotMatch(beforeView({ id: 'v1', model: null, first: true }), /data-before/);
});

test('keeping a found recording is offered without a second black button', () => {
  const out = foundView({ takes: [{ id: 't1', line: 0, source: 'voice', seconds: 3, at: 0 }], busy: false, now: 0 });
  assert.equal(blacks(out).length, 0);
  assert.match(out, /data-found="keep"/);
});
