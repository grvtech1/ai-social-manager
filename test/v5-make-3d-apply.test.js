// App v5 P07 S9 (C3) and M1 (moved out of v5-make-3d.test.js, which keeps the Make screen's 3D shot tests up to the save): a saved full-size shot goes
// into the video. Next: Check reads the server's `canApply`, the confirm strip shows the server's 3D sentence as it is, and Confirm echoes it (confirmThreeD).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { optionTiles, selectedLine } from '../public/v5/features/make/shot.model.js';
import { optionsView } from '../public/v5/features/make/options.view.js';
import { createActions } from '../public/v5/features/make/make.actions.js';
import { nextState } from '../public/v5/features/make/next.model.js';
import { bandsView } from '../public/v5/features/make/states.view.js';
import { makeApi } from '../public/v5/features/make/make.api.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const times = (text, needle) => text.split(needle).length - 1;
const panelOf = (state, lineId = 'l4', ui = {}) => String(detailView(state, selectedLine(state, lineId), ui));

function screenWith(calls, change = (m) => m, ui = {}, more = {}) {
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
    ...more,
  };
  return { box, state, actions: createActions(ctx) };
}
const refusal = (code, message, hint, status = 409) => Object.assign(new Error(message), { code, status, hint });

// ---- P07 S9 (C3): a saved full-size shot goes into the video ----
// The server sends `canApply` on a 3D line (true: its saved shot is accepted and can go in; false: not) only while the switch is on. Next: Check reads it,
// the "Not in videos yet" tag of the shot box goes away for a line that can go in, and the confirm strip shows the server's 3D sentence as it is.

const USING_APPROVED = 'Using this 3D shot makes a new version. It needs a new OK.';
const USING_SCHEDULED = 'Using this 3D shot makes a new version. It needs a new OK. Your scheduled post will stop.';
const OLD_WORDS = 'Shot 4 uses 3D title, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.';
/** The video of l1 (Your face, made) and l4 (3D): l4 takes `line` (canApply ...) and `shot` (state ...); the switch is on. */
const two = (line = {}, shot = {}) => (m) => {
  m.shotPromotion = true;
  m.lines = m.lines.filter((l) => ['l1', 'l4'].includes(l.lineId)).map((l) => (l.lineId === 'l4' ? { ...l, ...line } : l));
  m.shots = m.shots.filter((s) => ['l1', 'l4'].includes(s.lineId)).map((s) => (s.lineId === 'l4' ? { ...s, ...shot } : s));
  return m;
};
const nextOf = (change) => { const n = nextState(make(change)); return { can: n.can, why: n.why }; };
const shotBoxOf = (markup) => markup.slice(markup.indexOf('mk-shotbox'), markup.indexOf('mk-optbox'));

test('RED: the data layer keeps the line field canApply only as a true or false from the server; anything else is "not said"', () => {
  const read = (v) => make((m) => { m.lines[3] = { ...m.lines[3], canApply: v }; return m; }).lines.find((l) => l.lineId === 'l4').canApply;
  assert.equal(read(true), true);
  assert.equal(read(false), false);
  for (const odd of ['true', 1, 0, null, {}, [true]]) assert.equal(read(odd), null, JSON.stringify(odd));
  assert.equal(make().lines.find((l) => l.lineId === 'l4').canApply, null, 'a server that sends no canApply');
});

test('guard (green before and after): with the switch off, or a server that does not say canApply, Next: Check is off for a 3D line with the old sentence naming the shot', () => {
  assert.deepEqual(nextOf((m) => { two()(m); m.shotPromotion = false; return m; }), { can: false, why: OLD_WORDS });
  assert.deepEqual(nextOf((m) => { two({ canApply: true })(m); m.shotPromotion = false; return m; }), { can: false, why: OLD_WORDS }, 'a canApply with the switch off is no claim');
  assert.deepEqual(nextOf(two({ canApply: false }, {})).can, false);
  const phone = nextOf((m) => { two({ canApply: true })(m); m.canWrite = false; return m; });
  assert.deepEqual([phone.can, phone.why], [false, 'Change this at the laptop'], 'the phone says its one line first');
});

