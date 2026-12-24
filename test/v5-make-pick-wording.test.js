// P08 S12d: what the real-browser run and the review of S12c found on the Make screen, in the models and views (no browser here).
// 5  Next: Check names "Use my own Paper drawing" where that pick is possible
// 6  a picked Paper drawing: no "Make it again", one calm sentence
// 7  a saved clip pick says where it starts, read from the saved pick, not from the field
// 8  a line over 15 s says "too long" once, and "Make full-size shot" is off with a reason in words
// 10 on the phone "Change this at the laptop" sits at the top of the card, next to the disabled buttons
// 14 a line with a block is never made again from the screen ("Make the rest" skips it, "Make it again" is off) - an AI clip run costs money
// 16 the headline never says "All 8 shots ready" above a Next: Check that is off (the same decision, counted)
// 17 a Real screen line that plays a recording says "a screen recording"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { blockedSentence, nextState } from '../public/v5/features/make/next.model.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { headView } from '../public/v5/features/make/make.view.js';
import { heavyNotMade, readout } from '../public/v5/features/make/board.model.js';
import { selectedLine, sideButtons } from '../public/v5/features/make/shot.model.js';
import { unsupportedMessage } from '../src/looks/apply-looks.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const PICK_URL = '/api/content/cnt_makefixture01/clips/ast_draw0001';
const VERIFIED = { verdict: 'verified', reason: null };
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const times = (text, needle) => text.split(needle).length - 1;
const build = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
/** The video of l1 (Your face), l4 (3D) and l5 (Paper drawing); the switch is on. `edit(line)` and `shotEdit(shot)` change l4 or l5 (by id); `change` the whole answer. */
const three = ({ l4 = {}, l5 = {}, s4 = {}, s5 = {} } = {}, change = (m) => m) => build((m) => {
  m.shotPromotion = true;
  const keep = ['l1', 'l4', 'l5'];
  m.lines = m.lines.filter((l) => keep.includes(l.lineId)).map((l) => (l.lineId === 'l4' ? { ...l, ...l4 } : l.lineId === 'l5' ? { ...l, ...l5 } : l));
  m.shots = m.shots.filter((s) => keep.includes(s.lineId)).map((s) => (s.lineId === 'l4' ? { ...s, ...s4 } : s.lineId === 'l5' ? { ...s, ...s5 } : s));
  return change(m);
});
const panelOf = (state, lineId = 'l5') => String(detailView(state, selectedLine(state, lineId), {}));
const only = (state, lineId) => nextState({ ...state, lines: state.lines.filter((l) => l.lineId === lineId), shots: state.shots.filter((s) => s.lineId === lineId) });

// ---- 5 · Next: Check names the button ----

const CANNOT_PAPER = 'Shot 5 uses Paper drawing, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.';

test('5: Next: Check for a Paper line with no drawing says the button: one short added clause', () => {
  assert.equal(only(three(), 'l5').why, `${CANNOT_PAPER} Or press "Use my own Paper drawing".`);
});

test('5: no clause where the pick is not possible: the switch is off, a line over 15 seconds, several lines, or a look that has no such button', () => {
  assert.equal(only(three({}, (m) => { m.shotPromotion = false; return m; }), 'l5').why, CANNOT_PAPER);
  assert.equal(only(three({ l5: { long3d: true } }), 'l5').why, CANNOT_PAPER);
  const many = nextState(three({}, (m) => { m.lines = m.lines.map((l) => (l.lineId === 'l1' ? { ...l, look: 'riso' } : l)); return m; }));
  assert.match(many.why, /^Shots 1 and 5 use looks that cannot go into the video yet\./);
  assert.equal(many.why.includes('Or press'), false, many.why);
  assert.equal(only(three(), 'l1').why.includes('Or press'), false);
});

// ---- 6 · a picked Paper drawing ----

const CALM = 'Your own drawing goes in as it is. Choose another one to change it.';
const MAKE_AGAIN = 'Make it again';
const EACH = 'Each change remakes the Paper drawings for the whole video (one run).';
const MAKES = 'Makes the Paper drawings for the whole video (one run)';
const pickedPaper = (route = 'riso-still', saved = VERIFIED) => three({ l5: { canApply: saved.verdict === 'verified' }, s5: { pick: { route, url: PICK_URL }, saved } });

