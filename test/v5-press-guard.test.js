// App v5: the press guard. A double click or double tap must not answer a question that only just appeared under the pointer.
// Pure rule first, then the wiring on a small fake page, then that the shell installs it before any screen.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgePress, controlOf, signatureOf, installPressGuard, WAIT_MS, NEAR_PX } from '../public/v5/core/press-guard.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const at = (sig, time, { x = 100, y = 300, detail = 1 } = {}) => ({ sig, at: time, x, y, detail });
/** Runs presses through the rule in turn; returns which of them were swallowed. */
const run = (...presses) => {
  let last = null;
  return presses.map((press) => {
    const verdict = judgePress(last, press);
    last = verdict.last;
    return verdict.swallow;
  });
};

describe('the press rule', () => {
  it('swallows the second click of a double click that lands on the answer of a question that just appeared', () => {
    assert.deepEqual(run(at('open', 1000), at('yes', 1120, { detail: 2 })), [false, true]);
  });
  it('lets the same button be pressed again and again (a stepper, a toggle)', () => {
    assert.deepEqual(run(at('plus', 1000), at('plus', 1100, { detail: 2 }), at('plus', 1200, { detail: 3 })), [false, false, false]);
  });
  it('lets two different buttons through when they are far apart or more than the wait apart', () => {
    assert.deepEqual(run(at('a', 1000), at('b', 1100, { x: 100 + NEAR_PX + 1 })), [false, false]);
    assert.deepEqual(run(at('a', 1000), at('b', 1001 + WAIT_MS)), [false, false]);
  });
  it('swallows a touch double tap (detail stays 1) on another button at about the same point', () => {
    assert.deepEqual(run(at('open', 1000), at('yes', 1000 + WAIT_MS, { x: 100 + NEAR_PX })), [false, true]);
  });
  it('never swallows a key press, and a key press does not count as the previous press', () => {
    assert.deepEqual(run(at('a', 1000), at('b', 1010, { detail: 0 })), [false, false]);
    assert.deepEqual(run(at('a', 1000), at('b', 1010, { detail: 0 }), at('b', 1100)), [false, false, true]);
  });
  it('keeps swallowing while the tapping goes on: a swallowed press is never the previous button', () => {
    assert.deepEqual(run(at('open', 1000), at('yes', 1300), at('yes', 1600), at('yes', 1900)), [false, true, true, true]);
    assert.deepEqual(run(at('open', 1000), at('yes', 1200), at('yes', 1200 + WAIT_MS + 1)), [false, true, false]);
  });
  it('swallows a later click of one multi-click on another button even after the wait (a slow double click setting)', () => {
    assert.deepEqual(run(at('open', 1000), at('yes', 1900, { detail: 2 })), [false, true]);
  });
  it('lets the first press of all through, and never swallows a press that is not on a button', () => {
    assert.deepEqual(run(at('a', 1000, { detail: 2 })), [false]);
    assert.deepEqual(run(at('a', 1000), at(null, 1050, { detail: 2 })), [false, false]);
    assert.deepEqual(run(at(null, 1000), at('yes', 1100, { detail: 2 })), [false, true]);
  });
});

/* A small fake page: enough of closest/querySelectorAll for "tag", ".class" and "[name="value"]". */
const hit = (node, list) => list.split(',').some((part) => {
  const [, tag, cls, name, value] = /^([a-z]*)(?:\.([\w-]+))?(?:\[([\w-]+)="([\w-]+)"\])?$/.exec(part.trim());
  return (!tag || node.tagName === tag.toUpperCase()) && (!cls || (node.attrs.class ?? '').split(' ').includes(cls))
    && (!name || node.attrs[name] === value);
});
function el(tag, attrs = {}, kids = []) {
  const node = {
    tagName: tag.toUpperCase(),
    attrs,
    parent: null,
    type: attrs.type,
    disabled: 'disabled' in attrs,
    focused: 0,
    focus() { this.focused += 1; },
    get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); },
    get dataset() {
      return Object.fromEntries(this.attributes.filter((a) => a.name.startsWith('data-')).map((a) => [a.name.slice(5), a.value]));
    },
    get textContent() { return kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(''); },
    closest(list) { return hit(this, list) ? this : this.parent?.closest(list) ?? null; },
    querySelectorAll(list) {
      return kids.filter((k) => typeof k !== 'string').flatMap((k) => [...(hit(k, list) ? [k] : []), ...k.querySelectorAll(list)]);
    },
  };
  for (const kid of kids) if (typeof kid !== 'string') kid.parent = node;
  return node;
}

describe('what a press is on', () => {
  it('finds the button around the words or the icon, and null for plain page', () => {
    const words = el('span', {}, ['Approve']);
    const button = el('button', { 'data-go': '' }, [words]);
    assert.equal(controlOf(words), button);
    assert.equal(controlOf(el('p', {}, ['Just words'])), null);
    assert.equal(controlOf(null), null);
  });
  it('takes a label for its tick box, so a tap on the words cannot tick a check by accident', () => {
    const box = el('input', { type: 'checkbox', 'data-screen': 's1' });
    const words = el('span', {}, ['I checked it']);
    const label = el('label', {}, [box, words]);
    label.control = box;
    assert.equal(controlOf(words), box);
    const name = el('label', {}, ['Your name']);
    name.control = el('input', { type: 'text' });
    assert.equal(controlOf(name), null);
  });
  it('signs a button by tag, marks and words, not by node: a redrawn one is the same, another one is not', () => {
    const make = (attrs, words) => signatureOf(el('button', attrs, [words]));
    assert.equal(make({ 'data-step': 'up', class: 'btn' }, ' More '), make({ 'data-step': 'up', class: 'btn busy' }, 'More'));
    assert.notEqual(make({ 'data-pd': 'cancel' }, 'Cancel video'), make({ 'data-pd': 'go' }, 'Cancel video'));
    assert.notEqual(make({ 'data-mute': '' }, 'Mute'), make({ 'data-mute': '' }, 'Unmute'));
    assert.notEqual(make({ id: 'a' }, ''), make({ id: 'b' }, ''));
  });
});

