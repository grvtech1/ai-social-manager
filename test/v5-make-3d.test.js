// App v5 P1D D7 round 3: the Make screen and a 3D shot. The 3D preview is an MP4 on the laptop-only engine route, so it is never an
// <img>: a ready 3D shot shows a visible "Watch the preview" link (new tab, rel noopener), on the phone "Watch it on the laptop.",
// and a full engine queue (the remake answer's state "wait") shows its message and fix on the shot, with the button still usable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { boardView, shotCardView } from '../public/v5/features/make/board.view.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { shotCards } from '../public/v5/features/make/board.model.js';
import { optionTiles, selectedLine, sideButtons } from '../public/v5/features/make/shot.model.js';
import { createActions } from '../public/v5/features/make/make.actions.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const MOVIE = '/api/engine-reels/preview/job_abc123xyz';
const EVIL = '<img src=x onerror="alert(1)"> & \'quoted\'';
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const withMovie = (m) => { m.shots[3] = { ...m.shots[3], previewUrl: MOVIE }; return m; }; // l4: a 3D shot that is ready
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const cardOf = (state, lineId) => shotCards(state).find((c) => c.lineId === lineId);
const WATCH = new RegExp(`<a [^>]*href="${MOVIE}"[^>]*>Watch the preview</a>`);

// ---- the address ----

test('the data layer keeps the engine preview apart from pictures: it is movieUrl, never previewUrl', () => {
  const l4 = make(withMovie).shots.find((s) => s.lineId === 'l4');
  assert.equal(l4.previewUrl, null, 'not a picture address');
  assert.equal(l4.movieUrl, MOVIE);
  assert.equal(make().shots.find((s) => s.lineId === 'l4').movieUrl, null, 'a picture address is not a movie');
});

test('only the exact engine preview route of a 3D shot is a movie address; anything else is dropped', () => {
  for (const bad of ['https://evil.example/x.mp4', '//evil.example/x', '/api/engine-reels/jobs/job_abc123xyz', '/api/engine-reels/preview/../x', '/api/engine-reels/preview/job_abc123xyz?x=1', '/api/engine-reels/preview/', '/api/engine-reels/preview/NOPE', 'javascript:alert(1)', 5, null]) {
    const l4 = make((m) => { m.shots[3] = { ...m.shots[3], previewUrl: bad }; return m; }).shots.find((s) => s.lineId === 'l4');
    assert.equal(l4.movieUrl, null, String(bad));
    assert.equal(l4.previewUrl, null, String(bad));
  }
  const notThreeD = make((m) => { m.shots[2] = { ...m.shots[2], previewUrl: MOVIE }; return m; }).shots.find((s) => s.lineId === 'l3');
  assert.equal(notThreeD.movieUrl, null, 'a Real screen shot has no movie');
});

// ---- never a picture ----

test('the card, the tile and the panel never use the movie as a picture', () => {
  const state = make(withMovie);
  const card = cardOf(state, 'l4');
  assert.equal(card.watch, MOVIE);
  assert.notEqual(card.img, MOVIE);
  assert.equal(card.img, '/v5/looks/d3b.jpg', 'the sample frame of the line stays');
  const tiles = optionTiles(state, selectedLine(state, 'l4'));
  assert.ok(tiles.every((t) => t.img !== MOVIE));
  const all = [boardView(state, { selected: 'l4' }), detailView(state, selectedLine(state, 'l4'), {})].map(String).join('');
  assert.doesNotMatch(all, /<img[^>]+engine-reels/);
  assert.doesNotMatch(all, /src="[^"]*engine-reels/);
});

test('only a ready 3D shot has a watch address', () => {
  const state = make(withMovie);
  for (const c of shotCards(state)) assert.equal(c.watch, c.lineId === 'l4' ? MOVIE : null, c.lineId);
  const making = make((m) => { withMovie(m); m.shots[3].state = 'making'; return m; });
  assert.equal(cardOf(making, 'l4').watch, null);
});

// ---- the link ----

test('a ready 3D card shows "Watch the preview": new tab, rel noopener, the link colour, outside the card button', () => {
  const state = make(withMovie);
  const markup = String(shotCardView(cardOf(state, 'l4'), { canWrite: true }));
  assert.match(markup, WATCH);
  const link = WATCH.exec(markup)[0];
  assert.match(link, /target="_blank"/);
  assert.match(link, /rel="noopener"/);
  assert.match(link, /class="[^"]*\blink\b[^"]*"/, 'the --link colour comes from the shared .link class');
  assert.doesNotMatch(link, /style=/);
  const button = /<button[^>]*data-shot=[\s\S]*?<\/button>/.exec(markup)[0];
  assert.ok(!button.includes('<a '), 'a link is never inside the card button');
  assert.doesNotMatch(String(shotCardView(cardOf(make(), 'l4'), { canWrite: true })), /Watch the preview/, 'a 3D shot with only a picture has no link');
});

test('the panel of a ready 3D shot shows the link too', () => {
  const state = make(withMovie);
  assert.match(String(detailView(state, selectedLine(state, 'l4'), {})), WATCH);
  assert.doesNotMatch(String(detailView(state, selectedLine(state, 'l3'), {})), /Watch the preview/);
});