test('6: a picked Paper drawing has no "Make it again" and says one calm sentence, for a still and for a drawing video', () => {
  for (const route of ['riso-still', 'riso-segment']) {
    const panel = panelOf(pickedPaper(route));
    assert.equal(/data-act="remake"/.test(panel), false, route);
    assert.equal(times(textOf(panel), MAKE_AGAIN), 0, route);
    assert.equal(times(textOf(panel), CALM), 1, route);
    assert.equal(times(textOf(panel), EACH), 0, route);
    assert.equal(times(textOf(panel), MAKES), 0, route);
  }
  const unaccepted = panelOf(pickedPaper('riso-still', { verdict: 'unverified', reason: 'digest_mismatch' }));
  assert.equal(/data-act="remake"/.test(unaccepted), false, 'a pick the reader does not accept is chosen again, not made again');
});

test('6: a Paper line with no pick is as it was: the button and both sentences', () => {
  const panel = panelOf(three());
  assert.match(panel, /data-act="remake"/);
  assert.equal(times(textOf(panel), EACH), 1);
  assert.equal(times(textOf(panel), MAKES), 1);
  assert.equal(times(textOf(panel), CALM), 0);
  const b = sideButtons(three(), selectedLine(three(), 'l5'), {});
  assert.notEqual(b.remake.hidden, true);
});

test('6: the model says it: a picked Paper line hides the remake button, has the calm note and no make note', () => {
  const state = pickedPaper();
  const b = sideButtons(state, selectedLine(state, 'l5'), {});
  assert.deepEqual([b.remake.hidden, b.note, b.makeNote], [true, CALM, '']);
});

// ---- 7 · where a saved clip starts ----

const pickedClip = (from, saved = VERIFIED) => three({ l4: { canApply: saved.verdict === 'verified' }, s4: { pick: { route: 'stage-range', url: PICK_URL, ...(from === undefined ? {} : { from }) }, saved } });
const STARTS = (s) => `Starts at ${s} s of your reel.`;

test('7: a saved clip pick says where it starts, once, from the saved pick', () => {
  assert.equal(pickedClip(1.5).shots.find((s) => s.lineId === 'l4').pick.from, 1.5, 'the data layer keeps it');
  assert.equal(times(textOf(panelOf(pickedClip(1.5), 'l4')), STARTS(1.5)), 1);
  assert.equal(times(textOf(panelOf(pickedClip(0), 'l4')), STARTS(0)), 1, '0 is said');
  assert.equal(times(textOf(panelOf(pickedClip(12), 'l4')), STARTS(12)), 1);
});

test('7: nothing is said when the start is not known, the pick is not accepted, or the pick is a drawing', () => {
  assert.equal(times(textOf(panelOf(pickedClip(undefined), 'l4')), 'Starts at'), 0);
  assert.equal(times(textOf(panelOf(pickedClip(1.5, { verdict: 'unverified', reason: 'wrong_duration' }), 'l4')), 'Starts at'), 0);
  assert.equal(times(textOf(panelOf(pickedPaper())), 'Starts at'), 0);
  const odd = three({ s4: { pick: { route: 'stage-range', url: PICK_URL, from: -2 }, saved: VERIFIED } });
  assert.equal(odd.shots.find((s) => s.lineId === 'l4').pick.from, undefined, 'a negative or damaged start is dropped');
});

// ---- 8 · a line over 15 seconds ----

