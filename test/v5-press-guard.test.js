// App v5: the press guard. A double click or double tap must not answer a question that only just appeared under the pointer, and no other
// press on the screen may be touched. Pure rule first, then the wiring on a small fake page, then that every question box the views draw is
// one the guard knows, and that the shell installs it before any screen.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgePress, controlOf, signatureOf, installPressGuard, QUESTIONS, WAIT_MS, NEAR_PX } from '../public/v5/core/press-guard.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A press on a button; boxed: inside a question box. */
const at = (sig, time, { x = 100, y = 300, detail = 1, boxed = false } = {}) => ({ sig, boxed, at: time, x, y, detail });
const answer = (sig, time, more = {}) => at(sig, time, { ...more, boxed: true });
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
    assert.deepEqual(run(at('open', 1000), answer('yes', 1120, { detail: 2 })), [false, true]);
  });
  it('swallows a touch double tap (detail stays 1) on an answer at about the same point', () => {
    assert.deepEqual(run(at('open', 1000), answer('yes', 1000 + WAIT_MS, { x: 100 + NEAR_PX })), [false, true]);
  });
  it('touches no press outside a question box: neighbouring words, a shift-click range, play then pause', () => {
    assert.deepEqual(run(at('word 4', 1000), at('word 5', 1400, { x: 130 }), at('word 9', 1750, { x: 135 })), [false, false, false]);
    assert.deepEqual(run(at('play', 1000), at('pause', 1100, { detail: 2 }), at('play', 1200, { detail: 3 })), [false, false, false]);
  });
  it('lets the same answer be pressed again (a stepper in a box)', () => {
    assert.deepEqual(run(answer('plus', 1000), answer('plus', 1100, { detail: 2 }), answer('plus', 1200, { detail: 3 })), [false, false, false]);
  });
  it('lets an answer through when it is far from the last press or more than the wait after it', () => {
    assert.deepEqual(run(at('a', 1000), answer('b', 1100, { x: 100 + NEAR_PX + 1 })), [false, false]);
    assert.deepEqual(run(at('a', 1000), answer('b', 1001 + WAIT_MS)), [false, false]);
  });
  it('never swallows a key press, and a key press does not count as the previous press', () => {
    assert.deepEqual(run(at('a', 1000), answer('b', 1010, { detail: 0 })), [false, false]);
    assert.deepEqual(run(at('a', 1000), answer('b', 1010, { detail: 0 }), answer('b', 1100)), [false, false, true]);
  });
  it('keeps swallowing while the tapping goes on: a swallowed press is never the previous button', () => {
    assert.deepEqual(run(at('open', 1000), answer('yes', 1300), answer('yes', 1600), answer('yes', 1900)), [false, true, true, true]);
    assert.deepEqual(run(at('open', 1000), answer('yes', 1200), answer('yes', 1200 + WAIT_MS + 1)), [false, true, false]);
  });
  it('swallows a later click of one multi-click on an answer even after the wait (a slow double click setting)', () => {
    assert.deepEqual(run(at('open', 1000), answer('yes', 1900, { detail: 2 })), [false, true]);
  });
  it('a press on the plain page starts no window, and ends none', () => {
    assert.deepEqual(run(at(null, 1000), answer('yes', 1100)), [false, false]);
    assert.deepEqual(run(at(null, 1000), answer('yes', 1100, { detail: 2 })), [false, false]);
    assert.deepEqual(run(at('open', 1000), at(null, 1100, { x: 700 }), answer('yes', 1200)), [false, false, true]);
  });
  it('lets the first press of all through', () => {
    assert.deepEqual(run(answer('a', 1000, { detail: 2 })), [false]);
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
    blurred: 0,
    focus() { this.focused += 1; },
    blur() { this.blurred += 1; },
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
    assert.notEqual(make({ id: 'a' }, ''), make({ id: 'b' }, ''));
  });
});

