// UI3 step 4, part A: the Edit words control of a script line (line-edit.view.js) and its place in the Script screen. Pure: state + ui in, markup out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { lineEditView } from '../public/v5/features/script/line-edit.view.js';
import { linesView } from '../public/v5/features/script/lines.view.js';
import { scriptView } from '../public/v5/features/script/script.view.js';
import { DEFAULT_UI } from '../public/v5/features/script/ctl.context.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const state = (o = {}, data = DATA) => fromLooks(data, o);
const show = (s, line, ui = {}) => String(lineEditView(s, line, { ...DEFAULT_UI, ...ui }));

test('a line shows an Edit words button; the first line says to pick another hook and has no button', () => {
  const s = state();
  const two = show(s, s.lines[1]);
  assert.match(two, /<button[^>]*data-edit="s2"[^>]*>Edit words<\/button>/);
  assert.match(two, /aria-label="Edit the words of line 2"/);
  const one = show(s, s.lines[0]);
  assert.doesNotMatch(one, /data-edit=/);
  assert.match(one, /To change line 1, pick another hook\./);
});

test('on the phone the button is there and disabled', () => {
  const s = state({}, { ...DATA, canWrite: false });
  assert.match(show(s, s.lines[1]), /<button[^>]*data-edit="s2"[^>]*disabled/);
});

test('the open editor: a labelled box with his words, the helper, Save words and Keep old words', () => {
  const s = state();
  const out = show(s, s.lines[1], { editLine: 's2', editText: 'My new words' });
  assert.match(out, /<label[^>]*for="le-text"[^>]*>Words for line 2<\/label>/);
  assert.match(out, /<textarea[^>]*id="le-text"[^>]*>My new words<\/textarea>/);
  assert.match(out, /Only this line changes\. Other lines stay as they are\./);
  assert.match(out, /<button[^>]*data-le="save"[^>]*>Save words<\/button>/);
  assert.match(out, /<button[^>]*data-le="cancel"[^>]*>Keep old words<\/button>/);
  assert.doesNotMatch(out, /data-edit=/, 'the open line has no second Edit words button');
  assert.doesNotMatch(out, /class="confirm"/);
});

test('only the line being edited opens; the others keep their button', () => {
  const s = state();
  const ui = { editLine: 's2', editText: 'x words' };
  assert.doesNotMatch(show(s, s.lines[2], ui), /id="le-text"/);
  assert.match(show(s, s.lines[2], ui), /data-edit="s3"/);
});

test('his text is escaped, never markup', () => {
  const s = state();
  const out = show(s, s.lines[1], { editLine: 's2', editText: '</textarea><script>alert(1)</script> "q"' });
  assert.doesNotMatch(out, /<script>/);
  assert.match(out, /&lt;\/textarea&gt;&lt;script&gt;/);
});

test('an error sits under the box as an alert; busy disables the box and both buttons', () => {
  const s = state();
  const bad = show(s, s.lines[1], { editLine: 's2', editText: 'a', editError: 'Write a few words.' });
  assert.match(bad, /<p class="le-err"[^>]*role="alert"[^>]*>Write a few words\.<\/p>/);
  const busy = show(s, s.lines[1], { editLine: 's2', editText: 'fine words', editBusy: true });
  assert.match(busy, /<textarea[^>]*disabled/);
  assert.match(busy, /<button[^>]*data-le="save"[^>]*disabled/);
  assert.match(busy, /<button[^>]*data-le="cancel"[^>]*disabled/);
});

test('on the question step the box is read only and the strip asks, with the buttons of the strip', () => {
  const s = state({ approved: true, scheduled: true }, { ...DATA, lineVoice: 'paid' });
  const out = show(s, s.lines[1], { editLine: 's2', editText: 'fine words', editStep: 'warn' });
  assert.match(out, /<textarea[^>]*readonly/);
  assert.match(out, /class="confirm" role="alert" tabindex="-1" data-hold="le"/);
  assert.match(out, /Save these words\?/);
  assert.match(out, /Your scheduled post will stop\./);
  assert.match(out, /paid voice service/);
  assert.match(out, /<button[^>]*data-le="confirm"[^>]*>Save the new words<\/button>/);
  assert.match(out, /<button[^>]*data-le="cancel"[^>]*>Keep the old words<\/button>/);
  assert.doesNotMatch(out, /data-le="save"/);
});

test('the question strip is disabled while it saves (no second press)', () => {
  const s = state();
  const out = show(s, s.lines[1], { editLine: 's2', editText: 'fine words', editStep: 'warn', editBusy: true });
  assert.match(out, /<button[^>]*data-le="confirm"[^>]*disabled/);
});

test('the lines of the Script screen carry the control; the saved message is said under the notes', () => {
  const s = state();
  const lines = String(linesView(s, { ...DEFAULT_UI, editLine: 's3', editText: 'some new words' }));
  assert.equal((lines.match(/data-edit="/g) ?? []).length, 6, 'a button on every line but the first and the open one');
  assert.match(lines, /id="le-text"/);
  const page = String(scriptView(s, { ...DEFAULT_UI, editMessage: 'Words saved. The video is being made again.' }, { id: 'cnt_1' }));
  assert.match(page, /<p class="say" role="status" aria-live="polite">Words saved\. The video is being made again\.<\/p>/);
  assert.doesNotMatch(String(scriptView(s, DEFAULT_UI, { id: 'cnt_1' })), /Words saved/);
});

test('when his own recording plays there is no button: one note says to change it in Edit, under the first line that could be edited', () => {
  const s = state({}, { ...DATA, lineVoice: 'own' });
  assert.doesNotMatch(show(s, s.lines[1]), /data-edit=/);
  assert.match(show(s, s.lines[1]), /This video uses your recording\. Change it in Edit\./);
  assert.equal(show(s, s.lines[2]), '');
  assert.match(show(s, s.lines[0]), /To change line 1/);
  const lines = String(linesView(s, DEFAULT_UI));
  assert.equal((lines.match(/data-edit=/g) ?? []).length, 0);
  assert.equal((lines.match(/uses your recording/g) ?? []).length, 1);
});

test('a finished file has no button: one note with the own sentence of the app, under the first line that could be edited', () => {
  const s = state({}, { ...DATA, lineVoice: 'baked' });
  assert.doesNotMatch(show(s, s.lines[1]), /data-edit=/);
  assert.match(show(s, s.lines[1]), /This video was brought in as a finished file\. Make changes in the original project\./);
  assert.equal(show(s, s.lines[2]), '');
  assert.equal((String(linesView(s, DEFAULT_UI)).match(/brought in as a finished file/g) ?? []).length, 1);
});
