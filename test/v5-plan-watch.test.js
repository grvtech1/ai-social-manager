// UI3 "Before the voice is made", point 1: Watch the plan. The prints change at the plan's own times, the words said are shown in short pieces, the
// voice leads only when it speaks these words, a voice that will not play is dropped, and with less motion nothing goes on without a press.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planOf } from '../public/v5/features/plan/plan.model.js';
import { filmOf, momentAt, phrasesOf, seenAt } from '../public/v5/features/plan/watch.model.js';
import { stageView, watchButtonView } from '../public/v5/features/plan/watch.view.js';
import { createWatch } from '../public/v5/features/plan/watch.actions.js';
import { planBodyView } from '../public/v5/features/plan/plan.view.js';
import { WATCH as W } from '../public/v5/strings/en.plan-watch.js';
import { answer, page, point } from './v5-plan-fixture.mjs';

const LINE = 'AI tumhare words ko chote pieces mein todta hai, aur har piece ka ek number hota hai.';
const three = (o = {}) => answer({ points: [
  point(1, { start: 0, seconds: 3, approx: true, narration: 'Token kya hota hai?' }), point(2, { start: 3, seconds: 6, approx: true, narration: LINE }), point(3, { start: 9, seconds: 2, approx: true, narration: 'Try it.' })], ...o });
const timed = (a) => ({ ...a, points: a.points.map((p) => ({ ...p, approx: false })) });
const film = (a = three(), voice = null) => filmOf(planOf(a), voice);
const VOICE = { url: '/files/audio/v.wav', matches: true };

// ---------- the film ----------
test('a line is cut into short pieces that end where he breathes; every word stays, in order, and no word stands alone at the end of a long one', () => {
  const texts = (line) => phrasesOf(line, 0, 6).map((p) => p.text);
  assert.deepEqual(texts('Try it.'), ['Try it.']);
  const long = texts(LINE);
  assert.equal(long.join(' '), LINE);
  for (const t of long) assert.ok(t.length <= 36 && t.split(' ').length > 1, t);
  assert.ok(long.some((t) => t.endsWith('hai,')), 'a breath ends a piece');
  assert.deepEqual(texts('Haan, bilkul. Ab dekho.'), ['Haan, bilkul.', 'Ab dekho.'], 'two short bits of a sentence together, a new sentence on its own');
  assert.deepEqual(texts('  '), []);
});

test('the pieces are spread over the time of their scene by their length, and never reach past it', () => {
  const pieces = phrasesOf(LINE, 3, 6);
  assert.equal(pieces[0].at, 3);
  assert.ok(pieces.every((p, i) => i === 0 || p.at > pieces[i - 1].at));
  assert.ok(pieces.at(-1).at < 9);
});

test('every scene lasts until the next one starts, so a breath between two lines leaves no empty desk', () => {
  const a = timed(three({ points: [point(1, { start: 0.2, seconds: 2.5 }), point(2, { start: 3, seconds: 5 }), point(3, { start: 9, seconds: 2 })] }));
  const f = film(a, VOICE);
  assert.deepEqual(f.shots.map((s) => [s.start, s.end]), [[0, 3], [3, 9], [9, 11]]);
  assert.equal(f.total, 11);
  assert.deepEqual([0, 2.99, 3, 8.5, 10.9, 99].map((t) => momentAt(f, t).index), [0, 0, 1, 1, 2, 2]);
  assert.equal(momentAt(f, 0.1).phrase, -1, 'before the first word nothing is shown');
  assert.deepEqual(seenAt(f, 6), [100, 50, 0]);
});

test('a scene that has no time of its own is passed over', () => {
  const f = film(three({ points: [point(1, { start: 0, seconds: 3 }), point(2, { start: 3, seconds: 0, narration: '' }), point(3, { start: 3, seconds: 2 })] }));
  assert.equal(momentAt(f, 3).index, 2);
});

test('the voice is played only when it speaks these words at measured times; the page says where the times come from', () => {
  assert.deepEqual([film(timed(three()), VOICE).sound, film(timed(three()), VOICE).about], [VOICE.url, W.voice]);
  assert.deepEqual([film().sound, film().about], ['', W.guess]);
  assert.deepEqual([film(three(), { url: null, matches: false }).sound, film(three(), { url: null, matches: false }).about], ['', W.older]);
  assert.equal(film(three(), VOICE).sound, '', 'its times are not known, so the prints could not follow it');
});

