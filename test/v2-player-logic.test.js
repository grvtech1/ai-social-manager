// R4-V2 P3-B2: pp-player (play/pause, a half-second position slider with a spoken value, step and check ticks and buttons),
// dependency-free on the fake DOM and a fake media element. The real-browser run is test/v2-player-browser.test.js.
// Run: node --test test/v2-player-logic.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, press, FakeEvent } from './v2-fake-dom.mjs';
import { createPlayer, formatTime, chapterAt } from '../public/v2/ui/pp-player.js';

/** The parts of an HTMLMediaElement the player uses; its events fire at once so the tests stay deterministic. */
class FakeMedia extends EventTarget {
  constructor(duration = 80) {
    super();
    Object.assign(this, { currentTime: 0, duration, paused: true, ended: false, plays: 0, pauses: 0, playResult: null });
  }
  play() {
    this.plays += 1;
    if (this.playResult) return this.playResult;
    this.paused = false;
    this.ended = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  }
  pause() { this.pauses += 1; this.paused = true; this.dispatchEvent(new Event('pause')); }
  tick(t) { this.currentTime = t; this.dispatchEvent(new Event('timeupdate')); }
  finish() { this.currentTime = this.duration; this.paused = true; this.ended = true; this.dispatchEvent(new Event('ended')); }
}
const LABELS = { play: 'Play', pause: 'Pause', seek: 'Video position', of: 'of', chapters: 'Steps', warnings: 'Checks', accepted: 'Accepted' };
const CHAPTERS = [{ at: 0, label: 'Step 1' }, { at: 20, label: 'Step 2' }, { at: 50, label: 'Step 3' }];
const WARNINGS = [{ id: 'w1', at: 31, label: 'Face is small', state: 'open' }, { id: 'w2', at: 62, label: 'Audio is quiet', state: 'open' }];
function playerPage(extra = {}) {
  const s = shellDocument();
  const media = new FakeMedia();
  const pl = createPlayer({ doc: s.doc, media, chapters: CHAPTERS, warnings: WARNINGS, labels: LABELS, ...extra });
  assert.ok(pl.el, 'createPlayer returns an element');
  s.view.append(pl.el);
  const q = (sel) => pl.el.querySelector(sel);
  return { ...s, media, pl, q, range: q('input[type="range"]'), playBtn: q('.pp-player__play') };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('player: formatTime gives m:ss (whole seconds, never negative or NaN) and chapterAt the step playing at that time', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(31), '0:31');
  assert.equal(formatTime(30.9), '0:30');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(3599), '59:59');
  assert.equal(formatTime(-4), '0:00');
  assert.equal(formatTime(Number.NaN), '0:00');
  assert.equal(chapterAt(CHAPTERS, 0).label, 'Step 1');
  assert.equal(chapterAt(CHAPTERS, 19.5).label, 'Step 1');
  assert.equal(chapterAt(CHAPTERS, 20).label, 'Step 2');
  assert.equal(chapterAt(CHAPTERS, 75).label, 'Step 3');
  assert.equal(chapterAt([], 5), null);
  assert.equal(chapterAt([{ at: 10, label: 'Late' }], 5), null, 'before the first step');
});

test('player: a play button named by its label, a position slider in half seconds with a spoken value, steps and checks as buttons', () => {
  const p = playerPage();
  assert.equal(p.pl.el.getAttribute('data-state'), 'paused');
  assert.equal(p.playBtn.getAttribute('type'), 'button');
  assert.equal(p.playBtn.getAttribute('aria-label'), 'Play');
  assert.deepEqual(['min', 'max', 'step', 'aria-label'].map((a) => p.range.getAttribute(a)), ['0', '80', '0.5', 'Video position']);
  assert.equal(p.range.value, '0');
  assert.equal(p.range.getAttribute('aria-valuetext'), '0:00 of 1:20, Step 1', 'time, the total, then the step');
  assert.equal(p.q('.pp-player__chapters').getAttribute('aria-label'), 'Steps');
  assert.equal(p.q('.pp-player__warnings').getAttribute('aria-label'), 'Checks');
  assert.deepEqual(Array.from(p.pl.el.querySelectorAll('.pp-player__chapter')).map((b) => b.textContent), ['Step 1 0:00', 'Step 2 0:20', 'Step 3 0:50']);
  assert.deepEqual(Array.from(p.pl.el.querySelectorAll('.pp-player__warning')).map((b) => b.textContent), ['Face is small 0:31', 'Audio is quiet 1:02']);
  assert.equal(p.q('svg').getAttribute('aria-hidden'), 'true', 'the ticks are drawn only; the buttons carry the meaning');
  assert.equal(p.pl.el.querySelectorAll('.pp-player__tick').length, 5, '3 steps + 2 checks');
  assert.equal(p.pl.el.querySelectorAll('[controls]').length, 0, 'no native controls: these are the controls');
});

