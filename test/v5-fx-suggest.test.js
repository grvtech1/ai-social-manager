// "Suggest places": at most three places for an effect, each with a plain reason, worked out from what the page has.
// Made-up words and a made-up web page only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/core/plan.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { numbersIn } from '../src/edit/spoken-numbers.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { previewPlan } from '../public/v5/features/edit/fx.plan.model.js';
import { candidateOf } from '../public/v5/features/edit/fx.library.model.js';
import { suggestPlaces } from '../public/v5/features/edit/fx.suggest.model.js';

const engine = { planFootage, effects: effectsFrom(RECIPES), recipes: RECIPES, numbersIn };

/** Sentences said one after another, 0.4 s a word, 0.5 s between sentences. `gap`: a longer pause before a sentence. */
function video(points, { effects = [], inserts = [], popups = [], pageWords = null, mark = null, shown = [] } = {}) {
  const words = [];
  const lines = [];
  let t = 0.4;
  for (const [sceneIndex, point] of points.entries()) {
    for (const sentence of point.sentences) {
      const first = words.length;
      for (const text of sentence.split(' ')) {
        const [said, pause] = text.split('~'); // "word~1.2": a pause of 1.2 s before it
        const word = pause ? text.slice(0, text.indexOf('~')) : said;
        t += Number(pause ?? 0);
        words.push({ text: word, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.34) * 1000) / 1000 });
        t += 0.4;
      }
      lines.push({ id: `l${lines.length + 1}`, sceneId: `s${sceneIndex + 1}`, takeId: 'take1', status: 'kept', text: sentence, start: words[first].start, end: words.at(-1).end });
      t += 0.5;
    }
  }
  const scenes = points.map((point, i) => ({
    id: `s${i + 1}`, role: i ? 'context' : 'hook', narration: point.sentences.join(' '),
    ...(point.page ? { broll: { kind: 'page', assetId: 'ast_page', ...(mark ? { page: { marks: [{ text: mark }] } } : {}) } } : {}),
  }));
  const pkg = { takePlan: { engine: 'lines', lines }, scenes, presenter: { layout: 'face' }, editSettings: { effects, inserts } };
  const doc = buildDoc({ pkg, take: { id: 'take1', words }, rules: pauseRules(), captionLines: { lines: shown } });
  const clock = outputClock(doc, { rules: pauseRules() });
  const pageData = pageWords ? { ast_page: { width: 1080, height: 1920, css: { w: 1080 }, words: pageWords.split(' ').map((w, i) => [w, 100 + (i % 5) * 150, 300 + Math.floor(i / 5) * 60, 130, 40, 0]) } } : {};
  const input = { doc, clock, pkg, settings: { presenter: {} }, pageData, popups };
  return { input, words, effects, at: (text) => words.findIndex((w) => w.text === text) };
}

const FILLER = 'we walk slowly past the old wooden shed and look around';
const PAGE = 'Plants grow faster when the soil stays warm through the whole night';
const story = (extra) => video([
  { sentences: ['Seeds sleep inside tiny brown shells all winter long.'] },
  { sentences: [`${FILLER}.`, 'Almost 90% of them wake up in spring.'] },
  { sentences: [`${FILLER}.`, 'lekin the cold ones keep waiting for weeks.', `${FILLER}.`, `${FILLER}.`] },
  { sentences: ['because the soil stays warm through the night for them.'], page: true },
  { sentences: [`${FILLER}.`, `${FILLER}.`] },
], { pageWords: PAGE, ...extra });

const suggest = (v, opts) => suggestPlaces(engine, v.input, v.effects, opts);
const brief = (list) => list.map((s) => [s.effect, s.words]);

/** The notes the video would have with these effects. */
const notesWith = (v, list) => previewPlan(engine, v.input, [...v.effects, ...list.map((s, i) => ({ ...candidateOf(engine, v.input.doc, s.effect, s.target, s.params), id: `t${i}` }))]).notes;

