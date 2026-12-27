// App v5 P1D (PR D4): the Make board model (pure). Shots with their state, the "6 of 8 ready" readout, the counts per look,
// the timeline segments and what keeps the page polling. Inputs are frozen: any in-place change throws.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { shotCards, readout, lookCounts, looksDiffer, segments, hasActiveShot, notReadyNumbers, heavyNotMade, timeText } from '../public/v5/features/make/board.model.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
const base = () => deepFreeze(fromMake(structuredClone(FIX.make), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight }));
/** The fixture with some shots and lines changed: (make) -> make. */
const variant = (change, opts = {}) => deepFreeze(fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight, ...opts }));
const shot = (make, lineId) => make.shots.find((s) => s.lineId === lineId);

test('the fixture gives 8 cards in line order with number, look tag and m:ss start', () => {
  const cards = shotCards(base());
  assert.equal(cards.length, 8);
  assert.deepEqual(cards.map((c) => c.n), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(cards[0].tag, 't-face');
  assert.equal(cards[1].tag, 't-3d');
  assert.equal(cards[4].lookLabel, 'Paper drawing');
  assert.equal(cards[3].atText, '0:15');
  assert.equal(cards[7].atText, '0:41');
});

test('ready, making and queued states come from the shots; the queued one is "Next after shot 7"', () => {
  const cards = shotCards(base());
  assert.deepEqual(cards.map((c) => c.kind), ['ready', 'ready', 'ready', 'ready', 'ready', 'ready', 'making', 'queued']);
  assert.equal(cards[3].img, '/v5/looks/d3b.jpg');
  assert.equal(cards[6].progress, null, 'the server never sends a percent today: none is shown');
  assert.equal(cards[6].status.title, 'Making...');
  assert.equal(cards[6].status.detail, 'about 1 min');
  assert.equal(cards[6].status.label, 'Making... about 1 min');
  assert.equal(cards[7].look, '3d', 'a queued shot is a heavy look: Your face is instant and never queued');
  assert.equal(cards[7].status.title, 'Next');
  assert.equal(cards[7].status.detail, 'after shot 7');
  assert.equal(cards[7].status.label, 'Next after shot 7');
});

test('an engine that does report a percent: it sits in the title so the chip fits two lines at 1280', () => {
  const card = shotCards(variant((m) => { shot(m, 'l7').progress = 62; return m; }))[6];
  assert.equal(card.progress, 62);
  assert.equal(card.status.title, 'Making 62%');
  assert.equal(card.status.detail, 'about 1 min');
  assert.equal(card.status.label, 'Making 62% · about 1 min');
});

test('paused (waits for D: or space on C:): "Waiting" with the server\'s reason, else a plain sentence; no progress; it keeps the polling on', () => {
  const said = variant((m) => { Object.assign(shot(m, 'l7'), { state: 'paused', progress: null, position: null, ahead: [], error: { message: 'Waits for the D: drive.', fix: 'Plug in D:.' } }); return m; });
  const card = shotCards(said)[6];
  assert.equal(card.kind, 'paused');
  assert.equal(card.progress, null);
  assert.equal(card.status.title, 'Waiting');
  assert.equal(card.status.detail, 'Waits for the D: drive.');
  assert.equal(card.status.action, undefined, 'no Try again while paused');
  const plain = shotCards(variant((m) => { Object.assign(shot(m, 'l7'), { state: 'paused', progress: null }); delete shot(m, 'l7').error; return m; }))[6];
  assert.equal(plain.status.detail, 'Waits for the second drive or free space on the main drive.');
  assert.equal(plain.status.label, 'Waiting: Waits for the second drive or free space on the main drive.');
  assert.equal(hasActiveShot(variant((m) => { m.shots.forEach((s) => { s.state = s.lineId === 'l7' ? 'paused' : 'ready'; }); return m; })), true, 'a paused job can start any moment');
});

test('ahead: jobs of other videos (contentId "", lineId null) count as ahead but never match a shot of this video', () => {
  const one = variant((m) => { shot(m, 'l8').ahead = [{ type: 'shot.render', contentId: '', lineId: null }]; return m; });
  assert.equal(shotCards(one)[7].status.label, '1 job ahead', 'not "Next after shot N"');
  const two = variant((m) => { shot(m, 'l8').ahead = [{ type: 'shot.render', contentId: '', lineId: null }, { type: 'shot.render', contentId: FIX.make.item.id, lineId: 'l7' }]; return m; });
  assert.equal(shotCards(two)[7].status.label, '2 jobs ahead');
  const blankMatch = variant((m) => { shot(m, 'l8').ahead = [{ type: 'shot.render', contentId: '', lineId: 'l7' }]; return m; });
  assert.equal(shotCards(blankMatch)[7].status.label, '1 job ahead', 'a blank video id never matches this video');
});

test('making without a percent says "Making..." and never makes up a time', () => {
  const make = variant((m) => { shot(m, 'l7').progress = null; delete shot(m, 'l7').minutesLeft; return m; });
  const card = shotCards(make)[6];
  assert.equal(card.progress, null);
  assert.equal(card.status.title, 'Making...');
  assert.equal(card.status.detail, '');
  const withTime = shotCards(variant((m) => { shot(m, 'l7').progress = null; return m; }))[6];
  assert.equal(withTime.status.detail, 'about 1 min');
});

test('queued behind another video says how many jobs are ahead', () => {
  const two = variant((m) => { shot(m, 'l8').ahead = [{ type: 'engine.reels', contentId: 'cnt_other', lineId: null }, { type: 'shot.render', contentId: 'cnt_other', lineId: 'l2' }]; return m; });
  assert.equal(shotCards(two)[7].status.label, '2 jobs ahead');
  const none = variant((m) => { shot(m, 'l8').ahead = []; return m; });
  assert.equal(shotCards(none)[7].status.label, 'Next in line');
});

test('failed shows the plain reason, a Fix line and Try again', () => {
  const make = variant((m) => { Object.assign(shot(m, 'l2'), { state: 'failed', previewUrl: null, error: { message: 'The 3D engine stopped before the end.', fix: 'Close other programs to free memory, then try again.' } }); return m; });
  const card = shotCards(make)[1];
  assert.equal(card.kind, 'failed');
  assert.equal(card.status.title, 'Could not make this shot');
  assert.equal(card.status.detail, 'The 3D engine stopped before the end.');
  assert.equal(card.status.fix, 'Close other programs to free memory, then try again.');
  assert.equal(card.status.action, 'Try again');
  assert.equal(card.img, '/v5/looks/d3a.jpg', 'the sample frame stays behind the message');
});

test('a failed shot with no fix from the server still gets a Fix sentence', () => {
  const make = variant((m) => { Object.assign(shot(m, 'l2'), { state: 'failed', error: { message: 'Stopped.' } }); return m; });
  assert.ok(shotCards(make)[1].status.fix.length > 10);
});

test('a heavy look that cannot be made now waits for D: or Kaggle, with the reason and Fix', () => {
  const make = variant((m) => {
    m.shots = m.shots.filter((s) => s.lineId !== 'l6');
    return m;
  });
  const card = shotCards(make)[5];
  assert.equal(card.kind, 'waits');
  assert.equal(card.status.title, 'Waits for Kaggle');
  assert.equal(card.status.detail, 'The Kaggle hours for this week are used up.');
  assert.match(card.status.fix, /Monday/);
  const drive = variant((m) => {
    m.shots = m.shots.filter((s) => s.lineId !== 'l2');
    m.availability['3d'] = { available: false, reason: 'The D: drive is not connected.', fix: 'Plug in the D: drive.', waits: 'drive' };
    return m;
  });
  assert.equal(shotCards(drive)[1].status.title, 'Waits for the second drive');
});

test('gone says "plug in D:" when D: is out', () => {
  const make = variant((m) => {
    Object.assign(shot(m, 'l2'), { state: 'gone', previewUrl: null, error: { message: 'The preview file is not on the D: drive.', fix: 'Plug in the D: drive.' } });
    m.availability['3d'] = { available: false, reason: 'The D: drive is not connected.', fix: 'Plug in the D: drive.', waits: 'drive' };
    return m;
  });
  const card = shotCards(make)[1];
  assert.equal(card.kind, 'gone');
  assert.equal(card.status.title, 'Preview is gone: plug in the second drive');
  assert.equal(card.status.fix, 'Plug in the D: drive.');
});

test('a heavy shot with no job yet is "Not made yet" with its sample frame, never ready', () => {
  const make = variant((m) => { m.shots = m.shots.filter((s) => s.lineId !== 'l3'); return m; });
  const card = shotCards(make)[2];
  assert.equal(card.kind, 'notMade');
  assert.equal(card.img, '/v5/looks/scr.jpg');
  assert.equal(card.status.title, 'Not made yet');
});

test('Your face and Text card with no shot row are ready at once (instant looks); Text card draws its card', () => {
  const make = variant((m) => {
    m.shots = m.shots.filter((s) => s.lineId !== 'l1' && s.lineId !== 'l2');
    m.lines[1].look = 'text';
    m.lines[1].frame = { kind: 'card', text: 'Tasks' };
    return m;
  });
  const cards = shotCards(make);
  assert.equal(cards[0].kind, 'ready');
  assert.equal(cards[1].kind, 'ready');
  assert.equal(cards[1].card, true);
  assert.equal(cards[1].cardText, 'Tasks');
  assert.equal(cards[1].tag, 't-text');
});

test('a shot row for another look of the line is ignored', () => {
  const make = variant((m) => { m.lines[1].look = 'screen'; return m; });
  const card = shotCards(make)[1];
  assert.equal(card.look, 'screen');
  assert.equal(card.kind, 'notMade');
});

test('times that are not measured read "about"', () => {
  const make = variant((m) => { m.lines.forEach((l) => { l.timeApprox = true; }); return m; });
  assert.equal(shotCards(make)[3].atText, 'about 0:15');
  assert.equal(timeText(75, false), '1:15');
  assert.equal(timeText(null, false), '');
});

test('readout: "6 of 8 ready" and "about 4 min left" from history', () => {
  const r = readout(base());
  assert.equal(r.ready, 6);
  assert.equal(r.total, 8);
  assert.equal(r.text, '6 of 8 ready');
  assert.equal(r.left, 'about 4 min left');
  assert.equal(r.pct, 75);
});

test('readout: unknown shots make the time "at least", never given a number; with no time at all nothing is said', () => {
  const est = structuredClone(FIX.estimates);
  est.totals = { remainingMinutes: 4, unknownShots: 2 };
  assert.equal(readout(deepFreeze(fromMake(structuredClone(FIX.make), { estimates: est }))).left, 'at least 4 min left');
  est.totals = { remainingMinutes: 4, unknownShots: 1 };
  assert.equal(readout(deepFreeze(fromMake(structuredClone(FIX.make), { estimates: est }))).left, 'at least 4 min left');
  est.totals = { remainingMinutes: null, unknownShots: 2 };
  assert.equal(readout(deepFreeze(fromMake(structuredClone(FIX.make), { estimates: est }))).left, '');
  assert.equal(readout(deepFreeze(fromMake(structuredClone(FIX.make)))).left, '', 'estimates not loaded: no time at all');
});

test('readout: 0 minutes left is never said as "nothing left to make": shots can be missing and still cost no time', () => {
  const est = structuredClone(FIX.estimates);
  est.totals = { remainingMinutes: 0, unknownShots: 0 };
  const out = readout(deepFreeze(fromMake(structuredClone(FIX.make), { estimates: est })));
  assert.ok(out.ready < out.total, 'the fixture has shots that are not ready');
  assert.equal(out.left, '', 'the count already says how many are ready');
  est.totals = { remainingMinutes: 0, unknownShots: 2 };
  assert.equal(readout(deepFreeze(fromMake(structuredClone(FIX.make), { estimates: est }))).left, '');
});

test('readout when every shot is ready: "All 8 shots ready" only where Next: Check is open for every one', () => {
  const open = variant((m) => {
    m.lines.forEach((l, i) => { l.look = ['face', 'text', 'screen'][i % 3]; });
    m.shots = m.lines.map((l) => ({ ...m.shots[0], lineId: l.lineId, look: l.look, state: 'ready' }));
    return m;
  });
  const r = readout(open);
  assert.equal(r.text, 'All 8 shots ready');
  assert.equal(r.left, '');
  assert.equal(Object.hasOwn(r, 'fix'), false);
  // the same video with its 3D, Paper and AI clip previews made but nothing saved for them: Next: Check is off for those lines, so the headline counts them (S12d review M3)
  const previews = variant((m) => { m.shots.forEach((s) => { s.state = 'ready'; }); return m; });
  const p = readout(previews);
  assert.equal(p.text, '4 of 8 shots can go in. 4 need a change.');
  assert.deepEqual([p.fix.lineId, p.fix.n], ['l2', 2]);
});

test('counts per look keep every catalog look; a look with 0 shots is dimmed, not removed', () => {
  const counts = lookCounts(base());
  assert.deepEqual(counts.map((c) => c.key), ['face', '3d', 'screen', 'riso', 'clip', 'text']);
  assert.deepEqual(counts.map((c) => c.count), [1, 3, 2, 1, 1, 0]);
  assert.equal(counts.find((c) => c.key === 'text').dim, true);
  assert.equal(counts.find((c) => c.key === '3d').dim, false);
  assert.equal(counts.find((c) => c.key === 'face').img, '/v5/looks/face.jpg');
  assert.equal(counts.find((c) => c.key === 'text').img, null, 'the Text card is drawn');
});

test('looksDiffer: true only when no two neighbours share a look', () => {
  assert.equal(looksDiffer(base().lines), true);
  const same = variant((m) => { m.lines[2].look = '3d'; return m; });
  assert.equal(looksDiffer(same.lines), false);
  const one = variant((m) => { m.lines = m.lines.slice(0, 1); return m; });
  assert.equal(looksDiffer(one.lines), false);
});

test('segments: widths follow the seconds of each line and add up to 100', () => {
  const segs = segments(base());
  assert.equal(segs.length, 8);
  assert.equal(segs[0].from, 0);
  assert.ok(Math.abs(segs[0].width - (4.2 / 48.2) * 100) < 0.01);
  const sum = segs.reduce((a, s) => a + s.width, 0);
  assert.ok(Math.abs(sum - 100) < 0.01);
  assert.equal(segs[4].cls, 'lk-riso');
});

test('segments with no times split the length evenly', () => {
  const make = variant((m) => { m.lines.forEach((l) => { l.start = null; l.end = null; }); m.seconds = null; return m; });
  const segs = segments(make);
  assert.ok(segs.every((s) => Math.abs(s.width - 12.5) < 0.01));
});

test('polling is needed only while a shot is queued or making', () => {
  assert.equal(hasActiveShot(base()), true);
  const idle = variant((m) => { m.shots = m.shots.filter((s) => s.state === 'ready'); return m; });
  assert.equal(hasActiveShot(idle), false);
});

test('notReadyNumbers and heavyNotMade', () => {
  assert.deepEqual(notReadyNumbers(base()), [7, 8]);
  const make = variant((m) => { m.shots = m.shots.filter((s) => s.lineId !== 'l3' && s.lineId !== 'l6'); return m; });
  assert.deepEqual(heavyNotMade(make).map((c) => c.lineId), ['l3'], 'a look that cannot be made now (AI clip) is not offered');
});

test('the inputs are never changed', () => {
  const make = base();
  const before = JSON.stringify(make);
  shotCards(make); readout(make); lookCounts(make); segments(make); notReadyNumbers(make); heavyNotMade(make);
  assert.equal(JSON.stringify(make), before);
});

test('readout: lines with no look yet are never "nothing left to make" (the server counts 0 minutes because they have no shot)', () => {
  const est = structuredClone(FIX.estimates);
  est.totals = { remainingMinutes: 0, unknownShots: 0 };
  const make = structuredClone(FIX.make);
  make.lines = make.lines.map((l) => ({ ...l, look: null, source: null }));
  make.shots = [];
  const out = readout(deepFreeze(fromMake(make, { estimates: est })));
  assert.notEqual(out.left, 'nothing left to make');
  assert.equal(out.left, '');
});