test('RED: switch on, a 3D line with no saved shot that can go in: Next: Check is off and names the shot ("Shot 4 has no saved shot that can go into the video."), then on once it can', () => {
  assert.deepEqual(nextOf(two({ canApply: false })), { can: false, why: 'Shot 4 has no saved shot that can go into the video.' });
  assert.deepEqual(nextOf(two({})), { can: false, why: 'Shot 4 has no saved shot that can go into the video.' }, 'canApply not said: not saved');
  assert.deepEqual(nextOf(two({ canApply: true })), { can: true, why: 'This puts the shots into your video.' });
  const many = nextOf((m) => { m.shotPromotion = true; m.lines = m.lines.filter((l) => ['l1', 'l2', 'l4'].includes(l.lineId)); m.shots = m.shots.filter((s) => ['l1', 'l2', 'l4'].includes(s.lineId)); return m; });
  assert.deepEqual(many, { can: false, why: 'Shots 2 and 4 have no saved shot that can go into the video.' });
  const one = nextOf((m) => { m.shotPromotion = true; m.lines = m.lines.filter((l) => ['l1', 'l2', 'l4'].includes(l.lineId)).map((l) => (l.lineId === 'l2' ? { ...l, canApply: true } : l)); m.shots = m.shots.filter((s) => ['l1', 'l2', 'l4'].includes(s.lineId)); return m; });
  assert.deepEqual(one, { can: false, why: 'Shot 4 has no saved shot that can go into the video.' }, 'only the shot that cannot go in is named');
});

test('RED: a 3D line that can go in is ready for Next: Check even when its preview is gone or was never made (the saved shot is what goes in)', () => {
  for (const state of ['none', 'gone']) {
    assert.deepEqual(nextOf(two({ canApply: true }, { state, previewUrl: null })), { can: true, why: 'This puts the shots into your video.' }, state);
  }
  assert.equal(nextOf(two({ canApply: true }, { state: 'making', previewUrl: null })).can, false, 'a shot that is being made still waits');
  assert.equal(nextOf(two({ canApply: false }, { state: 'gone', previewUrl: null })).can, false);
});

test('RED (M2): a 3D line that can go in is ready even when its preview failed; only a shot job that is queued, making or paused still waits', () => {
  const failed = { state: 'failed', previewUrl: null, error: { message: 'The shot could not be made.', fix: 'Try again.' } };
  assert.deepEqual(nextOf(two({ canApply: true }, failed)), { can: true, why: 'This puts the shots into your video.' }, 'the preview failed, the saved shot is fine');
  for (const state of ['queued', 'making', 'paused']) assert.equal(nextOf(two({ canApply: true }, { state, previewUrl: null })).can, false, `${state}: the server refuses with shot_job_active`);
  assert.equal(nextOf(two({ canApply: true }, { state: 'ready', previewUrl: '/p.mp4' })).can, true, 'a preview that is made');
  assert.equal(nextOf(two({ canApply: false }, failed)).can, false, 'no saved shot that can go in: a failed preview is still not ready');
  assert.equal(nextOf((m) => { two({ canApply: true }, failed)(m); m.shotPromotion = false; return m; }).can, false, 'the switch off: as today');
});

test('RED: a 3D line that can go in is not named with a line that cannot (Paper drawing): only that one is, with the old sentence', () => {
  const paper = nextOf((m) => { two({ canApply: true })(m); m.lines = [...m.lines, ...FIX.make.lines.filter((l) => l.lineId === 'l5')]; m.shots = [...m.shots, ...FIX.make.shots.filter((s) => s.lineId === 'l5')]; return m; });
  assert.equal(paper.can, false);
  assert.match(paper.why, /^Shot 5 uses Paper drawing, which cannot go into the video yet\./);
});

test('RED: a 3D line that can go in no longer shows the "Not in videos yet" tag and its hint in the shot box; one that cannot, or the switch off, shows it as today', () => {
  const tag = (change) => { const panel = panelOf(make(change)); return { box: times(textOf(shotBoxOf(panel)), 'Not in videos yet'), hint: times(textOf(shotBoxOf(panel)), 'cannot go into the video yet'), all: times(textOf(panel), 'Not in videos yet') }; };
  const today = tag((m) => m);
  assert.deepEqual([today.box, today.hint], [1, 1], 'today the shot box says it once, with its hint');
  const saved = tag(two({ canApply: true }));
  assert.deepEqual([saved.box, saved.hint], [0, 0], 'it can go into the video now');
  assert.equal(saved.all, today.all - 2, 'the shot box and the 3D tile no longer say it (L1); the Paper drawing tile keeps its own tag');
  assert.deepEqual(tag(two({ canApply: false })).box, 1);
  assert.deepEqual(tag((m) => { two({ canApply: true })(m); m.shotPromotion = false; return m; }).box, 1, 'the switch off: as today');
  assert.deepEqual(tag(two({ canApply: true }, { state: 'gone', previewUrl: null })).box, 0);
});