/** A fake document that keeps the listener, and a press on it that says what was done to the event. */
function page() {
  const listeners = [];
  installPressGuard({ addEventListener: (...args) => listeners.push(args) });
  const press = (target, timeStamp, detail = 1) => {
    const done = { prevented: false, stopped: false };
    listeners[0][1]({
      target, timeStamp, detail, clientX: 100, clientY: 300,
      preventDefault: () => { done.prevented = true; }, stopImmediatePropagation: () => { done.stopped = true; },
    });
    return done;
  };
  /** The mouse going down (the browser moves the focus and starts a word selection here, before any click). True: the guard stopped that. */
  const down = (target, timeStamp) => {
    let prevented = false;
    listeners[1][1]({ target, timeStamp, clientX: 100, clientY: 300, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  return { listeners, press, down };
}
const PASSED = Object.freeze({ prevented: false, stopped: false });
const SWALLOWED = Object.freeze({ prevented: true, stopped: true });
const question = (keep, yes, attrs = { class: 'confirm' }) => el('section', attrs, [el('button', keep, ['Keep']), el('button', yes, ['Yes'])]);
const buttonsOf = (box) => box.querySelectorAll('button');

describe('the guard on the page', () => {
  it('listens once for the click and once for the mouse going down, in the capture phase of the document: before any handler a screen puts on its own parts', () => {
    const { listeners } = page();
    assert.deepEqual(listeners.map(([type, , capture]) => [type, capture]), [['click', true], ['mousedown', true]]);
  });
  it('keeps the focus where the question put it when the second press of a double press lands on its words or its field', () => {
    const words = el('b', {}, ['Reject this video?']);
    const why = el('textarea', {}, []);
    const label = el('label', {}, ['Why?']);
    const keep = el('button', { 'data-pd': 'no' }, ['Keep it']);
    el('section', { class: 'confirm pd-step' }, [words, label, why, keep, el('button', { 'data-pd': 'go' }, ['Reject video'])]);
    const { press, down } = page();
    press(el('button', { 'data-pd': 'reject' }, ['Reject video']), 1000);
    for (const target of [words, why, label]) assert.equal(down(target, 1100), true, target.tagName);
    assert.deepEqual(press(label, 1100), { prevented: true, stopped: false }, 'a label would pass the press on to its field');
    assert.equal(keep.focused, 0, 'the guard moves no focus here');
  });
  it('leaves the mouse going down and a label alone everywhere else', () => {
    const words = el('b', {}, ['Cancel this video?']);
    const label = el('label', {}, ['Why?']);
    const yes = el('button', { 'data-pd': 'go' }, ['Cancel video']);
    el('section', { class: 'confirm' }, [words, label, yes]);
    const { press, down } = page();
    assert.equal(down(words, 500), false, 'no press before it');
    press(el('button', {}, ['Open']), 1000);
    assert.equal(down(yes, 1100), false, 'a button is the click rule\'s business');
    assert.equal(down(el('p', {}, ['plain page']), 1100), false, 'outside any question');
    assert.equal(down(words, 1000 + WAIT_MS + 1), false, 'a later press, to select a word');
    assert.deepEqual(press(label, 1000 + WAIT_MS + 1), PASSED, 'a later press on the label reaches the field');
    assert.deepEqual(press(el('label', {}, ['Name']), 1100), PASSED, 'a label outside any question');
  });
  it('stops the double click for every handler and puts the focus on the safe button of that question', () => {
    const ask = question({ 'data-pd': 'no' }, { 'data-pd': 'go' });
    const [keep, yes] = buttonsOf(ask);
    const { press } = page();
    assert.deepEqual(press(el('button', { 'data-pd': 'cancel' }, ['Cancel video']), 1000), PASSED);
    assert.deepEqual(press(yes, 1100, 2), SWALLOWED);
    assert.deepEqual([keep.focused, yes.focused, yes.blurred], [1, 0, 0]);
  });
  it('knows the safe button of every kind of question the app asks', () => {
    const marks = [
      { 'data-ask': '' }, { 'data-after': 'no' }, { 'data-cap': 'cancel' }, { 'data-cv': 'cancel' }, { 'data-next': 'cancel' },
      { 'data-offer': 'cancel' }, { 'data-hk': 'cancel' }, { 'data-act': 'apply-cancel' }, { 'data-acc': 'cancel' }, { 'data-saf': 'cancel' },
    ];
    for (const mark of marks) {
      const [keep, yes] = buttonsOf(question(mark, { 'data-yes': '' }));
      const { press } = page();
      press(el('button', {}, ['Open']), 1000);
      assert.deepEqual(press(yes, 1100), SWALLOWED);
      assert.equal(keep.focused, 1, JSON.stringify(mark));
    }
  });
  it('gives the focus to a question that holds it itself, not to its keep button: an Enter after a double click drops nothing', () => {
    const ask = el('div', { class: 'confirm', 'data-hold': 'cap' }, [el('button', { 'data-cap': 'confirm' }, ['Save']), el('button', { 'data-cap': 'cancel' }, ['Keep'])]);
    const [yes, keep] = buttonsOf(ask);
    const { press } = page();
    press(el('button', {}, ['Save caption']), 1000);
    assert.deepEqual(press(yes, 1100, 2), SWALLOWED);
    assert.deepEqual([ask.focused, keep.focused, yes.focused], [1, 0, 0]);
  });
  it('takes the focus off the button when the box has no single safe one, so Enter cannot answer it', () => {
    for (const ask of [
      el('div', { class: 'lmenu' }, [el('button', { 'data-pick': 'face' }, ['Face']), el('button', { 'data-pick': '3d' }, ['3D'])]),
      question({ 'data-cap': 'cancel' }, { 'data-cv': 'cancel' }),
    ]) {
      const [first, second] = buttonsOf(ask);
      const { press } = page();
      press(el('button', {}, ['Open']), 1000);
      assert.deepEqual(press(second, 1100), SWALLOWED);
      assert.deepEqual([second.blurred, first.focused, second.focused], [1, 0, 0]);
    }
  });
  it('leaves every press outside a question box alone', () => {
    const { press } = page();
    const word = (n) => el('button', { 'data-w': String(n) }, [`word${n}`]);
    assert.deepEqual([press(word(4), 1000), press(word(5), 1400), press(word(9), 1750)], [PASSED, PASSED, PASSED]);
    const play = (words) => el('button', { 'data-act': 'play-toggle' }, [words]);
    const preview = el('div', { class: 'mk-play', role: 'dialog' }, [play('Pause')]);
    assert.deepEqual([press(play('Play'), 3000), press(buttonsOf(preview)[0], 3100, 2)], [PASSED, PASSED]);
  });
  it('lets a slower press, a key press and a press after a click on plain page through', () => {
    const [, yes] = buttonsOf(question({ 'data-cap': 'cancel' }, { 'data-cap': 'confirm' }));
    const { press } = page();
    press(el('button', {}, ['Open']), 1000);
    assert.deepEqual(press(yes, 1050, 0), PASSED);
    assert.deepEqual(press(yes, 1001 + WAIT_MS), PASSED);
    const other = page();
    other.press(el('p', {}, ['Just words']), 1000);
    assert.deepEqual(other.press(yes, 1100), PASSED);
  });
});

/* The scan: a new question must not be forgotten. Every tag a v5 view draws that looks like a question box has to match the guard's list. */
const LOOKS_LIKE_A_QUESTION = /(^|-)(confirm|ask|step|question|menu)$/;
const QUESTION_ROLES = /^(alertdialog|dialog|menu|listbox)$/;
const NOT_A_QUESTION = Object.freeze([
  'ask', // the row where he types a change request; its question is a .confirm of its own
  'mk-play', // the preview player: play, pause and close send nothing
  'find-list', // the search's answers: they open while he types, never under a press
  'pic-row-prints', // the slides of a picture post in one row on the page: he picks one in place, nothing opens under the pointer
]);

/** The question-like tags in this source that the guard's list does not reach. */
function unknownBoxes(source) {
  return (source.match(/<[a-z]+\s[^<]*/g) ?? []).filter((text) => {
    const tag = /^<([a-z]+)/.exec(text)[1];
    const classes = (/\sclass="([^"]*)"/.exec(text)?.[1] ?? '').split(' ').filter(Boolean);
    const role = /\srole="([^"]*)"/.exec(text)?.[1] ?? '';
    const looks = tag === 'dialog' || QUESTION_ROLES.test(role) || classes.some((c) => LOOKS_LIKE_A_QUESTION.test(c));
    if (!looks || classes.some((c) => NOT_A_QUESTION.includes(c))) return false;
    return !hit({ tagName: tag.toUpperCase(), attrs: { class: classes.join(' '), role } }, QUESTIONS);
  });
}
const v5 = path.join(root, 'public', 'v5');
const sources = fs.readdirSync(v5, { recursive: true }).map((f) => String(f).replace(/\\/g, '/'))
  .filter((f) => f.endsWith('.js') && !f.startsWith('strings/') && f !== 'core/press-guard.js')
  .map((f) => [f, fs.readFileSync(path.join(v5, f), 'utf8')]);
