// UI3 step 6: the Record screen's markup: one line with its marks, the counter, the prompter, the recorder states, the problems and the leave question.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as C from '../public/v5/features/record/capture.model.js';
import { lineCues, start, next } from '../public/v5/features/record/read.model.js';
import { prompterStart } from '../public/v5/features/record/prompter.model.js';
import { recordView, plainPage, failedPage, loadingPage } from '../public/v5/features/record/record.view.js';
import { problemView } from '../public/v5/features/record/capture.view.js';

const detail = { item: { title: 'My <b>video</b>', language: 'hinglish' }, version: { package: { scenes: [
  { narration: 'Stop doing this now', delivery: { cue: 'Stop *doing* this // now', energy: 'high', pace: 'slow' } },
  { narration: 'Second line.' }, { narration: 'Third line.' },
] } } };
const model = lineCues(detail);
const ui = { mode: 'lines', sizeStep: 2, sizeTop: 4, wake: 'on', consent: false, consentMsg: false, full: false, fullOk: true, fullMsg: '', leave: 0 };
const draw = (over = {}) => recordView({ id: 'vid-1', model, st: over.st ?? C.initial(), p: prompterStart({ reduced: false }), pos: over.pos ?? start(model.lines.length), ui: { ...ui, ...(over.ui ?? {}) } });
const take = (id, extra = {}) => ({ id, url: `blob:${id}`, seconds: 5, bytes: 100, source: 'voice', ...extra });

test('one line in large type with its counter, marks, energy and pace', () => {
  const out = draw();
  assert.match(out, /Line 1 of 3/);
  assert.match(out, /<strong class="rec-stress">doing<\/strong>/);
  assert.match(out, /data-pause="long"/);
  assert.match(out, /Say it: strong, slow/);
  assert.match(out, /lang="hi-Latn"/);
  assert.match(out, /Next:<\/span> Second line\./);
  assert.match(out, /data-act="next"/);
  assert.doesNotMatch(out, /data-act="back"/, 'nothing before the first line');
});

test('the title and every script word are escaped', () => {
  assert.match(draw(), /My &lt;b&gt;video&lt;\/b&gt;/);
});

test('Back appears after the first line; the last line says Next line and the end shows the way on to Edit', () => {
  assert.match(draw({ pos: next(start(3)) }), /Line 2 of 3[\s\S]*data-act="back"/);
  const done = draw({ pos: { index: 3, total: 3 } });
  assert.match(done, /That was the last line/);
  assert.match(done, /href="#\/edit\/vid-1"/);
  assert.match(done, /Line 3 of 3/);
});

test('size buttons stop at the ends', () => {
  assert.match(draw({ ui: { sizeStep: 0 } }), /data-act="sizeDown"[^>]*disabled/);
  assert.match(draw({ ui: { sizeStep: 4 } }), /data-act="sizeUp"[^>]*disabled/);
  assert.match(draw({ ui: { sizeStep: 4 } }), /data-size="4"/);
});

test('the screen-awake note says on or off, and the place note is there', () => {
  assert.match(draw(), /The screen stays on/);
  assert.match(draw({ ui: { wake: 'off' } }), /may turn off/);
  assert.match(draw(), /Your place is saved/);
});

test('the prompter shows the whole script, its controls, mirror and full screen state', () => {
  const out = draw({ ui: { mode: 'prompter' } });
  assert.match(out, /id="rec-ptext"/);
  assert.equal((out.match(/class="rec-pline"/g) ?? []).length, 3);
  assert.match(out, /data-act="ptoggle"/);
  assert.match(out, /Speed 3 of 6/);
  assert.match(out, /data-act="pmirror" aria-pressed="false"/);
  assert.match(out, /Record the whole script/);
  assert.match(draw({ ui: { mode: 'prompter', fullOk: false } }), /Full screen is not available/);
});

test('with less motion asked for the prompter says so and Start is off', () => {
  const out = recordView({ id: 'v', model, st: C.initial(), p: prompterStart({ reduced: true }), pos: start(3), ui: { ...ui, mode: 'prompter' } });
  assert.match(out, /asks for less motion/);
  assert.match(out, /data-act="ptoggle" disabled/);
});

test('the recorder before and while: get ready, devices and level, count, recording', () => {
  assert.match(draw(), /data-act="open"/);
  let st = C.ready(C.asking(C.initial()), { mics: [{ id: 'm1', label: 'Desk mic' }], cams: [], micId: 'm1', camId: '' });
  let out = draw({ st });
  assert.match(out, /<option value="m1" selected>Desk mic/);
  assert.match(out, /<meter id="rec-meter"/);
  assert.match(out, /data-act="record"/);
  assert.doesNotMatch(out, /id="rec-cam"/);
  st = C.withSource(st, 'camera');
  st = C.ready(st, { mics: [{ id: 'm1', label: 'Mic' }], cams: [{ id: 'c1', label: 'Webcam' }], micId: 'm1', camId: 'c1' });
  assert.match(draw({ st }), /id="rec-cam"/);
  assert.match(draw({ st: C.counting(st, 2) }), /Starting in 2[\s\S]*data-act="cancel"/);
  assert.match(draw({ st: C.elapsed(C.recording(st), 7.4) }), /Recording 0:07[\s\S]*data-act="stop"/);
});