// ---- P07 review L1: the look tile says "Not in videos yet" only when the shot cannot be used ----

/** The markup of the "Show this line as" tile of one look, for line `lineId`. */
const tileMarkup = (state, lineId, key) => String(optionsView(optionTiles(state, selectedLine(state, lineId)))).split('<li ').find((li) => li.includes(`data-look="${key}"`));

test('RED (L1): the 3D tile shows no "Not in videos yet" chip nor its hint when the line\'s saved shot can go in (switch on); a shot that cannot, the switch off, another line or another tile: as today', () => {
  const chip = (change, lineId = 'l4', key = '3d') => { const li = tileMarkup(make(change), lineId, key); return { chip: times(textOf(li), 'Not in videos yet'), hint: times(textOf(li), 'cannot go into the video yet') }; };
  assert.deepEqual(chip((m) => m), { chip: 1, hint: 1 }, 'today: the tile says it once, with its hint');
  assert.deepEqual(chip(two({ canApply: true })), { chip: 0, hint: 0 }, 'ready, in use, the switch on');
  assert.deepEqual(chip(two({ canApply: true }, { state: 'gone', previewUrl: null })), { chip: 0, hint: 0 }, 'the preview is gone: the saved shot is what goes in');
  assert.equal(chip(two({ canApply: false })).chip, 1, 'no saved shot that can go in');
  assert.equal(chip(two({})).chip, 1, 'not said');
  assert.equal(chip((m) => { two({ canApply: true })(m); m.shotPromotion = false; return m; }).chip, 1, 'the switch off');
  assert.equal(chip(two({ canApply: true }), 'l1').chip, 1, 'the 3D tile of a line that does not use 3D: nothing is saved for it');
  assert.equal(chip(two({ canApply: true }), 'l4', 'riso').chip, 1, 'the Paper drawing tile is about Paper drawing: it keeps its tag');
});

// ---- P07 review H3, H4: the board says what the server says (shot-blocks.js) ----

const MEDIA_ONE = 'Shot 4 already shows your own media, so a 3D shot cannot go in. Choose another look for it.';
const MEDIA_TWO = 'Shots 2 and 4 already show your own media, so a 3D shot cannot go in. Choose another look for them.';
const OPENING = 'Shot 1 is the opening, where your face comes first, so a 3D shot cannot go in there. Choose another look for it.';

test('RED (H3, H4): the data layer keeps the line field block only as "media" or "opening"; anything else is null', () => {
  const read = (v) => make((m) => { m.lines[3] = { ...m.lines[3], block: v }; return m; }).lines.find((l) => l.lineId === 'l4').block;
  assert.equal(read('media'), 'media');
  assert.equal(read('opening'), 'opening');
  for (const odd of ['other', true, 1, {}, ['media']]) assert.equal(read(odd), null, JSON.stringify(odd));
  assert.equal(make().lines.find((l) => l.lineId === 'l4').block, null, 'a server that sends no block');
});

test('RED (H3, H4): Next: Check is off with the server\'s own sentence for a 3D line that shows his own media or opens a face-first video, with or without a saved shot, switch on or off', () => {
  assert.deepEqual(nextOf(two({ canApply: false, block: 'media' })), { can: false, why: MEDIA_ONE });
  assert.deepEqual(nextOf(two({ canApply: true, block: 'media' })), { can: false, why: MEDIA_ONE }, 'a block beats a saved shot');
  assert.deepEqual(nextOf((m) => { two({ canApply: false, block: 'media' })(m); m.shotPromotion = false; return m; }), { can: false, why: MEDIA_ONE }, 'the switch off: the same sentence as the server\'s');
  const first = (change) => nextOf((m) => { m.shotPromotion = true; m.lines = m.lines.filter((l) => ['l1', 'l4'].includes(l.lineId)).map((l) => (l.lineId === 'l1' ? { ...l, look: '3d', canApply: false, block: 'opening' } : l)); return change(m); });
  assert.deepEqual(first((m) => m), { can: false, why: OPENING });
  const two24 = nextOf((m) => { m.shotPromotion = true; m.lines = m.lines.filter((l) => ['l1', 'l2', 'l4'].includes(l.lineId)).map((l) => (l.lineId === 'l1' ? l : { ...l, look: '3d', canApply: true, block: 'media' })); return m; });
  assert.deepEqual(two24, { can: false, why: MEDIA_TWO });
  const both = nextOf((m) => { m.shotPromotion = true; m.lines = m.lines.filter((l) => ['l1', 'l4'].includes(l.lineId)).map((l) => ({ ...l, look: '3d', canApply: false, block: l.lineId === 'l1' ? 'opening' : 'media' })); return m; });
  assert.deepEqual(both, { can: false, why: `${MEDIA_ONE} ${OPENING}` }, 'the server\'s order: his media, then the opening');
  assert.deepEqual(nextOf(two({ canApply: true })), { can: true, why: 'This puts the shots into your video.' }, 'no block: as it was');
  assert.equal(nextOf((m) => { m.lines = m.lines.map((l) => (l.lineId === 'l1' ? { ...l, block: 'media' } : l)); return m; }).why.includes('own media'), false, 'a block on a line that is not a 3D line says nothing');
});

