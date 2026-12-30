// Real screen on a line that no web page of the video says (Make, "Show this line as"): it is not offered, a try that failed does not say
// "Try again" (it would fail again), and the way out is there: the line's own web page. Pure, inputs frozen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { optionTiles, selectedLine, sideButtons } from '../public/v5/features/make/shot.model.js';
import { shotCards } from '../public/v5/features/make/board.model.js';
import { shotCardView } from '../public/v5/features/make/board.view.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
const make = (change, opts = {}) => deepFreeze(fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight, ...opts }));
const WHY = 'No web page of this video says this line.';

/** The first line with this look, no page for it, and a try that failed. */
const video = (look, noPage = true) => make((m) => {
  Object.assign(m.lines[0], { look, noPage, evidence: null });
  delete m.lines[0].block;
  delete m.lines[0].remakeBlock;
  m.shots = [{ ...m.shots[0], lineId: m.lines[0].lineId, look, state: 'failed', progress: null, position: null, ahead: [], previewUrl: null, error: { message: 'No page of this video says this line.', fix: 'Try again, or choose another look for this shot.' } }, ...m.shots.filter((s) => s.lineId !== m.lines[0].lineId)];
  return m;
});
const first = (s) => selectedLine(s, s.lines[0].lineId);
const screenOf = (s) => optionTiles(s, first(s)).find((t) => t.key === 'screen');

test('a line no page says: Real screen cannot be chosen, and says why', () => {
  const s = video('text');
  const { disabled, dim, reason, fix } = screenOf(s);
  assert.deepEqual([disabled, dim, reason], [true, true, WHY]);
  assert.match(fix, /Show a web page/);
  assert.equal(screenOf(video('text', false)).disabled, false, 'with a page it can');
});

test('a look that cannot be made at all keeps its own reason', () => {
  const s = make((m) => { m.lines[0].noPage = true; m.availability.screen = { available: false, reason: 'No Chrome or Edge browser was found on this PC.', fix: 'Install it.' }; return m; });
  assert.equal(screenOf(s).reason, 'No Chrome or Edge browser was found on this PC.');
});

test('it is the look in use and failed: Make it again is off, the page chooser is one press away, and no card says "Try again"', () => {
  const s = video('screen');
  const side = sideButtons(s, first(s));
  assert.deepEqual([side.remake.disabled, side.remake.reason], [true, WHY]);
  assert.equal(side.pageHref, `#/page/${s.id}/${first(s).lineId}?from=make`);
  const [card] = shotCards(s);
  assert.equal(card.kind, 'failed');
  const drawn = String(shotCardView(card));
  assert.doesNotMatch(drawn, /Try again|data-retry/);
  assert.match(drawn, /Pick a web page or look\./);
});

test('a failure that another try may cure keeps its button', () => {
  assert.match(String(shotCardView(shotCards(video('screen', false))[0])), /data-retry/);
});

test('on the phone there is no page chooser', () => {
  const s = make((m) => { m.canWrite = false; Object.assign(m.lines[0], { look: 'screen', noPage: true, evidence: null }); return m; });
  assert.equal(sideButtons(s, first(s)).pageHref, '');
});
