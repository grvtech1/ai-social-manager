// R4-V2 P3-B2: pp-dialog and confirmDialog behaviour, dependency-free (the small fake DOM in test/v2-fake-dom.mjs; the real
// browser run is test/v2-widgets-browser.test.js). F2 review item 5: Tab must stay inside an open dialog.
// Run: node --test test/v2-dialog-logic.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, press, clickAt, FakeEvent } from './v2-fake-dom.mjs';
import { createDialog, openDialog } from '../public/v2/ui/pp-dialog.js';
import { confirmDialog } from '../public/v2/ui/confirm-dialog.js';

/** A page with an opener button, a button behind the dialog, and the shell's <main> and heading. */
function page() {
  const s = shellDocument();
  const opener = s.doc.createElement('button');
  opener.textContent = 'Open';
  const behind = s.doc.createElement('button');
  behind.textContent = 'Behind';
  s.view.append(opener, behind);
  opener.focus();
  return { ...s, opener, behind };
}
const field = (doc, name) => {
  const input = doc.createElement('input');
  input.setAttribute('name', name);
  return input;
};
const button = (doc, label) => {
  const b = doc.createElement('button');
  b.setAttribute('type', 'button');
  b.textContent = label;
  return b;
};
/** Content with two buttons: Tab order is [close, a, b]. */
const twoButtons = (doc) => (body) => body.append(button(doc, 'A'), button(doc, 'B'));
const inside = (p, h) => h.el.contains(p.doc.activeElement);

test('open(): a modal <dialog> in the document, named by its title, with the content in it', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Publish this video', content: 'Pick a time.', closeLabel: 'Close' });
  assert.ok(h.el, 'the handle holds the <dialog>');
  assert.equal(h.el.localName, 'dialog');
  assert.equal(h.el.isConnected, true);
  assert.equal(h.el.open, true, 'opened with showModal');
  assert.equal(p.doc.modals.at(-1), h.el, 'it is the modal one (the page behind is inert)');
  assert.equal(h.isOpen(), true);
  assert.equal(h.titleEl.textContent, 'Publish this video');
  assert.equal(h.titleEl.localName, 'h2');
  assert.equal(h.el.getAttribute('aria-labelledby'), h.titleEl.id);
  assert.match(h.bodyEl.textContent, /Pick a time\./);
});

test('text is text: a title or a string body never becomes markup', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: '<img src=x onerror=alert(1)>', content: '<b>bold</b>' });
  assert.equal(h.titleEl.children.length, 0);
  assert.equal(h.bodyEl.querySelectorAll('b, img').length, 0);
  assert.equal(h.titleEl.textContent, '<img src=x onerror=alert(1)>');
});

test('content may be a node or a function that fills the body', () => {
  const p = page();
  const node = p.doc.createElement('p');
  node.textContent = 'From a node';
  const a = openDialog({ doc: p.doc, title: 'A', content: node });
  assert.equal(a.bodyEl.querySelector('p'), node);
  a.close();
  const b = openDialog({ doc: p.doc, title: 'B', content: (body, handle) => { body.append(button(p.doc, 'Made')); assert.equal(handle.bodyEl, body); } });
  assert.equal(b.bodyEl.querySelector('button').textContent, 'Made');
});

test('X10: focus goes to the title when the dialog has no field, to the first field when it has one', () => {
  const p = page();
  const plain = openDialog({ doc: p.doc, title: 'Plain', content: 'Text', closeLabel: 'Close' });
  assert.equal(p.doc.activeElement, plain.titleEl, 'title first (tabindex -1, so the next Tab reaches the close button)');
  assert.equal(plain.titleEl.getAttribute('tabindex'), '-1');
  plain.close();
  const form = openDialog({ doc: p.doc, title: 'Form', content: (body) => body.append(button(p.doc, 'Help'), field(p.doc, 'when'), field(p.doc, 'note')) });
  assert.equal(p.doc.activeElement.getAttribute('name'), 'when', 'the first FIELD, not the first control');
});

