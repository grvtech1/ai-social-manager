// "Change the slides" as markup and presses: the row of prints as a list box, the four buttons under it, the one polite line, and what each press and key
// hands to the flow. Made-up slides only; nothing here can reach the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATE_SAMPLES, CLASSIC_SAMPLE } from '../src/imageposts/templates/samples.js';
import { slidesForPost } from '../src/imageposts/slides.js';
import { arrangeView } from '../public/v5/features/pictures/arrange.view.js';
import { wireArrange } from '../public/v5/features/pictures/arrange.wire.js';
import { deskOf, shownOf } from '../public/v5/features/pictures/arrange.prints.js';
import { docOf } from '../public/v5/features/pictures/picture.doc.model.js';
import { MAKE } from '../public/v5/strings/en.pictures-make.js';

const A = MAKE.slides;
const drawn = (spec) => ({ spec, slideFiles: slidesForPost(spec).map((s, i) => ({ type: s.type, jpg: `/files/x/slide-${i + 1}.jpg` })) });
const desk = (spec, at, { drawing = false, raw = drawn(spec) } = {}) => deskOf({ doc: docOf(raw), look: spec.template, shown: shownOf(raw), at, drawing });
const parts = (html, re) => [...html.matchAll(re)].map((m) => m[1]);

test('one row in the order of the post: every print is an option with its number and its words; only the picked one is a stop for Tab', () => {
  const spec = TEMPLATE_SAMPLES.quiz;
  const html = String(arrangeView(desk(spec, 2)));
  assert.equal((html.match(/role="listbox"/g) ?? []).length, 1);
  assert.deepEqual(parts(html, /data-pr="(\d)"/g), spec.slides.map((_, i) => String(i)));
  assert.deepEqual(parts(html, /tabindex="(-?\d)"/g).filter((t) => t === '0').length, 1);
  assert.deepEqual(parts(html, /aria-selected="true"[^>]*data-pr="(\d)"/g), ['2']);
  assert.match(html, new RegExp(`aria-label="Slide 1 of ${spec.slides.length}\\. [^"]+ It stays in this place\\."`));
  assert.doesNotMatch(html, /style=|<script|\bon\w+=/);
});

test('a taped print is one that stays: the first, the last and the answer of a Quiz', () => {
  const html = String(arrangeView(desk(TEMPLATE_SAMPLES.quiz, 2)));
  const taped = parts(html, /class="pic-pr is-fixed[^"]*"[^>]*data-pr="(\d)"/g).map(Number);
  const last = TEMPLATE_SAMPLES.quiz.slides.length - 1;
  assert.deepEqual([taped[0], taped[1], taped.at(-1)], [0, 1, last]);
});

test('the four buttons name the picked slide; one that cannot act says so and can still be pressed for the reason', () => {
  const html = String(arrangeView(desk(TEMPLATE_SAMPLES.breaking, 0)));
  assert.match(html, /Slide 1 of \d/);
  for (const key of ['earlier', 'later', 'copy', 'out']) {
    const button = new RegExp(`<button[^>]*data-arr="${key}"[^>]*>`).exec(html)[0];
    assert.match(button, /aria-disabled="true"/);
    assert.doesNotMatch(button, / disabled/);
  }
  assert.equal((html.match(/aria-live="polite"/g) ?? []).length, 1, 'one line speaks');
  const said = String(arrangeView(desk(TEMPLATE_SAMPLES.breaking, 1), { say: { say: 'Slide 2 is now slide 3.', bad: false } }));
  assert.match(said, /id="pic-arr-say" role="status" aria-live="polite">Slide 2 is now slide 3\.</);
  assert.match(String(arrangeView(desk(TEMPLATE_SAMPLES.breaking, 1), { say: { say: A.firstStays, bad: true } })), /class="pic-arr-say is-no"/);
});

test('while the post is drawn again every print stays and says "Drawing"', () => {
  const spec = TEMPLATE_SAMPLES.quiz;
  const html = String(arrangeView(desk(spec, 1, { drawing: true })));
  assert.equal((html.match(/class="pic-pr-draw"/g) ?? []).length, spec.slides.length);
  assert.equal((html.match(/<img /g) ?? []).length, spec.slides.length, 'with the pictures it had');
  assert.equal((String(arrangeView(desk(spec, 1))).match(/pic-pr-draw/g) ?? []).length, 0);
});