test('there is a film only where there is a plan to look at', () => {
  assert.equal(film(three({ storyboard: null })), null);
  assert.equal(film(three({ job: { status: 'running' } })), null, 'the plan is being made');
  assert.equal(film(three({ points: [] })), null);
  assert.ok(film(three({ video: { locked: 'approved', working: false, finished: false } })), 'a plan he may no longer change can be watched');
});

// ---------- what is drawn ----------
test('the button stands on the plan beside its name, and only with a plan', () => {
  const model = planOf(three());
  const body = (f) => String(planBodyView(model, { id: 'cnt_1', film: f, open: null, ask: null, busy: false, said: null, drafts: {} }));
  assert.match(body(film()), /<\/h2><button type="button" class="btn pw-open" data-watch="open"/);
  assert.doesNotMatch(body(null), /data-watch/);
  assert.equal(watchButtonView(null), null);
});

test('the stage: the print, the words, one button for each scene with its number and time, and what is typed stays text', () => {
  const a = three({ points: [point(1, { start: 0, seconds: 3, narration: '<b>Token</b> kya hai' }), point(2, { start: 3, seconds: 65, kind: 'page', page: page(true) })] });
  const html = String(stageView(film(a), { lang: 'hi-Latn', canChange: true }));
  assert.equal((html.match(/data-watch="jump"/g) ?? []).length, 2);
  assert.match(html, /aria-label="Scene 2, at 0:03"/);
  assert.match(html, /0:00 of about 1:08/);
  assert.match(html, /<p class="pw-words" data-pw="words" lang="hi-Latn">&lt;b&gt;Token&lt;\/b&gt; kya hai<\/p>/);
  assert.match(html, /data-watch="change">Change this scene</);
  assert.doesNotMatch(html, /style=|<b>Token|data-scene=/);
  assert.doesNotMatch(String(stageView(film(a), {})), /data-watch="(?:change|quick)"/, 'where a scene cannot be changed the button is not there');
  assert.match(String(stageView(film(a), { canQuick: true })), /data-watch="quick">Quick video</);
});

// ---------- playing ----------
/** Just enough of a page for the player: the named places of the stage, the small prints and their lines. */
function stage(f, { less = false, reject = null, sheetAt = 300 } = {}) {
  const el = (over = {}) => ({ innerHTML: '', textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, focus() { log.focus += 1; }, ...over });
  const log = { focus: 0, brought: 0, said: [], closed: [], frames: [], sounds: [] };
  const places = Object.fromEntries(['print', 'words', 'about', 'main', 'clock', 'scene'].map((k) => [k, el()]));
  const prints = f.shots.map(() => el());
  const bars = f.shots.map(() => el());
  places.sheet = { getBoundingClientRect: () => ({ bottom: sheetAt }), querySelectorAll: () => prints, children: prints.map(() => ({ offsetLeft: 0, offsetWidth: 63 })), scrollWidth: 10, clientWidth: 10 };
  const slot = { hidden: true, innerHTML: '', contains: () => true, scrollIntoView: () => { log.brought += 1; }, querySelector: (sel) => places[/data-pw="(\w+)"/.exec(sel)[1]], querySelectorAll: () => bars };
  const hide = { hidden: false };
  const listeners = {};
  const doc = { hidden: false, documentElement: { clientHeight: 844 }, addEventListener: (name, fn, { signal }) => { listeners[name] = fn; signal.addEventListener('abort', () => { delete listeners[name]; }); } };
  let ms = 0;
  class Sound {
    constructor(url) { Object.assign(this, { url, currentTime: 0, length: Infinity, playing: false, on: {} }); log.sounds.push(this); }
    get ended() { return this.currentTime >= this.length; }
    addEventListener(name, fn) { this.on[name] = fn; }
    play() { this.playing = true; return reject ? Promise.reject(reject) : Promise.resolve(); }
    pause() { this.playing = false; }
  }
  const watch = createWatch({ slot, hide, say: (t) => log.said.push(t), onClose: (s, quick) => log.closed.push(quick ? 'quick' : s), Sound, now: () => ms, frame: (fn) => { log.frames.push(fn); return log.frames.length; }, drop: () => { log.frames.length = 0; }, less: () => less, doc });
  /** The clock goes on (and the voice with it), then the next picture is drawn. */
  const go = (seconds) => { ms += seconds * 1000; for (const s of log.sounds) if (s.playing) s.currentTime = Math.min(s.length, s.currentTime + seconds); const fn = log.frames.splice(0).at(-1); fn?.(); };
  const press = (act, over = {}) => watch.click({ detail: 1, target: { closest: () => ({ dataset: { watch: act, ...over } }) }, ...over });
  const key = (name, control = null) => { const ev = { key: name, target: { closest: () => control }, stopped: false, preventDefault() { this.stopped = true; } }; listeners.keydown?.(ev); return ev.stopped; };
  return { watch, log, places, bars, prints, slot, hide, doc, listeners, go, press, key };
}
const label = (s) => s.places.main.innerHTML.replace(/<[^>]+>/g, '').trim();

