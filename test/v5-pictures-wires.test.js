// UI3 step 9: the presses and keys of the post page, on a hand-made page (no browser): which press reaches the flow, that a double press reaches it once,
// and that typing, a change of place and Enter send nothing. The real-browser run is test/v5-pictures-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wireDecide } from '../public/v5/features/pictures/picture.decide.wire.js';
import { wireSlides } from '../public/v5/features/pictures/picture.slides.wire.js';

/** A page that records its listeners; fire(type, event) calls them; `hit(selectors, props)` makes a target that answers closest() for those selectors. */
function page(found = {}) {
  const listeners = [];
  const view = {
    addEventListener(type, fn) { listeners.push([type, fn]); },
    fire(type, event) { for (const [t, fn] of listeners) if (t === type) fn(event); },
    querySelector: (sel) => found[sel] ?? null,
    querySelectorAll: (sel) => found[sel] ?? [],
  };
  return view;
}
const hit = (selectors, props = {}) => ({ dataset: {}, ...props, closest: (sel) => (selectors.includes(sel) ? { ...props, dataset: props.dataset ?? {} } : null) });

function flowSpy() {
  const log = [];
  const flow = Object.fromEntries(['press', 'toggle', 'cancel', 'confirm', 'mark', 'typed'].map((n) => [n, (...a) => { log.push([n, ...a]); }]));
  return { flow, log };
}

test('a press on a button reaches the flow with its name; a grey button reaches nothing', () => {
  const { flow, log } = flowSpy();
  const view = page();
  wireDecide({ view, flow, ui: {}, signal: undefined });
  view.fire('click', { target: hit(['[data-pic]'], { dataset: { pic: 'approve' } }) });
  assert.deepEqual(log, [['press', 'approve']]);
  view.fire('click', { target: hit(['[data-pic]'], { dataset: { pic: 'post' }, disabled: true }) });
  view.fire('click', { target: hit([]) });
  assert.equal(log.length, 1);
});

test('a double press of a button that sends reaches the flow once; a place switch is not held back', () => {
  const { flow, log } = flowSpy();
  const view = page();
  wireDecide({ view, flow, ui: {}, signal: undefined });
  const confirm = { target: hit(['[data-pic]'], { dataset: { pic: 'confirm' } }) };
  view.fire('click', confirm);
  view.fire('click', confirm);
  assert.deepEqual(log, [['confirm']]);
  const sw = { target: hit(['[data-pic]'], { dataset: { pic: 'toggle', place: 'facebook' } }) };
  view.fire('click', sw);
  view.fire('click', sw);
  assert.deepEqual(log.slice(1), [['toggle', 'facebook'], ['toggle', 'facebook']]);
});

test('Mark as posted hands over the place that is ticked and the link that is typed', () => {
  const { flow, log } = flowSpy();
  const view = page({ 'input[name="pic-place"]:checked': { value: 'youtube' }, '#pic-link': { value: 'https://x.example/p' } });
  wireDecide({ view, flow, ui: {}, signal: undefined });
  view.fire('click', { target: hit(['[data-pic]'], { dataset: { pic: 'mark' } }) });
  assert.deepEqual(log, [['mark', { platform: 'youtube', url: 'https://x.example/p' }]]);
});

test('typing a reason or a link, ticking a place and opening the box send nothing; typing the reason reaches the flow\u2019s memory only', () => {
  const { flow, log } = flowSpy();
  const ui = { markOpen: false, markPlatform: '', markUrl: '' };
  const view = page();
  wireDecide({ view, flow, ui, signal: undefined });
  view.fire('input', { target: { id: 'pic-reason', value: 'Too wordy' } });
  view.fire('input', { target: { id: 'pic-link', value: 'https://x.example' } });
  view.fire('change', { target: { name: 'pic-place', value: 'facebook' } });
  view.fire('toggle', { target: { classList: { contains: (c) => c === 'pic-mark' }, open: true } });
  assert.deepEqual(log, [['typed', 'Too wordy']]);
  assert.deepEqual(ui, { markOpen: true, markPlatform: 'facebook', markUrl: 'https://x.example' });
  view.fire('keydown', { key: 'Enter', target: { id: 'pic-link' } });
  assert.equal(log.length, 1, 'Enter is not listened to: the link field is not a form');
});

