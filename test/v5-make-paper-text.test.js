// P1D D6 round 2: a Paper drawing line says, in plain sight, that its Make button makes the drawings of the whole video in one run.
// The words are the server's (MAKE_TEXT of the Paper adapter); the page keeps them in strings/en.js and a test keeps the two equal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { createActions } from '../public/v5/features/make/make.actions.js';
import { nextState } from '../public/v5/features/make/next.model.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { selectedLine, sideButtons } from '../public/v5/features/make/shot.model.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { MAKE_TEXT } from '../src/looks/adapters/riso.js';
import { STILL_DISCLOSURE } from '../src/looks/shot-reuse.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = () => fromMake(structuredClone(FIX.make), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });

test('the page words and the server words for the Paper drawing button are the same', () => {
  assert.equal(STRINGS.make.makePaper, MAKE_TEXT);
});

test('a Paper drawing line has the one-run text under its buttons; every other look has none', () => {
  const s = make();
  assert.equal(sideButtons(s, selectedLine(s, 'l5'), {}).makeNote, MAKE_TEXT);
  assert.equal(sideButtons(s, selectedLine(s, 'l4'), {}).makeNote, '');
});

test('the text is on the page as a paragraph (not a hover title), for Paper drawing only', () => {
  const s = make();
  const paper = String(detailView(s, selectedLine(s, 'l5'), {}));
  assert.match(paper, new RegExp(`<p class="mk-note mk-paper-run">${MAKE_TEXT.replace(/[()]/g, '\\$&')}</p>`));
  assert.doesNotMatch(paper, /title=/);
  assert.doesNotMatch(String(detailView(s, selectedLine(s, 'l4'), {})), /mk-paper-run/);
});

// ---- P08 C5: "Use my own Paper drawing" (a finished picture or video he drew, saved to a Paper line) ----
// Same rules as the clip of a 3D line: the server sends `pick` ({ route, url }) and the reader's verdict `saved` on a Paper line whose saved shot is his file (switch on).