test('player: the play button plays and pauses, its name follows, and the state is on the player', () => {
  const p = playerPage();
  p.playBtn.click();
  assert.equal(p.media.plays, 1);
  assert.equal(p.pl.el.getAttribute('data-state'), 'playing');
  assert.equal(p.playBtn.getAttribute('aria-label'), 'Pause');
  p.playBtn.click();
  assert.equal(p.media.pauses, 1);
  assert.equal(p.pl.el.getAttribute('data-state'), 'paused');
  assert.equal(p.playBtn.getAttribute('aria-label'), 'Play');
});

test('player: Space on the slider plays and pauses; Space on a button is that button\'s own click (one toggle, not two)', () => {
  const p = playerPage();
  p.range.focus();
  press(p.doc, ' ');
  assert.equal(p.media.plays, 1);
  press(p.doc, ' ');
  assert.equal(p.media.pauses, 1);
  p.playBtn.focus();
  press(p.doc, ' ');
  assert.equal(p.media.plays, 2, 'exactly one more play');
  assert.equal(p.media.pauses, 1);
});

test('player: seek by a check sets the slider to its second and stays on the same step (31 s, still Step 2)', () => {
  const p = playerPage();
  p.pl.el.querySelectorAll('.pp-player__warning')[0].click();
  assert.equal(p.media.currentTime, 31);
  assert.equal(p.range.value, '31');
  assert.equal(p.range.getAttribute('aria-valuetext'), '0:31 of 1:20, Step 2');
  assert.equal(p.q('.pp-player__time').textContent, '0:31 / 1:20');
});

test('player: a step button seeks to the step and marks it current; only one step is current', () => {
  const p = playerPage();
  const steps = Array.from(p.pl.el.querySelectorAll('.pp-player__chapter'));
  steps[2].click();
  assert.equal(p.media.currentTime, 50);
  assert.deepEqual(steps.map((b) => b.getAttribute('aria-current')), [null, null, 'true']);
  p.media.tick(21);
  assert.deepEqual(steps.map((b) => b.getAttribute('aria-current')), [null, 'true', null], 'follows the playing time');
});

test('player: the slider follows the video, and moving the slider moves the video', () => {
  const p = playerPage();
  p.media.tick(33.5);
  assert.equal(p.range.value, '33.5');
  assert.equal(p.range.getAttribute('aria-valuetext'), '0:33 of 1:20, Step 2');
  p.range.value = '45';
  p.range.dispatchEvent(new FakeEvent('input'));
  assert.equal(p.media.currentTime, 45);
  p.range.focus();
  press(p.doc, 'ArrowRight');
  assert.equal(p.media.currentTime, 45.5, 'a half second per arrow press');
  press(p.doc, 'Home');
  assert.equal(p.media.currentTime, 0);
});

test('player: seeking is kept inside the video', () => {
  const p = playerPage();
  p.pl.seek(500);
  assert.equal(p.media.currentTime, 80);
  p.pl.seek(-3);
  assert.equal(p.media.currentTime, 0);
});

test('player: at the end it says so, and Play starts again from the beginning', () => {
  const p = playerPage();
  p.playBtn.click();
  p.media.finish();
  assert.equal(p.pl.el.getAttribute('data-state'), 'ended');
  assert.equal(p.playBtn.getAttribute('aria-label'), 'Play');
  p.playBtn.click();
  assert.equal(p.media.currentTime, 0, 'rewound first');
  assert.equal(p.pl.el.getAttribute('data-state'), 'playing');
});

