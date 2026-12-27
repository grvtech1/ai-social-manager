// UI3 "Your files": dropping and pasting reach the form (no real DOM: stand-ins that hold what the wiring writes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdder } from '../public/v5/features/files/add.route.js';

/** An element stand-in: any child it is asked for is another one of these. */
function stub() {
  const listeners = {};
  const el = {
    open: false, hidden: false, value: '', textContent: '', innerHTML: '', dataset: {}, files: [],
    classList: { toggle() {} },
    querySelector: () => stub(), querySelectorAll: () => [],
    addEventListener: (type, handler, { signal } = {}) => { listeners[type] = handler; signal?.addEventListener('abort', () => { delete listeners[type]; }); },
    removeEventListener: (type) => { delete listeners[type]; },
    setAttribute() {}, removeAttribute() {}, append() {}, remove() { el.gone = true; }, focus() {}, click() {},
    showModal() { el.open = true; }, close() { el.open = false; },
    fire: (type, ev) => listeners[type]?.(ev),
    has: (type) => type in listeners,
  };
  return el;
}

function adder() {
  const page = stub();
  const dialog = stub();
  const doc = { ...stub(), createElement: () => stub() };
  const listeners = {};
  doc.addEventListener = (type, handler, { signal } = {}) => { listeners[type] = handler; signal?.addEventListener('abort', () => { delete listeners[type]; }); };
  doc.removeEventListener = (type) => { delete listeners[type]; };
  const win = { File, FormData: class { get() { return ''; } has() { return false; } }, URL: { createObjectURL: () => 'blob:made-up', revokeObjectURL() {} } };
  const made = createAdder({ page, dialog, calls: {}, say() {}, added() {}, doc, win });
  const send = (type, patch) => {
    let prevented = false;
    listeners[type]({ preventDefault: () => { prevented = true; }, ...patch });
    return prevented;
  };
  return { made, page, dialog, send, listeners };
}

const file = (name, type = 'image/png') => new File(['made up'], name, { type });
const drag = (files) => ({ dataTransfer: { types: ['Files'], files } });

test('a dropped file that cannot be added is named, and an open form keeps its own files', () => {
  const { dialog, send } = adder();
  assert.equal(send('drop', drag([file('notes.pdf', 'application/pdf')])), true, 'the browser must not open the file itself');
  assert.equal(dialog.open, true);
  assert.match(dialog.innerHTML, /notes\.pdf cannot be added here/);
  const before = dialog.innerHTML;
  send('drop', drag([file('a.png')]));
  assert.equal(dialog.innerHTML, before);
});

test('a dropped picture opens its form', () => {
  const { dialog, send } = adder();
  send('drop', drag([file('map.png')]));
  assert.match(dialog.innerHTML, /Whose is it\?/);
  assert.match(dialog.innerHTML, /map\.png/);
});

test('a pasted picture opens the form as a screenshot, under a name that says when', () => {
  const { dialog, send } = adder();
  assert.equal(send('paste', { clipboardData: { files: [file('image.png')] } }), true);
  assert.match(dialog.innerHTML, /value="screenshot" checked/);
  assert.match(dialog.innerHTML, /pasted picture \d{4}-\d{2}-\d{2}/);
});

test('pasted words are left to the browser, and leaving the page takes the listeners away', () => {
  const { made, dialog, send, listeners } = adder();
  assert.equal(send('paste', { clipboardData: { files: [] } }), false);
  assert.equal(send('drop', { dataTransfer: { types: ['text/plain'], files: [] } }), false);
  assert.equal(dialog.open, false);
  made.destroy();
  assert.deepEqual(Object.keys(listeners), []);
  assert.deepEqual(['submit', 'change', 'input', 'click', 'cancel'].filter(dialog.has), [], 'the dialog is free for the next one that uses it');
});
