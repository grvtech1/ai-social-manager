// Row 6.2: a check that names a second gets "Play it". Which numbers of its sentence are places, what the row shows, and the two seconds the
// player plays. The sentences of the checks come from the server's own code where that is cheap, so a change of their words fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { placesIn } from '../public/v5/features/review/jump.model.js';
import { createJump } from '../public/v5/features/review/jump.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { approveModel, EMPTY_TICKS } from '../public/v5/features/approve/approve.model.js';
import { approveView } from '../public/v5/features/approve/approve.view.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { CHECK_NAMES } from '../public/v5/strings/checks.js';
import { qualityRow } from '../src/qc/media-metrics.js';
import { criticChecks } from '../src/critic/index.js';

const seconds = (sentence) => placesIn(sentence).map((p) => p.t);

test('a place is the number after "at" and the two ends of a stretch', () => {
  assert.deepEqual(seconds('Speech runs right up to the cut at 22.70 s (40 ms); stops dead at 30.10 s (120 ms of speech, then silence).'), [22.7, 30.1]);
  assert.deepEqual(seconds('a black frame at 12.30 s; a stray frame at 14.50 s'), [12.3, 14.5]);
  assert.deepEqual(seconds('Two pictures see-through at once (a double exposure): 3.10 s to 7.30 s.'), [3.1, 7.3]);
  assert.deepEqual(seconds('A white band beside the page: point 2, 14 px at 9.00 s.'), [9]);
  assert.deepEqual(seconds('The first word starts at 1480 ms (target: under 300 ms).'), [1.48], 'a thousandth is a thousandth');
});

test('a bare number is a length, not a place', () => {
  assert.deepEqual(seconds('longest static stretch 4.20 s (3.10 s to 7.30 s); first new visual at 9.50 s.'), [3.1, 7.3, 9.5]);
  for (const sentence of [
    'The longest frozen stretch is 4.2 s (wanted: 3 s or less).',
    'The video is 95 s; Facebook Reels take 90 s at most and no Facebook version was made.',
    '42.3s is outside your 40–60 s target.',
    'chapters must be at least 5 s apart (0:05 to 0:12 is 7 s)',
    'The video is 2.1 s; Instagram Reels run from 3 s to 15 minutes.',
    'No measured light or noise issue detected (voice recorded at -23 LUFS).',
    '1 line(s) of the script are not in the video: "Meet me at 10.00 s sharp" (never said).',
    '', null, undefined, 12,
  ]) assert.deepEqual(seconds(sentence), [], String(sentence));
});

test('at most three, in the order of the video; the start of each stretch comes before the end of one', () => {
  const three = 'longest static stretch 8.00 s (20.00 s to 28.00 s; 3.10 s to 7.30 s; 40.00 s to 44.10 s).';
  assert.deepEqual(seconds(three), [3.1, 20, 40]);
  assert.deepEqual(placesIn(three).map((p) => p.label), ['0:03', '0:20', '0:40']);
  assert.deepEqual(seconds('a stray frame at 1.00 s; a stray frame at 5.00 s; a stray frame at 9.00 s; a stray frame at 13.00 s'), [1, 5, 9]);
});

test('a second place inside the same two seconds gets no button of its own', () => {
  assert.deepEqual(seconds('Audio ends at 22.70 s but video ends at 23.40 s: a difference of 0.70 s (limit 0.3 s).'), [22.7]);
  assert.deepEqual(seconds('Two pictures see-through at once (a double exposure): 22.70 s to 23.10 s; 30.00 s to 30.20 s.'), [22.7, 30]);
});