/** Your face only (made): Next: Check is on, today and after, so the strip is what is under test, not the gate. */
const onlyFace = (m) => { m.lines = m.lines.filter((l) => l.lineId === 'l1'); m.shots = m.shots.filter((s) => s.lineId === 'l1'); return m; };

test('guard (green before and after): the confirm strip shows the server\'s 3D sentence word for word (approved only; scheduled with or without approval), and none when nothing was asked', async () => {
  for (const message of [USING_APPROVED, USING_SCHEDULED]) {
    const s = screenWith({ apply: async () => { throw refusal('needs_confirm', message, 'Confirm to go on, or leave the looks as they are.'); } }, onlyFace);
    await s.actions.next();
    assert.deepEqual(s.box.ui.confirm, { message, fix: 'Confirm to go on, or leave the looks as they are.' });
    assert.equal(times(textOf(bandsView(s.state, { confirm: s.box.ui.confirm })), message), 1, message);
  }
  const none = screenWith({ apply: async () => ({ versionId: 'ver_2', job: null }) }, onlyFace);
  await none.actions.next();
  assert.equal(none.box.ui.confirm, null, 'neither approved nor scheduled: no strip');
});

// ---- M1: Confirm echoes which sentence he read (confirmThreeD) ----

test('RED: the apply call sends confirmThreeD only when it is true, next to confirm', async () => {
  const sent = [];
  const calls = makeApi(async (method, path, body) => { sent.push(body); return { versionId: 'ver_1', job: null }; });
  const { lines } = make(onlyFace);
  await calls.apply('cnt_1', { lines, confirm: true });
  await calls.apply('cnt_1', { lines, confirm: true, confirmThreeD: false });
  await calls.apply('cnt_1', { lines, confirm: true, confirmThreeD: true });
  assert.deepEqual(sent.map((b) => Object.keys(b).sort()), [['confirm', 'revs'], ['confirm', 'revs'], ['confirm', 'confirmThreeD', 'revs']]);
  assert.equal(sent[2].confirmThreeD, true);
});

/** the screen whose apply call asks once (details as the server sends them), then answers; `got` = what each call was sent */
function askingScreen(details) {
  const got = [];
  const apply = async (id, sent) => {
    got.push(sent);
    if (!sent.confirm) throw Object.assign(refusal('needs_confirm', details.threeD ? USING_SCHEDULED : 'Putting these looks into the video needs a new OK.', 'Confirm to go on, or leave the looks as they are.'), { details });
    return { versionId: 'ver_2', job: null };
  };
  return { got, ...screenWith({ apply }, onlyFace) };
}

test('RED: the 3D question is remembered as the 3D one: Confirm sends confirm: true and confirmThreeD: true, the first call never does', async () => {
  const s = askingScreen({ approved: true, scheduled: true, threeD: true });
  await s.actions.next();
  assert.equal(s.box.ui.confirm.message, USING_SCHEDULED);
  assert.equal(s.got[0].confirm, false);
  assert.notEqual(s.got[0].confirmThreeD, true, 'the first call has nothing to echo');
  await s.actions.apply(true); // the Confirm button
  assert.deepEqual([s.got[1].confirm, s.got[1].confirmThreeD], [true, true]);
  assert.equal(s.box.ui.confirm, null);
});

test('RED: a looks-only question is confirmed as a looks-only one: no echo; and after Cancel a new Next never echoes an old 3D question', async () => {
  const looks = askingScreen({ approved: true, scheduled: false });
  await looks.actions.next();
  assert.deepEqual(looks.box.ui.confirm, { message: 'Putting these looks into the video needs a new OK.', fix: 'Confirm to go on, or leave the looks as they are.' });
  await looks.actions.apply(true);
  assert.deepEqual([looks.got[1].confirm, looks.got[1].confirmThreeD], [true, false]);
  const three = askingScreen({ approved: true, scheduled: false, threeD: true });
  await three.actions.next();
  three.actions.cancelApply();
  await three.actions.next();
  assert.equal(three.got.length, 2);
  assert.equal(three.got[1].confirm, false);
  assert.notEqual(three.got[1].confirmThreeD, true);
});