test('a number, a turn and words of the page: three places in time order, the same on a second call', () => {
  const v = story({ mark: 'soil stays warm' });
  const got = suggest(v);
  assert.deepEqual(got.map((s) => s.kind), ['number', 'turn', 'page']);
  assert.deepEqual(got[0].words, '90%');
  assert.equal(got[0].effect, 'stamp');
  assert.equal(got[0].params.word, '90%');
  assert.equal(got[0].reason, 'You say "90%" here. A stamp makes the number land.');
  assert.equal(got[1].effect, 'snap');
  assert.equal(got[1].reason, 'The talk turns at "lekin". A quick zoom marks the turn.');
  assert.ok(['marker', 'page'].includes(got[2].effect), got[2].effect);
  assert.match(got[2].reason, /^These words are on your page\./);
  assert.ok(got.every((s, i) => !i || s.target.firstWord > got[i - 1].target.lastWord), 'in time order, never two on one moment');
  assert.equal(got[2].words, 'the soil stays warm through', 'a phrase does not end on a small word');
  assert.deepEqual(suggest(v), got);
});

test('every offered effect draws, and the three together raise no warning', () => {
  const v = story({ mark: 'soil stays warm' });
  const got = suggest(v);
  assert.equal(got.length, 3);
  for (const one of got) assert.deepEqual(notesWith(v, [one]), []);
  assert.deepEqual(notesWith(v, got), []);
});

test('nothing fits a plain short video', () => {
  assert.deepEqual(suggest(video([{ sentences: ['Seeds sleep inside shells.'] }, { sentences: ['Water wakes them up.'] }])), []);
});

test('not in the first 3 seconds and not in the last second and a half', () => {
  const v = video([{ sentences: ['Over 5000 seeds sleep here.'] }, { sentences: [`${FILLER}.`, 'and they are 7000'] }]);
  const got = suggest(v).filter((s) => s.kind === 'number');
  assert.deepEqual(got, []);
});

test('not on words that carry an effect, a card of his, or a pop-up', () => {
  const base = story();
  const at = base.at('90%');
  const held = [{ id: 'fx1', effect: 'zoom', v: 1, params: { ...RECIPES.zoom.defaults }, anchor: { takeId: 'take1', sceneId: 's2', firstWord: at, lastWord: at, lead: 0, lag: 0 } }];
  const card = [{ takeId: 'take1', fromWord: at, toWord: at, from: base.words[at].start, to: base.words[at].end, look: 'text' }];
  for (const extra of [{ effects: held }, { inserts: card }, { popups: [{ sceneId: 's2', word: '90%' }] }]) {
    assert.equal(suggest(story(extra)).some((s) => s.kind === 'number'), false, JSON.stringify(Object.keys(extra)));
  }
});

test('a year, a version and a list position are not numbers that must land; a said amount is', () => {
  const numbers = (sentence) => suggest(video([{ sentences: ['Seeds sleep inside tiny brown shells all winter long.'] }, { sentences: [`${FILLER}.`, sentence, `${FILLER}.`] }])).filter((s) => s.kind === 'number');
  assert.deepEqual(numbers('it all began in 2026 for us.'), []);
  assert.deepEqual(numbers('we use version 4.5 of the tool.'), []);
  assert.deepEqual(numbers('now comes step 2 of the work.'), []);
  assert.deepEqual(numbers('pehla thing is the water here.'), []);
  assert.deepEqual(brief(numbers('we sold 5 lakh of these seeds.')), [['stamp', '5 lakh']]);
  assert.deepEqual(brief(numbers('it takes paanch hazaar drops a day.')), [['stamp', 'paanch hazaar']]);
  assert.equal(numbers('it takes paanch hazaar drops a day.')[0].params.word, 'PAANCH HAZAAR', 'as he says it, never converted');
});

test('a number he corrected in the caption is offered as he corrected it', () => {
  const points = [{ sentences: ['Seeds sleep inside tiny brown shells all winter long.'] }, { sentences: [`${FILLER}.`, 'they found 14 bag in there.', `${FILLER}.`] }];
  const text = 'they found 140 bug in there.';
  const got = suggest(video(points, { shown: [{ id: 'l3', text, said: points[1].sentences[1], mark: '140 bug' }] })).filter((s) => s.kind === 'number');
  assert.deepEqual(got.map((s) => [s.effect, s.params.word]), [['stamp', '140']]);
  const popped = { shown: [{ id: 'l3', text, said: points[1].sentences[1], mark: '140 bug' }], popups: [{ sceneId: 's2', word: '140' }] };
  assert.deepEqual(suggest(video(points, popped)).filter((s) => s.kind === 'number'), [], 'the video pops it up already');
});