test('on the phone the link is replaced by "Watch it on the laptop." (the preview route is laptop only)', () => {
  const state = make((m) => { withMovie(m); m.canWrite = false; return m; });
  const card = String(shotCardView(cardOf(state, 'l4'), { canWrite: false }));
  const panel = String(detailView(state, selectedLine(state, 'l4'), {}));
  for (const markup of [card, panel]) {
    assert.ok(textOf(markup).includes('Watch it on the laptop.'));
    assert.doesNotMatch(markup, /Watch the preview/);
    assert.doesNotMatch(markup, /engine-reels/);
  }
});

test('no style attribute and no emoji in what was added', () => {
  const state = make(withMovie);
  const markup = [boardView(state, { selected: 'l4' }), detailView(state, selectedLine(state, 'l4'), { wait: { lineId: 'l4', message: 'Busy.', fix: 'Wait.' } })].map(String).join('');
  assert.doesNotMatch(markup, /\sstyle=/i);
  assert.doesNotMatch(markup, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
});

// ---- the wait answer ----

const WAIT = Object.freeze({ lineId: 'l4', message: '3 reel jobs are already waiting or running. Wait for one to finish, or stop one, then try again.', fix: 'Wait for a job to finish, or stop one.' });

test('a wait answer shows its message and its fix on that shot as a visible status, and the button stays usable', () => {
  const state = make();
  const markup = String(detailView(state, selectedLine(state, 'l4'), { wait: WAIT }));
  assert.match(markup, /<p class="mk-wait" role="status">/);
  const words = textOf(markup);
  assert.ok(words.includes('3 reel jobs are already waiting or running.'));
  assert.ok(words.includes('Fix: Wait for a job to finish, or stop one.'));
  assert.doesNotMatch(markup, /role="alert"/, 'it is a wait, not an error');
  assert.match(/<button[^>]*data-act="remake"[^>]*>/.exec(markup)[0], /^(?!.*disabled)/, 'Make it again can be pressed to try again');
  assert.equal(sideButtons(state, selectedLine(state, 'l4')).remake.disabled, false);
});

test('a wait is shown only on the shot it was for, escaped', () => {
  const state = make();
  assert.doesNotMatch(String(detailView(state, selectedLine(state, 'l2'), { wait: WAIT })), /mk-wait/);
  const evil = String(detailView(state, selectedLine(state, 'l4'), { wait: { ...WAIT, message: EVIL, fix: EVIL } }));
  assert.doesNotMatch(evil, /<img src=x/);
  assert.ok(evil.includes('&lt;img src=x'));
});

// ---- the remake action ----

function screen(remake, change = (m) => m) {
  const state = make(change);
  const box = { ui: { selected: 'l4', busy: false, error: null, confirm: null, recapture: [], wait: null, session: { changes: [], mixPickId: null } } };
  const ctx = {
    id: 'cnt_makefixture01',
    get state() { return state; },
    get ui() { return box.ui; },
    set: (patch) => { box.ui = { ...box.ui, ...patch }; },
    draw: () => {},
    $: () => null,
    go: () => {},
    calls: { remake },
    refresher: { wrote() {} },
    poller: { resume() {}, kick() {} },
    refreshAfterChange: async () => {},
  };
  return { box, actions: createActions(ctx) };
}

test('Make it again that gets the wait answer keeps its message and fix in the ui, not in a vanishing error', async () => {
  const answer = { shot: { lineId: 'l4', look: '3d', state: 'wait', position: null, ahead: [] }, job: null, wait: { message: WAIT.message, fix: WAIT.fix } };
  const s = screen(async () => answer);
  await s.actions.remake('l4');
  assert.deepEqual(s.box.ui.wait, { lineId: 'l4', message: WAIT.message, fix: WAIT.fix });
  assert.equal(s.box.ui.error, null);
  assert.equal(s.box.ui.busy, false);
  assert.equal(s.box.ui.remaking, null);
});

test('a good answer clears an earlier wait; the next press starts by clearing it', async () => {
  let answer = { shot: { lineId: 'l4', look: '3d', state: 'wait' }, job: null, wait: { message: 'Busy.', fix: 'Wait.' } };
  const s = screen(async () => answer);
  await s.actions.remake('l4');
  assert.equal(s.box.ui.wait.message, 'Busy.');
  answer = { shot: { lineId: 'l4', look: '3d', state: 'queued', position: 1, ahead: [] }, job: { id: 'job_1', status: 'queued' } };
  await s.actions.remake('l4');
  assert.equal(s.box.ui.wait, null);
});

test('a damaged wait answer still shows a plain wait with a generic fix', async () => {
  const s = screen(async () => ({ shot: { state: 'wait' }, job: null }));
  await s.actions.remake('l4');
  assert.equal(typeof s.box.ui.wait.message, 'string');
  assert.ok(s.box.ui.wait.message.length > 5 && s.box.ui.wait.fix.length > 5);
});

test('"Make the rest" stops at the first wait instead of pressing on the full queue again', async () => {
  const calls = [];
  const notMade = (m) => { for (const i of [1, 3]) m.shots[i] = { ...m.shots[i], state: 'none', previewUrl: null }; return m; }; // two 3D shots not made yet
  const s = screen(async (id, lineId) => { calls.push(lineId); return { shot: { state: 'wait' }, job: null, wait: { message: 'Busy.', fix: 'Wait.' } }; }, notMade);
  await s.actions.makeRest();
  assert.equal(calls.length, 1);
  assert.equal(s.box.ui.wait.message, 'Busy.');
});
