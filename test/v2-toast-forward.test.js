// R4-V2 wave-2 review M5: a v1 view embedded on a v2 route (a bridge, Stats Learning and Check-ins, the Videos Takes tab, the Settings
// fallback) calls lib.js toast(), which draws a plain <div class="toast"> into #toasts. On a v2 route #toasts is not a live region (a v2 page
// has exactly two, X9), so a success toast was silent for a screen reader. core/toast-forward.js watches #toasts and says each new
// toast through the existing polite region. No third live region is made. Pure Node: the fake DOM and a fake MutationObserver.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createToastForwarder } from '../public/v2/core/toast-forward.js';
import { announce } from '../public/v2/core/a11y.js';
import { shellDocument, fakeTimers } from './v2-fake-dom.mjs';

// Stands in for MutationObserver: remembers what it watches and lets the test deliver a batch of records by hand.
function fakeObserverClass() {
  const made = [];
  class FakeObserver {
    constructor(callback) {
      this.callback = callback;
      this.target = null;
      this.options = null;
      this.connected = false;
      made.push(this);
    }
    observe(target, options) { this.target = target; this.options = options; this.connected = true; }
    disconnect() { this.connected = false; }
    // what a browser does after appendChild: one record, with the added nodes. Nothing is delivered once disconnected.
    deliver(...addedNodes) { if (this.connected) this.callback([{ type: 'childList', addedNodes }]); }
  }
  return { FakeObserver, made };
}

function rig({ withToasts = true } = {}) {
  const { doc, polite, alert } = shellDocument();
  let toasts = null;
  if (withToasts) {
    toasts = doc.createElement('div');
    toasts.id = 'toasts';
    toasts.className = 'toasts';
    doc.body.append(toasts);
  }
  const { FakeObserver, made } = fakeObserverClass();
  const said = [];
  const forwarder = createToastForwarder({ doc, say: (kind, text) => said.push([kind, text]), Observer: FakeObserver });
  // what lib.js toast() makes
  const v1Toast = (message, kind = '') => {
    const el = doc.createElement('div');
    el.className = `toast ${kind}`.trim();
    el.textContent = message;
    if (kind === 'bad') el.setAttribute('aria-hidden', 'true'); // lib.js hides an error toast: #alert-region already said it
    return el;
  };
  return { doc, polite, alert, toasts, forwarder, said, made, v1Toast, observer: () => made.at(-1) };
}

test('a success toast drawn by an embedded v1 view is said politely', () => {
  const r = rig();
  assert.equal(r.forwarder.start(), true);
  assert.equal(r.observer().target, r.toasts, 'it watches #toasts');
  assert.deepEqual(r.observer().options, { childList: true }, 'children being added is all it needs');
  r.observer().deliver(r.v1Toast('Saved'));
  assert.deepEqual(r.said, [['polite', 'Saved']]);
});

test('an error toast (aria-hidden: #alert-region already said it) is not said a second time', () => {
  const r = rig();
  r.forwarder.start();
  r.observer().deliver(r.v1Toast('Could not save', 'bad'));
  assert.deepEqual(r.said, []);
});

test('only toasts count: text nodes, other elements and empty toasts are ignored', () => {
  const r = rig();
  r.forwarder.start();
  const other = r.doc.createElement('div');
  other.className = 'banner';
  other.textContent = 'Not a toast';
  r.observer().deliver(r.doc.createTextNode('stray text'), other, r.v1Toast('   '), r.v1Toast(''));
  assert.deepEqual(r.said, []);
});

test('two toasts that arrive together are said in one sentence in order (a second say would replace the first)', () => {
  const r = rig();
  r.forwarder.start();
  r.observer().deliver(r.v1Toast('Saved'), r.v1Toast('Posted', 'ok'));
  assert.deepEqual(r.said, [['polite', 'Saved Posted']]);
});

test('a toast with a class like ok or warn still counts; the text is trimmed', () => {
  const r = rig();
  r.forwarder.start();
  r.observer().deliver(r.v1Toast('  Scheduled for 9:00  ', 'ok'));
  assert.deepEqual(r.said, [['polite', 'Scheduled for 9:00']]);
});

test('start twice makes one observer; stop disconnects it and later toasts are not said', () => {
  const r = rig();
  assert.equal(r.forwarder.running(), false);
  r.forwarder.start();
  r.forwarder.start();
  assert.equal(r.made.length, 1, 'one observer, however often the router says start');
  assert.equal(r.forwarder.running(), true);
  r.forwarder.stop();
  assert.equal(r.observer().connected, false);
  assert.equal(r.forwarder.running(), false);
  r.observer().deliver(r.v1Toast('Saved'));
  assert.deepEqual(r.said, []);
  r.forwarder.stop(); // stopping twice is fine
  r.forwarder.start();
  assert.equal(r.made.length, 2, 'a new visit to a v2 route starts a fresh observer');
  r.observer().deliver(r.v1Toast('Saved again'));
  assert.deepEqual(r.said, [['polite', 'Saved again']]);
});

test('no #toasts or no MutationObserver: nothing starts and nothing throws', () => {
  const none = rig({ withToasts: false });
  assert.equal(none.forwarder.start(), false);
  assert.equal(none.forwarder.running(), false);
  const { doc } = shellDocument();
  const bare = createToastForwarder({ doc, say: () => {}, Observer: undefined });
  assert.equal(bare.start(), false);
  bare.stop();
});

test('it adds no live region: #toasts gets no role and no aria-live, and the page still has exactly two', () => {
  const r = rig();
  r.forwarder.start();
  r.observer().deliver(r.v1Toast('Saved'));
  assert.equal(r.toasts.hasAttribute('role'), false);
  assert.equal(r.toasts.hasAttribute('aria-live'), false);
  const live = r.doc.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]');
  assert.deepEqual(Array.from(live).map((e) => e.id), ['announce-polite', 'alert-region']);
});

test('end to end with the real announce(): the toast text reaches #announce-polite after the short pause', () => {
  const { doc, polite } = shellDocument();
  const toasts = doc.createElement('div');
  toasts.id = 'toasts';
  doc.body.append(toasts);
  const { FakeObserver, made } = fakeObserverClass();
  const timers = fakeTimers();
  const forwarder = createToastForwarder({ doc, say: (kind, text) => announce(kind, text, doc, timers), Observer: FakeObserver });
  forwarder.start();
  const el = doc.createElement('div');
  el.className = 'toast';
  el.textContent = 'Reply sent';
  made[0].deliver(el);
  assert.equal(polite.textContent, '', 'announce() writes after its pause, not at once');
  timers.advance(60);
  assert.equal(polite.textContent, 'Reply sent');
});

test('app.js starts the forwarder on a v2 route and stops it on a legacy route, where #toasts is live itself', () => {
  const app = fs.readFileSync(new URL('../public/v2/app.js', import.meta.url), 'utf8');
  assert.match(app, /import \{ createToastForwarder \} from '\.\/core\/toast-forward\.js'/);
  const onRoute = app.slice(app.indexOf('function onRoute('), app.indexOf("document.addEventListener('click'"));
  assert.match(onRoute, /setLegacyToasts\(r\.kind === 'legacy'\)/);
  assert.match(onRoute, /r\.kind === 'v2'[^\n]*toastForward\.start\(\)[^\n]*toastForward\.stop\(\)/);
});