const DRAW = 'Use my own Paper drawing';
const PICK_URL = '/api/content/cnt_makefixture01/clips/ast_draw0001';
const VERIFIED = { verdict: 'verified', reason: null };
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const times = (text, needle) => text.split(needle).length - 1;
/** The video of l1 (Your face), l4 (3D) and l5 (Paper drawing); the switch is on; l5 takes `line` and `shot`. */
const three = (line = {}, shot = {}, change = (m) => m) => {
  const m = structuredClone(FIX.make);
  m.shotPromotion = true;
  m.lines = m.lines.filter((l) => ['l1', 'l4', 'l5'].includes(l.lineId)).map((l) => (l.lineId === 'l5' ? { ...l, ...line } : l));
  m.shots = m.shots.filter((s) => ['l1', 'l4', 'l5'].includes(s.lineId)).map((s) => (s.lineId === 'l5' ? { ...s, ...shot } : s));
  return fromMake(change(m), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
};
const pickedPaper = (saved = VERIFIED, route = 'riso-still', change) => three({ canApply: saved.verdict === 'verified' }, { pick: { route, url: PICK_URL }, saved }, change);
const panelOf = (state, lineId = 'l5', ui = {}) => String(detailView(state, selectedLine(state, lineId), ui));
const shotBoxOf = (markup) => markup.slice(markup.indexOf('mk-shotbox'), markup.indexOf('mk-optbox'));
const MAKE_STEPS = ['data-act="master"', 'data-act="promote"', 'Make full-size shot', 'Save this shot for this line', 'Full-size shot is ready.', 'Not saved yet.'];

test('RED (C5): the disclosure of a still is one sentence, the same in the page and on the server', () => {
  assert.equal(STILL_DISCLOSURE, 'Finished image. Not editable.');
  assert.equal(STRINGS.make.reuse.stillNote, STILL_DISCLOSURE);
});

test('RED (C5): the data layer keeps `pick` and `saved` for a Paper drawing line', () => {
  const shot = pickedPaper(VERIFIED, 'riso-segment').shots.find((s) => s.lineId === 'l5');
  assert.deepEqual([shot.pick, shot.saved], [{ route: 'riso-segment', url: PICK_URL }, VERIFIED]);
  assert.equal(three().shots.find((s) => s.lineId === 'l5').pick, null, 'before any pick');
  const odd = three({}, { pick: { route: 'stage-range', url: PICK_URL } }).shots.find((s) => s.lineId === 'l5');
  assert.equal(odd.pick?.route, 'stage-range', 'a clip route is a pick route on any line; the server decides which look takes it');
});

test('RED (C5): a Paper drawing line shows "Use my own Paper drawing" and no start field; the phone has it off with the one laptop line once; other lines and the switch off do not show it', () => {
  const on = panelOf(three());
  assert.equal(times(textOf(on), DRAW), 1);
  assert.match(on, /<button[^>]*data-act="reuse"(?![^>]*disabled)[^>]*>/);
  assert.equal(/data-reusefrom/.test(on), false, 'a drawing has no start second');
  assert.equal(/\bStage\b/.test(textOf(on)), false);
  assert.equal(times(textOf(on), 'Use a clip from one of my reels'), 0, 'the clip button belongs to the 3D line');
  const phone = panelOf(three({}, {}, (m) => { m.canWrite = false; return m; }));
  assert.match(phone, /<button[^>]*data-act="reuse"[^>]* disabled/);
  assert.equal(times(textOf(phone), 'Change this at the laptop'), 1, 'said once');
  const threeD = panelOf(three({}, {}, (m) => { m.canWrite = false; return m; }), 'l4');
  assert.match(threeD, /<button[^>]*data-act="reuse"[^>]* disabled/);
  assert.equal(times(textOf(threeD), 'Change this at the laptop'), 1, 'both buttons are off on the phone');
  assert.equal(times(textOf(panelOf(three({}, {}, (m) => { m.shotPromotion = false; return m; }))), DRAW), 0, 'the switch off');
  assert.equal(times(textOf(panelOf(three(), 'l1')), DRAW), 0);
  assert.equal(times(textOf(panelOf(three({ block: 'media' }))), DRAW), 0, 'a line the video would never play a shot on');
});

test('RED (C5): a picked still says "Finished image. Not editable." once; a picked drawing video does not; the line says Saved, with no make steps, and no "Not in videos yet"', () => {
  const still = panelOf(pickedPaper());
  assert.equal(times(textOf(still), 'Finished image. Not editable.'), 1);
  assert.equal(times(textOf(still), 'Saved. It matches your voice.'), 1);
  for (const gone of MAKE_STEPS) assert.equal(still.includes(gone), false, gone);
  assert.equal(times(textOf(shotBoxOf(still)), 'Not in videos yet'), 0, 'it can go into the video');
  assert.equal(times(textOf(panelOf(pickedPaper(VERIFIED, 'riso-segment'))), 'Finished image'), 0);
  assert.equal(times(textOf(panelOf(pickedPaper(VERIFIED, 'riso-segment'))), 'Saved. It matches your voice.'), 1);
  assert.equal(times(textOf(panelOf(pickedPaper(), 'l5', { savedNow: ['l5'] })), 'Saved. Run checks again.'), 1);
  assert.equal(times(textOf(shotBoxOf(panelOf(three()))), 'Not in videos yet'), 1, 'today, with no pick: as it was');
  assert.equal(times(textOf(panelOf(three())), 'Finished image'), 0);
});

const WHY_DRAWING = Object.freeze({
  digest_mismatch: 'The saved file changed. Choose the drawing again.',
  wrong_size: 'The saved file changed. Choose the drawing again.',
  wrong_duration: 'Your voice is now longer or shorter than this drawing. Choose the drawing again.',
  wrong_text: 'The words of this line changed. Choose the drawing again.',
  wrong_project: 'This drawing belongs to another video.',
  file_missing: 'The file is missing. Plug the drive back in, or choose the drawing again.',
  not_in_uploads: 'The file is missing. Plug the drive back in, or choose the drawing again.',
  unknown_schema: 'This shot was saved by a newer version of the app. Update the app to use it.',
  proxy_not_master: 'This is only a preview. Choose the full-size drawing.',
});

test('RED (C5): a drawing the reader does not accept says why in "drawing" words, ends with "Your pick is kept.", keeps "Not in videos yet" and the disclosure, and has no make steps', () => {
  for (const [reason, sentence] of Object.entries(WHY_DRAWING)) {
    const panel = panelOf(pickedPaper({ verdict: 'unverified', reason }));
    assert.equal(times(textOf(panel), `${sentence} Your pick is kept.`), 1, reason);
    assert.equal(times(textOf(shotBoxOf(panel)), 'Not in videos yet'), 1, `${reason}: the explanation stays`);
    assert.equal(times(textOf(panel), 'Finished image. Not editable.'), 1, `${reason}: what the file is does not change`);
    for (const gone of MAKE_STEPS) assert.equal(panel.includes(gone), false, `${reason}: ${gone}`);
    assert.equal(times(textOf(panel), DRAW), 1, `${reason}: the same button chooses it again`);
  }
});

test('RED (C5): the picked drawing stays on the card as a link to open, and after Apply; Next: Check takes a Paper line with an accepted drawing and names one without', () => {
  const link = (state) => times(panelOf(state), `href="${PICK_URL}"`);
  assert.equal(link(pickedPaper()), 1);
  assert.equal(link(pickedPaper(VERIFIED, 'riso-still', (m) => { m.lines = m.lines.map((l) => (l.lineId === 'l5' ? { ...l, inVideo: true } : l)); return m; })), 1, 'after Apply');
  assert.equal(link(three()), 0);
  const only = (state) => nextState({ ...state, lines: state.lines.filter((l) => l.lineId === 'l5'), shots: state.shots.filter((s) => s.lineId === 'l5') });
  assert.deepEqual(only(pickedPaper()), { can: true, why: 'This puts the shots into your video.' });
  assert.match(only(three()).why, /^Shot 5 uses Paper drawing, which cannot go into the video yet\./);
  assert.match(only(pickedPaper({ verdict: 'stale', reason: 'wrong_text' })).why, /^Shot 5 uses Paper drawing, which cannot go into the video yet\./);
});

/** A screen for the actions: the chooser answers `files`; `calls.reuse` is the server. */
function screen(calls, files) {
  const state = three();
  const box = { ui: { selected: 'l5', busy: false, error: null, confirm: null, recapture: [], wait: null, session: { changes: [], mixPickId: null } } };
  const ctx = { id: 'cnt_makefixture01', get state() { return state; }, get ui() { return box.ui; }, set: (p) => { box.ui = { ...box.ui, ...p }; }, draw: () => {}, $: () => null, go: () => {}, calls, refresher: { wrote() {} }, poller: { resume() {}, kick() {} }, refreshAfterChange: async () => {}, choose: async (kind) => { ctx.asked.push(kind); return files; }, asked: [] };
  return { box, ctx, actions: createActions(ctx) };
}
const picture = new File(['png-bytes'], 'page.png', { type: 'image/png' });

test('RED (C5): the drawing button sends one file with the version, no timeline and no start; two files, or a server refusal, are said in plain words; nothing is sent after a cancel', async () => {
  const sent = [];
  const calls = { reuse: async (id, lineId, body) => { sent.push([id, lineId, body]); return { state: 'saved' }; } };
  const ok = screen(calls, [picture]);
  await ok.actions.reuse('l5');
  assert.deepEqual(ok.ctx.asked, ['drawing']);
  assert.deepEqual(sent, [['cnt_makefixture01', 'l5', { kind: 'drawing', versionId: 'ver_makefixture01', file: picture }]]);
  assert.deepEqual(ok.box.ui.savedNow, ['l5']);
  const two = screen(calls, [picture, picture]);
  await two.actions.reuse('l5');
  assert.deepEqual([two.box.ui.error?.message, two.box.ui.error?.fix], ['Choose one drawing.', 'Choose one PNG, JPEG or MP4 file.']);
  await screen(calls, []).actions.reuse('l5');
  assert.equal(sent.length, 1, 'no call after a cancel or two files');
  const refused = screen({ reuse: async () => { throw Object.assign(new Error('This file is missing.'), { code: 'pick_missing', status: 422, hint: 'Choose another drawing.' }); } }, [picture]);
  await refused.actions.reuse('l5');
  assert.deepEqual([refused.box.ui.error?.message, refused.box.ui.error?.fix], ['This file is missing.', 'Choose another drawing.']);
});

// ---- L2 and L3: a line that cannot take a file says why where the button would be ----

const MEDIA_PAPER = (n) => `Shot ${n} already shows your own media, so a Paper drawing cannot go in. Choose another look for it.`;
const OPENING_PAPER = (n) => `Shot ${n} is the opening, where your face comes first, so a Paper drawing cannot go in there. Choose another look for it.`;
const MEDIA_3D = (n) => `Shot ${n} already shows your own media, so a 3D shot cannot go in. Choose another look for it.`;
const TOO_LONG = 'This line is too long to use a clip or a drawing (more than 15 seconds). Split it into two lines in the script.';
const numberOf = (state, lineId) => state.lines.find((l) => l.lineId === lineId).n;
const on3d = (change) => (m) => { const line = m.lines.find((l) => l.lineId === 'l4'); change(line); return m; };

test('L2: a Paper line on his own media, or on the opening of a face-first video, says so where the button would be, in the server\'s words, and has no button; Next: Check says it too', () => {
  const media = three({ block: 'media' });
  const text = textOf(panelOf(media));
  assert.equal(times(text, MEDIA_PAPER(numberOf(media, 'l5'))), 1);
  assert.equal(/data-act="reuse"/.test(panelOf(media)), false);
  assert.equal(nextState(media).why, MEDIA_PAPER(numberOf(media, 'l5')), 'the same sentence under Next: Check');
  const opening = three({ block: 'opening' });
  assert.equal(times(textOf(panelOf(opening)), OPENING_PAPER(numberOf(opening, 'l5'))), 1);
  assert.equal(nextState(opening).why, OPENING_PAPER(numberOf(opening, 'l5')));
  assert.equal(/\bStage\b/.test(text), false);
});

test('L2: a 3D line on his own media says its own sentence in the panel ("a 3D shot cannot go in"); 3D and Paper together are one sentence each, 3D first; a line with no block says nothing', () => {
  const both = three({ block: 'media' }, {}, on3d((l) => { l.block = 'media'; }));
  const n4 = numberOf(both, 'l4');
  assert.equal(times(textOf(panelOf(both, 'l4')), MEDIA_3D(n4)), 1);
  assert.equal(/data-act="reuse"/.test(panelOf(both, 'l4')), false);
  assert.equal(nextState(both).why, `${MEDIA_3D(n4)} ${MEDIA_PAPER(numberOf(both, 'l5'))}`);
  const clear = three();
  assert.equal(/cannot go in(?![a-z])/.test(textOf(panelOf(clear))), false);
  assert.equal(/cannot go in(?![a-z])/.test(textOf(panelOf(clear, 'l4'))), false);
  assert.equal(/cannot go in(?![a-z])/.test(textOf(panelOf(three({ block: 'media' }), 'l1'))), false, 'another look says nothing');
});

test('L3: a line over 15 seconds has no clip or drawing button; it says why and what to do, once, on a 3D line and on a Paper line', () => {
  const paper = three({ long3d: true });
  assert.equal(times(textOf(panelOf(paper)), TOO_LONG), 1);
  assert.equal(/data-act="reuse"/.test(panelOf(paper)), false);
  const threeD = three({}, {}, on3d((l) => { l.long3d = true; }));
  assert.equal(times(textOf(panelOf(threeD, 'l4')), TOO_LONG), 1);
  assert.equal(/data-act="reuse"/.test(panelOf(threeD, 'l4')), false);
  assert.equal(times(textOf(panelOf(three(), 'l5')), TOO_LONG), 0, 'a short line has the button and no sentence');
  assert.match(panelOf(three()), /data-act="reuse"/);
  const blockedAndLong = three({ long3d: true, block: 'media' });
  assert.equal(times(textOf(panelOf(blockedAndLong)), TOO_LONG), 0, 'one reason: the block comes first');
  assert.equal(times(textOf(panelOf(blockedAndLong)), MEDIA_PAPER(numberOf(blockedAndLong, 'l5'))), 1);
});

test('M1: the start second is what he says; the hint tells him the app does not check it', () => {
  assert.match(STRINGS.make.reuse.startHint, /The app cannot check this/);
  assert.match(textOf(panelOf(three({}, {}), 'l4')), /The app cannot check this/);
});