test('Escape on the open question is answered "not now"', () => {
  const { flow, log } = flowSpy();
  const view = page();
  wireDecide({ view, flow, ui: {}, signal: undefined });
  let stopped = false;
  view.fire('cancel', { target: { id: 'pic-dialog' }, preventDefault: () => { stopped = true; } });
  view.fire('cancel', { target: { id: 'other' }, preventDefault: () => { throw new Error('not ours'); } });
  assert.equal(stopped, true);
  assert.deepEqual(log, [['cancel']]);
});

/** A post page with three slides, as far as the slide wire looks at it. */
function slidesRig() {
  const img = { attrs: { src: '/files/1.jpg', alt: 'one' }, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; } };
  const count = { textContent: '' };
  const thumbs = [0, 1, 2].map((i) => ({ dataset: { slide: String(i) }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, focus() { this.focused = true; }, scrollIntoView() {} }));
  const [prev, next] = [{ disabled: true, dataset: { nav: 'prev' } }, { disabled: false, dataset: { nav: 'next' } }];
  const view = page({ '.pic-img': img, '.pic-count': count, '.pic-thumb': thumbs, '[data-nav="prev"]': prev, '[data-nav="next"]': next });
  let at = 0;
  const slides = [{ src: '/files/1.jpg', alt: 'one' }, { src: '/files/2.jpg', alt: 'two' }, { src: '/files/3.jpg', alt: 'three' }];
  wireSlides({ view, at: () => at, slides: () => slides, set: (i) => { at = i; }, signal: undefined });
  return { view, img, count, thumbs, prev, next, at: () => at };
}

test('a thumb, Later and the arrow keys change the slide in place: picture, alt text, count, strip and arrows', () => {
  const r = slidesRig();
  r.view.fire('click', { target: hit(['[data-slide]'], { dataset: { slide: '2' } }) });
  assert.equal(r.at(), 2);
  assert.deepEqual([r.img.attrs.src, r.img.attrs.alt, r.count.textContent], ['/files/3.jpg', 'three', 'Slide 3 of 3']);
  assert.equal(r.thumbs[2].attrs['aria-current'], 'true');
  assert.equal(r.thumbs[2].attrs.tabindex, '0');
  assert.equal(r.thumbs[0].attrs.tabindex, '-1');
  assert.deepEqual([r.prev.disabled, r.next.disabled], [false, true]);
  let stopped = false;
  r.view.fire('keydown', { key: 'ArrowLeft', target: hit(['.pic-strip'], {}), preventDefault: () => { stopped = true; } });
  assert.equal(r.at(), 1);
  assert.equal(stopped, true);
  assert.equal(r.thumbs[1].focused, true, 'from the strip the focus follows the slide');
});

test('arrow keys: Right on the picture moves; Up and Down on the picture scroll the page; none of them work in a text box or a question', () => {
  const r = slidesRig();
  r.view.fire('keydown', { key: 'ArrowRight', target: hit(['.pic-stage'], {}), preventDefault() {} });
  assert.equal(r.at(), 1);
  r.view.fire('keydown', { key: 'ArrowDown', target: hit(['.pic-stage'], {}), preventDefault() { throw new Error('the page must scroll'); } });
  assert.equal(r.at(), 1);
  r.view.fire('keydown', { key: 'ArrowRight', target: hit(['.pic-stage', 'input, textarea, select, [contenteditable], dialog'], {}), preventDefault() { throw new Error('typing'); } });
  r.view.fire('keydown', { key: 'ArrowRight', altKey: true, target: hit(['.pic-stage'], {}), preventDefault() { throw new Error('browser history'); } });
  r.view.fire('keydown', { key: 'a', target: hit(['.pic-stage'], {}), preventDefault() { throw new Error('not an arrow'); } });
  assert.equal(r.at(), 1);
  r.view.fire('keydown', { key: 'End', target: hit(['.pic-stage'], {}), preventDefault() {} });
  assert.equal(r.at(), 2);
});

test('Later is off on the last slide and Earlier on the first; a press on a grey arrow does nothing', () => {
  const r = slidesRig();
  r.view.fire('click', { target: hit(['[data-nav]'], { dataset: { nav: 'prev' }, disabled: true }) });
  assert.equal(r.at(), 0);
  r.view.fire('click', { target: hit(['[data-nav]'], { dataset: { nav: 'next' }, disabled: false }) });
  assert.equal(r.at(), 1);
});
