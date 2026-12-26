// "Have I shown this before?" on Check: what the panel asks the server and where the keyboard is left
// (features/review/seen.panel.js). A small stand-in for the two elements it draws into; made-up answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSeen } from '../public/v5/features/review/seen.panel.js';
import { timeoutFor } from '../public/v2/core/request.js';
import { SEEN } from '../public/v5/strings/en.seen.js';

const NOW = () => Date.parse('2026-12-26T06:00:00.000Z');
const PICTURES = '/api/content/me/seen?pictures=1';
const side = (state, extra = {}) => ({ at: 0, words: 'ye setting abhi', picture: { state, url: state === 'ready' ? '/files/media/x/0.jpg' : null }, ...extra });
const finding = (state) => ({ kind: 'start', more: 0, here: side(state), there: side(state, { contentId: 'old1', title: 'Older', date: '2026-12-12T12:00:00.000Z' }) });
const answer = (findings = []) => ({ compared: 3, comparable: true, unread: 0, makeFirst: false, madeAt: '2026-12-26T05:00:00.000Z', drawings: false, moreRepeats: 0, usual: [], findings });

/** The box and its body: the controls are read out of the markup, and replacing the markup drops the focus to the page. */
function fakeBox() {
  const page = { name: 'page' };
  const doc = { activeElement: page };
  let markup = '';
  let controls = [];
  const control = (tag) => {
    const el = {
      tag,
      focus: () => { doc.activeElement = el; },
      closest: (selector) => (tag.includes(selector.slice(1, -1)) ? el : null),
    };
    return el;
  };
  const body = {
    ownerDocument: doc,
    get innerHTML() { return markup; },
    set innerHTML(value) {
      if (controls.includes(doc.activeElement)) doc.activeElement = page;
      markup = String(value);
      controls = [...markup.matchAll(/<(?:button|a|summary)\b[^>]*>/g)].map((m) => control(m[0]));
    },
    querySelectorAll: (selector) => (selector === 'details' ? [] : controls),
    querySelector: (selector) => controls.find((c) => c.closest(selector)) ?? null,
  };
  const status = { textContent: '' };
  let click = null;
  const box = {
    hidden: true,
    ownerDocument: doc,
    querySelector: (selector) => (selector === '[data-seen-status]' ? status : body),
    addEventListener: (type, handler) => { click = handler; },
    contains: (el) => el === box || controls.includes(el),
    focus: () => { doc.activeElement = box; },
  };
  const press = (selector) => {
    const el = body.querySelector(selector);
    assert.ok(el, `there is no ${selector}`);
    el.focus();
    click({ target: el });
  };
  return { box, body, status, doc, page, press };
}

/** An api that answers from a list, one per call; 'fail' rejects. */
function fakeApi(...answers) {
  const calls = [];
  const api = async (method, path, body, opts) => {
    calls.push({ method, path, opts });
    const next = answers[Math.min(calls.length, answers.length) - 1];
    if (next === 'fail') throw new Error('no');
    return next;
  };
  return { api, calls };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the ask for pictures has no time limit and is ended when he leaves; the first read keeps the usual limit', async () => {
  const ui = fakeBox();
  const { api, calls } = fakeApi(answer([finding('later')]), answer([finding('ready')]));
  const panel = mountSeen(ui.box, { id: 'me', api, now: NOW });
  await settled();
  assert.deepEqual(calls.map((c) => c.path), ['/api/content/me/seen', PICTURES]);
  assert.equal(timeoutFor('GET', calls[0].path, calls[0].opts), 15_000);
  assert.equal(timeoutFor('GET', calls[1].path, calls[1].opts), null);
  assert.equal(calls[1].opts.signal.aborted, false);
  panel.cleanup();
  assert.equal(calls[1].opts.signal.aborted, true);
});

test('a picture that failed can be asked for again, and only the pictures are asked', async () => {
  for (const second of [answer([finding('failed')]), 'fail']) {
    const ui = fakeBox();
    const { api, calls } = fakeApi(answer([finding('later')]), second, answer([finding('ready')]));
    mountSeen(ui.box, { id: 'me', api, now: NOW });
    await settled();
    assert.match(ui.body.innerHTML, /The picture could not be made\./);
    ui.press('[data-seen-pictures]');
    assert.equal(ui.doc.activeElement, ui.box, 'the focus waits on the slip, not on the page');
    await settled();
    assert.deepEqual(calls.map((c) => c.path), ['/api/content/me/seen', PICTURES, PICTURES]);
    assert.doesNotMatch(ui.body.innerHTML, /data-seen-pictures|could not be made/);
    assert.notEqual(ui.doc.activeElement, ui.page);
  }
});

test('a failed read is read aloud; after Try again the focus is on the new button', async () => {
  const ui = fakeBox();
  const { api } = fakeApi('fail');
  mountSeen(ui.box, { id: 'me', api, now: NOW });
  await settled();
  assert.equal(ui.status.textContent, SEEN.failed);
  assert.equal(ui.doc.activeElement, ui.page, 'nothing is taken from him on the first read');
  ui.press('[data-seen-retry]');
  assert.equal(ui.status.textContent, '', 'emptied, so the same sentence is read again');
  await settled();
  assert.equal(ui.status.textContent, SEEN.failed);
  assert.equal(ui.doc.activeElement, ui.body.querySelector('[data-seen-retry]'));
});

test('a player that turns out to be missing takes the buttons off this video prints', async () => {
  const ui = fakeBox();
  let there = true;
  const { api } = fakeApi(answer([finding('ready')]));
  const panel = mountSeen(ui.box, { id: 'me', api, now: NOW, player: () => there });
  await settled();
  assert.match(ui.body.innerHTML, /data-seek="0"/);
  there = false;
  panel.repaint();
  assert.doesNotMatch(ui.body.innerHTML, /data-seek/);
});
