// What Edit says is what the video holds: an effect the video leaves out says so on its tag and above Next, a reason is
// the true one, and an effect on another recording can be seen and removed. Made-up words and a made-up page only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/core/plan.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { buildDoc, visibleLines } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { mergeNotes, targetOf } from '../public/v5/features/edit/fx.model.js';
import { candidateOf, libraryItems } from '../public/v5/features/edit/fx.library.model.js';
import { previewPlan } from '../public/v5/features/edit/fx.plan.model.js';
import { effectsLine, effectsElsewhere, fxTag } from '../public/v5/features/edit/fx.tags.view.js';

const engine = { planFootage, effects: effectsFrom(RECIPES), recipes: RECIPES };
const SCENES = [
  { id: 's1', role: 'hook', narration: 'Seeds sleep inside tiny brown shells all winter long.' },
  { id: 's2', role: 'context', narration: 'Water reaches them and every root wakes up slowly under the dark soil of your own garden.' },
];
const TAKE_WORDS = (() => {
  let t = 0.6;
  return SCENES.flatMap((s) => s.narration.split(' ')).map((text) => {
    const word = { text, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 };
    t += 0.3 + (/\.$/.test(text) ? 1.6 : 0.08);
    return word;
  });
})();
const FIRST = SCENES[0].narration.split(' ').length;
const pkgWith = (effects = [], broll = undefined) => ({
  takePlan: { engine: 'lines', lines: SCENES.map((s, k) => ({ id: `l${k + 1}`, sceneId: s.id, takeId: 'take1', status: 'kept', text: s.narration, start: TAKE_WORDS[k ? FIRST : 0].start, end: TAKE_WORDS[k ? TAKE_WORDS.length - 1 : FIRST - 1].end })) },
  scenes: SCENES.map((s, k) => (k && broll ? { ...s, broll } : s)), presenter: { layout: 'face' }, editSettings: effects.length ? { effects } : {},
});
const docOf = (pkg) => buildDoc({ pkg, take: { id: 'take1', words: TAKE_WORDS }, rules: pauseRules() });
const at = (text) => TAKE_WORDS.findIndex((w) => w.text === text);
const stored = (id, effect, word, params = {}, takeId = 'take1') => ({
  id, effect, v: 1, params, by: 'owner',
  anchor: { sceneId: 's2', takeId, firstWord: at(word), lastWord: at(word), from: TAKE_WORDS[at(word)].start, to: TAKE_WORDS[at(word)].end, heard: word.toLowerCase(), lead: 0, lag: 0 },
});
const inputFor = (pkg, extra = {}) => {
  const doc = docOf(pkg);
  return { doc, clock: outputClock(doc, { rules: pauseRules() }), pkg, settings: { presenter: {} }, pageData: {}, ...extra };
};
const target = (pkg, word) => targetOf(docOf(pkg), pkg, { from: at(word), to: at(word) });

test('the planner’s "left out" for the draft as it is now wins over an older note of the server', () => {
  const server = [{ id: 'fx1', effect: 'zoom', drawn: true, message: 'Old warning' }, { id: 'fx2', effect: 'marker', drawn: false, message: 'Pick the words to mark.' }];
  const planned = [{ id: 'fx1', effect: 'zoom', drawn: false, message: 'No room.' }, { id: 'fx3', effect: 'push', drawn: true, message: 'A warning only.' }];
  const notes = mergeNotes(server, planned);
  assert.deepEqual(notes.map((n) => [n.id, n.drawn]), [['fx2', false], ['fx1', false]]);
  assert.doesNotMatch(notes[0].message, /Pick the words/, 'said for this screen');
});

test('a left out effect says so on its tag and above Next, the others stay listed', () => {
  const pkg = pkgWith([stored('fx1', 'zoom', 'root'), stored('fx2', 'stamp', 'wakes', { word: 'WAKES' })]);
  const doc = docOf(pkg);
  const notes = [{ id: 'fx2', effect: 'stamp', drawn: false, message: 'No free spot for the stamp.' }];
  assert.match(String(fxTag(doc, doc.effects[1], { fxNotes: notes })), /<b>Not in video<\/b>/);
  assert.doesNotMatch(String(fxTag(doc, doc.effects[0], { fxNotes: notes })), /Not in video|Look here/);
  assert.equal(effectsLine(doc, notes), 'Effects in this edit: Zoom in on "root". Not in the video: Stamp on "wakes". No free spot for the stamp.');
  assert.equal(effectsLine(doc, [{ id: 'fx1', drawn: true, message: 'x' }]), 'Effects in this edit: Zoom in on "root", Stamp on "wakes".');
});

test('the library refuses an effect that would push another out of the video, and says which', () => {
  const older = stored('fx1', 'stamp', 'slowly', { word: 'SLOWLY' });
  const pkg = pkgWith([older]);
  const input = inputFor(pkg);
  assert.equal(previewPlan(engine, input, [older]).notes.filter((n) => !n.drawn).length, 0, 'alone it is drawn');
  const both = previewPlan(engine, input, [older, candidateOf(engine, input.doc, 'stamp', target(pkg, 'wakes'))]);
  assert.ok(both.notes.some((n) => n.id === 'fx1' && !n.drawn), 'the earlier one takes its place');
  const item = libraryItems(engine, input, [older], target(pkg, 'wakes')).find((i) => i.id === 'stamp');
  assert.equal(item.reason, 'This would leave out your Stamp on "slowly".');
});