test('the way to the quick video closes the stage and says where he goes', () => {
  const s = stage(film());
  s.watch.open(film(), { canQuick: true });
  s.press('quick');
  assert.deepEqual([s.log.closed, s.slot.hidden, s.hide.hidden, s.watch.on()], [['quick'], true, false, false]);
});

test('the page moves only where the small prints would stand under the edge of the window: the stage comes to the top', () => {
  for (const [sheetAt, brought] of [[300, 0], [900, 1]]) {
    const s = stage(film(), { sheetAt });
    s.watch.open(film());
    assert.equal(s.log.brought, brought);
  }
});

test('it starts at his press with no wait, changes print and words at the plan\'s times, and ends with "Play again"', () => {
  const s = stage(film());
  s.watch.open(film(), { lang: 'hi-Latn' });
  assert.deepEqual([s.slot.hidden, s.hide.hidden, label(s)], [false, true, W.pause]);
  s.go(2);
  assert.equal(s.places.print.innerHTML, '', 'still scene 1: its print is not drawn again');
  assert.equal(s.bars[0].attrs.width, '66.7%');
  s.go(1.5);
  assert.match(s.places.scene.textContent, /^Scene 2 of 3\. /);
  assert.equal(s.places.words.textContent, film().shots[1].phrases[0].text);
  assert.equal(s.prints[1].attrs['aria-current'], 'true');
  assert.match(s.log.said.at(-1), /Scene 2 of 3.*AI tumhare/, 'without a voice the page reads the line out');
  s.go(4);
  assert.notEqual(s.places.words.textContent, film().shots[1].phrases[0].text, 'the words go on inside a scene');
  s.go(60);
  assert.deepEqual([label(s), s.places.clock.textContent, s.bars[2].attrs.width], [W.again, '0:11 of about 0:11', '100%']);
  assert.equal(s.log.frames.length, 0, 'nothing runs on after the end');
  s.press('main');
  assert.deepEqual([label(s), s.places.clock.textContent], [W.pause, '0:00 of about 0:11']);
});

test('Pause keeps the place, Play goes on from it, and a press on a small print jumps there', () => {
  const s = stage(film());
  s.watch.open(film());
  s.go(4);
  s.press('main');
  assert.equal(label(s), W.play);
  s.go(30);
  s.press('main');
  s.go(1);
  assert.equal(s.places.clock.textContent, '0:05 of about 0:11');
  const focused = s.log.focus;
  s.press('jump', { n: '2' });
  assert.match(s.places.scene.textContent, /^Scene 3/);
  assert.equal(s.log.focus, focused + 1, 'after a press by hand the space key is Pause again');
  s.press('jump', { n: '0', detail: 0 });
  assert.match(s.places.scene.textContent, /^Scene 1/);
  assert.equal(s.log.focus, focused + 1, 'the keyboard stays on the print it chose');
});

test('the keys: space stops and starts, the arrows change the scene, Escape goes back to the plan; a control of the page keeps its own keys', () => {
  const s = stage(film());
  s.watch.open(film());
  assert.equal(s.key(' '), true);
  assert.equal(label(s), W.play);
  assert.equal(s.key(' ', {}), false, 'on a button the space key presses that button');
  s.key('ArrowRight');
  s.key('ArrowRight');
  s.key('ArrowRight');
  assert.match(s.places.scene.textContent, /^Scene 3/);
  s.key('ArrowLeft');
  assert.match(s.places.scene.textContent, /^Scene 2/);
  s.slot.contains = () => false;
  assert.equal(s.key('ArrowLeft', {}), false, 'a box somewhere else on the page');
  s.key('Escape');
  assert.deepEqual([s.slot.hidden, s.hide.hidden, s.log.closed, s.watch.on()], [true, false, [null], false]);
  assert.deepEqual(s.listeners, {}, 'its keys go with it');
});

