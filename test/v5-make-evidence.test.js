// App v5 P01 (A3): the Make screen says what a demo step's proof needs. A step with no page or recording of its own shows
// "Capture required" on its shot, offers no job (Make it again, Make the rest) and keeps Next: Check off; a look he chose on a real
// step stays, with a source check in words (read-only, so the phone sees it too).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { nextState } from '../public/v5/features/make/next.model.js';
import { shotCards, heavyNotMade } from '../public/v5/features/make/board.model.js';
import { selectedLine, sideButtons } from '../public/v5/features/make/shot.model.js';
import { shotCardView } from '../public/v5/features/make/board.view.js';
import { detailView } from '../public/v5/features/make/detail.view.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** Every line a made Text card; `proof` = { lineId: evidence } and `looks` = { lineId: look } change single lines. */
function make({ proof = {}, looks = {}, canWrite = true, gone = [], notMade = [] } = {}) {
  const m = structuredClone(FIX.make);
  m.canWrite = canWrite;
  m.lines.forEach((l) => { l.look = looks[l.lineId] ?? 'text'; l.source = 'owner'; l.evidence = proof[l.lineId] ?? null; });
  m.lines.forEach((l) => { if (proof[l.lineId]?.kind === 'recording') l.inVideo = !gone.includes(l.lineId); }); // as the server says: a recording on this PC plays
  m.shots = m.lines.filter((l) => !notMade.includes(l.lineId)).map((l) => ({ lineId: l.lineId, look: l.look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: '/v5/looks/scr.jpg', seconds: 5, error: null }));
  return fromMake(m, { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
}

const CAPTURE = { kind: 'page', status: 'capture_required' };

test('evidence is read as the server says it; anything else is no claim', () => {
  const s = make({ proof: { l2: CAPTURE, l3: { kind: 'video', status: 'source_check' }, l4: { kind: 'page', status: 'bogus' } } });
  const at = (id) => s.lines.find((l) => l.lineId === id).evidence;
  assert.deepEqual(at('l2'), CAPTURE);
  assert.deepEqual(at('l3'), { kind: null, status: 'source_check' });
  assert.equal(at('l4'), null);
  assert.equal(at('l1'), null);
  const outside = make({ proof: { l2: { kind: 'recording', status: null }, l3: { kind: 'video', status: null } } });
  assert.deepEqual(outside.lines.find((l) => l.lineId === 'l2').evidence, { kind: 'recording', status: null }, 'a recording outside a demo is named, with no status');
  assert.equal(outside.lines.find((l) => l.lineId === 'l3').evidence, null, 'no known kind and no status: no claim');
});

test('a recorded line outside a demo on Real screen offers no Make it again either (the server refuses it too)', () => {
  const s = make({ proof: { l2: { kind: 'recording', status: null } }, looks: { l2: 'screen' } });
  const b = sideButtons(s, selectedLine(s, 'l2'));
  assert.equal(b.remake.disabled, true);
  assert.match(b.remake.reason, /plays your screen recording/);
  assert.equal(shotCards(s).find((c) => c.lineId === 'l2').sourceCheck, false, 'no source check outside a demo');
});

test('Capture required on the shot: not ready even with a made preview, says what to do, no Make it again', () => {
  const s = make({ proof: { l2: CAPTURE }, looks: { l2: 'screen' } });
  const card = shotCards(s).find((c) => c.lineId === 'l2');
  assert.equal(card.kind, 'capture');
  assert.equal(card.status.title, 'Capture required');
  const cell = textOf(shotCardView(card, { canWrite: true }));
  assert.match(cell, /Capture required/);
  assert.match(cell, /Show its web page or use a recording, or pick another look for this shot\./);
  const b = sideButtons(s, selectedLine(s, 'l2'));
  assert.equal(b.remake.disabled, true);
  assert.match(b.remake.reason, /^Capture required\./);
  assert.equal(b.pageHref, `#/page/${s.id}/l2?from=make`, 'the way to the line\'s web page');
  assert.equal(sideButtons({ ...s, canWrite: false }, selectedLine(s, 'l2')).pageHref, '', 'not on the phone');
});

test('Make the rest skips a step waiting for its capture; Next: Check is off and names it', () => {
  const s = make({ proof: { l2: CAPTURE, l5: CAPTURE }, looks: { l2: 'screen', l5: 'screen' } });
  const waiting = make({ proof: { l2: CAPTURE }, looks: { l2: 'screen' } });
  assert.ok(!heavyNotMade(waiting).some((c) => c.lineId === 'l2'));
  assert.deepEqual(nextState(s), { can: false, why: 'Capture required for shots 2 and 5: they are demo steps with no page or recording of their own.' });
  assert.equal(nextState(waiting).why, 'Capture required for shot 2: it is a demo step with no page or recording of its own.');
});

test('his look on a real step stays with a source check, on the card and in the panel, on the phone too; Next is not blocked by it', () => {
  for (const canWrite of [true, false]) {
    const s = make({ proof: { l3: { kind: 'page', status: 'source_check' } }, canWrite });
    const card = shotCards(s).find((c) => c.lineId === 'l3');
    assert.equal(card.kind, 'ready');
    assert.equal(card.sourceCheck, true);
    const words = 'Source check: this is a real step, shown with the look you chose. Check it still shows what you say.';
    assert.ok(textOf(shotCardView(card, { canWrite })).includes(words));
    assert.ok(textOf(detailView(s, selectedLine(s, 'l3'))).includes(words));
  }
  assert.equal(nextState(make({ proof: { l3: { kind: 'page', status: 'source_check' } } })).can, true);
});

test('a recorded demo step on Real screen offers no Make it again: the recording goes in as it is', () => {
  const s = make({ proof: { l2: { kind: 'recording', status: 'ok' } }, looks: { l2: 'screen' } });
  const b = sideButtons(s, selectedLine(s, 'l2'));
  assert.equal(b.remake.disabled, true);
  assert.match(b.remake.reason, /plays your screen recording/);
});

test('a screen recording no longer on this PC: no Make it again, not sent by Make the rest, Next: Check says what to do', () => {
  const s = make({ proof: { l2: { kind: 'recording', status: null } }, looks: { l2: 'screen' }, gone: ['l2'], notMade: ['l2'] });
  const b = sideButtons(s, selectedLine(s, 'l2'));
  assert.equal(b.remake.disabled, true);
  assert.match(b.remake.reason, /not on this PC any more/);
  assert.ok(!heavyNotMade(s).some((c) => c.lineId === 'l2'), 'Make the rest does not send it');
  assert.equal(nextState(s).can, false);
  assert.match(nextState(s).why, /^Shot 2 needs its screen recording again/);
  const kept = make({ proof: { l2: { kind: 'recording', status: null } }, looks: { l2: 'screen' }, notMade: ['l2'] });
  assert.ok(!heavyNotMade(kept).some((c) => c.lineId === 'l2'), 'a recording that is there is not sent either: it plays as it is');
});
