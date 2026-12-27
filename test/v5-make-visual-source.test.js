// S12c on the Make screen: a 3D, Paper, AI clip or Real screen line the render would never play (`block` 'media' | 'opening', src/looks/shot-blocks.js) is said once, in the
// server's own words, and the headline never says "All 8 shots ready" or "6 of 8 ready" above a Next: Check that is off for it.
// 1 the words: the board's sentences are the server's, for every look and reason (a parity grid against src/looks/apply-looks.js)
// 2 Next: Check is off with the exact sentence, before "not made yet" and "cannot go in yet"; the detail panel says it for an AI clip or Real screen line too
// 3 the headline: "6 of 8 shots can go in. 2 need a change." with the first blocked shot as the action (Fix shot 4); unchanged when nothing is blocked
// Views are pure (escaped, no style attribute). No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { headView } from '../public/v5/features/make/make.view.js';
import { blockedSentence, nextState } from '../public/v5/features/make/next.model.js';
import { readout } from '../public/v5/features/make/board.model.js';
import { reuseNote } from '../public/v5/features/make/shot.model.js';
import { unsupportedMessage } from '../src/looks/apply-looks.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Every line a look that can go into the video, and every shot made. */
const ALL_READY = ['face', 'text', 'screen', 'face', 'text', 'face', 'screen', 'text'];
function ready(m) {
  m.lines.forEach((l, i) => { l.look = ALL_READY[i]; l.source = 'owner'; });
  m.shots = m.lines.map((l) => ({ lineId: l.lineId, look: l.look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: '/v5/looks/scr.jpg', seconds: 5, error: null }));
  return m;
}
/** `ready`, then these lines (by number) with a look and a block, the way the server sends them. */
const blockedOf = (blocks) => (m) => {
  ready(m);
  for (const [n, [look, block]] of Object.entries(blocks)) {
    const line = m.lines[Number(n) - 1];
    line.look = look;
    line.block = block;
    m.shots[Number(n) - 1] = { ...m.shots[Number(n) - 1], look };
  }
  return m;
};

const MEDIA_CLIP = 'Shot 4 already shows your own media, so an AI clip cannot go in. Choose another look for it.';
const OPEN_PAGE = 'Shot 1 is the opening, where your face comes first, so a captured page cannot go in there. Choose another look for it.';

// ---- 1 · the words ----

test('the board says the AI clip and Real screen blocks in the words of the server, with the look\'s noun', () => {
  assert.equal(blockedSentence([{ n: 4, look: 'clip', block: 'media' }]), MEDIA_CLIP);
  assert.equal(blockedSentence([{ n: 1, look: 'screen', block: 'opening' }]), OPEN_PAGE);
  assert.equal(blockedSentence([{ n: 2, look: 'clip', block: 'media' }, { n: 4, look: 'clip', block: 'media' }]), 'Shots 2 and 4 already show your own media, so an AI clip cannot go in. Choose another look for them.');
  assert.equal(blockedSentence([{ n: 1, look: '3d', block: 'opening' }]), 'Shot 1 is the opening, where your face comes first, so a 3D shot cannot go in there. Choose another look for it.', 'the 3D words did not change');
  assert.equal(blockedSentence([{ n: 3, look: 'text', block: 'media' }, { n: 5, look: 'face', block: 'opening' }, { n: 6, look: 'clip' }]), '', 'only the four looks, and only a line with a block');
});

test('board and server say the same words: every look and reason, one, several and mixed (a parity grid)', () => {
  const looks = ['3d', 'riso', 'clip', 'screen'];
  const grids = [];
  for (const look of looks) {
    grids.push([{ n: 2, look, block: 'media' }]);
    grids.push([{ n: 2, look, block: 'media' }, { n: 4, look, block: 'media' }, { n: 6, look, block: 'media' }]);
    grids.push([{ n: 1, look, block: 'opening' }]);
    grids.push([{ n: 1, look, block: 'opening' }, { n: 3, look, block: 'media' }]);
  }
  grids.push(looks.flatMap((look, k) => [{ n: k * 2 + 1, look, block: 'opening' }, { n: k * 2 + 2, look, block: 'media' }]));
  grids.push([...looks].reverse().map((look, k) => ({ n: k + 1, look, block: 'media' })));
  for (const lines of grids) {
    const withIds = lines.map((l) => ({ ...l, lineId: `l${l.n}` }));
    assert.equal(blockedSentence(lines), unsupportedMessage(withIds), JSON.stringify(lines));
  }
  assert.equal(grids.length, 18);
});

test('fromMake keeps the block of an AI clip or Real screen line (null for another word)', () => {
  const state = make(blockedOf({ 4: ['clip', 'media'], 1: ['screen', 'opening'] }));
  assert.deepEqual([state.lines[3].block, state.lines[0].block, state.lines[1].block], ['media', 'opening', null]);
});

// ---- 2 · Next: Check and the detail panel ----

test('Next: Check is off with the exact sentence for an AI clip line on his own media and a Real screen line on the opening, every shot made or not', () => {
  const n = nextState(make(blockedOf({ 4: ['clip', 'media'], 1: ['screen', 'opening'] })));
  assert.deepEqual([n.can, n.why], [false, `${MEDIA_CLIP} ${OPEN_PAGE}`]);
  const notMade = nextState(make((m) => { blockedOf({ 4: ['clip', 'media'] })(m); m.shots[4] = { ...m.shots[4], state: 'none', previewUrl: null }; return m; }));
  assert.equal(notMade.why, MEDIA_CLIP, 'the block comes before "not made yet" (Make or Choose)');
});