test('the voice leads: the prints follow its time, a pause stops it, a jump moves it, and nothing is read out over it', () => {
  const f = film(timed(three()), VOICE);
  const s = stage(f);
  s.watch.open(f);
  const [sound] = s.log.sounds;
  assert.deepEqual([sound.url, sound.playing], [VOICE.url, true]);
  sound.currentTime = 3.4;
  s.go(0);
  assert.match(s.places.scene.textContent, /^Scene 2/);
  assert.equal(s.log.said.length, 0);
  s.press('main');
  assert.equal(sound.playing, false);
  s.press('main');
  s.press('jump', { n: '2' });
  assert.deepEqual([sound.currentTime, sound.playing], [9, true]);
  s.watch.close();
  assert.equal(sound.playing, false, 'no voice goes on after he left');
});

test('the sound ends a moment before the plan does (the times of a plan are rounded): that is the end of the film, not a wait', () => {
  const f = film(timed(three()), VOICE);
  const s = stage(f);
  s.watch.open(f);
  const [sound] = s.log.sounds;
  sound.length = f.total - 0.004;
  s.go(f.total);
  assert.deepEqual([label(s), sound.playing, s.log.frames.length], [W.again, false, 0]);
  s.press('main');
  assert.deepEqual([label(s), sound.currentTime, sound.playing], [W.pause, 0, true], 'Play again starts from the top');
});

test('a voice that will not play is dropped and said; a pause right after a play is not such a failure', async () => {
  const f = film(timed(three()), VOICE);
  const lost = stage(f, { reject: Object.assign(new Error('x'), { name: 'NotSupportedError' }) });
  lost.watch.open(f);
  await new Promise((r) => { setTimeout(r, 0); });
  assert.equal(lost.places.about.textContent, W.silent);
  lost.go(3.5);
  assert.match(lost.places.scene.textContent, /^Scene 2/, 'the prints go on by the clock');
  const paused = stage(f, { reject: Object.assign(new Error('x'), { name: 'AbortError' }) });
  paused.watch.open(f);
  await new Promise((r) => { setTimeout(r, 0); });
  assert.equal(paused.places.about.textContent, '');
});

test('with less motion each press shows one scene with its whole line; its voice is played to its end and no further', () => {
  const quiet = stage(film(), { less: true });
  quiet.watch.open(film());
  assert.equal(label(quiet), W.next);
  assert.equal(quiet.log.frames.length, 0, 'nothing moves by itself');
  assert.deepEqual(quiet.bars.map((b) => b.attrs.width), ['100%', undefined, undefined], 'the scene that is shown has its line');
  quiet.press('main');
  assert.equal(quiet.places.words.textContent, LINE);
  quiet.key(' ');
  assert.equal(label(quiet), W.restart);
  quiet.press('main');
  assert.match(quiet.places.scene.textContent, /^Scene 1/);
  const f = film(timed(three()), VOICE);
  const said = stage(f, { less: true });
  said.watch.open(f);
  said.go(5);
  assert.deepEqual([said.log.sounds[0].playing, said.places.scene.textContent], [false, ''], 'scene 1 is said, then it waits');
  said.press('main');
  assert.deepEqual([said.log.sounds[0].currentTime, said.log.sounds[0].playing], [3, true]);
});

test('a hidden tab pauses it, "Change this scene" closes it on that scene, and leaving the page stops everything', () => {
  const s = stage(film());
  s.watch.open(film());
  s.go(4);
  s.doc.hidden = true;
  s.listeners.visibilitychange();
  assert.equal(label(s), W.play);
  s.press('change');
  assert.deepEqual(s.log.closed, ['s2']);
  const f = film(timed(three()), VOICE);
  const left = stage(f);
  left.watch.open(f);
  left.watch.dispose();
  assert.deepEqual([left.log.sounds[0].playing, left.listeners, left.log.closed], [false, {}, []]);
  assert.equal(left.press('main'), false);
});
