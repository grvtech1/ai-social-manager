// App v5 P1 (A2): "Show what can actually export". The Make screen reads what each look can do from the server
// (capabilities), names the 3D look "3D title", tags every preview-only look BEFORE anything is made, and says when a made 3D
// preview is out of date. A missing or damaged answer is conservative: 3D and Paper drawing never become applicable by accident.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { nextState } from '../public/v5/features/make/next.model.js';
import { shotCards, heavyNotMade, notReadyNumbers } from '../public/v5/features/make/board.model.js';
import { optionTiles, selectedLine } from '../public/v5/features/make/shot.model.js';
import { optionsView } from '../public/v5/features/make/options.view.js';
import { looksBarView } from '../public/v5/features/make/looks-bar.view.js';
import { shotCardView } from '../public/v5/features/make/board.view.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { LOOKS } from '../public/v5/features/home/home.model.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const count = (s, word) => s.split(word).length - 1;
const MOVIE = '/api/engine-reels/preview/job_abc123456';
const STALE = 'Out of date: the voice is a different length now. Make it again to match.';

/** Every line a Text card (can go in) and made, line `i` replaced by `look` when given. */
function allText(m, at = null, look = null) {
  m.lines.forEach((l, i) => { l.look = i === at ? look : 'text'; l.source = 'owner'; });
  m.shots = m.lines.map((l) => ({ lineId: l.lineId, look: l.look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: '/v5/looks/scr.jpg', seconds: 5, error: null }));
  return m;
}

// ---- capabilities ----
test('the fixture carries capabilities as the server sends them; the catalog label of 3D is not renamed', () => {
  const s = make();
  assert.deepEqual(s.capabilities['3d'], { canPreview: true, canApply: false, limit: 'preview_only' });
  assert.deepEqual(s.capabilities.riso, { canPreview: true, canApply: false, limit: 'preview_only' });
  assert.deepEqual(s.capabilities.face, { canPreview: true, canApply: true, limit: null });
  assert.equal(s.looks.find((l) => l.key === '3d').label, '3D');
  assert.equal(LOOKS.find((l) => l.key === '3d').label, '3D');
  assert.equal(s.looks.find((l) => l.key === '3d').name, '3D title');
  assert.equal(s.looks.find((l) => l.key === 'riso').name, 'Paper drawing');
});

test('no capabilities at all (an old server): 3D and Paper drawing are not applicable and show Not in videos yet; the rest keep going in', () => {
  const s = make((m) => { delete m.capabilities; return m; });
  assert.deepEqual(Object.keys(s.capabilities), LOOKS.map((l) => l.key));
  for (const key of ['3d', 'riso']) assert.deepEqual(s.capabilities[key], { canPreview: false, canApply: false, limit: 'preview_only' });
  for (const key of ['face', 'text', 'screen', 'clip']) assert.deepEqual(s.capabilities[key], { canPreview: false, canApply: true, limit: null });
  assert.deepEqual(s.looks.filter((l) => l.previewOnly).map((l) => l.key), ['3d', 'riso']);
  assert.equal(nextState(s).can, false);
});

test('a damaged capabilities answer is the same as a missing one, and an entry with a wrong type never opens 3D', () => {
  for (const bad of [null, 'yes', [], 7, { '3d': 'yes', riso: null, face: [] }, { '3d': { canApply: 'true', canPreview: 1, limit: 'none' }, riso: { canApply: 1 } }]) {
    const s = make((m) => { m.capabilities = bad; return m; });
    assert.equal(s.capabilities['3d'].canApply, false, JSON.stringify(bad));
    assert.equal(s.capabilities.riso.canApply, false, JSON.stringify(bad));
    assert.equal(s.capabilities['3d'].limit, 'preview_only');
    assert.equal(s.capabilities.face.canApply, true);
    assert.equal(s.capabilities['3d'].canPreview, false);
  }
});

test('a partial answer fills only the missing entries conservatively; explicit booleans win', () => {
  const s = make((m) => { m.capabilities = { '3d': { canPreview: true, canApply: false, limit: 'preview_only' }, face: { canApply: false } }; return m; });
  assert.deepEqual(s.capabilities.face, { canPreview: false, canApply: false, limit: 'preview_only' }, 'explicit false wins; the limit follows it when the server sent none');
  assert.equal(s.capabilities.riso.canApply, false);
  assert.equal(s.capabilities.text.canApply, true);
});

test('Next: an explicit canApply false on Your face turns it off with the face reason', () => {
  const s = make((m) => { allText(m, 0, 'face'); m.capabilities.face = { canPreview: true, canApply: false, limit: null }; return m; });
  const n = nextState(s);
  assert.equal(n.can, false);
  assert.equal(n.why, 'Shot 1 uses Your face, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.');
  assert.equal(s.looks.find((l) => l.key === 'face').previewOnly, false, 'no tag unless the server says preview_only');
});

