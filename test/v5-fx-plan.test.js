// The live picture's plan is the video's plan: the same made-up recording is joined by the app's own join (buildEdit) and
// planned as the video plans it (planOn), and planned from the Edit screen's document. Same parts, start frames within
// the few frames the estimated pauses allow.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { tokensOf } from '../src/edit/tokens.js';
import { scriptLines } from '../src/edit/lines.js';
import { chooseStory } from '../src/edit/choose.js';
import { buildEdit } from '../src/edit/plan.js';
import { planOn, printedOn as videoPrinted } from '../src/media/footage-effects.js';
import { planFootage } from '../src/footage-fx/core/plan.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { previewPlan, wordAtFrame } from '../public/v5/features/edit/fx.plan.model.js';
import { printedOn } from '../public/v5/features/edit/fx.page.model.js';

const engine = { planFootage, effects: effectsFrom(RECIPES) };
const SCENES = [
  { id: 's1', role: 'hook', narration: 'Seeds sleep inside tiny brown shells all winter long.' },
  { id: 's2', role: 'context', narration: 'Water reaches them and every root wakes up slowly. Then a green shoot pushes through the dark soil.' },
  { id: 's3', role: 'payoff', narration: 'Now your garden grows without any extra work at all.' },
];
// One take: each word 0.28 s, 0.08 s between words, a long stop after each sentence (the join shortens it: a cut).
const TAKE_WORDS = (() => {
  let t = 0.6;
  return SCENES.flatMap((s) => s.narration.split(' ')).map((text) => {
    const word = { text, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.28) * 1000) / 1000 };
    t += 0.28 + (/\.$/.test(text) ? 1.6 : 0.08);
    return word;
  });
})();
const LEVELS = (() => {
  const levels = new Float64Array(Math.ceil((TAKE_WORDS.at(-1).end + 1) * 100)).fill(-65);
  for (const w of TAKE_WORDS) levels.fill(-18, Math.round(w.start * 100), Math.round(w.end * 100));
  return levels;
})();

const lines = scriptLines({ scenes: SCENES });
const heard = TAKE_WORDS.map((w) => ({ ...w, text: tokensOf(w.text).join(' ') }));
const story = chooseStory(lines, [{ id: 'take1', words: heard.flatMap((w) => tokensOf(w.text).map((t) => ({ t, s: w.start, e: w.end }))) }]);
const joined = buildEdit({ plan: story, takes: { take1: { words: heard, offset: 0, levels: LEVELS } }, sceneOrder: SCENES.map((s) => s.id) });
// every word of this take is said once and kept, so the join's words are the take's, in order
const onVideo = joined.words.map((w, index) => ({
  takeId: 'take1', index, start: w.start, end: w.end,
  sceneId: joined.lines.find((l) => (w.start + w.end) / 2 >= l.start - 0.05 && (w.start + w.end) / 2 <= l.end + 0.05)?.sceneId,
}));

// the saved plan of a video names a line's take `takeId`
const pkg = { takePlan: { engine: 'lines', lines: story.lines.map(({ take, ...l }) => ({ ...l, takeId: take })) }, scenes: SCENES, presenter: { layout: 'face' }, editSettings: {} };
const doc = buildDoc({ pkg, take: { id: 'take1', words: TAKE_WORDS }, rules: pauseRules() });
const clock = outputClock(doc, { rules: pauseRules() });
const settings = { presenter: { jumpZoom: false, cameraLayout: 'face' } };

const indexOf = (text) => TAKE_WORDS.findIndex((w) => w.text === text);
const sceneOf = (i) => onVideo.find((w) => w.index === i).sceneId;
const fx = (id, effect, word, params = {}) => ({
  id, effect, v: 1, params, by: 'owner',
  anchor: { sceneId: sceneOf(indexOf(word)), takeId: 'take1', firstWord: indexOf(word), lastWord: indexOf(word), from: TAKE_WORDS[indexOf(word)].start, to: TAKE_WORDS[indexOf(word)].end, heard: word.toLowerCase(), lead: 0, lag: 0 },
});

