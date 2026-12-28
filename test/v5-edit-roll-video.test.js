// The wrapper round the video element of a video made of several takes (public/v5/features/edit/roll.video.js): the
// page speaks screen time, the element plays the roll. Pure with a pretend element.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoll } from '../public/v5/features/edit/roll.model.js';
import { createRollVideo } from '../public/v5/features/edit/roll.video.js';
import { createPlayer } from '../public/v5/features/edit/edit.player.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { readable } from '../public/v5/features/edit/roll.plan.model.js';
import { TAKES, PKG, ROLL, said } from './v5-edit-roll-fixture.js';

const roll = createRoll({ pkg: PKG, takes: TAKES, roll: ROLL });

/** A <video> that plays as far as it is told to: tick(seconds) moves it on; seeks land at once. */
function pretend(duration = 18.1) {
  const listeners = new Map();
  let time = 0;
  const video = {
    readyState: 4, paused: true, seeking: false, ended: false, playbackRate: 1, src: 'r.mp4', duration, seeks: [],
    get currentTime() { return time; },
    set currentTime(t) { time = t; video.ended = false; video.seeks.push(t); video.emit('seeking'); video.emit('seeked'); },
    addEventListener(type, fn, options) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      options?.signal?.addEventListener('abort', () => listeners.set(type, listeners.get(type).filter((x) => x !== fn)));
    },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) ?? []).filter((x) => x !== fn)); },
    emit(type) { for (const fn of listeners.get(type) ?? []) fn({ type }); },
    play() { video.paused = false; video.emit('play'); return Promise.resolve(); },
    pause() { if (video.paused) return; video.paused = true; video.emit('pause'); },
    run(seconds) {
      if (video.paused) return;
      time = Math.min(duration, time + seconds * video.playbackRate);
      if (time >= duration) { video.ended = true; video.pause(); video.emit('ended'); }
    },
  };
  return video;
}

/** Animation frames by hand. */
function frames() {
  let waiting = new Map();
  let id = 0;
  return {
    requestAnimationFrame(fn) { id += 1; waiting.set(id, fn); return id; },
    cancelAnimationFrame(n) { waiting.delete(n); },
    step() { const now = [...waiting.values()]; waiting = new Map(); for (const fn of now) fn(); },
  };
}

const made = (video = pretend(), clock = frames(), get = () => roll, led = false) => ({ video, clock, v: createRollVideo({ video, roll: get, led, frames: clock }) });
/** The player on it: plays to the end and notes the second of the file in which each part began. */
function playedBy({ video, clock, v }, parts, step = 1 / 60) {
  const said = { began: [], last: 0, playing: false };
  const player = createPlayer({ video: v, parts: () => parts, onState: (p) => { said.playing = p; }, frames: clock, onTime: (t) => { said.last = t; } });
  player.toggle();
  said.began.push({ src: video.src, at: video.currentTime });
  for (let n = 0; n < 6000 && !video.paused; n += 1) {
    const at = video.seeks.length;
    video.run(step);
    clock.step();
    if (video.seeks.length !== at) said.began.push({ src: video.src, at: video.currentTime });
  }
  return said;
}
const at = (i) => roll.take.words[i].start;

test('setting the time finds the piece; reading it gives the screen time back', () => {
  const { video, v } = made();
  v.currentTime = at(14); // said in the first take, third in the video
  assert.ok(Math.abs(video.currentTime - roll.toRoll(at(14))) < 1e-9);
  assert.ok(video.currentTime < ROLL.takes[1].from, 'it plays from the first take');
  assert.ok(Math.abs(v.currentTime - at(14)) < 0.002);
  assert.equal(v.duration, roll.take.seconds);
  assert.equal(v.element, video);
});

test('Play goes over every border without stopping, and the screen clock never jumps back', () => {
  const { video, clock, v } = made();
  const seen = [];
  const states = [];
  v.addEventListener('pause', () => states.push('pause'));
  v.currentTime = at(0);
  v.play();
  for (let n = 0; n < 2000 && !video.paused; n += 1) {
    video.run(1 / 60);
    clock.step();
    seen.push(v.currentTime);
  }
  seen.slice(1).forEach((t, i) => assert.ok(t >= seen[i] - 1e-9, `back at ${i}: ${seen[i]} -> ${t}`));
  assert.ok(seen.at(-1) >= roll.take.words.at(-1).end - 0.05, `reached ${seen.at(-1)}`);
  assert.equal(states.length, 1, 'only the stop at the end of the video');
  assert.ok(video.seeks.length >= roll.pieces.length - 1);
});

test('at the end of a piece it goes to the next one of the video, not to what follows on the roll', () => {
  const { video, clock, v } = made();
  v.currentTime = at(13); // the last word of take B's first sentence; the next piece is back in take A
  v.play();
  for (let n = 0; n < 120 && roll.pieceAt(v.currentTime) === roll.pieceAt(at(13)); n += 1) { video.run(1 / 60); clock.step(); }
  assert.equal(roll.pieceAt(v.currentTime), roll.pieceAt(at(14)));
  assert.ok(video.currentTime < ROLL.takes[1].from, 'back in the first take');
});