test('initialFocus: "title", a selector or an element overrides the default', () => {
  const p = page();
  const withField = (extra) => openDialog({ doc: p.doc, title: 'T', content: (body) => body.append(field(p.doc, 'f'), button(p.doc, 'Go')), ...extra });
  const t = withField({ initialFocus: 'title' });
  assert.equal(p.doc.activeElement, t.titleEl);
  t.close();
  const s = withField({ initialFocus: 'button' });
  assert.equal(p.doc.activeElement.textContent, 'Go');
  s.close();
  const missing = withField({ initialFocus: '.nope' });
  assert.equal(p.doc.activeElement, missing.titleEl, 'a selector that matches nothing falls back to the title');
});

test('Esc closes the dialog: removed from the page, closed resolves with the result, focus is back on the opener', async () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Esc', content: twoButtons(p.doc) });
  assert.notEqual(p.doc.activeElement, p.opener);
  press(p.doc, 'Escape');
  assert.equal(h.isOpen(), false);
  assert.equal(h.el.isConnected, false, 'the node is removed');
  assert.equal(p.doc.modals.length, 0);
  assert.equal(p.doc.activeElement, p.opener, 'focus returns to what opened it');
  assert.equal(await h.closed, undefined);
});

test('the native cancel request (CloseWatcher, back gesture) is routed through close() too: focus still returns', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Cancel', content: 'x' });
  const cancel = new FakeEvent('cancel', { bubbles: false });
  h.el.dispatchEvent(cancel);
  assert.equal(cancel.defaultPrevented, true, 'the browser is told not to close it by itself');
  assert.equal(h.isOpen(), false);
  assert.equal(p.doc.activeElement, p.opener);
});

test('Esc that a widget inside the dialog already handled does not also close it', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Nested', content: twoButtons(p.doc) });
  const inner = h.bodyEl.querySelector('button');
  inner.focus();
  inner.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); }); // e.g. an open menu closing itself
  press(p.doc, 'Escape');
  assert.equal(h.isOpen(), true);
});

test('focus return: to the opener; when the opener is gone, to the page heading', () => {
  const p = page();
  const a = openDialog({ doc: p.doc, title: 'A', content: 'x' });
  a.close();
  assert.equal(p.doc.activeElement, p.opener);
  const b = openDialog({ doc: p.doc, title: 'B', content: 'x' });
  p.opener.remove();
  b.close();
  assert.equal(p.doc.activeElement, p.h1, 'the heading of the page takes it');
});

test('an explicit opener wins over the focused element', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'O', content: 'x', opener: p.behind });
  h.close();
  assert.equal(p.doc.activeElement, p.behind);
});

test('backdrop click closes a normal dialog; a click inside, or a drag that ends on the backdrop, does not', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Backdrop', content: twoButtons(p.doc) });
  const inner = h.bodyEl.querySelector('button');
  clickAt(inner);
  assert.equal(h.isOpen(), true, 'a click inside');
  inner.dispatchEvent(new FakeEvent('pointerdown'));
  h.el.click(); // the pointer went down inside and came up on the backdrop: the click lands on the dialog
  assert.equal(h.isOpen(), true, 'a drag that ends on the backdrop');
  clickAt(h.el);
  assert.equal(h.isOpen(), false, 'a click on the backdrop');
  assert.equal(p.doc.activeElement, p.opener);
  const danger = openDialog({ doc: p.doc, title: 'Danger', content: twoButtons(p.doc), danger: true });
  clickAt(danger.el);
  assert.equal(danger.isOpen(), true, 'a destructive dialog ignores the backdrop');
  const keep = openDialog({ doc: p.doc, title: 'Keep', content: twoButtons(p.doc), dismissOnBackdrop: false });
  clickAt(keep.el);
  assert.equal(keep.isOpen(), true, 'and so does one that asks not to be dismissed that way');
});

test('Tab inside the dialog: from the last control it wraps to the first, from the first Shift+Tab wraps to the last (F2 review item 5)', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Trap', content: twoButtons(p.doc), closeLabel: 'Close' });
  const [close, a, b] = h.el.querySelectorAll('button');
  assert.equal(close.getAttribute('aria-label'), 'Close');
  b.focus();
  press(p.doc, 'Tab');
  assert.equal(p.doc.activeElement, close, 'Tab from the last control reaches the first');
  press(p.doc, 'Tab', { shiftKey: true });
  assert.equal(p.doc.activeElement, b, 'Shift+Tab from the first control reaches the last');
  a.focus();
  press(p.doc, 'Tab');
  assert.equal(p.doc.activeElement, b, 'in the middle the browser moves on as usual');
});

