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
const TRUTH = { soundGoes: 'kaggle', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'a', voice: 'b' }, why: null };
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
  let st = C.ready(C.asking(C.withSource(C.initial(), 'camera')), { mics: [], cams: [], micId: '', camId: '' });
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
  let st = C.ready(C.asking(C.withSource(C.initial(), 'camera')), { mics: [], cams: [], micId: '', camId: '' });
  for (let i = 0; i < 5; i += 1) st = C.addTake(st, 0, take(`t${i}`));
  assert.match(draw({ st }), /This line has 5 takes/);
  st = C.saved(st, 0, 't4');
  const out = draw({ st, ui: { wayOn: { make: false, edit: true } } });
  assert.match(out, /Saved with this video/);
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
  let st = C.addTake(C.ready(C.asking(C.withSource(C.initial(), 'camera')), { mics: [], cams: [], micId: '', camId: '' }), 0, take('a'));
  st = C.saveFailed(C.saving(st, 'a'), 'full', '');
  const out = draw({ st });
  assert.match(out, /no room left/);
  assert.match(out, /data-act="use"[^>]*>Try saving again/);
  assert.match(out, /download="line-1-take\.webm"/);
  assert.match(out, /data-act="use"[^>]*>Use this take/);
});

test('a take being saved cannot be pressed again', () => {
  const st = C.saving(C.addTake(C.ready(C.asking(C.withSource(C.initial(), 'camera')), { mics: [], cams: [], micId: '', camId: '' }), 0, take('a')), 'a');
  assert.match(draw({ st }), /data-act="use"[^>]*disabled aria-busy="true">Saving your take/);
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

const camReady = () => C.ready(C.asking(C.withSource(C.initial(), 'camera')), { mics: [], cams: [], micId: '', camId: '' });
const voiceReady = () => C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' });

test('before he presses Use this take, a camera take says where its sound goes and that the picture stays here', () => {
  const out = draw({ st: C.addTake(camReady(), 0, take('a', { source: 'camera' })), ui: { truth: TRUTH } });
  const say = out.indexOf('sends only the sound to Kaggle');
  assert.ok(say > 0 && say < out.indexOf('data-act="use"'), 'said before the button');
  assert.match(out, /deletes it there afterwards\. The picture is not sent for this\./);
  assert.match(out, /switch off <a class="tlink" href="#\/settings\/voice\?field=aiEdit\.fromRecorder&amp;back=%23%2Frecord%2Fvid-1">Join recordings by themselves<\/a> in Settings\./);
  assert.doesNotMatch(out, /older app/);
  assert.doesNotMatch(out, /Kaggle switch/, 'cloud work is off here: not mentioned');
  assert.match(out, /data-act="use" aria-describedby="rec-sends"/);
});

test('a voice-only take says it becomes the video\'s voice and how its words are found', () => {
  const out = draw({ st: C.addTake(voiceReady(), C.WHOLE, take('v')), ui: { truth: TRUTH } });
  assert.match(out, /adds your voice to this video on this laptop, and the video is made again/);
  assert.match(out, /finds the words for the captions on this laptop/);
  assert.doesNotMatch(out, /Kaggle|Deepgram/);
  assert.match(out, /one take of the whole script/);
});

test('nothing on the screen says or implies that everything stays on the laptop', () => {
  const states = [C.initial(), voiceReady(), camReady(), C.addTake(camReady(), 0, take('a', { source: 'camera' })), C.saved(C.addTake(camReady(), 0, take('a', { source: 'camera' })), 0, 'a'), C.failed(C.initial(), 'full')];
  for (const st of states) for (const mode of ['lines', 'prompter']) {
    const text = draw({ st, ui: { mode, leave: 1, wayOn: { make: true, edit: true } } }).replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(text, /stays? on this laptop (?!\.)|only on this laptop|never leaves|nowhere else|goes nowhere|saved on this laptop/i, text.slice(0, 80));
  }
  assert.match(draw({ st: camReady() }), /Nothing leaves this page until you press Use this take\./);
});

test('the note about what the server did is shown under the saved take', () => {
  const st = C.saved(C.addTake(camReady(), 0, take('a', { source: 'camera' })), 0, 'a');
  const out = draw({ st, ui: { notes: { a: 'The sound of this take goes to Kaggle in about 2 minutes to find the words.' } } });
  assert.match(out, /Saved with this video\. The sound of this take goes to Kaggle in about 2 minutes/);
});

test('while recording it shows the length and the size, the warning from 80%, and the stop at the limit says so', () => {
  const base = C.recording(C.withSource(C.initial(), 'camera'));
  assert.match(draw({ st: C.progress(base, 7.4, 3_200_000) }), /Recording 0:07 · 3\.1 MB/);
  assert.match(draw({ st: C.progress(base, 7.4, 3_200_000) }), /id="rec-warn" role="status"><\/p>/);
  assert.match(draw({ st: C.progress(base, 300, 1.66e9) }), /at 83% of the largest size the app can save\. Stop soon\./);
  const stopped = C.withNotice(camReady(), 'limit');
  assert.match(draw({ st: stopped }), /reached the largest size the app can save, so it stopped\. Your take is kept below\./);
});

test('the way on: a saved voice goes to Make, a saved camera take to Edit, both when both were saved', () => {
  const none = draw({ ui: { wayOn: { make: false, edit: false } } });
  assert.doesNotMatch(none, /#\/make\//);
  assert.match(draw({ ui: { wayOn: { make: true, edit: false } } }), /href="#\/make\/vid-1">Next: Make the video/);
  assert.match(draw({ ui: { wayOn: { make: false, edit: true } } }), /href="#\/takes\/vid-1">See your takes</, 'after a saved camera take, the way to all of them');
  assert.doesNotMatch(none, /#\/takes\//);
  const both = draw({ ui: { wayOn: { make: true, edit: true } } });
  assert.match(both, /#\/make\/vid-1/);
  assert.match(both, /#\/edit\/vid-1/);
  assert.match(draw({ pos: { index: 3, total: 3 }, ui: { wayOn: { make: true, edit: false } } }), /#\/make\/vid-1/);
});

test('the leave question is a native dialog (it is opened with showModal, which keeps Tab inside it)', () => {
  const out = draw({ ui: { leave: 1 } });
  assert.match(out, /<dialog class="rec-leave" id="rec-dialog" role="alertdialog"/);
  assert.match(out, /<\/dialog>/);
});

test('the mirror is for the prompter text only: the class sits on the text box alone, never on a take, the recorder or the page', () => {
  const p = { ...prompterStart({ reduced: false }), mirror: true };
  const st = C.addTake(camReady(), C.WHOLE, take('w', { source: 'camera' }));
  const out = recordView({ id: 'v', model, st, p, pos: start(3), ui: { ...ui, mode: 'prompter' } });
  assert.equal((out.match(/is-mirrored/g) ?? []).length, 1);
  assert.match(out, /<div class="rec-ptext is-mirrored" id="rec-ptext"/);
  const media = out.match(/<video class="rec-media"[^>]*>/)[0];
  assert.doesNotMatch(media, /mirror/);
  const css = fs.readFileSync('public/v5/css/record.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/transform|scaleX/.test(body)) assert.match(selector.trim(), /^\.rec-ptext\.is-mirrored \.rec-ppad$/, `only the prompter text is flipped: ${selector.trim()}`);
  for (const f of ['adapters.browser.js', 'capture.session.js', 'capture.model.js', 'capture.view.js', 'upload.flow.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join('public/v5/features/record', f), 'utf8'), /mirror|scaleX|scale\(-1/i, `${f} never flips the recording`);
  }
});

test('a voice-only recording has no made-up picture: no canvas or still image is added to the stream', () => {
  const src = fs.readFileSync('public/v5/features/record/adapters.browser.js', 'utf8');
  assert.doesNotMatch(src, /canvas|captureStream|addTrack/);
  assert.match(src, /video: camera \? \{/);
});

test('with cloud rendering on, the page says before Use this take that the video with his face goes to Kaggle, with a link; with no answer it says so', () => {
  const st = C.addTake(camReady(), 0, take('a', { source: 'camera' }));
  const on = draw({ st, ui: { truth: { ...TRUTH, rendersInCloud: true } } });
  assert.ok(on.indexOf('video with your face goes to Kaggle') > 0 && on.indexOf('video with your face goes to Kaggle') < on.indexOf('data-act="use"'));
  assert.match(on, /<a class="tlink" href="#\/settings\/system\?field=cloud\.enabled&amp;back=%23%2Frecord%2Fvid-1">the Kaggle switch in Settings<\/a>/);
  const none = draw({ st, ui: { truth: null } });
  assert.match(none, /could not check where this take would go/);
  assert.doesNotMatch(none, /Nothing is sent anywhere|stays on this laptop/);
});

test('a saved take shows no player (the page let go of it); too much waiting says so in plain words', () => {
  const saved = C.saved(C.addTake(camReady(), 0, take('a', { source: 'camera' })), 0, 'a');
  const out = draw({ st: saved });
  assert.doesNotMatch(out, /id="rec-media"/);
  assert.match(out, /Saved with this video\./);
  let st = camReady();
  st = C.addTake(st, 0, take('a', { source: 'camera', bytes: 200e6 }));
  st = C.addTake(st, 1, take('b', { source: 'camera', bytes: 200e6 }));
  const full = draw({ st, pos: start(model.lines.length) });
  assert.match(full, /The takes waiting in this page use a lot of memory\. Save or delete some before you record more\./);
});

test('the problem "could not check" offers Check again, and "a setting changed" offers Use this take again', () => {
  const st = C.addTake(camReady(), 0, take('a', { source: 'camera' }));
  assert.match(draw({ st: C.saveFailed(st, 'unchecked', '') }), /data-act="recheck"[^>]*>Check again/);
  assert.match(draw({ st: C.saveFailed(st, 'changed', '') }), /data-act="use"[^>]*>Use this take/);
});

test('already filmed it: the recorder\'s card opens the files; not while he records or a take waits to be saved', () => {
  const way = /<p class="rec-filmed">Already filmed it\? <button type="button" class="btn sm" data-act="addFiles">Add the files<\/button><\/p>/;
  assert.match(draw(), way);
  assert.match(draw({ st: C.failed(C.initial(), 'denied', '') }), way, 'no camera is no reason to stop');
  for (const st of [camReady(), C.recording(camReady(), 'a'), C.addTake(C.initial(), 1, take('a', { source: 'camera' }))]) assert.doesNotMatch(draw({ st }), /addFiles/);
  assert.match(draw(), /<div id="rec-add"><\/div><div id="rec-side">/, 'the files open in the place of the recorder');
});

test('his files are saved: the card says what the app does now, and the black button is the next step', () => {
  const out = draw({ ui: { added: 'Saved. In about 2 minutes the words are found.', wayOn: { make: false, edit: true } } });
  assert.match(out, /<p class="say">Saved\. In about 2 minutes the words are found\.<\/p>/);
  assert.match(out, /<a class="btn k" href="#\/edit\/vid-1">Next: Edit the video<\/a><a class="link" href="#\/takes\/vid-1">/);
  assert.match(out, /<button type="button" class="btn" data-act="open">/, 'recording is still there, in white');
});