const videoPlan = (effects, extra = {}) => planOn({
  words: onVideo, effects, clip: { frames: Math.round(joined.seconds * 30), presenter: true, zooms: [], splits: [] },
  busy: [{ what: 'The opening title', startFrame: 0, frames: Math.round(Math.min(5, onVideo.find((w) => w.sceneId === 's2').start) * 30) }],
  takeCuts: joined.cuts, ...extra,
});
const FEW = 6; // frames: what the estimated pauses may cost

const gaps = []; // frames between the live start and the video's, printed for the record
// the app measures his outline when it renders: without it the video leaves a stamp and a number tag out
const SHAPE = { headTop: 0.3, neck: 0.55, faceX: 0.5, head: { left: 0.3, right: 0.7, top: 0.3, bottom: 0.55 } };
function same(effects, label) {
  const video = videoPlan(effects, { shape: SHAPE });
  const live = previewPlan(engine, { doc, clock, pkg, settings }, effects);
  assert.deepEqual(live.parts.map((p) => [p.id, p.hook]), video.parts.map((p) => [p.id, p.hook]), label);
  assert.deepEqual(live.notes.map((n) => [n.id, n.drawn]), video.notes.map((n) => [n.id, n.drawn]), label);
  live.parts.forEach((part, i) => {
    gaps.push(part.startFrame - video.parts[i].startFrame);
    assert.ok(Math.abs(part.startFrame - video.parts[i].startFrame) <= FEW, `${label} ${part.id} starts ${part.startFrame}, the video ${video.parts[i].startFrame}`);
    assert.ok(Math.abs(part.frames - video.parts[i].frames) <= FEW, `${label} ${part.id} is ${part.frames} long, the video ${video.parts[i].frames}`);
  });
  return { video, live };
}

test('the join of the made-up take cuts its long stops, and the clock of the Edit screen agrees with it', () => {
  assert.equal(onVideo.length, TAKE_WORDS.length);
  assert.ok(onVideo.every((w) => w.sceneId), 'each word is in a point');
  assert.ok(joined.cuts.length >= 3, `${joined.cuts.length} cuts`);
  assert.ok(Math.abs(clock.end - joined.seconds) < 0.5, `${clock.end} vs ${joined.seconds}`);
});

test('one zoom: the same part on the same words', () => {
  const { live } = same([fx('fx1', 'zoom', 'every', { size: 'medium' })], 'zoom');
  assert.equal(live.parts.length, 1);
});

test('three effects stacked on the same words: one part, the same as the video', () => {
  const { live } = same([fx('fx1', 'zoom', 'garden', { size: 'small' }), fx('fx2', 'push', 'garden', { size: 'small' }), fx('fx3', 'stamp', 'garden', { word: 'GROW', size: 'small' })], 'three');
  assert.equal(live.parts.length, 1);
  assert.equal(live.parts[0].id.split('+').length, 3);
});

test('a whip sits on the same change of picture, and a word far from one is refused the same way', () => {
  assert.equal(same([fx('fx1', 'whip', 'Then')], 'whip').live.parts.length, 1, 'the whip is drawn');
  same([fx('fx1', 'whip', 'root')], 'whip far');
});

test('the video leaves a stamp and a tag out while nobody measured his head, also when its own cut-out knows him: as the player', () => {
  const plan = videoPlan([fx('fx1', 'zoom', 'every', { size: 'medium' }), fx('fx3', 'stamp', 'garden', { word: 'GROW', size: 'small' })], { shape: SHAPE, measured: false });
  assert.deepEqual(plan.parts.map((p) => p.id), ['fx1']);
  assert.deepEqual(plan.notes.filter((n) => !n.drawn).map((n) => [n.id, /could not be measured/.test(n.message)]), [['fx3', true]]);
});

test('a stamp and a tag wait while nobody measured his head: the reason is said, and the other effects go on', () => {
  const place = { faceAt: 0.4, measured: false, face: { state: 'not_found', why: 'not found' } };
  const plan = previewPlan(engine, { doc, clock, pkg, settings, place: { ...place, stamped: { faceAt: 0.4, measured: false } } }, [fx('fx1', 'zoom', 'every', { size: 'medium' }), fx('fx3', 'stamp', 'garden', { word: 'GROW', size: 'small' })]);
  assert.equal(plan.parts.length, 1);
  assert.deepEqual(plan.notes.filter((n) => !n.drawn), [{ id: 'fx3', effect: 'stamp', drawn: false, message: 'not found' }]);
});