test('RED: a Confirm to the looks-only question that meets the 3D question (a shot saved meanwhile) shows the 3D question as a question, not as an error; its Confirm echoes', async () => {
  const got = [];
  const apply = async (id, sent) => {
    got.push(sent);
    if (sent.confirmThreeD !== true) throw Object.assign(refusal('needs_confirm', USING_SCHEDULED, 'Confirm to go on, or leave the looks as they are.'), { details: { approved: true, scheduled: true, threeD: true } });
    return { versionId: 'ver_2', job: null };
  };
  const s = screenWith({ apply }, onlyFace, { confirm: { message: 'Putting these looks into the video needs a new OK.', fix: 'Confirm to go on, or leave the looks as they are.' } });
  await s.actions.apply(true); // the looks-only strip was open
  assert.equal(s.box.ui.error, null, 'a question, not an error');
  assert.deepEqual(s.box.ui.confirm, { message: USING_SCHEDULED, fix: 'Confirm to go on, or leave the looks as they are.', threeD: true });
  await s.actions.apply(true);
  assert.deepEqual(got.map((g) => [g.confirm, g.confirmThreeD]), [[true, false], [true, true]]);
  assert.equal(s.box.ui.confirm, null);
});

test('guard (green before and after): a refusal of the 3D Confirm itself is still an error, never a loop of questions', async () => {
  const again = () => Object.assign(refusal('needs_confirm', USING_SCHEDULED, 'Confirm to go on, or leave the looks as they are.'), { details: { approved: true, scheduled: true, threeD: true } });
  const s = screenWith({ apply: async () => { throw again(); } }, onlyFace, { confirm: { message: USING_SCHEDULED, fix: 'x', threeD: true } });
  await s.actions.apply(true);
  assert.equal(s.box.ui.error?.message, USING_SCHEDULED);
  assert.equal(s.box.ui.confirm, null);
});

// ---- P08 C5: "Use a clip from one of my reels" (a clip he made in his own reels, saved to a 3D line) ----
// The server sends `pick` ({ route, url }) and the reader's verdict `saved` on a line whose saved shot is a file he chose (switch on). The line then says what a
// saved shot says (no make steps: the file is already full size), and its reasons ask him to choose the clip again.

const REUSE = 'Use a clip from one of my reels';
const PICK_URL = '/api/content/cnt_makefixture01/clips/ast_pick0001';
const VERIFIED = { verdict: 'verified', reason: null };
/** The 3D line l4 with a pick: `canApply` follows the verdict, as the server's masterReady does. */
const picked = (saved = VERIFIED, line = {}, route = 'stage-range') => two({ canApply: saved.verdict === 'verified', ...line }, { pick: { route, url: PICK_URL }, saved });
const MAKE_STEPS = ['data-act="master"', 'data-act="promote"', 'Make full-size shot', 'Save this shot for this line', 'Full-size shot is ready.', 'Not saved yet.'];

test('RED (C5): the data layer keeps `pick` only for the three pick routes with the address of a made clip, and `saved` for a 3D line with one', () => {
  const read = (pick) => make((m) => { m.shots = m.shots.map((s) => (s.lineId === 'l4' ? { ...s, pick } : s)); return m; }).shots.find((s) => s.lineId === 'l4').pick;
  assert.deepEqual(read({ route: 'stage-range', url: PICK_URL }), { route: 'stage-range', url: PICK_URL });
  for (const odd of [null, {}, 'x', [], { route: '3d-kit', url: PICK_URL }, { route: 'stage-range', url: 'https://example.com/a.mp4' }, { route: 'stage-range', url: '/api/settings' }, { route: 'stage-range' }]) assert.equal(read(odd), null, JSON.stringify(odd));
  assert.equal(make().shots.find((s) => s.lineId === 'l4').pick, null, 'a server that sends none');
});