test('Tab from the title (where focus starts) and Shift+Tab from it stay inside', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Start', content: twoButtons(p.doc), closeLabel: 'Close' });
  assert.equal(p.doc.activeElement, h.titleEl);
  press(p.doc, 'Tab', { shiftKey: true });
  assert.equal(p.doc.activeElement.textContent, 'B', 'Shift+Tab from the title goes to the last control, not out of the dialog');
  h.titleEl.focus();
  press(p.doc, 'Tab');
  assert.ok(inside(p, h));
  assert.equal(p.doc.activeElement.getAttribute('aria-label'), 'Close');
});

test('twenty Tabs and twenty Shift+Tabs never leave the dialog, and never reach the page behind it', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Loop', content: twoButtons(p.doc), closeLabel: 'Close' });
  const seen = new Set();
  for (let i = 0; i < 20; i += 1) { press(p.doc, 'Tab'); assert.ok(inside(p, h), `Tab ${i + 1} stayed inside`); seen.add(p.doc.activeElement); }
  for (let i = 0; i < 20; i += 1) { press(p.doc, 'Tab', { shiftKey: true }); assert.ok(inside(p, h), `Shift+Tab ${i + 1} stayed inside`); seen.add(p.doc.activeElement); }
  assert.ok(![...seen].some((e) => e === p.behind || e === p.opener), 'the page behind is not reachable');
  assert.equal(seen.size, 3, 'it cycles through the three controls');
});

test('a dialog with nothing to tab to keeps focus on its title', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Empty', content: 'Only text' });
  press(p.doc, 'Tab');
  assert.equal(p.doc.activeElement, h.titleEl);
  press(p.doc, 'Tab', { shiftKey: true });
  assert.equal(p.doc.activeElement, h.titleEl);
});

test('hidden and disabled controls are not tab stops of the trap', () => {
  const p = page();
  const h = openDialog({
    doc: p.doc,
    title: 'Skip',
    content: (body) => {
      const hiddenBtn = button(p.doc, 'Hidden');
      hiddenBtn.hidden = true;
      const off = button(p.doc, 'Off');
      off.disabled = true;
      body.append(button(p.doc, 'First'), hiddenBtn, off, button(p.doc, 'Last'));
    },
  });
  Array.from(p.doc.querySelector('dialog').querySelectorAll('button')).find((b) => b.textContent === 'Last').focus();
  press(p.doc, 'Tab');
  assert.equal(p.doc.activeElement.textContent, 'First');
  h.close();
});

test('the close button names itself from closeLabel and closes with no result; without closeLabel there is none', async () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'X', content: 'x', closeLabel: 'Close' });
  const x = h.el.querySelector('button');
  assert.equal(x.getAttribute('aria-label'), 'Close');
  assert.equal(x.getAttribute('type'), 'button');
  x.click();
  assert.equal(h.isOpen(), false);
  assert.equal(await h.closed, undefined);
  const none = openDialog({ doc: p.doc, title: 'No X', content: 'x' });
  assert.equal(none.el.querySelectorAll('button').length, 0);
});

test('close(result) resolves closed with the result, calls onClose once, and a second close does nothing', async () => {
  const p = page();
  const seen = [];
  const h = openDialog({ doc: p.doc, title: 'R', content: 'x', onClose: (r) => seen.push(r) });
  h.close('saved');
  h.close('again');
  assert.equal(await h.closed, 'saved');
  assert.deepEqual(seen, ['saved']);
});

test('open() twice does not open it twice; close() before open() is harmless', () => {
  const p = page();
  const h = createDialog({ doc: p.doc, title: 'Once', content: 'x' });
  h.close();
  assert.equal(h.isOpen(), false);
  h.open();
  h.open();
  assert.equal(p.doc.modals.length, 1);
});

