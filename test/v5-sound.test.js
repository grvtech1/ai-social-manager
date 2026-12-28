// Music and sound on the Edit screen: the words and commands (pure, each command run through the server's own function), hearing a tune under his voice (a stand-in
// tune, player and clock), and the panel on the real Edit route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import * as M from '../public/v5/features/edit/sound.model.js';
import { videoTime } from '../public/v5/features/edit/clock.model.js';
import { soundPanel } from '../public/v5/features/edit/sound.view.js';
import { HEAR_MS, createHearing } from '../public/v5/features/edit/sound.play.js';
import { soundOn } from '../public/v5/features/edit/controls.model.js';
import { baseProject } from './edit-diff-helpers.js';
import { ID, TAKE_ID, fakeVideo, open, settle } from './v5-edit-route-kit.js';

const run = (pkg, command) => applyEditorCommand({ package: pkg }, command, { takeWords: [], takeLimit: 30 }).project.package;
const TUNES = [
  { id: 'ast_new', name: 'slow_rain.mp3', rights: 'cc', url: '/files/music/a.mp3', platforms: ['youtube', 'instagram'] },
  { id: 'ast_music', name: 'Desk tune.wav', rights: 'owned', url: '/files/music/b.wav', platforms: ['youtube'] },
  { id: 'ast_gone', name: 'old.mp3', rights: 'licensed', url: null, missing: true },
];
const row = (list, id) => list.find((r) => r.id === id);

// ---- the words and the commands ----
test('the tunes: the one in the video first, with its length, whose it is and the only platform it may go to; a file that is gone cannot be heard or used', () => {
  const list = M.tuneRows(TUNES, { now: 'ast_music', lengths: { ast_new: 125 } });
  assert.deepEqual(list.map((r) => r.id), ['ast_music', 'ast_new', 'ast_gone']);
  assert.deepEqual([list[0].name, list[0].about, list[0].now], ['Desk tune', 'Yours, only for YouTube', true]);
  assert.deepEqual([list[1].name, list[1].about], ['slow rain', '2:05, Creative Commons']);
  assert.equal(list[2].url, null);
  assert.equal(M.tuneRows([{ ...TUNES[0], url: 'https://evil.example/a.mp3' }])[0].url, null, 'only this app\'s own files');
  assert.equal(M.tuneRows(TUNES, { now: 'ast_x' })[0].name, 'A tune that is not in your library any more');
  const out = String(soundPanel({ tunes: list, mix: { voice: 0, music: 0, sfx: 0 }, on: { music: true, sfx: true } }));
  assert.match(out, /data-cs="hear:ast_gone"[^>]*disabled/);
  assert.match(out, /data-cs="use:ast_gone"[^>]*disabled/);
  assert.match(out, /data-cs="use:ast_new"[^>]*aria-label="Use this one: slow rain">Use this one</);
  assert.doesNotMatch(out, /data-cs="use:ast_music"/, 'it is in the video');
  assert.match(out, /data-cs="use:"[^>]*>Use this one/);
  assert.match(out, /<details class="fxp-fine cs-more">/, 'fades, effect sounds and pauses are folded away');
});

test('a tune, no music, the fades and the effect sounds are commands the server takes; what is set already sends nothing', () => {
  const pkg = baseProject().package;
  const on = (p) => soundOn(p, {});
  assert.equal(M.useCommand('ast_music', M.tuneNow(pkg, {}, on(pkg))), null);
  const other = run(pkg, M.useCommand('ast_new', 'ast_music'));
  assert.equal(M.tuneNow(other, {}, on(other)), 'ast_new');
  const none = run(pkg, M.useCommand('', 'ast_music'));
  assert.equal(M.tuneNow(none, {}, on(none)), null);
  assert.equal(M.useCommand('', null), null);
  assert.equal(on(run(none, M.useCommand('ast_new', null))).music, true, 'a tune after no music plays again');
  assert.deepEqual(M.fadesOf(pkg, {}), { in: 'short', out: 'short' });
  assert.deepEqual(M.fadesOf(run(pkg, M.fadeCommand('out', 'long', M.fadesOf(pkg, {}))), {}), { in: 'short', out: 'long' });
  assert.equal(M.fadeCommand('in', 'short', { in: 'short' }), null);
  assert.equal(M.fadeCommand('side', 'short', {}), null);
  const quiet = run(pkg, M.sfxCommand('off', on(pkg)));
  assert.equal(on(quiet).sfx, false);
  assert.equal(on(run(quiet, M.sfxCommand('on', on(quiet)))).sfx, true);
  assert.equal(M.sfxCommand('on', on(pkg)), null);
});