test('RED (C5): a 3D line shows the button "Use a clip from one of my reels" and the start field (switch on); the phone has both off and the one laptop line once; no other line, and the switch off, show it', () => {
  const panel = (change, lineId = 'l4') => panelOf(make(change), lineId);
  const on = panel(two());
  assert.equal(times(textOf(on), REUSE), 1);
  assert.match(on, /<button[^>]*data-act="reuse"(?![^>]*disabled)[^>]*>/);
  assert.match(on, /<input[^>]*data-reusefrom="l4"/);
  assert.equal(times(textOf(on), 'The clip starts at (seconds)'), 1);
  assert.equal(/\bStage\b/.test(textOf(on)), false, 'the word Stage is never on screen');
  const phone = panel((m) => { two()(m); m.canWrite = false; return m; });
  assert.match(phone, /<button[^>]*data-act="reuse"[^>]* disabled/);
  assert.match(phone, /<input[^>]*data-reusefrom="l4"[^>]* disabled/);
  assert.equal(times(textOf(phone), 'Change this at the laptop'), 1, 'the one line, said once');
  assert.equal(times(textOf(panel((m) => { two()(m); m.shotPromotion = false; return m; })), REUSE), 0, 'the switch off');
  assert.equal(times(textOf(panel(two(), 'l1')), REUSE), 0, 'a Your face line');
  assert.equal(times(textOf(panel(two({ block: 'media' }))), REUSE), 0, 'a line the video would never play a shot on');
});

test('RED (C5): after a pick the line says it is saved and has no make steps; the shot box loses "Not in videos yet"; a pick made this visit says "Run checks again"', () => {
  const ok = panelOf(make(picked()));
  assert.equal(times(textOf(ok), 'Saved. It matches your voice.'), 1);
  for (const gone of MAKE_STEPS) assert.equal(ok.includes(gone), false, gone);
  assert.equal(times(textOf(shotBoxOf(ok)), 'Not in videos yet'), 0, 'it can go into the video');
  assert.equal(times(textOf(panelOf(make(picked()), 'l4', { savedNow: ['l4'] })), 'Saved. Run checks again.'), 1);
  const phone = panelOf(make((m) => { picked()(m); m.canWrite = false; return m; }));
  assert.equal(times(textOf(phone), 'Saved. It matches your voice.'), 1);
  assert.equal(times(textOf(phone), 'Change this at the laptop'), 1);
});

const WHY_CLIP = Object.freeze({
  digest_mismatch: 'The saved file changed. Choose the clip again.',
  wrong_size: 'The saved file changed. Choose the clip again.',
  wrong_duration: 'Your voice is now longer or shorter than this clip. Choose the clip again.',
  wrong_text: 'The words of this line changed. Choose the clip again.',
  wrong_project: 'This clip belongs to another video.',
  file_missing: 'The file is missing. Plug the drive back in, or choose the clip again.',
  not_in_uploads: 'The file is missing. Plug the drive back in, or choose the clip again.',
  unknown_schema: 'This shot was saved by a newer version of the app. Update the app to use it.',
  proxy_not_master: 'This is only a preview. Choose the full-size clip.',
});

test('RED (C5): a pick the reader does not accept says why in the words of "choose the clip again", ends with "Your pick is kept.", keeps "Not in videos yet" and has no make steps', () => {
  for (const [reason, sentence] of Object.entries(WHY_CLIP)) {
    const panel = panelOf(make(picked({ verdict: 'unverified', reason })));
    assert.equal(times(textOf(panel), `${sentence} Your pick is kept.`), 1, reason);
    assert.equal(times(textOf(shotBoxOf(panel)), 'Not in videos yet'), 1, `${reason}: the shot cannot go into the video yet, so the explanation stays`);
    for (const gone of MAKE_STEPS) assert.equal(panel.includes(gone), false, `${reason}: ${gone}`);
    assert.equal(times(textOf(panel), REUSE), 1, `${reason}: the same button chooses it again`);
  }
  const unknown = panelOf(make(picked({ verdict: 'stale', reason: null })));
  assert.equal(times(textOf(unknown), 'The saved file changed. Choose the clip again. Your pick is kept.'), 1, 'a verdict with no reason says the general one');
});

test('RED (C5): the picked clip stays on the card as a link to open, picked, unverified, and after Apply (the line is in the video)', () => {
  const link = (change) => times(String(panelOf(make(change))), `href="${PICK_URL}"`);
  assert.equal(link(picked()), 1);
  assert.equal(link(picked({ verdict: 'stale', reason: 'wrong_duration' })), 1, 'a pick that is not accepted is kept, so it can still be watched');
  assert.equal(link((m) => { picked()(m); m.lines = m.lines.map((l) => (l.lineId === 'l4' ? { ...l, inVideo: true } : l)); return m; }), 1, 'after Apply');
  assert.equal(link(two({ canApply: true })), 0, 'a 3D line with no pick has no such link');
  const phone = panelOf(make((m) => { picked()(m); m.canWrite = false; return m; }));
  assert.equal(phone.includes(`href="${PICK_URL}"`), false, 'the phone does not open it; it says where to watch');
});

