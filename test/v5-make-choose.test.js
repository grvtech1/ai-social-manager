// Polish round, Make: while nothing is made the screen asks how to make the video; one black button; the own recording is named;
// Next says where it goes. Pure model and markup, made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { chooseCards, nothingStarted } from '../public/v5/features/make/choose.model.js';
import { headView, makeTopView, orView } from '../public/v5/features/make/make.view.js';
import { startView } from '../public/v5/features/make/start.view.js';
import { voiceView } from '../public/v5/features/make/voice.view.js';
import { nextState, nextTarget } from '../public/v5/features/make/next.model.js';
import { optionTiles, selectedLine } from '../public/v5/features/make/shot.model.js';
import { optionsView } from '../public/v5/features/make/options.view.js';
import { readout } from '../public/v5/features/make/board.model.js';
import { START as S } from '../public/v5/strings/en.make-start.js';
import { WAYS as W } from '../public/v5/strings/en.make-ways.js';
import { STRINGS } from '../public/v5/strings/en.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (change = (m) => m, opts = {}) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight, ...opts });
const nothing = (change = (m) => m) => make((m) => change({ ...m, shots: [], lines: m.lines.map((l) => ({ ...l, look: null })) }));
const clip = (m) => ({ ...m, presenter: 'camera', voice: { assetId: null, matches: null, measured: false, audioUrl: null, clip: 'camera' } });
const text = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const CLOSED = Object.freeze({ open: '', ask: Object.freeze({ said: '', bad: false }), data: Object.freeze({ detail: null }), peek: null });
const cards = (state, ui = CLOSED) => String(startView(ui, state));
const black = (markup) => [...markup.matchAll(/class="btn[^"]*\b(?:k|y)\b[^"]*"/g)].length;
const detail = (mode = 'camera', state = 'scripted', more = {}) => ({ item: { state }, version: { package: { presenter: { mode } } }, ...more });

test('nothing is started: no shot ready and none being made', () => {
  assert.equal(nothingStarted(nothing()), true);
  assert.equal(nothingStarted(make()), false, 'the fixture has ready shots');
  const queued = make((m) => ({ ...m, shots: m.shots.filter((s) => s.state === 'queued') }));
  assert.equal(nothingStarted(queued), false, 'a shot that waits for its turn counts as started');
  assert.equal(nothingStarted(make((m) => ({ ...m, lines: [], shots: [] }))), false);
});

test('the way the script was written for stands first and has the one black button', () => {
  const order = (state) => chooseCards(state).map((c) => c.key);
  assert.deepEqual(order(nothing((m) => ({ ...m, madeAs: 'face', presenter: 'camera' }))), ['record', 'voice', 'animated']);
  assert.deepEqual(order(nothing((m) => ({ ...m, madeAs: 'ai', presenter: 'none' }))), ['voice', 'record', 'animated']);
  assert.deepEqual(order(nothing((m) => ({ ...m, madeAs: 'face', presenter: 'animated' }))), ['animated', 'record', 'voice']);
  for (const madeAs of ['face', 'ai']) {
    const list = chooseCards(nothing((m) => ({ ...m, madeAs })));
    assert.deepEqual(list.map((c) => [c.main, c.fits]), [[true, true], [false, false], [false, false]]);
  }
});

test('three cards with a picture each, one black button, and the three presses of the old row', () => {
  const out = cards(nothing());
  assert.equal(black(out), 1);
  for (const s of [W.record.name, W.voice.name, W.animated.name, W.record.what, W.voice.what]) assert.ok(text(out).includes(s), s);
  assert.equal([...out.matchAll(/<img /g)].length, 3);
  assert.match(out, /href="#\/record\/cnt_makefixture01"/);
  assert.match(out, /data-start="voice" aria-expanded="false"/);
  assert.match(out, /data-start="animated" aria-expanded="false"/);
  assert.doesNotMatch(out, /Make the whole video another way/);
});

test('with a way open, no card button stays black (the slip has the next step)', () => {
  const out = cards(nothing(), { ...CLOSED, open: 'voice', loading: true });
  assert.equal(black(out), 0);
  assert.match(out, /data-start="voice" aria-expanded="true"/);
  assert.ok(out.includes(S.loading));
});

