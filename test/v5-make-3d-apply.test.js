// App v5 P07 S9 (C3) and M1 (moved out of v5-make-3d.test.js, which keeps the Make screen's 3D shot tests up to the save): a saved full-size shot goes
// into the video. Next: Post reads the server's `canApply`, the confirm strip shows the server's 3D sentence as it is, and Confirm echoes it (confirmThreeD).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { selectedLine } from '../public/v5/features/make/shot.model.js';
import { createActions } from '../public/v5/features/make/make.actions.js';
import { nextState } from '../public/v5/features/make/next.model.js';
import { bandsView } from '../public/v5/features/make/states.view.js';
import { makeApi } from '../public/v5/features/make/make.api.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const times = (text, needle) => text.split(needle).length - 1;
const panelOf = (state, lineId = 'l4', ui = {}) => String(detailView(state, selectedLine(state, lineId), ui));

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

// ---- P07 S9 (C3): a saved full-size shot goes into the video ----
// The server sends `canApply` on a 3D line (true: its saved shot is accepted and can go in; false: not) only while the switch is on. Next: Post reads it,
// the "Preview only" tag of the shot box goes away for a line that can go in, and the confirm strip shows the server's 3D sentence as it is.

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

test('guard (green before and after): with the switch off, or a server that does not say canApply, Next: Post is off for a 3D line with the old sentence naming the shot', () => {
  assert.deepEqual(nextOf((m) => { two()(m); m.shotPromotion = false; return m; }), { can: false, why: OLD_WORDS });
  assert.deepEqual(nextOf((m) => { two({ canApply: true })(m); m.shotPromotion = false; return m; }), { can: false, why: OLD_WORDS }, 'a canApply with the switch off is no claim');
  assert.deepEqual(nextOf(two({ canApply: false }, {})).can, false);
  const phone = nextOf((m) => { two({ canApply: true })(m); m.canWrite = false; return m; });
  assert.deepEqual([phone.can, phone.why], [false, 'Change this at the laptop'], 'the phone says its one line first');
});

test('RED: switch on, a 3D line with no saved shot that can go in: Next: Post is off and names the shot ("Shot 4 has no saved shot that can go into the video."), then on once it can', () => {
  assert.deepEqual(nextOf(two({ canApply: false })), { can: false, why: 'Shot 4 has no saved shot that can go into the video.' });
  assert.deepEqual(nextOf(two({})), { can: false, why: 'Shot 4 has no saved shot that can go into the video.' }, 'canApply not said: not saved');
  assert.deepEqual(nextOf(two({ canApply: true })), { can: true, why: 'This puts the shots into your video.' });
  const many = nextOf((m) => { m.shotPromotion = true; m.lines = m.lines.filter((l) => ['l1', 'l2', 'l4'].includes(l.lineId)); m.shots = m.shots.filter((s) => ['l1', 'l2', 'l4'].includes(s.lineId)); return m; });
  assert.deepEqual(many, { can: false, why: 'Shots 2 and 4 have no saved shot that can go into the video.' });
  const one = nextOf((m) => { m.shotPromotion = true; m.lines = m.lines.filter((l) => ['l1', 'l2', 'l4'].includes(l.lineId)).map((l) => (l.lineId === 'l2' ? { ...l, canApply: true } : l)); m.shots = m.shots.filter((s) => ['l1', 'l2', 'l4'].includes(s.lineId)); return m; });
  assert.deepEqual(one, { can: false, why: 'Shot 4 has no saved shot that can go into the video.' }, 'only the shot that cannot go in is named');
});

test('RED: a 3D line that can go in is ready for Next: Post even when its preview is gone or was never made (the saved shot is what goes in)', () => {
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

test('RED: a 3D line that can go in no longer shows the "Preview only" tag and its hint in the shot box; one that cannot, or the switch off, shows it as today', () => {
  const tag = (change) => { const panel = panelOf(make(change)); return { box: times(textOf(shotBoxOf(panel)), 'Preview only'), hint: times(textOf(shotBoxOf(panel)), 'cannot go into the video yet'), all: times(textOf(panel), 'Preview only') }; };
  const today = tag((m) => m);
  assert.deepEqual([today.box, today.hint], [1, 1], 'today the shot box says it once, with its hint');
  const saved = tag(two({ canApply: true }));
  assert.deepEqual([saved.box, saved.hint], [0, 0], 'it can go into the video now');
  assert.equal(saved.all, today.all - 1, 'the look tile keeps its own tag: it is about the look, not about this line');
  assert.deepEqual(tag(two({ canApply: false })).box, 1);
  assert.deepEqual(tag((m) => { two({ canApply: true })(m); m.shotPromotion = false; return m; }).box, 1, 'the switch off: as today');
  assert.deepEqual(tag(two({ canApply: true }, { state: 'gone', previewUrl: null })).box, 0);
});

/** Your face only (made): Next: Post is on, today and after, so the strip is what is under test, not the gate. */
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
