// R4-V2 P3-B2: pp-toast-region, dependency-free on the fake DOM (the player has its own file, test/v2-player-logic.test.js).
// Rules under test (Opus a11y review item 3, WCAG 2.2.1 and 2.1.1):
//  - a toast WITHOUT an action says its words through #announce-polite and leaves after 8 s (it waits while the pointer is on it);
//  - a toast WITH an action (Undo) never times out: it stays until the next toast, an explicit dismiss, the Undo itself, or a route change;
//  - its announcement is text the caller gives ("Video moved. Undo is available"), so a screen-reader user learns that Undo exists;
//  - a toast raised while a pp-dialog is open is queued and shown after the last open pp-dialog closes (it would sit inert under it);
//  - the shell can ask for the pending Undo and run it (getUndo / runUndo), e.g. as a command-bar entry.
// Run: node --test test/v2-toast-player-logic.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, fakeTimers, press, FakeEvent } from './v2-fake-dom.mjs';
import { createToastRegion } from '../public/v2/ui/pp-toast-region.js';
import { openDialog } from '../public/v2/ui/pp-dialog.js';

function toastPage(extra = {}) {
  const s = shellDocument();
  const timers = fakeTimers();
  const region = createToastRegion({ doc: s.doc, timers, ...extra });
  const opener = s.doc.createElement('button');
  opener.textContent = 'Save';
  s.view.append(opener);
  const toasts = () => Array.from(s.doc.querySelectorAll('.pp-toast'));
  const texts = () => toasts().map((t) => t.querySelector('.pp-toast__text').textContent);
  return { ...s, timers, region, opener, toasts, texts };
}
const liveRegions = (doc) => doc.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]');
const undoOpts = (calls = []) => ({ announce: 'Video moved. Undo is available', undo: { label: 'Undo', onUndo: () => calls.push('undo') } });

test('toast: the message is shown as text in a region appended to the page', () => {
  const p = toastPage();
  const t = p.region.toast('Saved');
  assert.ok(t, 'toast() returns a handle');
  assert.deepEqual(p.texts(), ['Saved']);
  assert.equal(p.toasts()[0].closest('.pp-toasts').parentNode, p.doc.body);
  p.region.toast('Again');
  assert.equal(p.doc.querySelectorAll('.pp-toasts').length, 1, 'one container for all toasts');
  assert.equal(p.toasts().length, 2);
  p.region.toast('<img src=x onerror=1>');
  assert.equal(p.doc.querySelectorAll('img').length, 0, 'text, never markup');
});

test('toast: the words go to #announce-polite (after the pause announce() makes); the toast is not a live region and the page keeps its two', () => {
  const p = toastPage();
  assert.equal(liveRegions(p.doc).length, 2, 'before: the polite and the assertive region');
  p.region.toast('Saved');
  p.timers.advance(50);
  assert.equal(p.polite.textContent, 'Saved');
  assert.equal(p.alert.textContent, '', 'never the assertive region: a toast is not an error');
  p.region.toast('Saved');
  assert.equal(p.polite.textContent, '', 'the same sentence again: emptied first');
  p.timers.advance(50);
  assert.equal(p.polite.textContent, 'Saved', 'and spoken again');
  assert.equal(liveRegions(p.doc).length, 2, 'after: still two (no third live region)');
  const container = p.doc.querySelector('.pp-toasts');
  assert.equal(container.hasAttribute('role') || container.hasAttribute('aria-live'), false, 'the container is plain');
  assert.equal(container.querySelectorAll('[role], [aria-live]').length, 0, 'and so are the toasts in it');
});

test('toast: what is announced can differ from what is shown (the caller gives the words)', () => {
  const p = toastPage();
  p.region.toast('Video moved', { announce: 'Video moved to Ready' });
  p.timers.advance(50);
  assert.deepEqual(p.texts(), ['Video moved']);
  assert.equal(p.polite.textContent, 'Video moved to Ready');
});

test('toast: without an action it goes away after 8 seconds (or the duration given), and nothing is left running', () => {
  const p = toastPage();
  p.region.toast('Saved');
  p.timers.advance(7999);
  assert.equal(p.toasts().length, 1);
  p.timers.advance(1);
  assert.equal(p.toasts().length, 0);
  assert.equal(p.timers.pending(), 0);
  const short = toastPage({ duration: 1000 });
  short.region.toast('Quick');
  short.timers.advance(1000);
  assert.equal(short.toasts().length, 0);
});

test('toast: while the pointer is over a toast without an action it stays; when the pointer leaves, the full time starts again', () => {
  const p = toastPage();
  p.region.toast('Saved');
  const el = p.toasts()[0];
  el.dispatchEvent(new FakeEvent('pointerenter', { bubbles: false }));
  p.timers.advance(30_000);
  assert.equal(p.toasts().length, 1, 'held by the pointer');
  el.dispatchEvent(new FakeEvent('pointerleave', { bubbles: false }));
  p.timers.advance(7999);
  assert.equal(p.toasts().length, 1);
  p.timers.advance(1);
  assert.equal(p.toasts().length, 0);
});

test('toast: with an action it NEVER times out (WCAG 2.2.1 / 2.1.1): a minute later Undo is still there and works', () => {
  const calls = [];
  const p = toastPage();
  p.region.toast('Video moved', undoOpts(calls));
  assert.equal(p.timers.pending(), 1, 'only the announcement is pending: no dismiss timer');
  p.timers.advance(60_000);
  assert.equal(p.toasts().length, 1);
  const undo = p.toasts()[0].querySelector('button');
  assert.equal(undo.textContent, 'Undo');
  assert.equal(undo.getAttribute('type'), 'button');
  undo.click();
  undo.click();
  assert.deepEqual(calls, ['undo'], 'once');
  assert.equal(p.toasts().length, 0);
});