test('pauses: shorter, as made and longer round the length of Setup, inside the server\'s limits, each kind on its own', () => {
  const pkg = baseProject().package;
  const settings = { aiEdit: { pauseScale: 0.8 } };
  const base = { ...pkg, takePlan: { ...pkg.takePlan, pauseScale: undefined, pauseScales: undefined } };
  assert.deepEqual(M.pausesNow(base, settings), { face: 'made', broll: 'made' });
  const short = run(base, M.pauseCommand('face', 'short', base, settings));
  assert.equal(short.takePlan.pauseScales.face, 0.6, 'never under the limit');
  assert.deepEqual(M.pausesNow(short, settings), { face: 'short', broll: 'made' });
  assert.deepEqual(M.pausesNow(run(short, M.pauseCommand('face', 'made', short, settings)), settings), { face: 'made', broll: 'made' });
  assert.equal(M.pauseCommand('broll', 'long', base, settings).broll, 1.1);
  assert.equal(M.pauseCommand('face', 'short', short, settings), null);
});

test('the tune runs on the clock of the finished video and goes down only under a word he keeps', () => {
  const doc = { words: [{ i: 0, start: 0, end: 1, kept: true }, { i: 1, start: 1, end: 2, kept: false }, { i: 2, start: 2, end: 4, kept: true }] };
  const clock = { pieces: [{ from: 0, to: 1, at: 0, rate: 1 }, { from: 2, to: 4, at: 1, rate: 2 }] };
  assert.deepEqual([0.5, 1.5, 3, 9].map(videoTime(clock)), [0.5, 1, 1.5, 2]);
  assert.deepEqual([0.5, 1.5, 2, 4].map((t) => M.speaksAt(doc, t)), [true, false, true, false]);
});

// ---- hearing ----
function bench({ ask = async () => ({ gainDb: -20, duckDb: -6 }), pieces = [{ from: 0, to: 3, at: 0, rate: 1 }] } = {}) {
  const log = [];
  let timer = null;
  let at = 0;
  const doc = { words: [{ i: 0, start: 0, end: 1, kept: true }, { i: 1, start: 2, end: 3, kept: true }] };
  const hearing = createHearing({
    ask, state: () => ({ doc, clock: { pieces, end: 3 } }),
    player: { now: () => at, play: () => log.push('play'), stop: () => log.push('stop'), seek: (t) => { at = t; log.push(`seek ${t}`); } },
    onState: (on, bad) => log.push(bad ? 'failed' : on ? `${on.phase} ${on.id}` : 'over'),
    tune: { wake: () => log.push('wake'), load: async (url) => { log.push(`load ${url}`); }, set: (g) => log.push(`level ${g.toFixed(3)}`), play: async (sec) => log.push(`tune ${sec}`), stop: () => log.push('tune off'), close() {} },
    timers: { setTimeout: (fn, ms) => { timer = { fn, ms }; return 1; }, clearTimeout: () => { timer = null; } },
  });
  return { hearing, take: () => log.splice(0), stand: (t) => { at = t; }, timer: () => timer };
}
const A = { id: 'a', url: '/a' };
const B = { id: 'b', url: '/b' };

test('hearing: his edit and the tune start together where the player stands, at the level of the video, lower under a word; after eight seconds both stop and the player goes back', async () => {
  const b = bench();
  b.stand(2.5);
  await b.hearing.hear(A);
  assert.deepEqual(b.take(), ['stop', 'loading a', 'wake', 'load /a', 'level 0.050', 'tune 2.5', 'play', 'playing a']);
  b.hearing.at(2.7);
  assert.deepEqual(b.take(), [], 'still the same word');
  b.hearing.at(3.4);
  assert.deepEqual(b.take(), ['level 0.100'], 'between his words it comes up');
  assert.equal(b.timer().ms, HEAR_MS);
  b.timer().fn();
  assert.deepEqual(b.take(), ['tune off', 'stop', 'seek 2.5', 'over']);
});

