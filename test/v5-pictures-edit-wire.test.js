// UI3 step 9 (S4): the presses, keys and typing of the editing parts, on a hand-made page (no browser). Typing never sends by itself except through the
// autosave; Ctrl+Z and Ctrl+Y work outside text boxes only; a double press of a button that sends reaches the editor once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wireEdit } from '../public/v5/features/pictures/picture.edit.wire.js';

function target() {
  const listeners = [];
  return { listeners, addEventListener(type, fn) { listeners.push([type, fn]); }, fire(type, event) { for (const [t, fn] of listeners) if (t === type) fn(event); } };
}
const hit = (selectors, props = {}) => ({ dataset: {}, ...props, closest: (sel) => (selectors.includes(sel) ? { ...props, dataset: props.dataset ?? {} } : null) });

function rig({ ask = null, dialogOpen = false } = {}) {
  const log = [];
  const names = ['open', 'close', 'askUnlock', 'undo', 'redo', 'retry', 'keepMine', 'useTheirs', 'blur', 'flush'];
  const editor = Object.fromEntries(names.map((n) => [n, (...a) => { log.push([n, ...a]); }]));
  editor.answerUnlock = (yes) => log.push(['answerUnlock', yes]);
  editor.answerLeave = (yes) => log.push(['answerLeave', yes]);
  editor.type = { field: (...a) => log.push(['field', ...a]), caption: (...a) => log.push(['caption', ...a]), tags: (...a) => log.push(['tags', ...a]) };
  editor.view = () => ({ ask });
  editor.slideOn = () => 2;
  editor.show = (i) => log.push(['show', i]);
  const view = target();
  const doc = { ...target(), querySelector: (sel) => (sel === 'dialog[open]' && dialogOpen ? {} : null) };
  const win = target();
  const ctl = wireEdit({ view, doc, win, editor, signal: undefined });
  return { view, doc, win, log, ctl };
}
const press = (act, props = {}) => ({ target: hit(['[data-edit]'], { dataset: { edit: act }, ...props }) });

test('each button reaches the editor with its name; a grey button and a press elsewhere reach nothing', () => {
  const { view, log } = rig();
  const map = { open: 'open', done: 'close', unlock: 'askUnlock', undo: 'undo', redo: 'redo', retry: 'retry', keep: 'keepMine', use: 'useTheirs' };
  for (const [act, call] of Object.entries(map)) { view.fire('click', press(act)); assert.equal(log.at(-1)[0], call, act); log.length = 0; }
  view.fire('click', press('undo', { disabled: true }));
  view.fire('click', { target: hit([]) });
  assert.deepEqual(log, []);
});

test('the answers of the two questions go to the editor as yes or no', () => {
  const { view, log } = rig();
  for (const act of ['unlock-go', 'unlock-stay', 'leave-go', 'leave-stay']) view.fire('click', press(act));
  assert.deepEqual(log, [['answerUnlock', true], ['answerUnlock', false], ['answerLeave', true], ['answerLeave', false]]);
});

test('a double press of a button that sends (Undo, Redo, Try again, Keep my text) reaches the editor once; Open and Done are not held back', () => {
  const { view, log } = rig();
  for (const act of ['undo', 'redo', 'retry', 'keep']) { view.fire('click', press(act)); view.fire('click', press(act)); }
  assert.deepEqual(log.map((x) => x[0]), ['undo', 'redo', 'retry', 'keepMine']);
  log.length = 0;
  view.fire('click', press('open')); view.fire('click', press('open'));
  assert.equal(log.length, 2);
});

test('typing goes to the editor by field name: a slide field with its slide and key, the caption, the hashtags; any other box is ignored', () => {
  const { view, log } = rig();
  view.fire('input', { target: { dataset: { field: 'slide-3-heading' }, value: 'Naya' } });
  view.fire('input', { target: { dataset: { field: 'slide-0-beforeLabel' }, value: 'Pehle' } });
  view.fire('input', { target: { dataset: { field: 'caption' }, value: 'Cap' } });
  view.fire('input', { target: { dataset: { field: 'hashtags' }, value: '#AI' } });
  view.fire('input', { target: { dataset: { field: 'something-else' }, value: 'x' } });
  view.fire('input', { target: { dataset: {}, value: 'x' } });
  assert.deepEqual(log, [['field', 3, 'heading', 'Naya'], ['field', 0, 'beforeLabel', 'Pehle'], ['caption', 'Cap'], ['tags', '#AI']]);
});