/** A button that says yes to something. */
const YES_BUTTON = /<button[^<]*(\sdata-[\w${}-]+="([\w-]*-)?(confirm|go)"|\sdata-yes\b)|\bact: 'confirm'/;

describe('every question the app draws is a box the guard knows', () => {
  it('the scan sees a box the list would miss', () => {
    for (const sample of ['<section class="new-confirm">', '<div class="x" role="dialog">', '<ul role="menu">', '<div class="del-step a">']) {
      assert.equal(unknownBoxes(sample).length, 1, sample);
    }
    assert.equal(unknownBoxes('<dialog open><div class="confirm x-ask">').length, 0);
  });
  it('no view draws a question-like box that the list misses', () => {
    const missed = sources.flatMap(([file, source]) => unknownBoxes(source).map((tag) => `${file}: ${tag.slice(0, 90)}`));
    assert.deepEqual(missed, []);
  });
  it('every file that draws a yes button draws it in a .confirm, .pa-step or alertdialog box', () => {
    const asking = sources.filter(([, source]) => YES_BUTTON.test(source));
    assert.ok(asking.length >= 10, `the scan found only ${asking.length} files`);
    const bare = asking.filter(([, source]) => !/class="(confirm|pa-step)[\s"]|role="alertdialog"/.test(source)).map(([file]) => file);
    assert.deepEqual(bare, []);
  });
  it('the two pickers that open under the pointer are on the list too', () => {
    for (const [file, mark] of [['features/make/looks-bar.view.js', 'mk-one'], ['features/script/lines.view.js', 'lmenu']]) {
      assert.ok(sources.find(([f]) => f === file)[1].includes(`class="${mark}"`), file);
      assert.ok(hit({ tagName: 'DIV', attrs: { class: mark } }, QUESTIONS), mark);
    }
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