test('the roll file ends inside the video: it goes on, and ended is not told until the video ends', () => {
  // the video's last piece stands first on the roll here: put the last take before the others
  const given = { ...ROLL, takes: [{ id: 'tb', from: 0, seconds: 6 }, { id: 'tc', from: 6.033, seconds: 4 }, { id: 'ta', from: 10.066, seconds: 8 }] };
  const other = createRoll({ pkg: PKG, takes: TAKES, roll: given });
  const k = other.pieces.findIndex((p) => p.takeId === 'ta' && p.from === 10); // take A's end is the file's end
  const { video, clock, v } = made(pretend(other.rollEnd(k) - 0.001), frames(), () => other);
  let ends = 0;
  v.addEventListener('ended', () => { ends += 1; });
  v.currentTime = other.pieces[k].at + 0.01;
  v.play();
  for (let n = 0; n < 200 && other.pieceAt(v.currentTime) === k; n += 1) { video.run(1 / 30); clock.step(); }
  assert.equal(other.pieceAt(v.currentTime), k + 1);
  assert.equal(video.paused, false);
  assert.equal(ends, 0);
});

test('the player on the wrapper skips a cut over a border and stops at the last kept word', () => {
  const pkg = { ...PKG, takePlan: { ...PKG.takePlan, wordCuts: [{ takeId: 'tb', ranges: [{ firstWord: 0, lastWord: 1, from: TAKES[1].words[0].start, to: TAKES[1].words[1].end }] }] } };
  const doc = buildDoc({ pkg: readable(pkg, roll), take: roll.take, rules: { long: 0.8, keep: 0.3 } });
  const { last, playing } = playedBy(made(pretend(), frames(), () => roll, true), outputClock(doc, { breaks: new Set(roll.pieces.map((p) => p.first)) }).pieces);
  assert.equal(playing, false);
  const out = doc.lines.find((l) => l.kind === 'dropped'); // "See you soon." stays out
  assert.ok(last < doc.words[out.words[0]].start);
  assert.ok(last >= doc.words[out.words[0] - 1].end - 0.05);
});

test('the player goes from part to part of the video, also a moment outside a piece and back in the recording', () => {
  // The join's parts begin a little before the first word and end after the last one: more of the take than the screen has.
  const [a, b, c] = roll.pieces;
  const part = (p, lead, tail) => ({ from: p.at, to: p.at + p.b - p.a, rate: 1, lead, tail });
  const parts = [part(a, 0.02, 0.2), part(c, 0.05, 0.1), part(b, 0, 0.25)]; // c is said after b
  const world = made(pretend(), frames(), () => roll, true);
  const { began, playing } = playedBy(world, parts);
  assert.equal(playing, false);
  const starts = [a, c, b].map((p, n) => roll.rollStart(roll.pieces.indexOf(p)) - parts[n].lead);
  assert.deepEqual(began.map((x) => Math.round(x.at * 1000) / 1000), [a.a, ...starts.slice(1)].map((t) => Math.round(t * 1000) / 1000), 'Play begins where he stands');
  assert.ok(Math.abs(world.video.currentTime - (roll.rollStart(roll.pieces.indexOf(b)) + b.b - b.a + 0.25)) < 0.02, 'the last part is played to its end');
});

test('a new order of the video keeps the same moment of the same take; loading the file finds it again', () => {
  let current = roll;
  const { video, v } = made(pretend(), frames(), () => current);
  v.currentTime = at(14) + 0.1;
  const moved = { ...PKG, takePlan: { ...PKG.takePlan, lines: [PKG.takePlan.lines[2], ...PKG.takePlan.lines.filter((_, i) => i !== 2)] } };
  current = createRoll({ pkg: moved, takes: TAKES, roll: ROLL });
  const word = current.toWords('ta', 10, 10)[0];
  assert.ok(Math.abs(v.currentTime - (current.take.words[word].start + 0.1)) < 0.01);
  const wanted = v.currentTime;
  video.readyState = 0;
  video.currentTime = 0; // a new file starts at its beginning
  assert.ok(Number.isFinite(v.currentTime));
  video.readyState = 4;
  video.emit('loadedmetadata');
  assert.ok(Math.abs(v.currentTime - wanted) < 0.01, `${v.currentTime} ${wanted}`);
});