test('sheet: the attribute and the grabber exist only for a sheet', () => {
  const p = page();
  const plain = openDialog({ doc: p.doc, title: 'P', content: 'x' });
  assert.equal(plain.el.hasAttribute('data-sheet'), false);
  assert.equal(plain.el.querySelector('.pp-dialog__grabber'), null);
  plain.close();
  const sheet = openDialog({ doc: p.doc, title: 'S', content: 'x', sheet: true });
  assert.equal(sheet.el.hasAttribute('data-sheet'), true);
  assert.ok(sheet.el.querySelector('.pp-dialog__grabber'));
  assert.equal(sheet.el.querySelector('.pp-dialog__grabber').getAttribute('aria-hidden'), 'true');
});

test('the footer holds the nodes given; it is hidden when there are none', () => {
  const p = page();
  const none = openDialog({ doc: p.doc, title: 'N', content: 'x' });
  assert.equal(none.footerEl.hidden, true);
  none.close();
  const some = openDialog({ doc: p.doc, title: 'S', content: 'x', footer: [button(p.doc, 'Cancel'), button(p.doc, 'Save')] });
  assert.equal(some.footerEl.hidden, false);
  assert.deepEqual(Array.from(some.footerEl.querySelectorAll('button')).map((b) => b.textContent), ['Cancel', 'Save']);
});

test('two dialogs: Esc closes the top one only, and focus goes back to the control in the first', () => {
  const p = page();
  const first = openDialog({ doc: p.doc, title: 'First', content: twoButtons(p.doc) });
  const trigger = first.bodyEl.querySelector('button');
  trigger.focus();
  const second = openDialog({ doc: p.doc, title: 'Second', content: 'x' });
  press(p.doc, 'Escape');
  assert.equal(second.isOpen(), false);
  assert.equal(first.isOpen(), true);
  assert.equal(p.doc.activeElement, trigger);
  press(p.doc, 'Escape');
  assert.equal(first.isOpen(), false);
  assert.equal(p.doc.activeElement, p.opener);
});

// ---------------------------------------------------------------- a body that overflows (Opus review 7b, WCAG 2.1.1)
const overflowing = (scrollHeight, clientHeight) => (body) => { body.scrollHeight = scrollHeight; body.clientHeight = clientHeight; };
const regionAttrs = (h) => ['tabindex', 'role', 'aria-labelledby'].map((a) => h.bodyEl.getAttribute(a));

test('a body that overflows (long text, 400 percent zoom) is a keyboard-scrollable region named by the title; one that fits is plain', () => {
  const p = page();
  const long = openDialog({ doc: p.doc, title: 'Long', content: overflowing(900, 300) });
  assert.deepEqual(regionAttrs(long), ['0', 'region', long.titleEl.id]);
  long.close();
  const fits = openDialog({ doc: p.doc, title: 'Short', content: overflowing(100, 300) });
  assert.deepEqual(regionAttrs(fits), [null, null, null]);
});

test('the check runs again when the window is resized or zoomed, in both directions, and stops listening when the dialog closes', () => {
  const p = page();
  const h = openDialog({ doc: p.doc, title: 'Zoom', content: overflowing(100, 300) });
  assert.deepEqual(regionAttrs(h), [null, null, null]);
  h.bodyEl.scrollHeight = 900; // zoomed in: the same text is now taller than the box
  p.doc.defaultView.dispatchEvent(new FakeEvent('resize'));
  assert.deepEqual(regionAttrs(h), ['0', 'region', h.titleEl.id]);
  h.bodyEl.scrollHeight = 100; // zoomed out
  p.doc.defaultView.dispatchEvent(new FakeEvent('resize'));
  assert.deepEqual(regionAttrs(h), [null, null, null]);
  h.close();
  assert.equal(p.doc.defaultView.listenerCount('resize'), 0);
});