test('leaving a field saves what waits; a field removed by a redraw does not count as leaving', () => {
  const { view, log, ctl } = rig();
  view.fire('focusout', { target: { dataset: { field: 'caption' } } });
  assert.deepEqual(log, [['blur']]);
  log.length = 0;
  ctl.quiet(() => view.fire('focusout', { target: { dataset: { field: 'caption' } } }));
  assert.deepEqual(log, []);
  view.fire('focusout', { target: { dataset: {} } });
  assert.deepEqual(log, [], 'only the text boxes count');
});

test('Ctrl+Z is Undo and Ctrl+Y or Ctrl+Shift+Z is Redo, outside text boxes only', () => {
  const { doc, log } = rig();
  const key = (props) => { let stopped = false; doc.fire('keydown', { key: 'z', ctrlKey: true, shiftKey: false, metaKey: false, altKey: false, target: hit([]), preventDefault: () => { stopped = true; }, ...props }); return stopped; };
  assert.equal(key({}), true);
  assert.equal(key({ key: 'y' }), true);
  assert.equal(key({ key: 'Z', shiftKey: true }), true);
  assert.equal(key({ key: 'z', ctrlKey: false, metaKey: true }), true, 'Cmd on a Mac');
  assert.deepEqual(log.map((x) => x[0]), ['undo', 'redo', 'redo', 'undo']);
  log.length = 0;
  assert.equal(key({ target: hit(['input, textarea, select, [contenteditable]']) }), false, 'inside a text box the browser\u2019s own undo stays');
  assert.equal(key({ target: { isContentEditable: true, closest: () => null } }), false);
  assert.equal(key({ ctrlKey: false }), false);
  assert.equal(key({ altKey: true }), false);
  assert.equal(key({ key: 'x' }), false);
  assert.deepEqual(log, []);
});

test('no key undoes anything while a question is open', () => {
  const { doc, log } = rig({ dialogOpen: true });
  doc.fire('keydown', { key: 'z', ctrlKey: true, target: hit([]), preventDefault() {} });
  assert.deepEqual(log, []);
});

test('hiding the tab or closing the page saves what waits and keeps the drafts', () => {
  const { doc, win, log } = rig();
  doc.visibilityState = 'visible';
  doc.fire('visibilitychange', {});
  assert.deepEqual(log, []);
  doc.visibilityState = 'hidden';
  doc.fire('visibilitychange', {});
  win.fire('pagehide', {});
  assert.deepEqual(log.map((x) => x[0]), ['flush', 'flush']);
});

test('Escape on a question is "no": the page and the editor agree', () => {
  for (const [ask, call] of [['unlock', ['answerUnlock', false]], ['leave', ['answerLeave', false]]]) {
    const { view, log } = rig({ ask });
    let stopped = false;
    view.fire('cancel', { target: { id: 'pic-edit-dialog' }, preventDefault: () => { stopped = true; } });
    assert.equal(stopped, true);
    assert.deepEqual(log, [call]);
  }
  const { view, log } = rig({ ask: 'leave' });
  view.fire('cancel', { target: { id: 'some-other-dialog' }, preventDefault() {} });
  assert.deepEqual(log, []);
});

test('a one-line box does not take Enter, and a paste with a line break stays one line; a box of several lines keeps both', () => {
  const { view, log } = rig();
  let stopped = 0;
  view.fire('keydown', { key: 'Enter', target: { dataset: { one: '1' } }, preventDefault: () => { stopped += 1; } });
  view.fire('keydown', { key: 'Enter', target: { dataset: {} }, preventDefault: () => { stopped += 1; } });
  assert.equal(stopped, 1, 'only the one-line box');
  const one = { dataset: { field: 'slide-0-hook', one: '1' }, value: 'First\nsecond\r\n third' };
  view.fire('input', { target: one });
  assert.equal(one.value, 'First second third');
  assert.deepEqual(log.at(-1), ['field', 0, 'hook', 'First second third']);
  const many = { dataset: { field: 'slide-1-body' }, value: 'Line one\nLine two' };
  view.fire('input', { target: many });
  assert.equal(many.value, 'Line one\nLine two');
});

test('the text panel\u2019s own Previous and Next move the slide the text is on, by one', () => {
  const { view, log } = rig();
  view.fire('click', press('text-prev'));
  view.fire('click', press('text-next'));
  assert.deepEqual(log, [['show', 1], ['show', 3]]);
});