/** A fake document that keeps the listener, and a press on it that says what was done to the event. */
function page(body) {
  const listeners = [];
  const doc = { addEventListener: (...args) => listeners.push(args), querySelectorAll: (list) => body.querySelectorAll(list) };
  installPressGuard(doc);
  const press = (target, timeStamp, detail = 1) => {
    const done = { prevented: false, stopped: false };
    listeners[0][1]({
      target, timeStamp, detail, clientX: 100, clientY: 300,
      preventDefault: () => { done.prevented = true; }, stopImmediatePropagation: () => { done.stopped = true; },
    });
    return done;
  };
  return { listeners, press };
}
const question = (keep, yes, attrs = { class: 'confirm' }) => el('section', attrs, [el('button', keep, ['Keep']), el('button', yes, ['Yes'])]);

describe('the guard on the page', () => {
  it('listens for clicks once, in the capture phase of the document: before any handler a screen puts on its own parts', () => {
    const { listeners } = page(el('body'));
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0][0], 'click');
    assert.equal(listeners[0][2], true);
  });
  it('stops the double click for every handler and puts the focus on the safe button of that question', () => {
    const open = el('button', { 'data-pd': 'cancel' }, ['Cancel video']);
    const ask = question({ 'data-pd': 'no' }, { 'data-pd': 'go' });
    const [keep, yes] = ask.querySelectorAll('button');
    const { press } = page(el('body', {}, [ask]));
    assert.deepEqual(press(open, 1000), { prevented: false, stopped: false });
    assert.deepEqual(press(yes, 1100, 2), { prevented: true, stopped: true });
    assert.equal(keep.focused, 1);
    assert.equal(yes.focused, 0);
  });
  it('knows the safe button of every kind of question the app asks', () => {
    const marks = [
      { 'data-ask': '' }, { 'data-after': 'no' }, { 'data-cap': 'cancel' }, { 'data-cv': 'cancel' }, { 'data-next': 'cancel' },
      { 'data-offer': 'cancel' }, { 'data-hk': 'cancel' }, { 'data-act': 'apply-cancel' }, { 'data-acc': 'cancel' }, { 'data-saf': 'cancel' },
    ];
    for (const mark of marks) {
      const ask = question(mark, { 'data-yes': '' }, mark['data-acc'] ? { role: 'alertdialog' } : { class: 'confirm' });
      const [keep, yes] = ask.querySelectorAll('button');
      const { press } = page(el('body', {}, [ask]));
      press(el('button', {}, ['Open']), 1000);
      press(yes, 1100);
      assert.equal(keep.focused, 1, JSON.stringify(mark));
    }
  });
  it('finds the one open question when the second press fell outside it, and does not guess between two', () => {
    const one = question({ 'data-pd': 'no' }, { 'data-pd': 'go' });
    const other = el('button', {}, ['Elsewhere']);
    const first = page(el('body', {}, [one, other]));
    first.press(el('button', {}, ['Open']), 1000);
    assert.equal(first.press(other, 1100).stopped, true);
    assert.equal(one.querySelectorAll('button')[0].focused, 1);

    const two = [question({ 'data-pd': 'no' }, { 'data-pd': 'go' }), question({ 'data-cap': 'cancel' }, { 'data-cap': 'confirm' })];
    const second = page(el('body', {}, [...two, other]));
    second.press(el('button', {}, ['Open']), 1000);
    assert.equal(second.press(other, 1100).stopped, true);
    assert.deepEqual(two.map((q) => q.querySelectorAll('button')[0].focused), [0, 0]);
  });
  it('lets a slower second press and a key press through', () => {
    const open = el('button', {}, ['Open']);
    const yes = el('button', { 'data-yes': '' }, ['Yes']);
    const { press } = page(el('body', {}, [open, yes]));
    press(open, 1000);
    assert.deepEqual(press(yes, 1050, 0), { prevented: false, stopped: false });
    assert.deepEqual(press(yes, 1001 + WAIT_MS), { prevented: false, stopped: false });
  });
});

describe('the shell', () => {
  it('installs the guard once, before the top bar and the router attach anything', () => {
    const app = fs.readFileSync(path.join(root, 'public', 'v5', 'app.js'), 'utf8');
    const calls = app.match(/installPressGuard\(document\)/g) ?? [];
    assert.equal(calls.length, 1);
    const call = app.indexOf('installPressGuard(document)');
    assert.ok(call < app.indexOf('mountTopBar(document'), 'before the top bar');
    assert.ok(call < app.indexOf('createRouter({'), 'before any screen mounts');
  });
});
