// Hallmark A3 + B4: the v2 Record page says the current line to a screen reader, never prints the '//' pause marks, and shows HOW each line
// is said (stressed words, pauses, energy / pace / tone) like the old teleprompter. Dependency-free (fake DOM, no browser).
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { createDocument, FakeEvent } = await import('./v2-fake-dom.mjs');
const M = await import('../public/v2/features/record/record.model.js');
const V = await import('../public/v2/features/record/record.view.js');
const R = await import('../public/v2/features/record/record.route.js');
const { STRINGS } = await import('../public/v2/strings/en.js');

const scene = (narration, delivery) => ({ narration, ...(delivery ? { delivery } : {}) });
const detail = (scenes, over = {}) => ({ item: { id: 'v1', title: 'Claude memory check', language: 'hinglish' }, version: { package: { scenes, ...over } } });
const CUE = 'Claude ne *police* ko / fake *tip* bheji // aur kisi ko pata nahi chala.';
const PLAIN = 'Claude ne police ko fake tip bheji aur kisi ko pata nahi chala.';

// ---------- A3: the '//' marks never show ----------
test('stripPauses removes only stand-alone / and // marks and tidies the spaces', () => {
  assert.equal(M.stripPauses('One // two / three'), 'One two three');
  assert.equal(M.stripPauses('// start and end //'), 'start and end');
  assert.equal(M.stripPauses('and/or http://x.example 1/2'), 'and/or http://x.example 1/2');
  assert.equal(M.stripPauses('plain line'), 'plain line');
  assert.equal(M.stripPauses(''), '');
});

test('linesFrom: a narration with // marks is shown without them (and a line that is only marks is dropped)', () => {
  const m = M.linesFrom(detail([scene('Pehli // line'), scene(' // '), scene('Doosri line / yahan')]));
  assert.deepEqual([...m.lines], ['Pehli line', 'Doosri line yahan']);
});

// ---------- B4: the cue as parts ----------
test('cueParts: stressed words, short and long pauses, in the order said (same rules as the old teleprompter)', () => {
  assert.deepEqual(M.cueParts('Claude *ne* / police // *fake tip* bheji.'), [
    { word: 'Claude', stress: false }, { word: 'ne', stress: true }, { pause: 'short' }, { word: 'police', stress: false }, { pause: 'long' },
    { word: 'fake', stress: true }, { word: 'tip', stress: true }, { word: 'bheji.', stress: false },
  ]);
  assert.deepEqual(M.cueParts(''), []);
  assert.deepEqual(M.cueParts('*one two'), [{ word: 'one', stress: true }, { word: 'two', stress: true }], 'an open star stresses to the end');
});

test('linesFrom: a cue that says exactly the narration gives marks; style comes from energy, pace and tone', () => {
  const m = M.linesFrom(detail([scene(PLAIN, { cue: CUE, energy: 'high', pace: 'fast', tone: 'curious' })]));
  assert.equal(m.lines[0], PLAIN);
  assert.equal(m.hasMarks, true);
  const c = m.cues[0];
  assert.equal(c.parts.filter((p) => p.stress).length, 2);
  assert.equal(c.parts.filter((p) => p.pause).length, 2);
  assert.deepEqual([c.energy, c.pace, c.tone], ['high', 'fast', 'curious']);
  assert.ok(Object.isFrozen(c) && Object.isFrozen(m.cues));
});

test('linesFrom: a cue for other words is ignored (plain line), but the style still shows; no delivery = no cue; odd data never throws', () => {
  const m = M.linesFrom(detail([
    scene(PLAIN, { cue: 'Something *else* entirely', energy: 'calm' }),
    scene('No delivery here.'),
    scene('Only a cue without marks.', { cue: 'Only a cue without marks.' }),
    scene('Odd.', { cue: 5, energy: 'loud', pace: null, tone: 7 }),
    scene('Empty.', {}),
  ]));
  assert.equal(m.lines.length, 5);
  assert.deepEqual({ ...m.cues[0] }, { parts: null, energy: 'calm', pace: null, tone: null });
  assert.equal(m.cues[1], null);
  assert.equal(m.cues[2], null, 'a cue with no stress and no pause adds nothing');
  assert.equal(m.cues[3], null, 'unknown values are dropped');
  assert.equal(m.cues[4], null);
  assert.equal(m.hasMarks, false);
  assert.equal(M.linesFrom(null).cues.length, 0);
  assert.equal(M.linesFrom(detail([scene('A.', { cue: 'A.', energy: 'intense' })])).hasMarks, false);
});

test('linesFrom: cues stay lined up with the lines when a blank scene is dropped', () => {
  const m = M.linesFrom(detail([scene('   '), scene('Second line.', { cue: 'Second *line*.', energy: 'high' }), scene('Third.')]));
  assert.deepEqual([...m.lines], ['Second line.', 'Third.']);
  assert.equal(m.cues.length, 2);
  assert.ok(m.cues[0].parts);
  assert.equal(m.cues[1], null);
});

// ---------- B4: the view ----------
const page = (scenes, index = 0) => {
  const model = M.linesFrom(detail(scenes));
  let st = M.start(model.lines.length);
  for (let i = 0; i < index; i += 1) st = M.next(st);
  return String(V.recordHtml('v1', model, st, {}));
};