test('a block comes after a demo step with no proof (the server\'s order) and before everything else; with no block the sentences are as they were', () => {
  const capture = nextState(make((m) => { blockedOf({ 4: ['clip', 'media'] })(m); m.lines[1].evidence = { kind: null, status: 'capture_required' }; return m; }));
  assert.equal(capture.why, 'Capture required for shot 2: it is a demo step with no page or recording of its own.');
  assert.equal(nextState(make(ready)).why, 'This puts the shots into your video.');
  assert.equal(nextState(make(blockedOf({ 4: ['clip', 'media'] }))).can, false);
});

test('the detail panel says the block for an AI clip or Real screen line (with or without the 3D switch), nothing for a line that is not blocked; the 3D wording keeps its switch', () => {
  const state = make(blockedOf({ 4: ['clip', 'media'], 1: ['screen', 'opening'] }));
  for (const shotPromotion of [false, true]) {
    const s = { ...state, shotPromotion };
    assert.equal(reuseNote(s, s.lines[3]), MEDIA_CLIP, `clip, switch ${shotPromotion}`);
    assert.equal(reuseNote(s, s.lines[0]), OPEN_PAGE, `screen, switch ${shotPromotion}`);
    assert.equal(reuseNote(s, s.lines[1]), '', 'a Text card: nothing');
  }
  const free = make(ready);
  assert.equal(reuseNote({ ...free, shotPromotion: true }, free.lines[2]), '', 'a Real screen line with no block: nothing');
  const threeD = make(blockedOf({ 2: ['3d', 'media'] }));
  assert.equal(reuseNote({ ...threeD, shotPromotion: false }, threeD.lines[1]), '', '3D with the switch off: as before');
  assert.match(reuseNote({ ...threeD, shotPromotion: true }, threeD.lines[1]), /^Shot 2 already shows your own media, so a 3D shot cannot go in\./);
});

// ---- 3 · the headline ----

test('nothing blocked: the headline is as it was (All 8 shots ready, 6 of 8 ready), with no action', () => {
  const all = readout(make(ready));
  assert.deepEqual([all.text, all.pct, all.fix ?? null], ['All 8 shots ready', 100, null]);
  const some = readout(make((m) => { ready(m); for (const i of [2, 6]) m.shots[i] = { ...m.shots[i], state: 'none', previewUrl: null }; return m; })); // the two Real screen lines are not made
  assert.equal(some.text, '6 of 8 ready');
  assert.equal(some.fix ?? null, null);
});

test('some lines blocked: "6 of 8 shots can go in. 2 need a change." with the exact count of the block data, never "ready", and the first blocked shot as the action', () => {
  const r = readout(make(blockedOf({ 4: ['clip', 'media'], 1: ['screen', 'opening'] })));
  assert.equal(r.text, '6 of 8 shots can go in. 2 need a change.');
  assert.doesNotMatch(r.text, /ready/i);
  assert.deepEqual(r.fix, { lineId: 'l1', n: 1, label: 'Fix shot 1' });
  assert.equal(r.pct, 75, 'the bar counts only what can go in');
  const one = readout(make(blockedOf({ 5: ['3d', 'opening'] })));
  assert.equal(one.text, '7 of 8 shots can go in. 1 needs a change.');
  assert.equal(one.fix.label, 'Fix shot 5');
});

test('the blocked shots are counted whether or not they are made; the first one in line order is named', () => {
  const r = readout(make((m) => { blockedOf({ 7: ['clip', 'media'], 3: ['riso', 'media'] })(m); m.shots = m.shots.map((s) => ({ ...s, state: 'none', previewUrl: null })); return m; }));
  assert.equal(r.text, '6 of 8 shots can go in. 2 need a change.');
  assert.equal(r.fix.n, 3);
});

test('the head shows the headline, Fix shot N as a button that selects it, and the exact sentence beside it, with no Next button that cannot be pressed; no inline style', () => {
  const markup = String(headView(make(blockedOf({ 4: ['clip', 'media'], 1: ['screen', 'opening'] }))));
  const text = textOf(markup);
  assert.ok(text.includes('6 of 8 shots can go in. 2 need a change.'), text);
  assert.doesNotMatch(text, /shots ready/);
  assert.match(markup, /<button[^>]*data-fix="l1"[^>]*>\s*Fix shot 1\s*<\/button>/);
  assert.ok(text.includes(`${MEDIA_CLIP} ${OPEN_PAGE}`), 'the exact sentence beside the button');
  assert.doesNotMatch(markup, /data-act="next"/, 'no grey Next: a button that cannot be pressed is not the next step');
  assert.match(markup, /<button[^>]*class="btn k[^"]*"[^>]*aria-describedby="mk-next-why"[^>]*data-fix="l1"/, 'the one black button opens the shot, and the sentence is its description');
  assert.match(markup, /id="mk-next-why"/);
  assert.doesNotMatch(markup, / style=/);
  const clean = String(headView(make(ready)));
  assert.doesNotMatch(clean, /data-fix/);
  assert.ok(textOf(clean).includes('All 8 shots ready'));
});

test('the Fix shot button is wired: the route lists [data-fix] as clickable and selects that shot with focus (a source pin; the click itself is a browser test)', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/make/make.route.js', import.meta.url), 'utf8');
  assert.match(src, /const CLICKABLE = '[^']*\[data-fix\]/);
  assert.match(src, /'fix' in d\) select\(d\.fix, \{ focus: true \}\)/);
});