const LONG_3D = 'This line is too long for a 3D shot (more than 15 seconds).';
const TOO_LONG = 'This line is too long to use a clip or a drawing (more than 15 seconds). Split it into two lines in the script.';
const longThree = (switchOn = true) => three({ l4: { long3d: true }, s4: { master: { state: 'none', position: null, progress: null, bytes: null, error: null }, saved: null } }, (m) => { m.shotPromotion = switchOn; return m; });
const describedBy = (panel, act) => {
  const id = new RegExp(`<button[^>]*data-act="${act}"[^>]*aria-describedby="([^"]+)"`).exec(panel)?.[1];
  const text = id ? new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</p>`).exec(panel)?.[1] : null;
  return { id, text: text ? textOf(text).trim() : null };
};

test('8: a 3D line over 15 seconds says "too long" once in the whole panel (the tile, the remake reason and the pick note are one sentence), with the one that says what to do', () => {
  const panel = panelOf(longThree(), 'l4');
  assert.equal(times(textOf(panel), 'too long'), 1, textOf(panel));
  assert.equal(times(textOf(panel), TOO_LONG), 1);
  assert.equal(times(textOf(panel), LONG_3D), 0);
});

test('8: "Make full-size shot" and "Make it again" are off for it, and each points at that sentence', () => {
  const panel = panelOf(longThree(), 'l4');
  assert.match(panel, /<button[^>]*data-act="master"[^>]* disabled/);
  assert.match(panel, /<button[^>]*data-act="remake"[^>]*(aria-disabled="true"| disabled)/);
  assert.equal(describedBy(panel, 'master').text, TOO_LONG);
  assert.equal(describedBy(panel, 'remake').text, TOO_LONG);
});

test('8: with the switch off the one sentence is the 3D one, once; a line that is not 3D keeps its tile reason', () => {
  const off = textOf(panelOf(longThree(false), 'l4'));
  assert.equal(times(off, 'too long'), 1, off);
  assert.equal(times(off, LONG_3D), 1);
  const face = build((m) => { m.lines = m.lines.map((l) => (l.lineId === 'l1' ? { ...l, long3d: true } : l)); return m; });
  assert.equal(times(textOf(panelOf(face, 'l1')), LONG_3D), 1, 'the dimmed 3D tile still says why');
});

test('8: a 3D line that is not long keeps its enabled make button', () => {
  const state = three({ s4: { master: { state: 'none', position: null, progress: null, bytes: null, error: null }, saved: null } });
  const panel = panelOf(state, 'l4');
  assert.match(panel, /<button[^>]*data-act="master"(?![^>]* disabled)/);
});

// ---- 10 · the laptop sentence sits with the disabled buttons ----

test('10: on the phone "Change this at the laptop" is the first thing in the side box, before every disabled button, once', () => {
  const phone = (m) => { m.canWrite = false; return m; };
  for (const lineId of ['l4', 'l5']) {
    const panel = panelOf(three({}, phone), lineId);
    const side = panel.slice(panel.indexOf('mk-side'));
    assert.equal(times(textOf(panel), 'Change this at the laptop'), 1, lineId);
    assert.ok(side.indexOf('mk-laptop') < side.indexOf('<button'), `${lineId}: the sentence comes before the first button`);
  }
});

// ---- 14 · a line with a block is not made from the screen ----

const clipLine = (m, block = 'media') => {
  m.availability.clip = { available: true, reason: '', fix: '', waits: 'none' };
  m.lines = m.lines.map((l) => (l.n === 4 ? { ...l, look: 'clip', block, source: 'owner' } : l));
  m.shots = m.shots.map((s) => (s.lineId === 'l4' ? { ...s, look: 'clip', state: 'none', previewUrl: null, needsShot: false } : s));
  return m;
};
const MEDIA_CLIP = 'Shot 4 already shows your own media, so an AI clip cannot go in. Choose another look for it.';

test('14: "Make the rest" skips a line with a block (an AI clip run costs money for a clip the video never plays); a line without one is still offered', () => {
  const blocked = build((m) => clipLine(m));
  assert.deepEqual(heavyNotMade(blocked).map((c) => c.lineId).filter((id) => id === 'l4'), []);
  const clear = build((m) => clipLine(m, null));
  assert.equal(clear.lines[3].block, null);
  assert.deepEqual(heavyNotMade(clear).map((c) => c.lineId).filter((id) => id === 'l4'), ['l4'], 'the same line with no block is offered');
  assert.equal(/data-act="rest"/.test(String(headView(build((m) => { clipLine(m); m.lines = m.lines.filter((l) => l.n === 4); m.shots = m.shots.filter((s) => s.lineId === 'l4'); return m; })))), false, 'no "Make the rest" button for it');
});

test('14: "Make it again" is off for a line with a block, with the block sentence once (the pick note and the button reason are one paragraph)', () => {
  const state = build((m) => clipLine(m));
  const line = selectedLine(state, 'l4');
  const b = sideButtons(state, line, {});
  assert.deepEqual([b.remake.disabled, b.remake.reason], [true, MEDIA_CLIP]);
  const panel = panelOf(state, 'l4');
  assert.match(panel, /<button[^>]*data-act="remake"[^>]*(aria-disabled="true"| disabled)/);
  assert.equal(times(textOf(panel), MEDIA_CLIP), 1);
  assert.equal(describedBy(panel, 'remake').text, MEDIA_CLIP);
});

// ---- 16 · the headline follows Next: Check ----

const ALL_FINE = ['face', 'text', 'screen', 'face', 'text', 'face', 'screen', 'text'];
function fine(m) {
  m.lines.forEach((l, i) => { l.look = ALL_FINE[i]; l.source = 'owner'; });
  m.shots = m.lines.map((l) => ({ lineId: l.lineId, look: l.look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: '/v5/looks/scr.jpg', seconds: 5, error: null }));
  return m;
}
const same = (state) => {
  const go = nextState(state);
  const head = readout(state);
  return { open: go.can, claimsAll: /^All \d+ shots ready$/.test(head.text), head };
};

test('16: all fine: "All 8 shots ready" and Next: Check open', () => {
  const s = same(build(fine));
  assert.deepEqual([s.open, s.claimsAll], [true, true]);
});

test('16: a 3D line with a made preview and no saved shot: Next: Check is off, so the headline does not say "All 8 shots ready"', () => {
  const state = build((m) => { fine(m); m.lines[3].look = '3d'; m.shots[3] = { ...m.shots[3], look: '3d' }; return m; });
  const s = same(state);
  assert.deepEqual([s.open, s.claimsAll], [false, false]);
  assert.equal(s.head.text, '7 of 8 shots can go in. 1 needs a change.');
  assert.deepEqual([s.head.fix.lineId, s.head.fix.n], ['l4', 4]);
  assert.match(String(headView(state)), /<button[^>]*data-fix="l4"[^>]*>\s*Fix shot 4\s*<\/button>/);
});

test('16: a Paper line with no drawing, and a Real screen recording whose file is gone, are counted the same way', () => {
  const paper = same(build((m) => { fine(m); m.lines[4].look = 'riso'; m.shots[4] = { ...m.shots[4], look: 'riso' }; return m; }));
  assert.deepEqual([paper.open, paper.claimsAll, paper.head.text], [false, false, '7 of 8 shots can go in. 1 needs a change.']);
  const gone = same(build((m) => { fine(m); Object.assign(m.lines[2], { evidence: { kind: 'recording', status: null }, inVideo: false }); return m; }));
  assert.deepEqual([gone.open, gone.claimsAll, gone.head.text], [false, false, '7 of 8 shots can go in. 1 needs a change.']);
});

test('16: a block is counted as before; two lines that need a change are "2 need a change"; the first one is the Fix', () => {
  const state = build((m) => { fine(m); m.lines[0].look = 'screen'; m.lines[0].block = 'opening'; m.lines[3].look = '3d'; m.shots[3] = { ...m.shots[3], look: '3d' }; return m; });
  const s = same(state);
  assert.deepEqual([s.open, s.claimsAll, s.head.text, s.head.fix.n], [false, false, '6 of 8 shots can go in. 2 need a change.', 1]);
});

test('16: a shot still to be made is "N of 8 ready": not "can go in" and not "All"', () => {
  const made = build((m) => { fine(m); m.lines[1].look = 'screen'; m.shots[1] = { ...m.shots[1], look: 'screen', state: 'none', previewUrl: null }; return m; });
  assert.equal(nextState(made).can, false);
  assert.match(readout(made).text, /^\d of 8 ready$/);
});

// ---- 17 · a recording is a screen recording ----

test('17: the board says "a screen recording" for a Real screen line that plays a recording, like the server; a page line says "a captured page"', () => {
  const lines = [{ lineId: 'l1', n: 1, look: 'screen', block: 'opening', evidence: { kind: 'recording', status: null } }];
  assert.equal(blockedSentence(lines), 'Shot 1 is the opening, where your face comes first, so a screen recording cannot go in there. Choose another look for it.');
  assert.equal(blockedSentence(lines), unsupportedMessage(lines));
  const mixed = [{ lineId: 'l2', n: 2, look: 'screen', block: 'media', evidence: { kind: 'recording', status: null } }, { lineId: 'l3', n: 3, look: 'screen', block: 'media', evidence: { kind: 'page', status: null } }, { lineId: 'l4', n: 4, look: 'screen', block: 'media' }];
  assert.equal(blockedSentence(mixed), unsupportedMessage(mixed));
  assert.equal(blockedSentence([{ n: 3, look: 'screen', block: 'media', evidence: { kind: 'page', status: null } }]), 'Shot 3 already shows your own media, so a captured page cannot go in. Choose another look for it.');
});

// ---- 15 · a video that already has the clip: Next: Check and the headline do not change ----

test('15: a line the server sends with no `block` (its AI clip is already saved in the video) keeps Next: Check open and the headline "All 8 shots ready"; the same line with a block does not', () => {
  const withClip = (block) => build((m) => { fine(m); m.lines[0].look = 'clip'; m.lines[0].block = block; m.shots[0] = { ...m.shots[0], look: 'clip' }; return m; });
  const legacy = withClip(null);
  assert.deepEqual([nextState(legacy).can, readout(legacy).text, Object.hasOwn(readout(legacy), 'fix')], [true, 'All 8 shots ready', false]);
  const fresh = withClip('opening');
  assert.equal(nextState(fresh).can, false);
  assert.equal(readout(fresh).fix.n, 1);
});