test('a number too long for the stamp gets a small zoom instead', () => {
  const v = video([{ sentences: ['Seeds sleep inside tiny brown shells all winter long.'] }, { sentences: [`${FILLER}.`, 'almost paanch hazaar chhe sau drops.', `${FILLER}.`] }]);
  const got = suggest(v).filter((s) => s.kind === 'number');
  assert.deepEqual(got.map((s) => [s.effect, s.params.size]), [['zoom', 'small']]);
  assert.match(got[0].reason, /A small zoom makes the number land\.$/);
});

test('page words: the same words in the same order, two of them or one long one', () => {
  const page = (sentence, mark) => suggest(video([{ sentences: ['Seeds sleep inside tiny brown shells all winter long.'] }, { sentences: [`${FILLER}.`] }, { sentences: [sentence, `${FILLER}.`], page: true }], { pageWords: PAGE, mark: mark === undefined ? 'soil stays warm' : mark })).filter((s) => s.kind === 'page');
  assert.deepEqual(page('warm night soil is what they like.'), []);
  assert.deepEqual(page('the cold is bad for them all.'), []);
  assert.equal(page('the soil stays warm for them today.').length, 1);
  assert.deepEqual(page('the soil stays warm for them today.')[0].words, 'the soil stays warm');
  assert.deepEqual(page('the soil stays warm for them today.', null), [], 'the video draws nothing on a page without marked words');
});

test('a turn is the first or second word of a sentence, or follows a pause; one a video', () => {
  const turns = (...sentences) => suggest(video([{ sentences: ['Seeds sleep inside tiny brown shells all winter long.'] }, { sentences: [`${FILLER}.`, ...sentences, `${FILLER}.`] }])).filter((s) => s.kind === 'turn');
  assert.deepEqual(turns('they are small but they are strong.'), []);
  assert.deepEqual(brief(turns('they are small but~0.4 they are strong.')), [['snap', 'but']]);
  assert.equal(turns('so but they are strong.').length, 1);
  assert.equal(turns('lekin they are strong.', `${FILLER}.`, 'magar they are slow.').length, 1);
  assert.equal(turns('sach yeh hai that they wait.')[0].words, 'sach yeh hai');
});

test('a new part with a change of picture gets a whip, and a long still stretch a slow push', () => {
  const v = video([
    { sentences: ['Seeds sleep inside tiny brown shells all winter long.'] },
    { sentences: [`${FILLER}.`, `${FILLER}.`, `${FILLER}.`, `${FILLER}.`] },
    { sentences: ['fresh water comes next for every one of them.'], page: true },
  ], { pageWords: 'nothing here matches at all' });
  const got = suggest(v);
  assert.deepEqual(got.map((s) => s.effect).sort(), ['push', 'whip']);
  assert.match(got.find((s) => s.effect === 'push').reason, /^The picture stays the same for \d+ seconds here\. A slow push keeps it moving\.$/);
  assert.equal(got.find((s) => s.effect === 'whip').reason, 'A new part starts here and the picture changes. A whip joins the two.');
});

test('No thanks: the same effect on the same words does not come back; changed words may', () => {
  const v = story();
  const first = suggest(v).find((s) => s.kind === 'number');
  assert.match(first.key, /^take1:stamp:\d+-\d+:90%$/);
  const after = suggest(v, { dismissed: new Set([first.key]) });
  assert.equal(after.some((s) => s.key === first.key), false);
  const changed = video([
    { sentences: ['Seeds sleep inside tiny brown shells all winter long.'] },
    { sentences: [`${FILLER}.`, 'Almost 80% of them wake up in spring.'] },
  ]);
  assert.equal(suggest(changed, { dismissed: new Set([first.key]) }).some((s) => s.words === '80%'), true);
});