test('hearing: another tune starts at the same words; the same press again stops it; his own Pause stops the tune and leaves the player where it is', async () => {
  const b = bench();
  b.stand(1);
  await b.hearing.hear(A);
  b.stand(5);
  b.take();
  await b.hearing.hear(B);
  assert.ok(b.take().includes('tune 1'), 'the words the first one was heard under');
  await b.hearing.hear(B);
  assert.deepEqual(b.take(), ['tune off', 'stop', 'seek 1', 'over']);
  await b.hearing.hear(A);
  b.take();
  b.hearing.playing(false);
  assert.ok(!b.take().some((x) => x.startsWith('seek')));
});

test('hearing: a late answer of a tune he left does nothing; a file that cannot be played says so; a level he moves is heard at once', async () => {
  let answer = null;
  const slow = bench({ ask: () => new Promise((done) => { answer = done; }) });
  const first = slow.hearing.hear(A);
  slow.hearing.stop();
  answer({ gainDb: 0, duckDb: 0 });
  await first;
  assert.ok(!slow.take().some((x) => x.startsWith('tune ') && x !== 'tune off'));
  const bad = bench({ ask: async () => { throw new Error('gone'); } });
  await bad.hearing.hear(A);
  assert.equal(bad.take().at(-1), 'failed');
  let db = -20;
  const live = bench({ ask: async () => ({ gainDb: db, duckDb: 0 }) });
  await live.hearing.hear(A);
  live.take();
  db = -40;
  await live.hearing.refresh();
  assert.deepEqual(live.take(), ['level 0.010']);
});

test('hearing: what he does while the tune is read counts: from the word he pressed, and his own Play lets the tune go', async () => {
  let answer = null;
  const b = bench({ ask: () => new Promise((done) => { answer = () => done({ gainDb: -20, duckDb: -6 }); }) });
  b.stand(0.5);
  const first = b.hearing.hear(A);
  b.stand(2.5);
  answer();
  await first;
  assert.ok(b.take().includes('tune 2.5'));
  b.timer().fn();
  assert.ok(b.take().includes('seek 2.5'));
  const second = b.hearing.hear(A);
  b.take();
  b.hearing.playing(true);
  assert.deepEqual(b.take(), ['tune off', 'over'], 'the player goes on as he wants it');
  answer();
  await second;
  assert.deepEqual(b.take(), []);
});

test('hearing near the end: the video runs out and he is back where he stood; from the very end it starts at the beginning', async () => {
  const b = bench();
  b.stand(2.5);
  await b.hearing.hear(A);
  b.take();
  b.stand(3);
  b.hearing.playing(false);
  assert.ok(b.take().includes('seek 2.5'));
  b.stand(3);
  await b.hearing.hear(B);
  assert.ok(b.take().includes('tune 0'), 'where Play starts');
});

test('hearing at the end of a video whose last part was said first: it starts at the beginning too', async () => {
  const b = bench({ pieces: [{ from: 2, to: 3, at: 0, rate: 1 }, { from: 0, to: 2, at: 1, rate: 1 }] });
  b.stand(1.95);
  await b.hearing.hear(A);
  assert.ok(b.take().includes('tune 0'));
});