test('toast: an action toast says that Undo exists, in the words the caller gives; without them it is refused', () => {
  const p = toastPage();
  p.region.toast('Video moved', undoOpts());
  p.timers.advance(50);
  assert.equal(p.polite.textContent, 'Video moved. Undo is available');
  assert.throws(() => p.region.toast('x', { undo: { label: 'Undo', onUndo() {} } }), TypeError, 'no announce text');
  assert.throws(() => p.region.toast('x', { announce: 'a', undo: { label: 'Undo' } }), TypeError, 'Undo needs an action');
  assert.throws(() => p.region.toast('x', { announce: 'a', undo: { onUndo() {} } }), TypeError, 'Undo needs words');
  assert.throws(() => p.region.toast(''), TypeError);
  assert.equal(p.toasts().length, 1, 'the refused ones were not shown');
});

test('toast: the next toast ends an action toast; toasts without an action are left to their own time', () => {
  const p = toastPage();
  p.region.toast('Quiet one');
  p.region.toast('Video moved', undoOpts());
  assert.deepEqual(p.texts(), ['Quiet one', 'Video moved']);
  p.region.toast('Another');
  assert.deepEqual(p.texts(), ['Quiet one', 'Another'], 'the action toast went; the quiet one stays');
  p.region.toast('Second move', undoOpts());
  p.region.toast('Third move', undoOpts());
  assert.deepEqual(p.texts(), ['Quiet one', 'Another', 'Third move'], 'only the newest action toast lives');
});

test('toast: a route change (hashchange) ends an action toast, not a plain one', () => {
  const p = toastPage();
  p.region.toast('Quiet one');
  p.region.toast('Video moved', undoOpts());
  p.doc.defaultView.dispatchEvent(new FakeEvent('hashchange'));
  assert.deepEqual(p.texts(), ['Quiet one']);
});

test('toast: dismiss() on the handle and dismissAll() remove toasts and their timers', () => {
  const p = toastPage();
  const a = p.region.toast('A');
  p.region.toast('B');
  a.dismiss();
  assert.deepEqual(p.texts(), ['B']);
  a.dismiss();
  p.region.toast('C', undoOpts());
  p.region.dismissAll();
  assert.equal(p.toasts().length, 0);
  p.timers.advance(50);
  assert.equal(p.timers.pending(), 0);
});

test('toast: after Undo is used from the keyboard, focus goes back to where it was; with nowhere to go, to the page heading', () => {
  const p = toastPage();
  p.region.toast('Video moved', undoOpts());
  p.opener.focus();
  p.toasts()[0].querySelector('button').focus();
  press(p.doc, 'Enter');
  assert.equal(p.doc.activeElement, p.opener);

  p.opener.remove();
  p.region.toast('Again', undoOpts());
  p.toasts()[0].querySelector('button').focus();
  press(p.doc, 'Enter');
  assert.equal(p.doc.activeElement, p.h1);
});

test('toast: a toast raised while a dialog is open waits, and is shown (and announced) after the last open dialog closes', () => {
  const p = toastPage();
  const a = openDialog({ doc: p.doc, title: 'First', content: 'x' });
  const b = openDialog({ doc: p.doc, title: 'Second', content: 'y' });
  const queued = p.region.toast('Saved');
  p.timers.advance(100);
  assert.equal(p.toasts().length, 0, 'not shown under the dialogs');
  assert.equal(p.polite.textContent, '', 'and not announced into an inert page');
  assert.equal(queued.el, null);
  b.close();
  assert.equal(p.toasts().length, 0, 'one dialog is still open');
  a.close();
  assert.deepEqual(p.texts(), ['Saved']);
  assert.equal(queued.el, p.toasts()[0]);
  p.timers.advance(50);
  assert.equal(p.polite.textContent, 'Saved');
});

test('toast: a queued toast can be dismissed before it shows; queued toasts show in order; a queued action toast does not survive a route change', () => {
  const p = toastPage();
  const d = openDialog({ doc: p.doc, title: 'D', content: 'x' });
  const gone = p.region.toast('Never shown');
  p.region.toast('First');
  p.region.toast('Second');
  p.region.toast('Video moved', undoOpts());
  gone.dismiss();
  p.doc.defaultView.dispatchEvent(new FakeEvent('hashchange'));
  d.close();
  assert.deepEqual(p.texts(), ['First', 'Second']);
});

test('toast: the shell can ask for the pending Undo and run it (getUndo / runUndo)', () => {
  const calls = [];
  const p = toastPage();
  assert.equal(p.region.getUndo(), null, 'nothing to undo');
  assert.equal(p.region.runUndo(), false);
  p.region.toast('Video moved', undoOpts(calls));
  assert.equal(p.region.getUndo().label, 'Undo');
  assert.equal(p.region.runUndo(), true);
  assert.deepEqual(calls, ['undo']);
  assert.equal(p.toasts().length, 0, 'the toast goes with it');
  assert.equal(p.region.getUndo(), null);
  assert.equal(p.region.runUndo(), false, 'once');
  p.region.toast('Quiet');
  assert.equal(p.region.getUndo(), null, 'a toast without an action offers nothing');
});