test('a time between two pieces stands at the next one: the clock does not go back, and reads what was asked', () => {
  // words that touch, and the second piece of the video stands first in the file
  const takes = [{ id: 'x', words: said([['one', 0], ['two', 0]]) }, { id: 'y', words: said([['three', 0]]) }];
  const line = (id, takeId, start, end) => ({ id, takeId, status: 'kept', start, end });
  const r = createRoll({ pkg: { takePlan: { lines: [line('s:0', 'y', 0.5, 0.8), line('s:1', 'x', 0.8, 1.1), line('s:2', 'x', 0.5, 0.8)] } }, takes, roll: { state: 'ready', url: '/files/uploads/r.mp4', takes: [{ id: 'x', from: 0, seconds: 2 }, { id: 'y', from: 2, seconds: 1 }] } });
  const { video, clock, v } = made(pretend(3), frames(), () => r);
  const [first, second] = r.pieces;
  const gap = second.at - 0.05;
  assert.ok(gap > first.at + first.b - first.a, 'it is between the two');
  v.currentTime = gap;
  assert.ok(Math.abs(video.currentTime - r.rollStart(1)) < 1e-9);
  assert.equal(v.currentTime, gap);
  v.play();
  let last = gap;
  for (let n = 0; n < 20; n += 1) { video.run(1 / 60); clock.step(); assert.ok(v.currentTime >= last - 1e-9, `${last} -> ${v.currentTime}`); last = v.currentTime; }
  assert.equal(r.pieceAt(last), 1);
});

test('the rest is the element\'s own, and a twin element gets the same face', () => {
  const { video, v } = made();
  v.playbackRate = 1.2;
  assert.equal(video.playbackRate, 1.2);
  assert.equal(v.paused, true);
  assert.equal(v.readyState, 4);
  const second = pretend();
  const twin = v.twin(second);
  twin.currentTime = at(10);
  assert.ok(Math.abs(second.currentTime - roll.toRoll(at(10))) < 1e-9);
  assert.equal(twin.element, second);
});

test('after the signal aborts the wrapper no longer listens or draws', () => {
  const video = pretend();
  const clock = frames();
  const stop = new AbortController();
  const v = createRollVideo({ video, roll: () => roll, frames: clock, signal: stop.signal });
  v.currentTime = at(13);
  stop.abort();
  const seeks = video.seeks.length;
  video.play();
  for (let n = 0; n < 100; n += 1) { video.run(1 / 30); clock.step(); }
  assert.equal(video.seeks.length, seeks);
});

const FILES = ['ta', 'tb', 'tc'].map((id) => ({ id, url: `/files/uploads/${id}.mp4`, proxyUrl: null }));
const alone = createRoll({ pkg: PKG, takes: TAKES, roll: { state: 'failed', takes: [] }, files: FILES });

/** As above; a new `src` stops it, without a 'pause' event, and starts it at 0, as a browser does. */
function reloading() {
  const video = pretend();
  let src = alone.url;
  Object.defineProperty(video, 'src', { get: () => src, set: (value) => { src = value; video.paused = true; video.currentTime = 0; } });
  video.getAttribute = () => src;
  return video;
}
const fileOf = (takeId) => `/files/uploads/${takeId}.mp4`;

test('with no preview each piece plays from its take\'s own file, at the take\'s own seconds', () => {
  assert.equal(alone.state, 'ready');
  const { video, v } = made(reloading(), frames(), () => alone);
  for (const i of [14, 0, alone.take.words.length - 1]) {
    v.currentTime = at(i);
    const { takeId, time } = alone.at(at(i));
    assert.equal(video.src, fileOf(takeId));
    assert.ok(Math.abs(video.currentTime - time) < 1e-9, `word ${i} stands at its take's second`);
    assert.ok(Math.abs(v.currentTime - at(i)) < 0.002);
  }
});

test('playing goes from one take\'s file to the next and the clock never goes back', () => {
  const { video, clock, v } = made(reloading(), frames(), () => alone);
  v.play();
  const files = [video.src];
  let last = 0;
  for (let n = 0; n < 2000 && !video.paused; n += 1) {
    video.run(0.04);
    clock.step();
    assert.ok(v.currentTime >= last - 0.002, `${v.currentTime} after ${last}`);
    last = v.currentTime;
    if (video.src !== files.at(-1)) files.push(video.src);
  }
  const wanted = alone.pieces.map((p) => fileOf(p.takeId)).filter((f, i, all) => f !== all[i - 1]);
  assert.deepEqual(files, wanted);
  assert.ok(last > alone.take.seconds - 0.1, 'it reached the end of the video');
});

test('the player goes from one take\'s file to the next by itself', () => {
  const parts = alone.pieces.map((p) => ({ from: p.at, to: p.at + p.b - p.a, rate: 1, lead: 0.03, tail: 0.1 }));
  const { began, playing } = playedBy(made(reloading(), frames(), () => alone, true), parts);
  assert.equal(playing, false);
  assert.deepEqual(began.map((x) => x.src), alone.pieces.map((p) => fileOf(p.takeId)));
  assert.deepEqual(began.map((x) => Math.round(x.at * 100) / 100), alone.pieces.map((p, n) => Math.round((p.a - (n ? 0.03 : 0)) * 100) / 100));
});

test('a take that cannot be played is passed over', () => {
  const { video, v } = made(reloading(), frames(), () => alone);
  v.play();
  const bad = video.src;
  video.emit('error');
  assert.notEqual(video.src, bad);
  assert.equal(video.paused, false, 'it goes on playing');
});

test('no preview and no file of a take: the screen of one take, as before', () => {
  assert.equal(createRoll({ pkg: PKG, takes: TAKES, roll: { state: 'failed', takes: [] }, files: FILES.slice(0, 1) }), null);
});