test('the last slide of a look that draws it as a bar is a note, not a broken picture; a slide without a picture shows its words', () => {
  const html = String(arrangeView(desk(TEMPLATE_SAMPLES.chat, 1)));
  assert.match(html, /is-joined/);
  assert.ok(html.includes(A.joined));
  assert.equal((html.match(/<img /g) ?? []).length, TEMPLATE_SAMPLES.chat.slides.length - 1);
  const spec = { ...TEMPLATE_SAMPLES.quiz, slides: TEMPLATE_SAMPLES.quiz.slides.map((s, i) => (i === 0 ? { ...s, hook: 'Is <b>this</b> safe?' } : s)) };
  const blank = String(arrangeView(desk(spec, 0, { raw: { spec, slideFiles: [] } })));
  assert.equal((blank.match(/<img /g) ?? []).length, 0);
  assert.match(blank, /class="pic-pr-note">Is &lt;b&gt;this&lt;\/b&gt; safe\?</, 'his words are text, never markup');
});

test('the Sources page of a Classic news post stands before the last slide and cannot be picked', () => {
  const spec = { ...CLASSIC_SAMPLE, kind: 'news', sources: [{ id: 's1', url: 'https://example.org/a', publisher: 'Example', title: 'A made up story' }] };
  const html = String(arrangeView(desk(spec, 1)));
  assert.ok(html.indexOf('id="pic-pr-sources"') > html.indexOf(`data-pr="${spec.slides.length - 2}"`));
  assert.ok(html.indexOf('id="pic-pr-sources"') < html.indexOf(`data-pr="${spec.slides.length - 1}"`));
  assert.match(html, /id="pic-pr-sources" role="option" aria-selected="false" aria-disabled="true"/);
});

test('the wires: a press picks, the arrows, Home and End pick the next one, each button is one call; the click that ends a drag picks nothing', () => {
  const on = [];
  const view = { addEventListener: (type, fn) => on.push([type, fn]), querySelector: () => ({ focus: () => log.push(['focus']) }) };
  const fire = (type, ev) => { for (const [t, fn] of on) if (t === type) fn(ev); };
  const hit = (sel, dataset) => ({ closest: (s) => (s === sel ? { dataset } : null) });
  const log = [];
  let dropped = false;
  const flow = { state: () => ({ at: 2 }), ...Object.fromEntries(['pick', 'earlier', 'later', 'copy', 'out'].map((n) => [n, (...a) => log.push([n, ...a])])) };
  wireArrange({ view, flow, total: () => 6, line: (i) => log.push(['line', i]), dropped: () => dropped, signal: undefined });
  const line = (off) => ({ closest: (s) => (s === '[data-line]' ? { dataset: { line: '1' }, getAttribute: (n) => (n === 'aria-disabled' && off ? 'true' : null) } : null) });
  fire('click', { target: line(false) }); fire('click', { target: line(true) });
  assert.deepEqual(log.splice(0), [['line', 1]], 'a grey one is not sent');
  fire('click', { target: hit('[data-pr]', { pr: '4' }) });
  assert.deepEqual(log.splice(0), [['pick', 4], ['focus']]);
  dropped = true;
  fire('click', { target: hit('[data-pr]', { pr: '4' }) });
  dropped = false;
  assert.deepEqual(log.splice(0), []);
  for (const key of ['earlier', 'later', 'copy', 'out', 'constructor']) fire('click', { target: hit('[data-arr]', { arr: key }) });
  assert.deepEqual(log.splice(0), [['earlier'], ['later'], ['copy'], ['out']]);
  let stopped = 0;
  const key = (k, over = {}) => fire('keydown', { key: k, target: hit('[data-pr]', {}), preventDefault: () => { stopped += 1; }, ...over });
  key('ArrowRight'); key('ArrowLeft'); key('Home'); key('End');
  assert.deepEqual(log.splice(0).filter(([n]) => n === 'pick'), [['pick', 3], ['pick', 1], ['pick', 0], ['pick', 5]]);
  assert.equal(stopped, 4);
  key('Enter'); key('ArrowRight', { altKey: true }); key('ArrowRight', { target: hit('[data-arr]', {}) });
  assert.deepEqual(log, []);
});