test('a take: listen or watch, the tick, Use this take, Record again, Delete; several takes with a pick', () => {
  let st = C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' });
  st = C.addTake(C.addTake(st, 0, take('a')), 0, take('b', { source: 'camera' }));
  const out = draw({ st });
  assert.match(out, /<video class="rec-media"[^>]*src="blob:b"/);
  assert.match(out, /Take 1 · 0:05/);
  assert.match(out, /Take 2 · 0:05 · Picked/);
  assert.match(out, /data-act="use"/);
  assert.match(out, /id="rec-consent"/);
  assert.match(out, /Record again/);
  assert.match(out, /You have a recording that is not saved yet/);
  assert.match(draw({ st: C.pick(st, 0, 'a') }), /<audio class="rec-media"[^>]*src="blob:a"/);
});

test('the sixth take is not offered; a saved take shows the way on to Edit', () => {
  let st = C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' });
  for (let i = 0; i < 5; i += 1) st = C.addTake(st, 0, take(`t${i}`));
  assert.match(draw({ st }), /This line has 5 takes/);
  st = C.saved(st, 0, 't4');
  const out = draw({ st });
  assert.match(out, /Saved on this laptop/);
  assert.match(out, /href="#\/edit\/vid-1"/);
});

test('every problem shows one sentence, the next step and its button', () => {
  for (const key of ['denied', 'noMic', 'noCam', 'busy', 'picked', 'recorder', 'empty']) {
    const st = C.failed(C.initial(), key);
    const out = draw({ st });
    assert.match(out, /role="alert"/, key);
    assert.match(out, /data-act="(fix|voice)"/, key);
  }
  assert.doesNotMatch(draw({ st: C.failed(C.initial(), 'unsupported') }), /data-act="fix"/, 'a browser that cannot has no button to press');
  assert.match(draw({ st: C.failed(C.initial(), 'noCam') }), /data-act="voice"/);
});

test('a failed save keeps the take, says why, offers Try again and a copy', () => {
  let st = C.addTake(C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' }), 0, take('a'));
  st = C.saveFailed(C.saving(st, 'a'), 'full', '');
  const out = draw({ st });
  assert.match(out, /no room left/);
  assert.match(out, /data-act="use">Try saving again/);
  assert.match(out, /download="line-1-take\.webm"/);
  assert.match(out, /data-act="use">Use this take/);
});

test('a take being saved cannot be pressed again', () => {
  const st = C.saving(C.addTake(C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' }), 0, take('a')), 'a');
  assert.match(draw({ st }), /data-act="use" disabled aria-busy="true">Saving your take/);
});

test('the leave question names how many takes and puts Stay first', () => {
  const out = draw({ ui: { leave: 2 } });
  assert.match(out, /role="alertdialog"/);
  assert.match(out, /2 unsaved takes will be lost/);
  assert.ok(out.indexOf('data-act="leaveStay"') < out.indexOf('data-act="leaveGo"'));
  assert.match(draw({ ui: { leave: 1 } }), /1 unsaved take will be lost/);
});

test('the plain pages each have a way on', () => {
  assert.match(plainPage({ text: 'x' }), /href="#\/videos"/);
  assert.match(failedPage('offline', 'v1'), /data-act="reload"[\s\S]*href="#\/script\/v1"/);
  assert.match(loadingPage(), /role="status"/);
});

test('no style attribute and no script in any state', () => {
  const states = [C.initial(), C.failed(C.initial(), 'denied'), C.counting(C.initial(), 3)];
  for (const st of states) for (const mode of ['lines', 'prompter']) {
    const out = draw({ st, ui: { mode, leave: 1 } });
    assert.doesNotMatch(out, /\sstyle=/i);
    assert.doesNotMatch(out, /<script/i);
  }
  assert.equal(typeof problemView('denied'), 'object');
});

test('the Record screen files stay under 400 lines', () => {
  const dir = path.resolve('public/v5/features/record');
  for (const f of fs.readdirSync(dir)) assert.ok(fs.readFileSync(path.join(dir, f), 'utf8').split('\n').length < 400, f);
});

test('the size is on the script itself (so A+ and A- change what is drawn again), and the mode buttons are redrawn with it', () => {
  const out = draw({ ui: { sizeStep: 3 } });
  assert.match(out, /<div class="rec-read" data-size="3"/);
  assert.doesNotMatch(out, /<div class="wrap rec-page" data-size/);
  const script = out.slice(out.indexOf('id="rec-script"'), out.indexOf('id="rec-side"'));
  assert.match(script, /data-act="mode" data-mode="lines" aria-pressed="true"/);
  const prompter = draw({ ui: { mode: 'prompter' } });
  assert.match(prompter.slice(prompter.indexOf('id="rec-script"')), /data-mode="prompter" aria-pressed="true"/);
});