test('player: accepting a check changes its state, its words and its tick (not by colour alone)', () => {
  const p = playerPage();
  const before = Array.from(p.pl.el.querySelectorAll('.pp-player__tick--warning')).map((t) => t.getAttribute('y1'));
  p.pl.setWarnings(WARNINGS.map((w) => ({ ...w, state: 'ok' })));
  const buttons = Array.from(p.pl.el.querySelectorAll('.pp-player__warning'));
  assert.deepEqual(buttons.map((b) => b.getAttribute('data-state')), ['ok', 'ok']);
  assert.equal(buttons[0].textContent, 'Face is small 0:31 Accepted');
  const after = Array.from(p.pl.el.querySelectorAll('.pp-player__tick--warning')).map((t) => t.getAttribute('y1'));
  assert.notDeepEqual(after, before, 'an accepted tick is drawn shorter');
  assert.equal(p.pl.el.querySelectorAll('.pp-player__tick').length, 5);
  assert.equal(WARNINGS[0].state, 'open', 'the caller\'s list is not changed');
  buttons[1].click();
  assert.equal(p.media.currentTime, 62, 'the new buttons still seek');
});

test('player: a video whose length arrives late gets its slider and ticks then', () => {
  const s = shellDocument();
  const media = new FakeMedia(Number.NaN);
  const pl = createPlayer({ doc: s.doc, media, chapters: CHAPTERS, warnings: WARNINGS, labels: LABELS });
  s.view.append(pl.el);
  assert.equal(pl.el.querySelectorAll('.pp-player__tick').length, 0, 'nothing to place yet');
  media.duration = 80;
  media.dispatchEvent(new Event('durationchange'));
  assert.equal(pl.el.querySelector('input').getAttribute('max'), '80');
  assert.equal(pl.el.querySelectorAll('.pp-player__tick').length, 5);
  assert.equal(pl.el.querySelector('.pp-player__tick--warning').getAttribute('x1'), '31');
  assert.equal(pl.el.querySelector('svg').getAttribute('viewBox'), '0 0 80 2');
});

test('player: a refused play() (autoplay rules) leaves it paused and raises nothing', async () => {
  const p = playerPage();
  p.media.playResult = Promise.reject(new Error('NotAllowedError'));
  p.playBtn.click();
  await flush();
  assert.equal(p.pl.el.getAttribute('data-state'), 'paused');
  assert.equal(p.playBtn.getAttribute('aria-label'), 'Play');
});

test('player: labels are text, never markup; destroy() stops listening to the video', () => {
  const p = playerPage({ warnings: [{ id: 'x', at: 5, label: '<b>big</b>', state: 'open' }] });
  assert.equal(p.pl.el.querySelectorAll('b').length, 0);
  p.pl.destroy();
  p.media.tick(40);
  assert.equal(p.range.value, '0', 'no longer following');
});

test('player: a given video makes a <video> with the source and poster, preloading only its metadata', () => {
  const s = shellDocument();
  const pl = createPlayer({ doc: s.doc, video: { src: '/media/a.mp4', poster: '/media/a.jpg', duration: 80 }, labels: LABELS });
  const v = pl.el.querySelector('video');
  assert.deepEqual(['src', 'poster', 'preload', 'playsinline'].map((a) => v.getAttribute(a)), ['/media/a.mp4', '/media/a.jpg', 'metadata', '']);
  assert.equal(v.hasAttribute('controls'), false);
});

test('player: the playing step stays marked after the checks are replaced (found by the real-browser run)', () => {
  const p = playerPage();
  p.media.tick(25);
  p.pl.setWarnings(WARNINGS.map((w) => ({ ...w, state: 'ok' })));
  const steps = Array.from(p.pl.el.querySelectorAll('.pp-player__chapter'));
  assert.deepEqual(steps.map((b) => b.getAttribute('aria-current')), [null, 'true', null]);
});