// ---- on the route ----
const MEDIA = `/api/editor/media?contentId=${ID}&kind=music`;
async function screen(t, over = {}) {
  let failing = over.failing ?? false;
  const saved = { Audio: globalThis.Audio, AudioContext: globalThis.AudioContext };
  globalThis.Audio = class { constructor() { this.duration = 61; } set src(v) { this.url = v; setImmediate(() => this.onloadedmetadata?.()); } play() { this.on = true; return Promise.resolve(); } pause() { this.on = false; } };
  globalThis.AudioContext = class { constructor() { this.currentTime = 0; this.destination = {}; } resume() {} close() {} createGain() { return { gain: { setTargetAtTime() {} }, connect: (x) => x }; } createMediaElementSource() { return { connect: (x) => x }; } };
  t.after(() => Object.assign(globalThis, saved));
  const video = fakeVideo();
  const p = await open(t, { video, ...over, reads: { [MEDIA]: () => { if (failing) throw new Error('down'); return TUNES; }, [`/api/content/${ID}/editor/music-level?assetId=ast_new&takeId=${TAKE_ID}`]: () => ({ assetId: 'ast_new', gainDb: -20, duckDb: -9 }) } });
  return { ...p, video, mend: () => { failing = false; } };
}
const commands = (p) => p.writes.map((w) => w.body.command);

test('the slip names the tune; the panel lists the library; one press hears a tune, one takes it, Undo is the page\'s own; a double press is one change', async (t) => {
  const p = await screen(t);
  assert.match(p.shown('#e-fold'), /Music and sound<\/b><span>Desk tune/);
  await p.click({ cs: 'open:sound' });
  await settle();
  assert.match(p.shown('#e-cs'), /slow rain<\/b><small>1:01, Creative Commons/);
  await p.click({ cs: 'hear:ast_new' });
  await settle();
  assert.match(p.shown('#e-cs'), /data-cs="hear:ast_new" aria-pressed="true"/);
  assert.equal(p.video.paused, false, 'his voice plays with it');
  assert.equal(p.writes.length, 0, 'hearing changes nothing');
  p.video.pause();
  assert.match(p.shown('#e-cs'), /data-cs="hear:ast_new" aria-pressed="false"/);
  p.hold();
  p.click({ cs: 'use:ast_new' });
  await p.click({ cs: 'use:ast_new' });
  await p.release();
  assert.deepEqual(commands(p), [{ type: 'music.set', assetId: 'ast_new', enabled: true, mute: false }]);
  assert.match(p.shown('#e-fold'), /slow rain/);
  await p.click({ cs: 'use:' });
  assert.match(p.shown('#e-fold'), /No music/);
});

test('closing the panel or leaving the page while a tune plays stops both; the fades, effect sounds and pauses are saved from the folded part', async (t) => {
  const p = await screen(t);
  await p.click({ cs: 'open:sound' });
  await p.click({ cs: 'hear:ast_new' });
  await settle();
  await p.click({ cs: 'close' });
  assert.equal(p.video.paused, true);
  await p.click({ cs: 'open:sound' });
  assert.match(p.shown('#e-cs'), /Effect sounds<\/h3><div class="fxp-ops" role="group" aria-label="Effect sounds">[\s\S]*?<p class="fxp-help">The small sounds/, 'what they are stands under the buttons, as help');
  await p.click({ cs: 'fade:out:long' });
  await p.click({ cs: 'sfx:off' });
  await p.click({ cs: 'pause:broll:long' });
  assert.deepEqual(commands(p).map((c) => c.type), ['music.set', 'sfx.set', 'pauses.set']);
  assert.match(p.shown('#e-cs'), /data-cs="fade:out:long" aria-pressed="true"/);
  assert.match(p.shown('#e-cs'), /data-cs="sfx:off" aria-pressed="true"/);
  await p.click({ cs: 'hear:ast_new' });
  await settle();
  assert.equal(p.video.paused, false);
  p.unmount();
  assert.equal(p.video.paused, true);
});

test('a library that did not load says so, and Try again reads it; a draft of an older version hears but does not change', async (t) => {
  const p = await screen(t, { failing: true });
  await p.click({ cs: 'open:sound' });
  assert.match(p.shown('#e-cs'), /could not be loaded/);
  p.mend();
  await p.click({ cs: 'tunes' });
  await settle();
  assert.match(p.shown('#e-cs'), /slow rain/);
  const old = await screen(t, { stale: true });
  await old.click({ cs: 'open:sound' });
  assert.match(old.shown('#e-cs'), /data-cs="use:ast_new"[^>]*disabled/);
  await old.click({ cs: 'use:ast_new' });
  assert.equal(old.writes.length, 0);
});