test('a marked line: stressed words are bold and underlined text, pauses are the words "pause" / "long pause", never colour alone', () => {
  const m = page([scene(PLAIN, { cue: CUE, energy: 'high', pace: 'fast', tone: 'curious' })]);
  assert.match(m, /<strong class="pp-rec__stress">police<\/strong>/);
  assert.match(m, /<strong class="pp-rec__stress">tip<\/strong>/);
  assert.match(m, /<span class="pp-rec__pause" data-pause="short">pause<\/span>/);
  assert.match(m, /<span class="pp-rec__pause" data-pause="long">long pause<\/span>/);
  assert.match(m, /class="pp-rec__cue"[^>]*>[^<]*high energy, fast, curious/);
  assert.match(m, /class="pp-rec__legend"/);
  assert.match(m, /<p class="pp-rec__line"[^>]*>Claude ne /);
});

test('the legend is plain English and explains both marks', () => {
  const L = STRINGS.record.legend;
  assert.match(L, /bold and underlined/i);
  assert.match(L, /pause/i);
  assert.doesNotMatch(L, /colou?r/i, 'it must not teach colour as the meaning');
});

test('a line with no cue is drawn exactly as before: plain text, no cue strip', () => {
  const m = page([scene('Just plain.'), scene(PLAIN, { cue: CUE, energy: 'high' })]);
  assert.match(m, /<p class="pp-rec__line"[^>]*>Just plain\.<\/p>/);
  assert.doesNotMatch(m, /pp-rec__cue|pp-rec__stress|pp-rec__pause/);
});

test('a script with marks on some lines keeps the legend on every line (nothing jumps), but a script with none has no legend', () => {
  const some = [scene('Just plain.'), scene(PLAIN, { cue: CUE })];
  assert.match(page(some, 0), /pp-rec__legend/);
  assert.match(page(some, 1), /pp-rec__legend/);
  assert.doesNotMatch(page([scene('One.'), scene('Two.')]), /pp-rec__legend/);
});

test('a line with only a style (no marks) shows the cue strip and no marks; the tone is escaped text', () => {
  const m = page([scene('Plain words here.', { cue: 'Other words', energy: 'calm', pace: 'slow', tone: '<b>x</b>' })]);
  assert.match(m, /calm, slow, &lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(m, /<b>x/);
  assert.match(m, /<p class="pp-rec__line"[^>]*>Plain words here\.<\/p>/);
});

test('normal pace is not said (it is the default); every energy has a plain word', () => {
  const m = page([scene('A line.', { cue: 'A line.', energy: 'normal', pace: 'normal' })]);
  assert.match(m, /class="pp-rec__cue"[^>]*>[^<]*normal energy</);
  assert.doesNotMatch(m, /normal energy, normal/);
  for (const e of ['intense', 'high', 'normal', 'calm']) assert.equal(typeof STRINGS.record.energy[e], 'string', e);
  for (const p of ['fast', 'slow']) assert.equal(typeof STRINGS.record.pace[p], 'string', p);
});

test('a marked line still has one h1 and exactly one primary button', () => {
  const m = page([scene(PLAIN, { cue: CUE, energy: 'high' })]);
  assert.equal((m.match(/<h1/g) ?? []).length, 1);
  assert.equal((m.match(/class="btn btn-primary/g) ?? []).length, 1);
});

// ---------- A3: the live region says the line ----------
function rig(scenes) {
  const doc = createDocument();
  const pageEl = doc.createElement('div');
  doc.body.append(pageEl);
  const said = [];
  const deps = { say: (k, t) => said.push([k, t]), paint: (el, m) => { el.markup = String(m); }, go() {}, load: async () => detail(scenes), wake: async () => null };
  const key = (k) => doc.dispatchEvent(new FakeEvent('keydown', { key: k }));
  return { pageEl, said, key, render: () => R.render(pageEl, ['v1'], {}, deps) };
}

test('next and previous say "Line n of total." and then the line itself, without the // marks', async () => {
  const r = rig([scene('Pehli line'), scene('Doosri // line'), scene('Teesri line')]);
  const p = await r.render();
  r.key(' ');
  assert.deepEqual(r.said.at(-1), ['polite', 'Line 2 of 3. Doosri line']);
  r.key(' ');
  assert.deepEqual(r.said.at(-1), ['polite', 'Line 3 of 3. Teesri line']);
  r.key('ArrowLeft');
  assert.deepEqual(r.said.at(-1), ['polite', 'Line 2 of 3. Doosri line']);
  r.key(' ');
  r.key(' ');
  assert.deepEqual(r.said.at(-1), ['polite', 'That was the last line.']);
  p.destroy();
});

test('a marked line is announced as plain words (no star, no pause mark)', async () => {
  const r = rig([scene('Pehli.'), scene(PLAIN, { cue: CUE, energy: 'high', pace: 'fast', tone: 'curious' })]);
  const p = await r.render();
  r.key(' ');
  assert.deepEqual(r.said.at(-1), ['polite', `Line 2 of 2. ${PLAIN}`]);
  p.destroy();
});