test('RED (C5): Next: Check is on for a 3D line whose pick is accepted, and says "no saved shot" for one that is not', () => {
  assert.deepEqual(nextOf(picked()), { can: true, why: 'This puts the shots into your video.' });
  assert.deepEqual(nextOf(picked({ verdict: 'stale', reason: 'wrong_text' })), { can: false, why: 'Shot 4 has no saved shot that can go into the video.' });
});

// the actions: the button asks the chooser (inside the click), checks what he chose, sends it, reads the screen again
const clipFile = new File(['clip-bytes'], 'reel-part.mp4', { type: 'video/mp4' });
const timelineFile = new File(['{"fps":30}'], 'timeline.json', { type: 'application/json' });
const errorOfScreen = (s) => ({ message: s.box.ui.error?.message, fix: s.box.ui.error?.fix });

test('RED (C5): the button sends the clip, its timeline, the script version and the start second; the line is remembered as saved in this visit; nothing is sent when he cancels', async () => {
  const sent = [];
  const asked = [];
  const calls = { reuse: async (id, lineId, body) => { sent.push([id, lineId, body]); return { assetId: 'ast_1', state: 'saved', next: 'Run checks again' }; } };
  const s = screenWith(calls, two(), {}, { choose: async (kind) => { asked.push(kind); return [timelineFile, clipFile]; } });
  s.actions.typeFrom('l4', '12.5');
  await s.actions.reuse('l4');
  assert.deepEqual(asked, ['clip']);
  assert.deepEqual(sent, [['cnt_makefixture01', 'l4', { kind: 'clip', versionId: 'ver_makefixture01', file: clipFile, timeline: timelineFile, fromS: 12.5 }]]);
  assert.deepEqual(s.box.ui.savedNow, ['l4']);
  assert.equal(s.box.ui.error, null);
  const cancelled = screenWith(calls, two(), {}, { choose: async () => [] });
  await cancelled.actions.reuse('l4');
  assert.equal(sent.length, 1, 'no call after a cancel');
  assert.equal(cancelled.box.ui.error, null);
});

test('RED (C5): a clip needs its timeline file chosen with it; two clips, no clip and a start that is not a number are said in plain words with a Fix, and nothing is sent', async () => {
  const sent = [];
  const calls = { reuse: async (...args) => { sent.push(args); return {}; } };
  const FIX_BOTH = 'Choose the clip and its timeline file together.';
  const pick = async (files, from = '0') => {
    const s = screenWith(calls, two(), {}, { choose: async () => files });
    s.actions.typeFrom('l4', from);
    await s.actions.reuse('l4');
    return errorOfScreen(s);
  };
  assert.deepEqual(await pick([clipFile]), { message: 'The timeline file is missing.', fix: FIX_BOTH });
  assert.deepEqual(await pick([timelineFile]), { message: 'The clip is missing.', fix: FIX_BOTH });
  assert.deepEqual(await pick([clipFile, clipFile, timelineFile]), { message: 'Choose one clip and one timeline file.', fix: FIX_BOTH });
  for (const bad of ['abc', '-1', '1e9']) assert.deepEqual(await pick([clipFile, timelineFile], bad), { message: 'Type the start as seconds, like 12 or 12.5.', fix: 'Leave 0 if the clip starts at the beginning of the reel.' }, bad);
  assert.deepEqual(sent, []);
});

test('RED (C5): the server\'s refusal of a pick is shown with its words and its Fix; the phone and a line that is not 3D never open the chooser', async () => {
  const calls = { reuse: async () => { throw refusal('pick_missing', 'This file is missing.', 'Choose another clip.', 422); } };
  const s = screenWith(calls, two(), {}, { choose: async () => [clipFile, timelineFile] });
  await s.actions.reuse('l4');
  assert.deepEqual(errorOfScreen(s), { message: 'This file is missing.', fix: 'Choose another clip.' });
  assert.equal(s.box.ui.savedNow?.includes?.('l4') ?? false, false, 'a refused pick is not remembered as saved');
  let opened = 0;
  const choose = async () => { opened += 1; return [clipFile, timelineFile]; };
  const phone = screenWith(calls, (m) => { two()(m); m.canWrite = false; return m; }, {}, { choose });
  await phone.actions.reuse('l4');
  const face = screenWith(calls, two(), {}, { choose });
  await face.actions.reuse('l1');
  assert.equal(opened, 0);
});