test('the Tab wrap includes a scrollable body: Close, the body, then its controls, and back to Close', () => {
  const p = page();
  const h = openDialog({
    doc: p.doc, title: 'Long', closeLabel: 'Close',
    content: (body) => { overflowing(900, 300)(body); body.append(button(p.doc, 'One'), button(p.doc, 'Two')); },
  });
  const seen = [];
  for (let i = 0; i < 5; i += 1) { press(p.doc, 'Tab'); seen.push(p.doc.activeElement === h.bodyEl ? 'body' : p.doc.activeElement.getAttribute('aria-label') ?? p.doc.activeElement.textContent); }
  assert.deepEqual(seen, ['Close', 'body', 'One', 'Two', 'Close']);
  press(p.doc, 'Tab', { shiftKey: true });
  assert.equal(p.doc.activeElement.textContent, 'Two', 'and backwards from the first');
});

// ---------------------------------------------------------------- confirmDialog
const labels = { title: 'Delete this video?', body: 'It cannot be brought back.', confirmLabel: 'Delete video', cancelLabel: 'Cancel' };
const footerButtons = (p) => p.doc.querySelector('dialog').querySelectorAll('.pp-dialog__foot button');

test('confirmDialog: Cancel comes first and has focus; Enter on it answers false (a confirm defaults to Cancel)', async () => {
  const p = page();
  const answer = confirmDialog({ doc: p.doc, ...labels });
  const [cancel, ok] = footerButtons(p);
  assert.deepEqual([cancel.textContent, ok.textContent], ['Cancel', 'Delete video'], 'Cancel then the primary');
  assert.equal(p.doc.activeElement, cancel);
  press(p.doc, 'Enter');
  assert.equal(await answer, false);
  assert.equal(p.doc.activeElement, p.opener, 'focus is back on the opener');
});

test('confirmDialog: the confirm button answers true; Esc answers false', async () => {
  const p = page();
  const yes = confirmDialog({ doc: p.doc, ...labels });
  footerButtons(p)[1].click();
  assert.equal(await yes, true);
  const no = confirmDialog({ doc: p.doc, ...labels });
  press(p.doc, 'Escape');
  assert.equal(await no, false);
  assert.equal(p.doc.modals.length, 0);
});

test('confirmDialog: Space on the focused Cancel answers false too', async () => {
  const p = page();
  const answer = confirmDialog({ doc: p.doc, ...labels });
  press(p.doc, ' ');
  assert.equal(await answer, false);
});

test('confirmDialog: a destructive one is an alertdialog, ignores the backdrop, and still focuses Cancel', async () => {
  const p = page();
  const answer = confirmDialog({ doc: p.doc, ...labels, danger: true });
  const dlg = p.doc.querySelector('dialog');
  assert.equal(dlg.getAttribute('role'), 'alertdialog');
  assert.equal(dlg.getAttribute('aria-describedby'), dlg.querySelector('.pp-dialog__body').id, 'the body is the description');
  clickAt(dlg);
  assert.equal(dlg.open, true, 'a click on the backdrop does not dismiss a destructive dialog');
  assert.equal(p.doc.activeElement, footerButtons(p)[0]);
  assert.equal(footerButtons(p)[1].getAttribute('data-variant'), 'danger');
  press(p.doc, 'Escape');
  assert.equal(await answer, false);
});

test('confirmDialog: a normal one closes on the backdrop with false', async () => {
  const p = page();
  const answer = confirmDialog({ doc: p.doc, ...labels });
  clickAt(p.doc.querySelector('dialog'));
  assert.equal(await answer, false);
});

test('confirmDialog: Tab stays inside (Cancel, confirm, back to Cancel)', () => {
  const p = page();
  void confirmDialog({ doc: p.doc, ...labels });
  const [cancel, ok] = footerButtons(p);
  press(p.doc, 'Tab');
  assert.equal(p.doc.activeElement, ok);
  press(p.doc, 'Tab');
  assert.equal(p.doc.activeElement, cancel, 'wraps');
  press(p.doc, 'Tab', { shiftKey: true });
  assert.equal(p.doc.activeElement, ok, 'wraps backwards');
});

test('confirmDialog refuses to open without the words it needs (they come from strings/en.js, never from this file)', () => {
  const p = page();
  for (const missing of ['title', 'confirmLabel', 'cancelLabel']) {
    assert.throws(() => confirmDialog({ doc: p.doc, ...labels, [missing]: '' }), TypeError, missing);
  }
  assert.equal(p.doc.modals.length, 0, 'nothing opened');
});