test('the server still writes its sentences the way they are read here', async () => {
  const fine = { motionMean: 99, motionLow2s: 99, stillRunS: 0, cutsPerMin: 99, blackSeconds: 0, blackFirstAt: null, blackShare: 0, firstChangeS: 0.2 };
  const numbers = (over) => qualityRow({ video: { ok: true, measures: { ...fine, ...over } }, audio: { ok: true, truePeak: -3 }, lane: 'A' });
  assert.deepEqual(seconds(numbers({ blackSeconds: 0.4, blackFirstAt: 12.3, blackShare: 0.02 }).detail), [12.3], 'where the first black picture is, not how long it lasts');
  const still = numbers({ stillRunS: 9.4 });
  assert.equal(still.status, 'warn');
  assert.match(still.detail, /^OK: The first change is at 0\.2 s/m);
  assert.deepEqual(seconds(still.detail), [], 'how long it stands still is no place, and a line that is fine is nothing to look at');
  assert.deepEqual(seconds(numbers({ firstChangeS: 4.2 }).detail), [4.2]);
  assert.deepEqual(seconds(numbers({ stillRunS: 9.4, stillAt: 12.3 }).detail), [12.3], 'where it stands still is one');
  assert.deepEqual(seconds(numbers({ motionLow2s: 1, lowAt: 20 }).detail), [20], 'and where it is dullest');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jump-'));
  try {
    const video = path.join(dir, 'v.mp4');
    fs.writeFileSync(video, 'x');
    const fail = async () => { throw new Error('not measured in this test'); };
    const checks = await criticChecks({ render: { video_path: video, dir, cover_path: null }, timings: { scenes: [{ sceneId: 's1', start: 0, end: 30 }] }, tools: { levels: fail, decodePcm: fail, greyFrames: fail } });
    const stretch = checks.find((c) => c.id === 'critic.static_stretch');
    assert.equal(stretch.status, 'warn');
    assert.deepEqual(seconds(stretch.detail), [0, 30], stretch.detail);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const check = (id, status, detail = '') => ({ id, status, label: 'SERVER-LABEL', detail });
const detail = (checks, over = {}) => ({
  item: { id: 'cnt_1', title: 'A video', state: 'review_required', current_version_id: 'v2' }, version: { id: 'v2', version_no: 3, package: {} },
  render: { id: 'r1', status: 'succeeded' }, qc: { id: 'qc1', render_id: 'r1', result: 'warn', checks }, qcOverridable: ['captions.fit'],
  approvals: [], posts: [], urls: { video: '/files/media/a.mp4', cover: null }, ...over,
});
const page = (checks, over) => String(reviewView(reviewModel(detail(checks, over), { now: 0, tz: 'Asia/Kolkata' }), { slots: [{}] }));

test('Check: the button says where, in the app’s words only; a check without a place and a passed one have none', () => {
  const m = page([
    check('critic.word_ends', 'warn', 'Speech stops dead at 22.70 s (120 ms of speech, then silence).'),
    check('critic.static_stretch', 'warn', 'longest static stretch 4.20 s (3.10 s to 7.30 s).'),
    check('motion.still_run', 'warn', 'The longest frozen stretch is 4.2 s (wanted: 3 s or less).'),
    check('hook.first_change', 'pass', 'The first change is at 0.2 s (wanted: within 0.5 s).'),
  ]);
  const row = (id) => m.match(new RegExp(`<li data-check="${id}"[\\s\\S]*?</li>`))[0];
  assert.match(row('critic.word_ends'), /<button type="button" class="btn sm" data-play="22.7" aria-label="Play it at 0:22: A word may be cut off">.*Play it at 0:22<\/button>/);
  assert.deepEqual([...row('critic.static_stretch').matchAll(/data-play="([\d.]+)"/g)].map((x) => x[1]), ['3.1', '7.3']);
  assert.doesNotMatch(row('motion.still_run'), /button/);
  assert.doesNotMatch(row('hook.first_change'), /button/);
  assert.doesNotMatch(m, /stops dead|static stretch|SERVER|120 ms/, 'never the server’s sentence');
});

test('a check with an id this app does not know is named in general words and can still be played', () => {
  const m = page([check('later.new_check', 'warn', 'A figure or its page is gone since the check, said at 12.40 s.')]);
  assert.match(m, new RegExp(STRINGS.review.unknownCheck));
  assert.match(m, /data-play="12.4"/);
  assert.doesNotMatch(m, /page is gone/);
});

test('without a video file there is nothing to play', () => {
  const checks = [check('critic.word_ends', 'warn', 'Speech stops dead at 22.70 s (120 ms of speech, then silence).')];
  assert.doesNotMatch(page(checks, { urls: {} }), /data-play/);
  assert.doesNotMatch(page(checks, { urls: { video: 'https://elsewhere.example/a.mp4' } }), /data-play/);
});

test('a check in the Approve box has its button beside the tick, outside the label, so a press never ticks it', () => {
  const d = detail([check('critic.cover', 'manual'), check('video.odd', 'manual', 'Look at the picture at 5.00 s.')]);
  const m = String(approveView(approveModel(d, EMPTY_TICKS)));
  assert.match(m, /<\/label><span class="rv-plays"><button type="button" class="btn sm" data-play="5"/);
  assert.equal(m.match(/data-play/g).length, 1);
  assert.equal(m.match(/type="checkbox"/g).length, 2);
  assert.match(m, new RegExp(`I checked it: ${CHECK_NAMES['critic.cover']}<small class="rv-reason">[^<]+</small></span></label>`));
  assert.doesNotMatch(m, /Look at the picture/);
});

/** A player whose clock the test turns: play and pause fire their events at once, a jump fires `seeking`. */
function fakeVideo() {
  const video = new EventTarget();
  let at = 0;
  Object.assign(video, { paused: true, hidden: false, playbackRate: 1, log: [], scrollIntoView() {} });
  Object.defineProperty(video, 'currentTime', { get: () => at, set: (t) => { at = t; video.log.push(['at', t]); video.dispatchEvent(new Event('seeking')); video.dispatchEvent(new Event('seeked')); } });
  video.play = () => { video.paused = false; video.log.push(['play', at]); video.dispatchEvent(new Event('playing')); return Promise.resolve(); };
  video.pause = () => { video.paused = true; video.log.push(['pause', at]); video.dispatchEvent(new Event('pause')); };
  video.run = (t) => { at = t; video.dispatchEvent(new Event('timeupdate')); };
  return video;
}
/** Timers the test fires by hand: `waits` holds the one that is set. */
function handTimers() {
  let set = null;
  return { set: (fn, ms) => { set = { fn, ms }; return set; }, clear: (h) => { if (set === h) set = null; }, wait: () => set?.ms ?? null, fire: () => { const { fn } = set; set = null; fn(); } };
}

test('Play it: from half a second before the place, stopped after two seconds of the video', () => {
  const video = fakeVideo();
  const timers = handTimers();
  createJump({ find: () => video, timers }).play(22.7);
  assert.deepEqual(video.log, [['at', 22.2], ['play', 22.2]]);
  assert.equal(Math.round(timers.wait()), 2000);
  video.run(23.2);
  assert.equal(Math.round(timers.wait()), 1000, 'the rest is counted from where the video is');
  timers.fire(); // the video was held up: it is still at 23.2, so it plays on
  assert.equal(video.paused, false);
  video.run(24.2);
  assert.equal(video.paused, true);
  assert.equal(timers.wait(), null);
});

test('at the very start of the video it starts at the start', () => {
  const video = fakeVideo();
  createJump({ find: () => video, timers: handTimers() }).play(0.2);
  assert.deepEqual(video.log, [['at', 0], ['play', 0]]);
});

test('the stop belongs to that one press: his own pause, his own jump, or another button end it', () => {
  for (const his of [
    (video) => { video.pause(); video.play(); },
    (video) => { video.currentTime = 40; },
    (video, jump) => { jump.forget(); },
  ]) {
    const video = fakeVideo();
    const timers = handTimers();
    const jump = createJump({ find: () => video, timers });
    jump.play(10);
    his(video, jump);
    assert.equal(timers.wait(), null);
    video.run(60);
    assert.equal(video.paused, false, 'the video plays on as he left it');
  }
});

test('a second press starts its own two seconds; no player or a missing file does nothing', () => {
  const video = fakeVideo();
  const timers = handTimers();
  const jump = createJump({ find: () => video, timers });
  jump.play(10);
  video.run(11);
  jump.play(30);
  assert.equal(video.currentTime, 29.5);
  video.run(31.4);
  assert.equal(video.paused, false);
  video.run(31.5);
  assert.equal(video.paused, true);
  const before = video.log.length;
  jump.play(Number.NaN);
  jump.play(-1);
  video.hidden = true;
  jump.play(10);
  assert.equal(video.log.length, before);
  createJump({ find: () => null, timers }).play(3);
});