test('RED (C5): the pick call sends the timeline bytes then the clip bytes as one raw body, with the timeline size, the version and the start in the address', async () => {
  const seen = [];
  const calls = makeApi(async (method, path, body, opts) => { seen.push({ method, path, body, opts }); return { state: 'saved' }; });
  await calls.reuse('cnt_1', 'l4', { kind: 'clip', versionId: 'ver_1', file: clipFile, timeline: timelineFile, fromS: 12.5 });
  const one = seen[0];
  const url = new URL(one.path, 'http://app.test');
  assert.deepEqual([one.method, url.pathname, one.opts.raw], ['POST', '/api/content/cnt_1/shots/l4/pick', true]);
  assert.deepEqual(Object.fromEntries(url.searchParams), { kind: 'clip', versionId: 'ver_1', timelineBytes: String(timelineFile.size), from: '12.5' });
  assert.equal(await one.body.text(), '{"fps":30}clip-bytes');
  await calls.reuse('cnt_1', 'l4', { kind: 'clip', versionId: 'ver_1', file: clipFile, timeline: timelineFile, fromS: 0 });
  assert.equal(new URL(seen[1].path, 'http://app.test').searchParams.has('from'), false, 'a start of 0 is not sent');
  await calls.reuse('cnt_1', 'l5', { kind: 'drawing', versionId: 'ver_1', file: clipFile });
  const drawing = new URL(seen[2].path, 'http://app.test');
  assert.deepEqual(Object.fromEntries(drawing.searchParams), { kind: 'drawing', versionId: 'ver_1' });
  assert.equal(await seen[2].body.text(), 'clip-bytes');
  await assert.rejects(() => calls.reuse('cnt_1', 'l4', { kind: 'other', versionId: 'ver_1', file: clipFile }), TypeError);
});

test('RED (C5): the chooser makes one hidden file field per click, asks for the right kinds of file, and gives back the files or nothing', async () => {
  const fields = [];
  const doc = { createElement: (tag) => { const el = { tag, handlers: {}, style: {}, files: [], addEventListener(name, fn) { this.handlers[name] = fn; }, click() { this.clicked = true; }, remove() { this.removed = true; } }; fields.push(el); return el; }, body: { append: (el) => { el.appended = true; } } };
  const { chooseFiles } = await import('../public/v5/features/make/choose-files.js');
  const clip = chooseFiles('clip', doc);
  assert.deepEqual([fields[0].type, fields[0].multiple, fields[0].clicked], ['file', true, true]);
  assert.match(fields[0].accept, /\.mp4/);
  assert.match(fields[0].accept, /\.json/);
  fields[0].files = [clipFile, timelineFile];
  fields[0].handlers.change();
  assert.deepEqual(await clip, [clipFile, timelineFile]);
  assert.equal(fields[0].removed, true, 'the field does not stay on the page');
  const drawing = chooseFiles('drawing', doc);
  assert.equal(fields[1].multiple, false);
  assert.match(fields[1].accept, /\.png/);
  assert.match(fields[1].accept, /\.jpe?g/);
  fields[1].handlers.cancel();
  assert.deepEqual(await drawing, [], 'a cancel is no files');
});

test('reuse opens one chooser and submits one file while the chooser is pending', async () => {
  const picker = Promise.withResolvers();
  let opens = 0;
  let writes = 0;
  const s = screenWith({ reuse: async () => { writes++; } }, two(), {}, { choose: () => { opens++; return picker.promise; } });
  const a = s.actions.reuse('l4');
  const b = s.actions.reuse('l4');
  picker.resolve([timelineFile, clipFile]);
  await Promise.all([a, b]);
  assert.equal(opens, 1);
  assert.equal(writes, 1);
});

// ---- picture plan hold: saved, but no video is being made ----

test('a video kept for his OK on the picture plan does not go to Check: the strip says what it waits for', async () => {
  const went = [];
  const s = screenWith({ apply: async () => ({ versionId: 'ver_2', job: null, waitingFor: 'your OK on the picture plan' }) }, onlyFace, {}, { go: (to) => went.push(to) });
  await s.actions.next();
  assert.deepEqual(went, [], 'Check would find no finished video');
  assert.equal(s.box.ui.error?.message, 'Saved. The video is not being made yet: it waits for your OK on the picture plan.');
  const done = screenWith({ apply: async () => ({ versionId: 'ver_2', job: { id: 'job_1', status: 'queued' } }) }, onlyFace, {}, { go: (to) => went.push(to) });
  await done.actions.next();
  assert.equal(went.length, 1, 'a video that is being made still goes to Check');
});