test('a way that cannot start says what is missing and leads there', () => {
  const phone = chooseCards(nothing((m) => ({ ...m, madeAs: 'ai', canWrite: false })));
  assert.deepEqual(phone.map((c) => [c.key, c.stop !== '', c.main]), [['voice', true, false], ['record', false, true], ['animated', true, false]]);

  const approved = chooseCards(nothing(), { detail: detail('camera', 'approved') }).find((c) => c.key === 'voice');
  assert.deepEqual([approved.stop, approved.act, approved.lead.href], [S.approved, null, '#/review/cnt_makefixture01']);

  const other = chooseCards(nothing(), { detail: detail('camera'), animated: { configured: true } }).find((c) => c.key === 'animated');
  assert.deepEqual([other.stop, other.act, other.lead], [S.animated.notPlanned, null, null]);
  assert.match(cards(nothing(), { ...CLOSED, peek: { detail: detail('camera'), animated: { configured: true } } }), /href="#\/settings\/[^"]*field=presenter\.defaultMode/);

  const silent = nothing((m) => ({ ...m, presenter: 'animated', voice: { assetId: null } }));
  const [first] = chooseCards(silent, { detail: detail('animated'), animated: { configured: true } });
  assert.deepEqual([first.key, first.stop, first.lead.label, first.main], ['animated', S.animated.noVoice, W.animated.recordVoice, true]);
});

test('work on the video does not hide the AI voice press: the slip shows where the work is', () => {
  const busy = chooseCards(nothing(), { detail: detail('camera', 'scripted', { working: true }) }).find((c) => c.key === 'voice');
  assert.equal(busy.act, 'voice');
});

test('the head of an unmade video asks the question; no count, no grey Next', () => {
  const out = String(headView(nothing()));
  assert.match(out, new RegExp(`<h2 id="mk-how">${W.question.replace('?', '\\?')}</h2>`));
  assert.ok(text(out).includes('Nothing is made yet'));
  assert.doesNotMatch(text(out), /0 of|Next: Check|ready/);
  assert.doesNotMatch(out, /disabled/);
  const or = String(orView(nothing()));
  assert.ok(text(or).includes(W.or));
  assert.match(or, /data-act="play"/);
  assert.match(or, /#\/captions\//);
  assert.equal(String(orView(make())), '');
  assert.equal(black(or), 0);
});

test('partly made: no grey Next; one black button goes on, and the sentence says what is missing', () => {
  const state = make((m) => ({ ...m, shots: m.shots.map((s, i) => (i < 2 ? s : { ...s, state: 'none' })) }));
  const out = String(headView(state));
  assert.equal(black(out), 1);
  assert.doesNotMatch(out, /data-act="next"/);
  assert.doesNotMatch(out, /disabled/);
  assert.ok(text(out).includes(nextState(state).why), 'what is missing stands in its place');
  assert.match(out, /data-act="rest"|data-fix="/);
});

test('his own clip: the voice row says so, with no button and no cloned voice', () => {
  const out = String(voiceView(make(clip), {}));
  assert.ok(text(out).includes(W.own));
  assert.doesNotMatch(out, /<button/);
  assert.doesNotMatch(text(out), /cloned|not made/i);
  const avatar = String(voiceView(make((m) => ({ ...m, voice: { ...m.voice, assetId: null, clip: 'avatar' } })), {}));
  assert.ok(text(avatar).includes(W.clipVoice));
});

test('an uploaded recording of his own is not called a cloned voice', () => {
  const out = text(voiceView(make((m) => ({ ...m, voice: { ...m.voice, own: true, matches: true } })), {}));
  assert.doesNotMatch(out, /cloned/i);
  assert.ok(out.includes(W.ownShort));
});

test('Next names the screen it opens: Edit for his own takes, else Check', () => {
  assert.deepEqual(nextTarget(make((m) => ({ ...m, editable: true }))), { label: 'Next: Edit', href: '#/edit/cnt_makefixture01' });
  assert.deepEqual(nextTarget(make()), { label: 'Next: Check', href: '#/review/cnt_makefixture01' });
});

test('the step bar: Edit is quiet and optional without own takes, and still opens', () => {
  const plain = String(makeTopView(make()));
  assert.ok(plain.includes(W.editIfYouLike));
  assert.match(plain, /<li class="st next soft"><a class="st-link" href="#\/edit\/cnt_makefixture01">/);
  const own = String(makeTopView(make((m) => ({ ...m, editable: true }))));
  assert.doesNotMatch(own, /if you like/);
  assert.match(own, /<li class="st next"><a class="st-link" href="#\/edit\/cnt_makefixture01">/);
});

test('no tag says that nothing is known, and no "Preview only" beside a reason', () => {
  const state = make();
  const all = state.lines.map((l) => String(optionsView(optionTiles(state, selectedLine(state, l.lineId)), {}))).join('');
  assert.doesNotMatch(all, /no history|Preview only/i);
  const waiting = [...all.matchAll(/<div class="mk-notready">[\s\S]*?<\/ul><\/div>/g)].map((m) => m[0]);
  assert.ok(waiting.length > 0, 'the fixture has looks that wait');
  for (const list of waiting) assert.doesNotMatch(list, /mk-prev/);
  assert.doesNotMatch(readout(state).left, /history/);
  const unknown = make((m) => ({ ...m }), { estimates: { lines: [], totals: { remainingMinutes: 0, unknownShots: 2 } } });
  assert.doesNotMatch(readout(unknown).left, /history/);
  assert.equal(STRINGS.make.noHistory, undefined);
});