const PAGE = { kind: 'page', assetId: 'ast_page', page: { marks: [{ text: 'the roots wake' }] } };
const WORDS_ON_PAGE = 'In spring the roots wake and drink'.split(' ').map((w, i) => [w, 40 + i * 60, 100, 50, 20, 0]);
const loaded = { ast_page: { width: 900, height: 900, words: WORDS_ON_PAGE, css: { w: 900 }, fields: [], blurred: {} } };
const why = (broll, extra, effect = 'page') => {
  const pkg = pkgWith([], broll);
  return libraryItems(engine, inputFor(pkg, extra), [], target(pkg, 'root')).find((i) => i.id === effect).reason;
};

test('a close-up and a marker say the true reason', () => {
  assert.equal(why(undefined, {}), 'This point has no web page. Add one on Make.');
  assert.equal(why(undefined, {}, 'marker'), 'This point has no web page. Add one on Make.');
  assert.equal(why(PAGE, {}), 'The web page of this point is still loading.');
  assert.equal(why(PAGE, { pageFailed: new Set(['ast_page']) }), 'The web page of this point could not be loaded. Close this and open it again to try again.');
  assert.equal(why(PAGE, { pageData: { ast_page: { ...loaded.ast_page, words: [] } } }), 'The web page of this point has no words that can be shown.');
  assert.equal(why({ ...PAGE, page: {} }, { pageData: loaded }, 'marker'), 'Nothing is marked on this web page. Mark the words on Make.');
  assert.equal(why({ ...PAGE, page: { marks: [{ text: 'not on it' }] } }, { pageData: loaded }, 'marker'), 'The marked words are not found on this web page. Mark them again on Make.');
  assert.equal(why({ ...PAGE, page: {} }, { pageData: loaded }), 'Nothing is marked on this web page. Mark the words on Make.', 'the video leaves an unmarked close-up out');
  assert.equal(why({ ...PAGE, page: {} }, { pageData: loaded }, 'circle'), 'Nothing is marked on this web page. Mark the words on Make.');
});

test('an effect on another recording is in the draft’s list, with its own Remove', () => {
  const pkg = pkgWith([stored('fx1', 'zoom', 'root'), stored('fx2', 'snap', 'every', {}, 'take2')]);
  const doc = docOf(pkg);
  assert.deepEqual(doc.elsewhere.map((e) => [e.id, e.effect, e.heard]), [['fx2', 'snap', 'every']]);
  assert.equal(doc.counts.effects, 2);
  assert.ok(visibleLines(doc, 'effects').length >= 1);
  const shown = String(effectsElsewhere(doc, []));
  assert.match(shown, /Snap zoom on &quot;every&quot;, on another recording/);
  assert.match(shown, /data-fxremove="fx2"/);
  const gone = String(effectsElsewhere(doc, [{ id: 'fx2', drawn: false, message: 'Its words are cut.' }]));
  assert.match(gone, /Not in the video/);
});

test('with every effect on another recording the Effects tab is still there', () => {
  const doc = docOf(pkgWith([stored('fx2', 'snap', 'every', {}, 'take2')]));
  assert.equal(doc.counts.effects, 1);
});

const OWN = { assetId: 'ast_own', text: 'the roots wake' };
const ownSheet = { ast_own: loaded.ast_page };

test('on words without a web page the close-up asks for one, and the page stands there when given', () => {
  const pkg = pkgWith();
  const items = libraryItems(engine, inputFor(pkg), [], target(pkg, 'root'));
  assert.equal(items.find((i) => i.id === 'page').asks, true);
  assert.equal(items.find((i) => i.id === 'marker').asks, undefined, 'a line needs a close-up under it first');
  assert.equal(items.find((i) => i.id === 'zoom').asks, undefined);
  const given = stored('fx1', 'page', 'root', { from: OWN });
  const live = previewPlan(engine, inputFor(pkg, { pageData: ownSheet }), [given]);
  assert.deepEqual(live.notes.filter((n) => !n.drawn), []);
  assert.deepEqual(live.parts.map((p) => [p.inputs.page?.ref, p.cardOf]), [['ast_own', undefined]]);
  // with that close-up up, a line on the same words can ask for the words to mark on it
  const withIt = libraryItems(engine, inputFor(pkg, { pageData: ownSheet }), [given], target(pkg, 'root'));
  assert.equal(withIt.find((i) => i.id === 'marker').asks, true);
});

test('an effect with its own page says why in its own words', () => {
  const said = (extra, params = { from: OWN }) => previewPlan(engine, inputFor(pkgWith(), extra), [stored('fx1', 'page', 'root', params)]).notes.find((n) => !n.drawn)?.message;
  assert.equal(said({}), 'The web page is still loading.');
  assert.equal(said({ pageFailed: new Set(['ast_own']) }), 'The web page of this effect cannot be found. Get the page again.');
});