test('Next: an explicit canApply true for a look the fallback does not list is honoured (the server decides)', () => {
  const on = make((m) => { allText(m, 1, '3d'); m.capabilities['3d'] = { canPreview: true, canApply: true, limit: null }; return m; });
  assert.deepEqual([nextState(on).can, nextState(on).why], [true, 'This puts the shots into your video.']);
  assert.equal(on.looks.find((l) => l.key === '3d').previewOnly, false);
  const off = make((m) => { allText(m, 1, '3d'); return m; });
  assert.equal(nextState(off).can, false);
  assert.equal(nextState(off).why, 'Shot 2 uses 3D title, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.');
});

// ---- Your face and Text card with no availability answer ----
test('Your face and Text card with no availability answer are not ready on the board, and Next does not treat them as made', () => {
  const s = make((m) => { allText(m); delete m.availability.text; delete m.availability.face; m.lines[0].look = 'face'; m.shots[0].look = 'face'; m.shots = m.shots.map((x) => ({ ...x, state: 'none', previewUrl: null })); return m; });
  const cards = shotCards(s);
  assert.equal(s.availability.text.available, null);
  assert.deepEqual([cards[0].kind, cards[1].kind], ['notMade', 'notMade']);
  const n = nextState(s);
  assert.equal(n.can, false);
  assert.match(n.why, /^Shots 1, 2, 3, 4, 5, 6, 7 and 8 are not made yet\.$/);
  assert.deepEqual(notReadyNumbers(s), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('Your face and Text card are ready when the server says true, and still when this PC could not be checked', () => {
  const s = make((m) => { allText(m); m.shots = []; return m; });
  assert.ok(shotCards(s).every((c) => c.kind === 'ready'));
  const unchecked = fromMake((() => { const m = structuredClone(FIX.make); allText(m); m.shots = []; return m; })(), { preflight: null });
  assert.ok(shotCards(unchecked).every((c) => c.kind === 'ready'), 'a server answer of true is not changed by the PC check failing');
  const no = make((m) => { allText(m); m.shots = []; m.availability.text = { available: false, reason: 'x', fix: 'y', waits: 'none' }; return m; });
  assert.equal(shotCards(no)[0].kind, 'notMade');
});

// ---- the words: 3D title and Not in videos yet ----
test('the picker: 3D reads "3D title" and carries Not in videos yet; so does Paper drawing; the others do not', () => {
  const s = make();
  const line = selectedLine(s, 'l4');
  const tiles = optionTiles(s, line);
  assert.deepEqual(tiles.filter((t) => t.previewOnly).map((t) => t.label), ['3D title', 'Paper drawing']);
  const markup = String(optionsView(tiles));
  assert.equal(count(markup, 'Not in videos yet'), 2);
  assert.match(markup, /3D title<\/span><span class="mk-prev">Not in videos yet/);
  assert.match(markup, /Paper drawing<\/span><span class="mk-prev">Not in videos yet/);
  assert.doesNotMatch(markup, />3D</);
  assert.match(textOf(markup), /You can look at it, but it cannot go into the video yet\./, 'a hidden sentence names what it means');
});

test('Not in videos yet shows before anything is made (nothing ready) and with no capabilities answer', () => {
  const none = make((m) => { m.shots = []; delete m.capabilities; return m; });
  const markup = String(optionsView(optionTiles(none, selectedLine(none, 'l2'))));
  assert.equal(count(markup, 'Not in videos yet'), 2);
  assert.match(markup, /3D title/);
});

test('the One look list and the counts say 3D title; the list carries Not in videos yet for 3D and Paper drawing', () => {
  const s = make();
  const markup = String(looksBarView(s, { oneOpen: true }));
  assert.equal(count(markup, 'mk-prev'), 2);
  assert.match(textOf(markup), /3D title Not in videos yet/);
  assert.match(markup, /aria-label="3D title: 3 shots"|aria-label="[^"]*3D title[^"]*"/);
  assert.doesNotMatch(markup, />3D</);
  const closed = String(looksBarView(s));
  assert.match(closed, /3D title/);
  assert.equal(count(closed, 'mk-prev'), 0);
});

test('the board card and the panel say 3D title; the panel of a preview-only look shows the tag', () => {
  const s = make();
  const card = shotCards(s)[1];
  assert.equal(card.lookLabel, '3D title');
  assert.equal(card.previewOnly, true);
  assert.match(String(shotCardView(card, { canWrite: true })), /Shot 2, 3D title/);
  const panel = String(detailView(s, selectedLine(s, 'l2')));
  assert.match(panel, /<span class="tag t-3d">3D title<\/span>/);
  assert.ok(count(panel, 'Not in videos yet') >= 3, 'the panel header and the two tiles');
  const face = String(detailView(s, selectedLine(s, 'l1')));
  assert.equal(count(face, 'mk-prev'), 2, 'only the two tiles; the face shot has no tag of its own');
});

// ---- freshness of a made 3D preview ----
const fresh = (value, extra = {}) => make((m) => { Object.assign(m.shots[1], { previewUrl: MOVIE, fresh: value, ...extra }); return m; });

test('a ready 3D shot that is out of date keeps its preview link and says so; it stays ready and is never remade by itself', () => {
  const s = fresh('stale');
  const card = shotCards(s)[1];
  assert.equal(card.kind, 'ready');
  assert.equal(card.fresh, 'stale');
  assert.equal(card.watch, MOVIE);
  const markup = String(shotCardView(card, { canWrite: true }));
  assert.match(markup, /href="\/api\/engine-reels\/preview\/job_abc123456"/);
  assert.ok(textOf(markup).includes(STALE));
  assert.ok(!heavyNotMade(s).some((c) => c.lineId === 'l2'), 'Make the rest must not remake it');
  const panel = String(detailView(s, selectedLine(s, 'l2')));
  assert.ok(textOf(panel).includes(STALE));
  assert.match(panel, /Watch the preview/);
});

test('on the phone the labels and the out-of-date line are read-only text', () => {
  const s = fresh('stale', {});
  const phone = make((m) => { m.canWrite = false; Object.assign(m.shots[1], { previewUrl: MOVIE, fresh: 'stale' }); return m; });
  const markup = String(shotCardView(shotCards(phone)[1], { canWrite: false }));
  assert.ok(textOf(markup).includes(STALE));
  assert.doesNotMatch(markup, /href=/);
  assert.match(markup, /Watch it on the laptop/);
  assert.equal(shotCards(s)[1].fresh, 'stale');
  const tiles = String(optionsView(optionTiles(phone, selectedLine(phone, 'l2'))));
  assert.equal(count(tiles, 'Not in videos yet'), 2);
});

test('unverified says the length was not checked; fresh and a missing value say nothing extra', () => {
  assert.ok(textOf(shotCardView(shotCards(fresh('unverified'))[1], { canWrite: true })).includes('Length not checked.'));
  for (const v of ['fresh', undefined, null]) {
    const markup = String(shotCardView(shotCards(fresh(v))[1], { canWrite: true }));
    assert.doesNotMatch(markup, /Out of date|Length not checked|mk-fresh/);
  }
});

test('the line shows only on a ready 3D shot: not on a shot that is being made, and not on another look', () => {
  const making = make((m) => { Object.assign(m.shots[1], { state: 'making', fresh: 'stale' }); return m; });
  assert.equal(shotCards(making)[1].fresh, null);
  const other = make((m) => { Object.assign(m.shots[0], { fresh: 'stale' }); return m; });
  assert.equal(shotCards(other)[0].fresh, null);
});

// ---- normalising damaged values ----
test('timing: the basis is one of three words (else none) and the seconds go through the number check', () => {
  const lines = (m) => m.lines;
  const s = make((m) => {
    lines(m)[0].timing = { basis: 'measured', seconds: 4.2 };
    lines(m)[1].timing = { basis: 'script_pace', seconds: 5 };
    lines(m)[2].timing = { basis: 'none', seconds: null };
    lines(m)[3].timing = { basis: 'guess', seconds: -3 };
    lines(m)[4].timing = { basis: 7, seconds: 'soon' };
    lines(m)[5].timing = null;
    delete lines(m)[6].timing;
    lines(m)[7].timing = { basis: 'measured', seconds: Infinity };
    return m;
  });
  assert.deepEqual(s.lines.map((l) => [l.timing.basis, l.timing.seconds]), [['measured', 4.2], ['script_pace', 5], ['none', null], ['none', null], ['none', null], ['none', null], ['none', null], ['measured', null]]);
  assert.ok(Object.isFrozen(s.lines[0].timing));
});

test('the fixture lines carry a measured timing', () => {
  assert.deepEqual(make().lines.map((l) => l.timing.basis), Array(8).fill('measured'));
  assert.equal(make().lines[1].timing.seconds, 4.8);
});

test('fresh: only the three words are kept; anything else is null', () => {
  const s = make((m) => {
    ['fresh', 'stale', 'unverified', 'old', 3, null, undefined].forEach((v, i) => { if (m.shots[i]) m.shots[i].fresh = v; });
    return m;
  });
  assert.deepEqual(s.shots.slice(0, 7).map((x) => x.fresh), ['fresh', 'stale', 'unverified', null, null, null, null]);
});