test('the camera aims at his face where the finished video has it, measured or not', () => {
  const zoom = [fx('fx1', 'zoom', 'every', { size: 'medium' })];
  const camera = (plan) => plan.parts[0].scene.camera;
  const live = (place) => camera(previewPlan(engine, { doc, clock, pkg, settings, place }, zoom));
  assert.deepEqual(live({ faceAt: 0.4, measured: false }), camera(videoPlan(zoom, { faceAt: 0.4 })));
  assert.deepEqual(live({ faceAt: 0.47, measured: true, hairAt: 616, neckAt: 1100 }), camera(videoPlan(zoom, { faceAt: 0.47 })));
  assert.deepEqual(live(null), camera(videoPlan(zoom)), 'nothing is known of him');
  assert.notDeepEqual(live({ faceAt: 0.4, measured: false }), live(null));
});

test('with the app\'s own zoom on, the live plan has its zoomed shots too', () => {
  const live = previewPlan(engine, { doc, clock, pkg, settings: { presenter: { jumpZoom: true, cameraLayout: 'face' } } }, []);
  assert.ok(live.clip.zooms.length >= 1 && live.clip.zooms.every((z) => z.scale === 1.12 && z.frames >= 40), JSON.stringify(live.clip.zooms));
});

test('a split video and an opening title refuse in the planner\'s own words', () => {
  const split = previewPlan(engine, { doc, clock, pkg: { ...pkg, presenter: { layout: 'split' } }, settings }, [fx('fx1', 'zoom', 'Water')]);
  assert.match(split.notes[0].message, /split picture/);
  const hook = previewPlan(engine, { doc, clock, pkg, settings }, [fx('fx1', 'zoom', 'inside')]);
  assert.match(hook.notes[0].message, /opening title/i);
});

test('in his recording the point he now begins with is the opening: under the title, without its own page', () => {
  const now = {
    ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.sceneId === 's1' ? { ...l, status: 'dropped', decision: 'drop' } : l)) },
    scenes: SCENES.map((s) => (s.id === 's2' ? { ...s, broll: { kind: 'page', assetId: 'ast_page1' } } : s)),
  };
  const said = (video) => {
    const own = buildDoc({ pkg: video, take: { id: 'take1', words: TAKE_WORDS }, rules: pauseRules() });
    return previewPlan(engine, { doc: own, clock: outputClock(own, { rules: pauseRules() }), pkg: video, settings }, [fx('fx1', 'zoom', 'Water')]).notes[0].message;
  };
  assert.match(said({ ...now, generation: { method: 'manual', provider: 'recording' } }), /opening title/i);
  assert.doesNotMatch(said(now), /opening title/i, 'a script says itself what the first point is');
});

test('the page of a point is found as the video finds it', () => {
  const words = ['One', 'clear', 'fact', 'about', 'seeds.'].map((t, i) => [t, 100 + i * 90, 300, 80, 30, 0]);
  const meta = { words, css: { w: 900 }, pii: [], fields: [] };
  const scenes = [{ id: 's2', broll: { kind: 'page', assetId: 'ast_page1', page: { marks: [{ text: 'clear fact' }] } } }];
  for (const effect of ['page', 'marker']) {
    const item = { ...fx('fx1', effect, 'Water'), anchor: { sceneId: 's2' } };
    const mine = printedOn([item], { scenes }, { ast_page1: { width: 1800, height: 1200, words, css: meta.css, fields: [], blurred: { pii: [] } } });
    const video = videoPrinted([item], { scenes }, () => ({ width: 1800, height: 1200, meta }));
    assert.deepEqual(mine.effects, video.effects, effect);
  }
});

test('take time and video time go both ways, and a frame finds its word', () => {
  const live = previewPlan(engine, { doc, clock, pkg, settings }, []);
  const { map } = live;
  const w = TAKE_WORDS[indexOf('Water')];
  assert.ok(Math.abs(map.takeAt(map.outputAt(w.start)) - w.start) < 1e-6);
  assert.equal(wordAtFrame(live, Math.round(map.outputAt(w.start) * 30) + 2), indexOf('Water'));
});

