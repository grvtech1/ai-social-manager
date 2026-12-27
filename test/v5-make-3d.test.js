// App v5 P1D D7 round 3: the Make screen and a 3D shot. The 3D preview is an MP4 on the laptop-only engine route, so it is never an
// <img>: a ready 3D shot shows a visible "Watch the preview" link (new tab, rel noopener), on the phone "Watch it on the laptop.",
// and a full engine queue (the remake answer's state "wait") shows its message and fix on the shot, with the button still usable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { boardView, shotCardView } from '../public/v5/features/make/board.view.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { hasActiveShot, shotCards } from '../public/v5/features/make/board.model.js';
import { optionTiles, selectedLine, sideButtons } from '../public/v5/features/make/shot.model.js';
import { createActions } from '../public/v5/features/make/make.actions.js';
import { makeApi } from '../public/v5/features/make/make.api.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const MOVIE = '/api/engine-reels/preview/job_abc123xyz';
const EVIL = '<img src=x onerror="alert(1)"> & \'quoted\'';
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const withMovie = (m) => { m.shots[3] = { ...m.shots[3], previewUrl: MOVIE }; return m; }; // l4: a 3D shot that is ready
const textOf = (markup) => String(markup).replace(/<\/?a\b[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); // a link inside a sentence adds no space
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

// ---- P06 S4b (C1): the full-size 3D shot ----
// The screen draws what GET /api/content/:id/make says (src/looks/three-d-rows.js): `shotPromotion` (the switch, beside canWrite) and, on a 3D shot
// that has a preview, `master` { state, position, progress, bytes, error } and `saved` { verdict, reason } (neither is sent while the switch is off).

const sha = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const times = (text, needle) => text.split(needle).length - 1;
const panelOf = (state, lineId = 'l4', ui = {}) => String(detailView(state, selectedLine(state, lineId), ui));
const buttonOf = (markup, act) => new RegExp(`<button[^>]*data-act="${act}"[^>]*>[\\s\\S]*?</button>`).exec(markup)?.[0] ?? null;
const openTag = (button) => button.split('>')[0];
const isOff = (button) => /\sdisabled(\s|$)|aria-disabled="true"/.test(openTag(button)); // real disabled (phone) or aria-disabled (a reason shown beside it)
const isDisabled = (button) => /\sdisabled(\s|$)/.test(openTag(button));
const VERIFIED = Object.freeze({ verdict: 'verified', reason: null });
/** l4 (a 3D line whose preview is ready) with the switch on and a master of this state; `extra` = other keys of the shot (saved, fresh, state ...). */
const full = (patch = {}, extra = {}) => (m) => {
  m.shotPromotion = true;
  m.shots[3] = { ...m.shots[3], master: { state: 'none', position: null, progress: null, bytes: null, error: null, ...patch }, saved: null, ...extra };
  return m;
};
const said = (state, lineId = 'l4', ui = {}) => textOf(panelOf(state, lineId, ui));
/** The words of the full-size block alone (the panel has other times and sentences of its own: the look tiles say "about 1 min"). */
const blockOf = (panel) => textOf(/<div class="mk-full">[\s\S]*?<\/div>/.exec(panel)?.[0] ?? '');

// Today's markup of the 3D lines with the switch off, taken on 72b22fd7 before the full-size shot existed (first 16 hex of the sha256).
// The six detail hashes were taken again when a look that cannot be made lost its time badge; that badge was the only difference.
// And again when the looks that cannot be made moved into the "Not ready yet" list (UI3 step 5b); the card hashes did not change.
const TODAY = Object.freeze({
  'laptop:detail:l2': '3864b1423944f51b', 'laptop:card:l2': 'a86cbb31ee0d92d5', 'laptop:detail:l4': 'aaecf6f6a0906154', 'laptop:card:l4': '542e71ce0445bcdc',
  'laptop:detail:l8': '7bbea86f7e7c819b', 'laptop:card:l8': 'dcb9e26323cc3eaf', 'laptop:board': '9ef67e89d325e332',
  'phone:detail:l2': '93225b9342d4d453', 'phone:card:l2': 'a86cbb31ee0d92d5', 'phone:detail:l4': 'e4bd9058889dd219', 'phone:card:l4': '542e71ce0445bcdc',
  'phone:detail:l8': 'ffc1a9f58dba8c02', 'phone:card:l8': 'dcb9e26323cc3eaf', 'phone:board': '9ef67e89d325e332',
});
const NEW_WORDS = Object.freeze(['Not saved yet.', 'Make full-size shot', 'Making the full-size shot.', 'Full-size shot is ready.', 'Save this shot for this line', 'Saved.', 'Wait for the full-size shot to finish.', 'Saving 3D shots is switched off']);

// S12d: on the phone "Change this at the laptop" moved from the end of the side box to its top (next to the disabled buttons). The guard puts that one paragraph back where it was,
// so every other byte of the panel is still pinned to the hash taken before the full-size shot existed.
const LAPTOP_P = '<p class="mk-laptop" role="status">Change this at the laptop</p>';
// P06 repair: the Word or Repair box of a 3D line (test/v5-make-3d-choice.test.js) is taken out the same way: it is the only new markup.
const CHOICE_BOX = /<div class="mk-three">[\s\S]*?<\/div>\s*<p class="mk-why">[^<]*<\/p><\/div>/;
// UI3 G3: "Use my own file" (test/v5-line-tools.test.js) stands on every line now.
const OWN_FILE_BUTTON = /<div class="lf-way"><button type="button" class="btn sm" data-lf="open"[^>]*>Use my own file<\/button><\/div>/;
// Two changes of words, read back as they were: the tag of a look the video cannot hold says "Not in videos yet" (it said two words of the
// builders), and the voice row says "Voice" (a video's voice need not be his clone).
const asBefore = (whole) => laptopLast(whole.replace(CHOICE_BOX, '').replace(OWN_FILE_BUTTON, '').replaceAll('Not in videos yet', 'Preview only').replace('<b>Voice</b>', '<b>Your cloned voice</b>'));
const laptopLast = (panel) => (panel.includes(`<div class="box mk-side">${LAPTOP_P}`)
  ? panel.replace(`<div class="box mk-side">${LAPTOP_P}`, '<div class="box mk-side">').replace(/<\/div><\/section>(\s*)$/, `${LAPTOP_P}</div></section>$1`) : panel);

test('guard (green before and after): with the switch off a 3D line looks exactly as it did, the switch absent or false', () => {
  for (const [name, phone] of [['laptop', false], ['phone', true]]) {
    for (const answer of [(m) => { m.canWrite = !phone; return m; }, (m) => { m.canWrite = !phone; m.shotPromotion = false; return m; }]) {
      const state = make(answer);
      for (const id of ['l2', 'l4', 'l8']) {
        assert.equal(sha(asBefore(panelOf(state, id))), TODAY[`${name}:detail:${id}`], `${name} panel of ${id}`);
        assert.equal(sha(shotCardView(cardOf(state, id), { canWrite: state.canWrite })), TODAY[`${name}:card:${id}`], `${name} card of ${id}`);
      }
      assert.equal(sha(asBefore(String(boardView(state, { selected: 'l4' })))), TODAY[`${name}:board`], `${name} board`);
      const all = [panelOf(state, 'l4'), panelOf(state, 'l8')].map(textOf).join(' ');
      for (const w of NEW_WORDS) assert.ok(!all.includes(w), `"${w}" is not said with the switch off`);
      assert.equal(buttonOf(panelOf(state), 'master'), null);
      assert.equal(buttonOf(panelOf(state), 'promote'), null);
    }
  }
});

test('guard (green before and after): Make it again stays on while the full-size shot is not being made', () => {
  for (const s of ['none', 'ready', 'failed', 'saved', 'gone']) {
    const state = make(full({ state: s }));
    const b = sideButtons(state, selectedLine(state, 'l4')).remake;
    assert.equal(b.disabled, false, s);
    assert.equal(b.reason, '', s);
  }
});

// ---- the data the screen reads ----

test('RED: the data layer keeps the switch (true only when the server says true) and each 3D shot master and saved as plain frozen values', () => {
  assert.equal(make().shotPromotion, false);
  for (const v of ['true', 1, null, {}, [true]]) assert.equal(make((m) => { m.shotPromotion = v; return m; }).shotPromotion, false, JSON.stringify(v));
  const state = make(full({ state: 'making', position: 2, progress: 61.6, bytes: 1234, jobId: 'job_abc123xyz' }, { saved: { verdict: 'stale', reason: 'wrong_text' } }));
  assert.equal(state.shotPromotion, true);
  const l4 = state.shots.find((s) => s.lineId === 'l4');
  assert.deepEqual(l4.master, { state: 'making', position: 2, progress: 62, bytes: 1234, error: null, jobId: 'job_abc123xyz' });
  assert.deepEqual(l4.saved, { verdict: 'stale', reason: 'wrong_text' });
  assert.ok(Object.isFrozen(l4.master) && Object.isFrozen(l4.saved));
  assert.equal(state.shots.find((s) => s.lineId === 'l2').master, null, 'a shot the server sent no master for has none');
  assert.equal(state.shots.find((s) => s.lineId === 'l2').saved, null);
  const failed = make(full({ state: 'failed', error: { message: 'Not enough free memory to render. The app will try again in about 5 minutes.', fix: 'x' } })).shots.find((s) => s.lineId === 'l4');
  assert.deepEqual(failed.master.error, { why: 'busy' }, 'the engine\'s own text is not kept, only the reason it stands for');
  assert.ok(!JSON.stringify(failed.master).includes('5 minutes'));
});

test('RED: a damaged master or saved is no claim: an unknown state is "none", a bad job id and a bad verdict are dropped', () => {
  const state = make(full({ state: 'exploded', progress: 400, position: -3, bytes: 'x', jobId: '../x', error: 'no' }, { saved: { verdict: 'perfect', reason: 7 } }));
  const l4 = state.shots.find((s) => s.lineId === 'l4');
  assert.deepEqual(l4.master, { state: 'none', position: null, progress: null, bytes: null, error: null, jobId: null });
  assert.equal(l4.saved, null);
  const odd = make((m) => { m.shotPromotion = true; m.shots[3] = { ...m.shots[3], master: 'yes', saved: 'yes' }; return m; }).shots.find((s) => s.lineId === 'l4');
  assert.equal(odd.master, null);
  assert.equal(odd.saved, null);
});

// ---- the states and their sentences ----

test('RED: preview only, switch on: "Not saved yet." and a Make full-size shot button; "Not in videos yet" is not said a second time', () => {
  const on = make(full());
  const panel = panelOf(on);
  assert.equal(times(textOf(panel), 'Not saved yet.'), 1);
  const b = buttonOf(panel, 'master');
  assert.ok(b, 'the button is there');
  assert.ok(textOf(b).includes('Make full-size shot'));
  assert.ok(!isOff(b), 'the preview is ready: the button is on');
  const today = times(textOf(panelOf(make())), 'Not in videos yet');
  assert.ok(today >= 1);
  assert.equal(times(textOf(panel), 'Not in videos yet'), today, 'the tag that was there says it; the new line does not');
  assert.equal(buttonOf(panel, 'promote'), null);
});

test('RED: the button is disabled with its reason while the line\'s preview is still being made, never hidden', () => {
  for (const preview of ['queued', 'making', 'paused']) {
    const state = make((m) => { full()(m); m.shots[3] = { ...m.shots[3], state: preview, previewUrl: null }; return m; });
    const panel = panelOf(state);
    const b = buttonOf(panel, 'master');
    assert.ok(b, preview);
    assert.ok(isOff(b), preview);
    assert.ok(textOf(panel).includes('The preview is still being made. Wait for it to finish.'), preview);
    assert.doesNotMatch(panel, /role="alert"/);
  }
});

test('RED: while the full-size shot waits or is made it says so with the place in the queue or the percent, and never guesses minutes', () => {
  const cases = [
    [{ state: 'queued', position: 1 }, 'Next in line'],
    [{ state: 'queued', position: 2 }, '1 job ahead'],
    [{ state: 'queued', position: 4 }, '3 jobs ahead'],
    [{ state: 'making', progress: 62 }, 'Making 62%'],
    [{ state: 'paused' }, 'Waits for the second drive or free space on the main drive.'],
  ];
  for (const [patch, detail] of cases) {
    const panel = panelOf(make(full(patch)));
    const text = textOf(panel);
    assert.equal(times(text, 'Making the full-size shot.'), 1, patch.state);
    assert.ok(text.includes(detail), `${patch.state}: ${detail}`);
    assert.doesNotMatch(blockOf(panel), /few minutes|about \d+ min|\bmin\b/, 'no guessed time');
    for (const act of ['master', 'promote']) assert.equal(buttonOf(panel, act), null, `${patch.state}: no ${act} button`);
  }
});

test('RED: Make it again is disabled with "Wait for the full-size shot to finish." while the full-size shot is queued, made or paused, and no error line shows', () => {
  for (const s of ['queued', 'making', 'paused']) {
    const state = make(full({ state: s, position: 1 }));
    const b = sideButtons(state, selectedLine(state, 'l4')).remake;
    assert.equal(b.disabled, true, s);
    assert.equal(b.reason, 'Wait for the full-size shot to finish.', s);
    const panel = panelOf(state);
    assert.ok(isOff(buttonOf(panel, 'remake')), s);
    assert.ok(textOf(panel).includes('Wait for the full-size shot to finish.'), s);
    assert.doesNotMatch(panel, /role="alert"/, s);
  }
});

// A failed master is drawn as "The full-size shot could not be made." and ONE plain reason, never the engine's own text (it can promise a retry the
// master does not get: one attempt). The reason comes from the error code when the answer carries one, else from the start of the message.
const SPACE = 'Not enough free space on the second drive.';
const BUSY = 'The 3D engine was busy with another job. Try again when it is free.';
const SLOW = 'It took too long and was stopped.';
const FAILED = 'The full-size shot could not be made.';
const FIX_ON_FAILED = 'Try again, or choose another look for this shot.';
const failedLine = (error) => { const state = make(full({ state: 'failed', error })); const panel = panelOf(state); return { panel, text: textOf(panel) }; };
const REASON_SENTENCES = [SPACE, BUSY, SLOW];

test('RED: a failed full-size shot says so, gives the one reason, and shows a visible Try again button (low disk)', () => {
  const { panel, text } = failedLine({ message: 'Not enough free space on D: (100 MB free, needs 900 MB). Plug in D: or free space.', fix: FIX_ON_FAILED });
  assert.equal(times(text, FAILED), 1);
  assert.equal(times(text, SPACE), 1);
  assert.doesNotMatch(blockOf(panel), /D:|MB free|choose another look/, 'the engine\'s own words are not drawn');
  const b = buttonOf(panel, 'master');
  assert.ok(b);
  assert.ok(textOf(b).includes('Try again'));
  assert.ok(!isOff(b));
  assert.equal(buttonOf(panel, 'promote'), null);
});

test('RED: failed because the engine was busy (the render lock or a locked file): the busy sentence and nothing else', () => {
  for (const message of ['Another reel render is using this PC right now. The app will try again in about 5 minutes.', 'A file was in use by another program (often a virus scanner). The app will try again in about 2 minutes.']) {
    const { panel, text } = failedLine({ message, fix: FIX_ON_FAILED });
    assert.equal(times(text, FAILED), 1, message);
    assert.equal(times(text, BUSY), 1, message);
    assert.doesNotMatch(blockOf(panel), /about \d+ minutes|virus|render/i, `${message}: the engine's promise of a retry is not drawn`);
    assert.ok(!text.includes(SPACE) && !text.includes(SLOW), message);
  }
});

test('RED: failed for low memory: the busy sentence, and never "The app will try again in about 5 minutes"', () => {
  const { panel, text } = failedLine({ message: 'Not enough free memory to render (900 MB free, needs 1200 MB). Close other programs. The app will try again in about 5 minutes.', fix: FIX_ON_FAILED });
  assert.equal(times(text, FAILED), 1);
  assert.equal(times(text, BUSY), 1);
  assert.doesNotMatch(panel, /try again in about|about 5 minutes|900 MB|Close other programs/i);
  assert.ok(!text.includes(SPACE) && !text.includes(SLOW));
});

test('RED: failed because it ran too long: the timeout sentence', () => {
  for (const message of ['The reel engine did not finish within 30 minutes, so it was stopped.', 'engine.reels ran longer than 90 min; cancellation requested', 'Time limit exceeded; cancellation requested, waiting for cleanup']) {
    const { panel, text } = failedLine({ message, fix: FIX_ON_FAILED });
    assert.equal(times(text, FAILED), 1, message);
    assert.equal(times(text, SLOW), 1, message);
    assert.ok(!text.includes(SPACE) && !text.includes(BUSY), message);
    assert.doesNotMatch(blockOf(panel), /30 minutes|90 min|cancellation/, message);
  }
});

test('RED: failed for any other reason: only "The full-size shot could not be made." and Try again, no reason sentence and no raw text', () => {
  for (const error of [{ message: 'The reel engine could not be started.', fix: FIX_ON_FAILED }, { message: 'This shot could not be made.', fix: FIX_ON_FAILED }, { message: '', fix: '' }, null]) {
    const { panel, text } = failedLine(error);
    assert.equal(times(text, FAILED), 1, JSON.stringify(error));
    for (const s of REASON_SENTENCES) assert.ok(!text.includes(s), `${JSON.stringify(error)}: ${s}`);
    assert.doesNotMatch(blockOf(panel), /could not be started|This shot could not be made/, 'the raw text is not drawn');
    assert.ok(buttonOf(panel, 'master') && textOf(buttonOf(panel, 'master')).includes('Try again'));
  }
});

test('RED: the error code, when the answer carries one, decides the reason and wins over the message', () => {
  const codes = [
    ['engine_low_disk', SPACE], ['engine_low_memory', BUSY], ['engine_busy', BUSY], ['engine_file_locked', BUSY], ['engine_snapshot_busy', BUSY],
    ['engine_timeout', SLOW], ['job_timeout', SLOW],
  ];
  for (const [code, sentence] of codes) {
    const { text } = failedLine({ code, message: 'Something the engine said.', fix: FIX_ON_FAILED });
    assert.equal(times(text, sentence), 1, code);
    assert.equal(REASON_SENTENCES.filter((s) => text.includes(s)).length, 1, `${code}: exactly one reason`);
  }
  const wins = failedLine({ code: 'engine_timeout', message: 'Not enough free space on D: (1 MB free, needs 9 MB).', fix: '' });
  assert.equal(times(wins.text, SLOW), 1);
  assert.ok(!wins.text.includes(SPACE));
  const unknown = failedLine({ code: 'engine_internal', message: 'The reel job stopped on an unexpected problem (EPERM).', fix: '' });
  for (const s of REASON_SENTENCES) assert.ok(!unknown.text.includes(s), `unknown code: ${s}`);
});

test('RED: a ready full-size shot says so and offers Save this shot for this line', () => {
  const panel = panelOf(make(full({ state: 'ready', bytes: 5000000 })));
  assert.equal(times(textOf(panel), 'Full-size shot is ready.'), 1);
  const b = buttonOf(panel, 'promote');
  assert.ok(b);
  assert.ok(textOf(b).includes('Save this shot for this line'));
  assert.ok(!isOff(b));
  assert.equal(buttonOf(panel, 'master'), null);
});

test('RED: a saved shot that matches says "Saved. It matches your voice."; just saved it says "Saved. Run checks again."; no Out of date line either way', () => {
  const stale = (m) => { full({ state: 'saved' }, { saved: VERIFIED, fresh: 'stale' })(m); return m; };
  const state = make(stale);
  assert.equal(times(said(state), 'Saved. It matches your voice.'), 1);
  assert.doesNotMatch(said(state), /Out of date/);
  assert.doesNotMatch(String(shotCardView(cardOf(state, 'l4'), { canWrite: true })), /Out of date/, 'the card on the board says it once too');
  assert.equal(buttonOf(panelOf(state), 'master'), null);
  assert.equal(buttonOf(panelOf(state), 'promote'), null);
  const justNow = said(state, 'l4', { savedNow: ['l4'] });
  assert.equal(times(justNow, 'Saved. Run checks again.'), 1);
  assert.ok(!justNow.includes('It matches your voice'));
  const other = said(state, 'l4', { savedNow: ['l2'] });
  assert.ok(other.includes('Saved. It matches your voice.'), 'another line saved just now changes nothing here');
  const notSaved = make((m) => { full({}, { fresh: 'stale' })(m); return m; });
  assert.ok(said(notSaved).includes('Out of date'), 'a shot that is not saved keeps the preview\'s own line');
});

const SAME = 'The saved file changed. Make the shot again.';
const MISSING = 'The file is missing. Plug the drive back in, or make the shot again.';
const REASONS = Object.freeze([
  ['digest_mismatch', 'unverified', SAME], ['wrong_size', 'unverified', SAME],
  ['wrong_duration', 'stale', 'Your voice is now longer or shorter than this shot. Make the shot again.'],
  ['wrong_text', 'stale', 'The words of this line changed. Make the shot again.'],
  ['wrong_project', 'unverified', 'This shot belongs to another video.'],
  ['file_missing', 'gone', MISSING], ['not_in_uploads', 'gone', MISSING],
  ['unknown_schema', 'unverified', 'This shot was saved by a newer version of the app. Update the app to use it.'],
  ['proxy_not_master', 'unverified', 'This is only a preview. Make the full-size shot.'],
]);

test('RED: a saved shot the reader does not accept says why in plain words, ends "Your pick is kept.", and can be made again', () => {
  for (const [reason, verdict, sentence] of REASONS) {
    const state = make(full({ state: 'saved' }, { saved: { verdict, reason } }));
    const panel = panelOf(state);
    const text = textOf(panel);
    assert.equal(times(text, `${sentence} Your pick is kept.`), 1, reason);
    assert.ok(!text.includes('It matches your voice'), reason);
    assert.doesNotMatch(text, /digest_mismatch|wrong_size|wrong_duration|wrong_text|wrong_project|file_missing|not_in_uploads|unknown_schema|proxy_not_master/, `${reason}: no code name on screen`);
    const b = buttonOf(panel, 'master');
    assert.ok(b && !isOff(b), `${reason}: Make full-size shot is on`);
  }
  assert.equal(REASONS[0][2], REASONS[1][2], 'wrong_size and digest_mismatch say the same');
});

test('RED: a shot saved for older words (the line shows the job state) still says why it no longer fits', () => {
  const state = make(full({ state: 'none' }, { saved: { verdict: 'stale', reason: 'wrong_text' } }));
  const text = said(state);
  assert.equal(times(text, 'Not saved yet.'), 1);
  assert.equal(times(text, 'The words of this line changed. Make the shot again. Your pick is kept.'), 1);
  assert.ok(buttonOf(panelOf(state), 'master'));
  const making = said(make(full({ state: 'making', progress: 10 }, { saved: { verdict: 'stale', reason: 'wrong_text' } })));
  assert.ok(!making.includes('The words of this line changed'), 'while the new one is being made the old reason is not repeated');
});

test('RED: on a phone Make full-size shot, Save this shot for this line and Try again are disabled, and the one laptop line shows once', () => {
  const cases = [
    ['master', full({ state: 'none' })],
    ['promote', full({ state: 'ready', bytes: 5000000 })],
    ['master', full({ state: 'failed', error: { message: 'It took too long and was stopped.', fix: 'x' } })],
  ];
  for (const [act, change] of cases) {
    const state = make((m) => { change(m); m.canWrite = false; return m; });
    const panel = panelOf(state);
    const b = buttonOf(panel, act);
    assert.ok(b, act);
    assert.ok(isDisabled(b), `${act} is disabled on a phone`);
    const text = textOf(panel);
    assert.equal(times(text, 'Change this at the laptop'), 1, act);
    assert.equal((text.match(/laptop/gi) ?? []).length, 1, `${act}: no other laptop line`);
  }
});

// The server's answer with the switch OFF: a line that has a saved shot carries `saved` and NO `master`; every other line carries neither.
test('RED: switch off and the line already has a saved shot (saved, no master): the one off sentence, and no new button', () => {
  const OFF = 'Saving 3D shots is switched off. Turn it on in Settings, under 3D and paper reels.';
  const off = make((m) => { m.shotPromotion = false; m.shots[3] = { ...m.shots[3], saved: VERIFIED }; return m; });
  const panel = panelOf(off);
  assert.equal(times(textOf(panel), OFF), 1);
  assert.equal(buttonOf(panel, 'master'), null);
  assert.equal(buttonOf(panel, 'promote'), null);
  assert.ok(!said(off, 'l2').includes('Saving 3D shots'), 'a line with no saved shot does not say it');
  assert.ok(!said(make(full({ state: 'saved' }, { saved: VERIFIED }))).includes('Saving 3D shots'), 'with the switch on it is not said');
  const noKey = make((m) => { m.shots[3] = { ...m.shots[3], saved: VERIFIED }; return m; });
  assert.equal(times(said(noKey), OFF), 1, 'a server that sends no shotPromotion at all counts as switched off');
  const stale = make((m) => { m.shotPromotion = false; m.shots[3] = { ...m.shots[3], saved: { verdict: 'stale', reason: 'wrong_text' } }; return m; });
  assert.equal(times(said(stale), OFF), 1, 'a saved shot of older words is still a saved shot');
});

test('guard (green before and after): no state shows a code name, a style attribute or an emoji', () => {
  const states = [full(), full({ state: 'queued', position: 2 }), full({ state: 'making', progress: 5 }), full({ state: 'paused' }), full({ state: 'ready', bytes: 1 }),
    full({ state: 'failed', error: { message: 'It took too long and was stopped.', fix: 'x' } }), full({ state: 'saved' }, { saved: VERIFIED }), full({ state: 'saved' }, { saved: { verdict: 'stale', reason: 'wrong_duration' } })];
  for (const change of states) {
    const panel = panelOf(make(change));
    assert.doesNotMatch(textOf(panel), /shotPromotion|master|promote|shot_job_exists|laptop_only|promotion_off|hash_cap|file_changed/i);
    assert.doesNotMatch(panel, /\sstyle=/i);
    assert.doesNotMatch(panel, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  }
});

test('RED: the page keeps polling while the full-size shot is waiting or being made, even when the preview is ready', () => {
  const settled = (m) => { for (const i of [6, 7]) m.shots[i] = { ...m.shots[i], state: 'ready', previewUrl: '/v5/looks/d3b.jpg' }; return m; };
  assert.equal(hasActiveShot(make(settled)), false, 'nothing is being made');
  for (const s of ['queued', 'making', 'paused']) assert.equal(hasActiveShot(make((m) => full({ state: s })(settled(m)))), true, s);
  for (const s of ['none', 'ready', 'failed', 'saved', 'gone']) assert.equal(hasActiveShot(make((m) => full({ state: s })(settled(m)))), false, s);
});

// ---- the calls and the actions ----

test('RED: the two calls post to the master and promote routes of the line with the version, and the job for a save', async () => {
  const sent = [];
  const calls = makeApi(async (...args) => { sent.push(args); return {}; });
  await calls.master('cnt_1', 'l4', 'ver_1');
  await calls.promote('cnt_1', 'l4', { versionId: 'ver_1', jobId: 'job_abc123xyz' });
  assert.deepEqual(sent, [
    ['POST', '/api/content/cnt_1/shots/l4/master', { versionId: 'ver_1' }],
    ['POST', '/api/content/cnt_1/shots/l4/promote', { versionId: 'ver_1', jobId: 'job_abc123xyz' }],
  ]);
});

test('RED: the route sends the two new buttons to their actions', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/make/make.route.js', import.meta.url), 'utf8');
  assert.match(src, /\bmaster: \(\) => actions\.master\(selectedLine\(ctx\.state, ctx\.ui\.selected\)\.lineId\)/);
  assert.match(src, /\bpromote: \(\) => actions\.promote\(selectedLine\(ctx\.state, ctx\.ui\.selected\)\.lineId\)/);
});

function screenWith(calls, change = (m) => m, ui = {}) {
  const state = make(change);
  const box = { ui: { selected: 'l4', busy: false, error: null, confirm: null, recapture: [], wait: null, session: { changes: [], mixPickId: null }, ...ui } };
  const ctx = {
    id: 'cnt_makefixture01',
    get state() { return state; },
    get ui() { return box.ui; },
    set: (patch) => { box.ui = { ...box.ui, ...patch }; },
    draw: () => {},
    $: () => null,
    go: () => {},
    calls,
    refresher: { wrote() {} },
    poller: { resume() {}, kick() {} },
    refreshAfterChange: async () => {},
  };
  return { box, state, actions: createActions(ctx) };
}
const refusal = (code, message, hint, status = 409) => Object.assign(new Error(message), { code, status, hint });

test('RED: Make full-size shot asks the server with the version; a queued answer clears an earlier wait', async () => {
  const got = [];
  const s = screenWith({ master: async (...a) => { got.push(a); return { shot: { lineId: 'l4', look: '3d', state: 'queued', position: 1, ahead: [] }, job: { id: 'job_abc123xyz', status: 'queued' } }; } }, full(), { wait: { lineId: 'l4', message: 'Busy.', fix: 'Wait.' } });
  assert.equal(typeof s.actions.master, 'function');
  await s.actions.master('l4');
  assert.deepEqual(got, [['cnt_makefixture01', 'l4', 'ver_makefixture01']]);
  assert.equal(s.box.ui.wait, null);
  assert.equal(s.box.ui.error, null);
  assert.equal(s.box.ui.busy, false);
});

test('RED: a full queue is a wait, not a failure: the engine\'s words show under "Waiting for the 3D engine." and the button stays on', async () => {
  const answer = { shot: { lineId: 'l4', look: '3d', state: 'wait', position: null, ahead: [] }, job: null, wait: { message: WAIT.message, fix: WAIT.fix } };
  const s = screenWith({ master: async () => answer }, full());
  await s.actions.master('l4');
  assert.deepEqual(s.box.ui.wait, { lineId: 'l4', message: WAIT.message, fix: WAIT.fix });
  assert.equal(s.box.ui.error, null);
  const panel = panelOf(s.state, 'l4', { wait: s.box.ui.wait });
  const text = textOf(panel);
  assert.ok(text.includes('Waiting for the 3D engine.'));
  assert.ok(text.includes(WAIT.message));
  assert.ok(text.includes(`Fix: ${WAIT.fix}`));
  assert.doesNotMatch(panel, /role="alert"/);
  assert.ok(!isOff(buttonOf(panel, 'master')), 'Make full-size shot can be pressed again');
});

test('RED: a stale tab that gets "already being made" shows that sentence with its Fix once, never "Try again"', async () => {
  const s = screenWith({ master: async () => { throw refusal('shot_job_exists', 'This shot is already being made.', 'Wait for it to finish.'); } }, full());
  await s.actions.master('l4');
  assert.deepEqual(s.box.ui.error, { where: 'shot', message: 'This shot is already being made.', fix: 'Wait for it to finish.' });
  const text = said(s.state, 'l4', { error: s.box.ui.error });
  assert.equal(times(text, 'This shot is already being made. Fix: Wait for it to finish.'), 1);
  assert.doesNotMatch(text, /Try again\. If it keeps failing/);
});

test('RED: a stale phone tab that gets laptop_only shows "Make and save shots at the laptop. Fix: Open the app on the laptop." and never the generic Try again', async () => {
  const s = screenWith({ master: async () => { throw refusal('laptop_only', 'Make and save shots at the laptop.', 'Open the app on the laptop.', 403); }, promote: async () => { throw refusal('laptop_only', 'Make and save shots at the laptop.', 'Open the app on the laptop.', 403); } }, full({ state: 'ready', bytes: 1, jobId: 'job_abc123xyz' }));
  for (const act of ['master', 'promote']) {
    await s.actions[act]('l4');
    const text = said(s.state, 'l4', { error: s.box.ui.error });
    assert.equal(times(text, 'Make and save shots at the laptop. Fix: Open the app on the laptop.'), 1, act);
    assert.doesNotMatch(text, /Try again\. If it keeps failing/, act);
  }
});

test('RED: Save this shot sends the version and the job of the made shot, and a saved answer is remembered for "Saved. Run checks again."', async () => {
  const got = [];
  const s = screenWith({ promote: async (...a) => { got.push(a); return { assetId: 'ast_1', state: 'saved', next: 'Run checks again' }; } }, full({ state: 'ready', bytes: 9, jobId: 'job_abc123xyz' }));
  assert.equal(typeof s.actions.promote, 'function');
  await s.actions.promote('l4');
  assert.deepEqual(got, [['cnt_makefixture01', 'l4', { versionId: 'ver_makefixture01', jobId: 'job_abc123xyz' }]]);
  assert.deepEqual(s.box.ui.savedNow, ['l4']);
  assert.equal(s.box.ui.error, null);
  const after = make(full({ state: 'saved' }, { saved: VERIFIED }));
  assert.ok(said(after, 'l4', { savedNow: s.box.ui.savedNow }).includes('Saved. Run checks again.'));
});

test('RED: when the read does not carry the job id, the one from the answer that queued the full-size shot is used', async () => {
  const got = [];
  const s = screenWith({
    master: async () => ({ shot: { lineId: 'l4', look: '3d', state: 'queued', position: 1, ahead: [] }, job: { id: 'job_abc123xyz', status: 'queued' } }),
    promote: async (...a) => { got.push(a); return { assetId: 'ast_1', state: 'saved', next: 'Run checks again' }; },
  }, full({ state: 'ready', bytes: 9 }));
  await s.actions.master('l4');
  await s.actions.promote('l4');
  assert.equal(got[0][2].jobId, 'job_abc123xyz');
});

test('RED: a refused save (switch turned off meanwhile) shows the server\'s two sentences and is not remembered as saved', async () => {
  const s = screenWith({ promote: async () => { throw refusal('promotion_off', 'Saving 3D shots is switched off.', 'Turn it on in Settings, under 3D and paper reels.'); } }, full({ state: 'ready', bytes: 9, jobId: 'job_abc123xyz' }));
  await s.actions.promote('l4');
  assert.deepEqual(s.box.ui.error, { where: 'shot', message: 'Saving 3D shots is switched off.', fix: 'Turn it on in Settings, under 3D and paper reels.' });
  assert.ok(!(s.box.ui.savedNow ?? []).includes('l4'));
});