test('player: the slider shows the time asked for at once, even when the media cannot seek yet (no metadata), and the media corrects it later', () => {
  const s = shellDocument();
  const media = new FakeMedia();
  let real = 0;
  Object.defineProperty(media, 'currentTime', { get: () => real, set: () => {} }); // a video that has not loaded: it ignores the seek
  const pl = createPlayer({ doc: s.doc, media, chapters: CHAPTERS, warnings: WARNINGS, labels: LABELS });
  s.view.append(pl.el);
  const range = pl.el.querySelector('input');
  pl.el.querySelectorAll('.pp-player__warning')[0].click();
  assert.equal(range.value, '31', 'the slider moved to the check');
  assert.equal(range.getAttribute('aria-valuetext'), '0:31 of 1:20, Step 2');
  assert.equal(pl.el.querySelector('.pp-player__time').textContent, '0:31 / 1:20');
  real = 31;
  media.dispatchEvent(new Event('timeupdate'));
  assert.equal(range.value, '31', 'the media agrees once it can');
  real = 33;
  media.dispatchEvent(new Event('timeupdate'));
  assert.equal(range.value, '33', 'and from then on it leads');
});

test('player: the spoken value has no total while the length is unknown, and gets it when the length arrives', () => {
  const s = shellDocument();
  const media = new FakeMedia(Number.NaN);
  const pl = createPlayer({ doc: s.doc, media, chapters: CHAPTERS, labels: LABELS });
  const range = pl.el.querySelector('input');
  assert.equal(range.getAttribute('aria-valuetext'), '0:00, Step 1');
  media.duration = 94;
  media.dispatchEvent(new Event('durationchange'));
  assert.equal(range.getAttribute('aria-valuetext'), '0:00 of 1:34, Step 1');
});

test('player: while it plays with the slider focused, the spoken value is not rewritten every second; it is written when the step changes, on a seek, and on pause', () => {
  const p = playerPage();
  p.playBtn.click();
  p.range.focus();
  const spoken = () => p.range.getAttribute('aria-valuetext');
  p.media.tick(5);
  p.media.tick(6);
  assert.equal(spoken(), '0:00 of 1:20, Step 1', 'playing and focused: no rewrite (a screen reader would read it every second)');
  assert.equal(p.range.value, '6', 'the thumb still moves');
  assert.equal(p.q('.pp-player__time').textContent, '0:06 / 1:20', 'and so does the time read-out');
  p.media.tick(21);
  assert.equal(spoken(), '0:21 of 1:20, Step 2', 'a new step is worth saying');
  p.media.tick(22);
  assert.equal(spoken(), '0:21 of 1:20, Step 2');
  p.range.value = '45';
  p.range.dispatchEvent(new FakeEvent('input'));
  assert.equal(spoken(), '0:45 of 1:20, Step 2', 'the user moved the slider: say where it is');
  p.media.tick(46);
  assert.equal(spoken(), '0:45 of 1:20, Step 2');
  p.playBtn.focus();
  p.range.focus();
  p.media.pause();
  assert.equal(spoken(), '0:46 of 1:20, Step 2', 'on pause the current time is written');
});

test('player: playing with the slider NOT focused keeps the value current (nobody is listening to it, and AT users may read it any time)', () => {
  const p = playerPage();
  p.playBtn.click();
  p.playBtn.focus();
  p.media.tick(5);
  assert.equal(p.range.getAttribute('aria-valuetext'), '0:05 of 1:20, Step 1');
  p.media.tick(6);
  assert.equal(p.range.getAttribute('aria-valuetext'), '0:06 of 1:20, Step 1');
});

test('player: refuses to start without the words it needs, or without a video', () => {
  const s = shellDocument();
  assert.throws(() => createPlayer({ doc: s.doc, media: new FakeMedia(), labels: { play: 'Play', pause: 'Pause' } }), TypeError, 'the slider needs a name');
  assert.throws(() => createPlayer({ doc: s.doc, media: new FakeMedia(), labels: { play: 'P', pause: 'Q', seek: 'S' } }), TypeError, 'the spoken value needs its "of"');
  assert.throws(() => createPlayer({ doc: s.doc, media: new FakeMedia(), labels: { play: 'P', pause: 'Q', seek: 'S', of: 'of' }, warnings: WARNINGS }), TypeError, 'checks need their labels');
  assert.throws(() => createPlayer({ doc: s.doc, media: new FakeMedia(), labels: { play: 'P', pause: 'Q', seek: 'S', of: 'of' }, chapters: CHAPTERS }), TypeError, 'steps need their label');
  assert.throws(() => createPlayer({ doc: s.doc, labels: LABELS }), TypeError, 'a video or a media element is needed');
});