test('how far apart the starts were', (t) => { t.diagnostic(`start frame gaps: ${gaps.join(', ')}`); assert.ok(gaps.length >= 3); });

test('a circle, a second marked phrase, a long paragraph, a phrase that is there twice and an unmarked page: as the video takes them', () => {
  const texts = `One clear fact about seeds. They wait in the cold soil for a long while. Then the warm rain comes down on every bed. One clear fact stays true. Roots go first and the green shoot follows them up to the light of day.`.split(' ');
  const words = texts.map((t, i) => [t, 100 + (i % 9) * 90, 300 + Math.floor(i / 9) * 40, 80, 30, 0]);
  const meta = { words, css: { w: 900 }, pii: [], fields: [] };
  const mineOf = (marks, items) => {
    const scenes = [{ id: 's2', broll: { kind: 'page', assetId: 'ast_page1', page: { marks } } }];
    const mine = printedOn(items, { scenes }, { ast_page1: { width: 1800, height: 1200, words, css: meta.css, fields: [], blurred: { pii: [] } } });
    const video = videoPrinted(items, { scenes }, () => ({ width: 1800, height: 1200, meta }));
    return { mine, video };
  };
  const item = (id, effect, word) => ({ ...fx(id, effect, word), anchor: { ...fx(id, effect, word).anchor, sceneId: 's2' } });
  const cases = [
    ['two marks in the order he says them', [{ text: 'cold soil' }, { text: 'warm rain' }], [item('a', 'circle', 'Then'), item('b', 'marker', 'Water')]],
    ['a long paragraph keeps the sentences round the mark', [{ text: 'warm rain' }], [item('a', 'page', 'Water')]],
    ['the place he tapped', [{ text: 'One clear fact', near: 24 }], [item('a', 'marker', 'Water'), item('b', 'page', 'Water')]],
    ['no line marked', [], [item('a', 'page', 'Water'), item('b', 'circle', 'Water')]],
  ];
  for (const [what, marks, items] of cases) {
    const { mine, video } = mineOf(marks, items);
    assert.deepEqual(mine.effects, video.effects, what);
    assert.deepEqual([...mine.blocked.keys()].filter((id) => video.blocked.has(id)), [...video.blocked.keys()], `${what}: left out where the video leaves it out`);
  }
});

test('an effect with its own page: the live picture takes the same page and words as the video', () => {
  const words = ['One', 'clear', 'fact', 'about', 'seeds.'].map((t, i) => [t, 100 + i * 90, 300, 80, 30, 0]);
  const own = { width: 1800, height: 1200, words, css: { w: 900 }, fields: [], blurred: { pii: [] } };
  const meta = { words, css: { w: 900 }, pii: [], fields: [] };
  const point = { id: 's2', broll: { kind: 'page', assetId: 'ast_point', page: { marks: [{ text: 'about seeds' }] } } };
  const from = { assetId: 'ast_own', text: 'clear fact' };
  const item = (id, effect, params = { from }) => ({ ...fx(id, effect, 'Water', params), anchor: { ...fx(id, effect, 'Water').anchor, sceneId: 's2' } });
  const sheets = { ast_own: own, ast_point: own };
  for (const scenes of [[point], [{ id: 's2' }]]) {
    for (const effect of ['page', 'wallpage', 'marker', 'circle']) {
      const mine = printedOn([item('fx1', effect)], { scenes }, sheets);
      const video = videoPrinted([item('fx1', effect)], { scenes }, () => ({ width: 1800, height: 1200, meta }));
      assert.equal(mine.effects[0].page?.ref, 'ast_own', effect);
      assert.deepEqual(mine.effects, video.effects, effect);
      assert.equal(mine.blocked.size, 0, effect);
    }
  }
  const wrong = [item('fx1', 'page', { from: { assetId: 'ast_own', text: 'not there' } })];
  assert.equal(printedOn(wrong, { scenes: [point] }, sheets).blocked.get('fx1'), 'These words are not on the page. Copy them from the page.');
  assert.equal(videoPrinted(wrong, { scenes: [point] }, () => ({ width: 1800, height: 1200, meta })).blocked.get('fx1'), 'These words are not on the page. Copy them from the page.');
});
