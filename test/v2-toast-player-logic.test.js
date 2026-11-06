// R4-V2 P3-B2: pp-toast-region (confirmations only, 8 s, Undo, announced through #announce-polite and never a live region of its own)
// and pp-player (play/pause, range scrub with aria-valuetext, chapter and warning ticks), dependency-free on the fake DOM.
// Run: node --test test/v2-toast-player-logic.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, fakeTimers, press, FakeEvent } from './v2-fake-dom.mjs';
import { createToastRegion } from '../public/v2/ui/pp-toast-region.js';

// ------------------------------------------------------------------ toast region
function toastPage(extra = {}) {
  const s = shellDocument();
  const timers = fakeTimers();
  const region = createToastRegion({ doc: s.doc, timers, ...extra });
  const opener = s.doc.createElement('button');
  opener.textContent = 'Save';
  s.view.append(opener);
  const toasts = () => Array.from(s.doc.querySelectorAll('.pp-toast'));
  return { ...s, timers, region, opener, toasts };
}
const liveRegions = (doc) => doc.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]');

test('toast: the message is shown as text in a region appended to the page', () => {
  const p = toastPage();
  const t = p.region.toast('Saved');
  assert.ok(t, 'toast() returns a handle');
  assert.equal(p.toasts().length, 1);
  assert.equal(p.toasts()[0].querySelector('.pp-toast__text').textContent, 'Saved');
  assert.equal(p.toasts()[0].closest('.pp-toasts').parentNode, p.doc.body);
  p.region.toast('Again');
  assert.equal(p.doc.querySelectorAll('.pp-toasts').length, 1, 'one container for all toasts');
  assert.equal(p.toasts().length, 2);
  p.region.toast('<img src=x onerror=1>');
  assert.equal(p.doc.querySelectorAll('img').length, 0, 'text, never markup');
});

test('toast: the words go to #announce-polite; the toast is not a live region and the page keeps exactly its two', () => {
  const p = toastPage();
  assert.equal(liveRegions(p.doc).length, 2, 'before: the polite and the assertive region');
  p.region.toast('Saved');
  assert.equal(p.polite.textContent, 'Saved');
  assert.equal(p.alert.textContent, '', 'never the assertive region: a toast is not an error');
  p.region.toast('Saved');
  assert.equal(p.polite.textContent, 'Saved', 'the same sentence again is announced again');
  assert.equal(liveRegions(p.doc).length, 2, 'after: still two (no third live region)');
  const region = p.doc.querySelector('.pp-toasts');
  assert.equal(region.hasAttribute('role') || region.hasAttribute('aria-live'), false, 'the container is plain');
  assert.equal(region.querySelectorAll('[role], [aria-live]').length, 0, 'and so are the toasts in it');
});

test('toast: it goes away after 8 seconds (or the duration given), and nothing is left running', () => {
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

test('toast: Undo is a real button with the caller\'s words; it runs onUndo once and removes the toast', () => {
  const p = toastPage();
  const calls = [];
  p.region.toast('Video moved', { undo: { label: 'Undo', onUndo: () => calls.push('undo') } });
  const undo = p.toasts()[0].querySelector('button');
  assert.equal(undo.textContent, 'Undo');
  assert.equal(undo.getAttribute('type'), 'button');
  undo.click();
  undo.click();
  assert.deepEqual(calls, ['undo']);
  assert.equal(p.toasts().length, 0);
  assert.equal(p.timers.pending(), 0, 'its timer is cleared');
});

test('toast: while the pointer is over it or focus is in it, it stays; when both leave, the full time starts again', () => {
  const p = toastPage();
  p.region.toast('Video moved', { undo: { label: 'Undo', onUndo() {} } });
  const el = p.toasts()[0];
  el.dispatchEvent(new FakeEvent('pointerenter', { bubbles: false }));
  p.timers.advance(30_000);
  assert.equal(p.toasts().length, 1, 'held by the pointer');
  el.dispatchEvent(new FakeEvent('pointerleave', { bubbles: false }));
  p.timers.advance(7999);
  assert.equal(p.toasts().length, 1);
  p.timers.advance(1);
  assert.equal(p.toasts().length, 0);

  p.region.toast('Again', { undo: { label: 'Undo', onUndo() {} } });
  p.opener.focus();
  const undo = p.toasts()[0].querySelector('button');
  undo.focus();
  p.timers.advance(30_000);
  assert.equal(p.toasts().length, 1, 'held by keyboard focus');
  const el2 = p.toasts()[0];
  el2.dispatchEvent(new FakeEvent('pointerenter', { bubbles: false }));
  el2.dispatchEvent(new FakeEvent('pointerleave', { bubbles: false }));
  p.timers.advance(30_000);
  assert.equal(p.toasts().length, 1, 'the pointer left but focus is still inside: it keeps waiting');
  p.opener.focus();
  p.timers.advance(8000);
  assert.equal(p.toasts().length, 0);
});

test('toast: after Undo is used from the keyboard, focus goes back to where it was; with nowhere to go, to the page heading', () => {
  const p = toastPage();
  p.region.toast('Video moved', { undo: { label: 'Undo', onUndo() {} } });
  p.opener.focus();
  p.toasts()[0].querySelector('button').focus();
  press(p.doc, 'Enter');
  assert.equal(p.doc.activeElement, p.opener);

  p.opener.remove();
  p.region.toast('Again', { undo: { label: 'Undo', onUndo() {} } });
  p.toasts()[0].querySelector('button').focus();
  press(p.doc, 'Enter');
  assert.equal(p.doc.activeElement, p.h1);
});

test('toast: dismiss() on the handle and dismissAll() remove toasts and their timers', () => {
  const p = toastPage();
  const a = p.region.toast('A');
  p.region.toast('B');
  a.dismiss();
  assert.deepEqual(p.toasts().map((t) => t.textContent), ['B']);
  a.dismiss();
  p.region.toast('C');
  p.region.dismissAll();
  assert.equal(p.toasts().length, 0);
  assert.equal(p.timers.pending(), 0);
});

test('toast: no message, or an Undo without words or without an action, is refused', () => {
  const p = toastPage();
  assert.throws(() => p.region.toast(''), TypeError);
  assert.throws(() => p.region.toast('x', { undo: { label: 'Undo' } }), TypeError, 'Undo needs an action');
  assert.throws(() => p.region.toast('x', { undo: { onUndo() {} } }), TypeError, 'Undo needs words');
  assert.equal(p.toasts().length, 0);
});
