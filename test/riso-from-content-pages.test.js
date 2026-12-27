// Printed pages in a script-made reel (src/riso/from-content/pages.js): an engine with page beats gets them from closed lists, a page holds only
// spoken words and fixed words, the limits are code, and an engine without them changes nothing.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeEngine, timelineOf } from './riso-from-content.helpers.js';


const { makeCard } = await import('../src/riso/from-content/card.js');
const { cardOf } = await import('../src/riso/from-content/templates.js');
const { shotPlan } = await import('../src/riso/from-content/shots.js');
const { engineCheck } = await import('../src/riso/from-content/build-stage.js');
const { drawReel } = await import('../src/riso/from-content/draw.js');

const tempDir = () => fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR, 'pages-'));
const DOC = ['at', 'then', 'enter', 'view', 'kicker', 'title', 'sub', 'rows', 'body'];
const LISTING = ['at', 'then', 'enter', 'view', 'paper', 'edition', 'tag', 'title', 'facts', 'focus', 'body', 'picture'];
const SCREEN = ['at', 'then', 'enter', 'view', 'title', 'files', 'text', 'strong'];
const PROOF = ['at', 'then', 'enter', 'view', 'labels', 'before', 'after', 'mark', 'note', 'body', 'title', 'section'];
const VIEWS = { pageDoc: [['clipped', 'letter'], DOC], pageListing: [['glass', 'cutting'], LISTING], pageScreen: [['laptop', 'phone'], SCREEN], pageProof: [['slips', 'galley'], PROOF] };
const PAGES = Object.entries(VIEWS).flatMap(([beat, [views, args]]) => views.map((view) => ({ view, beat, args })));
const ALL_VIEWS = PAGES.map((p) => p.view);
const KINDS = ['exam', 'book', 'chat'];

const NOUNS = ['kagaz', 'patang', 'nadi', 'pahad', 'kitab', 'darwaza', 'khidki', 'chabi', 'diya', 'rasta', 'baadal', 'mitti'];
/** `n` made-up lines of six words with no number in them, one shot each. */
const textsOf = (n) => Array.from({ length: n }, (_, i) => Array.from({ length: 6 }, (_, k) => NOUNS[(i + k * 5) % NOUNS.length]).join(' '));
const MANY = timelineOf(textsOf(16));

const askedShots = (user) => [...user.matchAll(/^(\d+[ab]) \[([a-z|]+)\] (.*)$/gm)].map(([, id, allowed, text]) => ({ id, allowed: allowed.split('|'), text }));
const thing = (words, at, kind = '') => ({ kind, words, at });
/** A good pick of one page: two words of the line for its title, the next two for the marked line. */
const pagePick = ({ id, text }, view) => {
  const w = text.split(' ');
  return { id, template: 'page', things: [thing(`${w[0]} ${w[1]}`, w[0], view), thing(`${w[2]} ${w[3]}`, w[2])] };
};
const plainPick = ({ id, allowed, text }) => {
  const w = text.split(' ');
  const things = { opener: [thing(`${w[0]} ${w[1]}`, w[0]), thing('', w[1], 'book')], close: [thing(`${w[0]} ${w[1]}`, w[0])], number: [thing('', w[0], 'book')], ending: [thing(w[0], w[0])], picture: [thing('', w[0], 'book')] };
  return { id, template: allowed[0], things: things[allowed[0]] };
};
/** An AI that takes a page wherever it may, a new view each time. */
function pageAi(views = ALL_VIEWS, pick = null) {
  const asked = [];
  let next = 0;
  const call = async ({ user, schema }) => {
    asked.push(user);
    const answer = (s) => (s.allowed.includes('page') ? (pick ?? pagePick)(s, views[next++ % views.length]) : plainPick(s));
    return { data: schema.parse({ shots: askedShots(user).map(answer) }) };
  };
  return { call, asked };
}
const ok = async () => ({ refused: [], warned: [] });
const make = (over = {}) => makeCard({ timeline: MANY, kinds: KINDS, pages: PAGES, call: pageAi().call, check: ok, series: 'Meri Series', ...over });
const shotsOf = (card) => Object.values(card.scenes).flatMap((s) => (s.split ? [s, s.split] : [s]));
const isPage = (beat) => beat.beat.startsWith('page');
const pagesOf = (card) => shotsOf(card).flatMap((s, index) => s.beats.filter(isPage).map((beat) => ({ index, scene: s, beat })));
/** Every string a page prints (the word the engine marks is one of them; the view's name is not printed). */
const printed = (value) => {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.entries(value).filter(([k]) => !['view', 'at', 'then', 'enter'].includes(k)).flatMap(([, v]) => printed(v)) : [];
};

test('engineCheck: a pack without page beats has no pages; one with them lists every view, its beat and what the beat takes', async () => {
  const { engineDir } = fakeEngine(tempDir());
  assert.deepEqual((await engineCheck({ engineDir })).pages, []);
  fs.writeFileSync(path.join(engineDir, 'page-beats.js'), `function pageDoc() {} function pageProof() {}
export const PAGE_ARGS = [[pageDoc, ['view', 'title']], [pageProof, ['view', 'after']]];
export const PAGE_VIEWS = { pageDoc: [['clipped', 'letter'], 'title'], pageProof: [['slips'], 'after'] };`);
  assert.deepEqual((await engineCheck({ engineDir })).pages, [
    { view: 'clipped', beat: 'pageDoc', args: ['view', 'title'] },
    { view: 'letter', beat: 'pageDoc', args: ['view', 'title'] },
    { view: 'slips', beat: 'pageProof', args: ['view', 'after'] },
  ]);
});

test('drawReel: the pages of the engine pack reach the card', async () => {
  const base = tempDir();
  const engine = fakeEngine(base);
  fs.writeFileSync(path.join(engine.engineDir, 'page-beats.js'), `function pageScreen() {}
export const PAGE_ARGS = [[pageScreen, ${JSON.stringify(SCREEN)}]];
export const PAGE_VIEWS = { pageScreen: [['phone'], 'text'] };`);
  const dir = path.join(base, 'reel'), stageDir = path.join(base, 'stage');
  fs.mkdirSync(path.join(dir, 'stage'), { recursive: true });
  fs.mkdirSync(stageDir, { recursive: true });
  fs.writeFileSync(path.join(stageDir, 'timeline.json'), JSON.stringify(MANY));
  const ai = pageAi(['phone']);
  await drawReel({ dir, stageDir, engine: { dir: engine.engineDir }, series: 'Meri Series', call: ai.call, log: () => {} });
  const card = JSON.parse(fs.readFileSync(path.join(dir, 'card', 'card.json'), 'utf8'));
  assert.deepEqual(pagesOf(card).map((p) => p.beat.args.view), ['phone']);
});

test('makeCard: an engine without pages never gets the page template, and its prompt does not name one', async () => {
  const ai = pageAi();
  const { card } = await make({ pages: [], call: ai.call });
  assert.ok(askedShots(ai.asked[0]).every((s) => !s.allowed.includes('page')));
  assert.doesNotMatch(ai.asked[0], /\bpages?\b/i);
  assert.equal(pagesOf(card).length, 0);
});

test('makeCard: a page is offered to the long shots without a role, and the prompt lists the views', async () => {
  const ai = pageAi();
  await make({ call: ai.call });
  const shots = shotPlan(MANY);
  for (const asked of askedShots(ai.asked[0])) {
    const shot = shots.find((s) => s.id === asked.id);
    assert.equal(asked.allowed.includes('page'), shot.role === 'free' && shot.e - shot.s >= 2.4, asked.id);
  }
  for (const view of ALL_VIEWS) assert.match(ai.asked[0], new RegExp(`^- ${view}: .+`, 'm'));
  const short = pageAi();
  await make({ timeline: timelineOf(['kagaz patang nadi pahad.', 'kitab darwaza.', 'khidki chabi diya rasta.'], 0.4), call: short.call });
  assert.ok(askedShots(short.asked[0]).every((s) => !s.allowed.includes('page')));
});

test('makeCard: a page is one beat of the engine, with its view, the spoken title and the marked line on the spoken word', async () => {
  const { card } = await make({ call: pageAi(['clipped']).call });
  const [{ scene, beat }] = pagesOf(card);
  assert.equal(scene.layout, 'word');
  assert.equal(scene.beats.length, 1);
  assert.equal(beat.beat, 'pageDoc');
  assert.deepEqual([beat.x, beat.y, beat.args.view, beat.args.enter], [540, 830, 'clipped', { start: 0 }]);
  const marked = beat.args.rows.filter((r) => r.mark === 'marker');
  assert.equal(marked.length, 1);
  assert.equal(marked[0].text, marked[0].text.trim());
  assert.match(beat.args.at.word, /^\^.+\$$/);
  assert.ok(marked[0].text.startsWith(beat.args.at.word.slice(1, -1)), 'the marker lands on the first word it covers');
});

test('makeCard: each kind of page gets the arguments its beat takes, and no others', async () => {
  for (const { view, beat: name, args } of PAGES) {
    const { card } = await make({ call: pageAi([view]).call });
    const [{ beat }] = pagesOf(card);
    assert.equal(beat.beat, name, view);
    assert.deepEqual(Object.keys(beat.args).filter((k) => !args.includes(k)), [], view);
    const words = printed(beat.args);
    assert.ok(words.some((w) => w.includes(' ')) && words.every((w) => w.trim() !== ''), `${view}: ${words.join(' / ')}`);
    assert.equal(Boolean(beat.args.then), name === 'pageProof', `${view}: only a correction has a second moment`);
  }
});

test('makeCard: a view whose beat does not take what the app gives it is not offered', async () => {
  const ai = pageAi();
  await make({ pages: PAGES.map((p) => (p.beat === 'pageProof' ? { ...p, args: ['view', 'at'] } : p)), call: ai.call });
  assert.doesNotMatch(ai.asked[0], /galley|slips/);
  assert.match(ai.asked[0], /clipped/);
});

test('makeCard: at most one page in four shots, never two in a row, no view twice, never the first or the last shot', async () => {
  const { card } = await make();
  const pages = pagesOf(card);
  assert.ok(pages.length >= 2 && pages.length <= 4, `${pages.length} pages`);
  assert.equal(new Set(pages.map((p) => p.beat.args.view)).size, pages.length);
  pages.forEach((p, i) => assert.ok(i === 0 || p.index - pages[i - 1].index > 1, 'two pages in a row'));
  assert.ok(pages.every((p) => p.index > 0 && p.index < shotsOf(card).length - 1));
});

const SHOTS = shotPlan(MANY);
const fillOf = (shot, view) => {
  const w = shot.words.map((x) => x.w);
  return [shot.id, { template: 'page', things: [{ kind: view, text: `${w[0]} ${w[1]}`, at: w[0] }, { kind: '', text: `${w[2]} ${w[3]}`, at: w[2] }] }];
};
/** The card of page fills at these places, view by view. */
const cardAt = (places, views) => cardOf(SHOTS, new Map(places.map((p, i) => fillOf(SHOTS[p], views[i]))), { kinds: KINDS, series: 'Meri Series', pages: PAGES });
const placed = (card) => pagesOf(card).map((p) => p.index);
const typed = (scene) => scene.beats.find((b) => b.beat === 'typeLine' || b.beat === 'objection')?.args.text;
const marked = (shot) => `${shot.words[2].w} ${shot.words[3].w}`;

test('cardOf: a page over a limit is the words card with its marked line, never a page', () => {
  const fifth = cardAt([1, 3, 5, 7, 9], ['clipped', 'letter', 'glass', 'cutting', 'laptop']);
  assert.deepEqual(placed(fifth), [1, 3, 5, 7], 'four in sixteen shots');
  assert.equal(typed(shotsOf(fifth)[9]), marked(SHOTS[9]));
  const row = cardAt([3, 4], ['clipped', 'letter']);
  assert.deepEqual(placed(row), [3]);
  assert.equal(typed(shotsOf(row)[4]), marked(SHOTS[4]));
  const twice = cardAt([3, 6], ['phone', 'phone']);
  assert.deepEqual(placed(twice), [3]);
  assert.equal(typed(shotsOf(twice)[6]), marked(SHOTS[6]));
  const ends = cardAt([0, 15], ['clipped', 'letter']);
  assert.deepEqual(placed(ends), []);
});

test('makeCard: a page turned down by a limit is not asked for again', async () => {
  const ai = pageAi(['phone']);
  const { card } = await make({ call: ai.call });
  assert.equal(pagesOf(card).length, 1);
  assert.equal(ai.asked.length, 1);
});

for (const [why, bad, said] of [
  ['a title the line does not say', (s) => ({ id: s.id, template: 'page', things: [thing('jhootha sheershak', 'x', 'phone'), thing(s.text.split(' ')[2], 'x')] }), /not words in a row/],
  ['a marked line the line does not say', (s) => ({ id: s.id, template: 'page', things: [thing(s.text.split(' ')[0], 'x', 'phone'), thing('99 percent sahi', 'x')] }), /not words in a row/],
  ['a view that does not exist', (s) => pagePick(s, 'billboard'), /is not a page/],
  ['the same words as title and marked line', (s) => ({ id: s.id, template: 'page', things: [thing(s.text.split(' ')[0], 'x', 'phone'), thing(s.text.split(' ')[0], 'x')] }), /two different/],
  ['a marked line that is too long for its page', (s) => ({ id: s.id, template: 'page', things: [thing(s.text.split(' ')[0], 'x', 'phone'), thing(s.text, 'x')] }), /too long/],
]) {
  test(`makeCard: ${why} is refused, said back to the AI, and never printed`, async () => {
    const ai = pageAi(['phone'], bad);
    const { card } = await make({ call: ai.call });
    assert.equal(ai.asked.length, 3);
    assert.match(ai.asked[1], said);
    assert.equal(pagesOf(card).length, 0);
    assert.doesNotMatch(JSON.stringify(card), /jhootha|99 percent|billboard/);
  });
}

test('makeCard: a brand or an office written in capitals is not printed on a page that looks like a paper; a screen may show it', async () => {
  const texts = textsOf(16).map((t) => t.replace(/^\S+ \S+/, 'ChatGPT jawab'));
  const onPaper = pageAi(['cutting']);
  const paper = await make({ timeline: timelineOf(texts), call: onPaper.call });
  assert.equal(pagesOf(paper.card).length, 0);
  assert.match(onPaper.asked[1], /name/);
  const screen = await make({ timeline: timelineOf(texts), call: pageAi(['laptop']).call });
  assert.equal(pagesOf(screen.card).length, 1);
});

test('names on a page that looks like a paper: known firms and offices, and any capital in the middle of a sentence; a screen may show them', async () => {
  const { namesSomeone, pageMax } = await import('../src/riso/from-content/pages.js');
  for (const name of ['Google ne band kiya', 'paytm ka notice', 'Sebi ka naya rule', 'Aadhaar card band', 'WHATSAPP band hoga', 'OpenAI ka jawab']) assert.equal(namesSomeone('cutting', name), true, name);
  assert.equal(namesSomeone('letter', 'Asha ne likha', 'Kal Asha ne likha tha'), true, 'a capital in the middle of what is said is a name');
  assert.equal(namesSomeone('letter', 'Naya rule aaya', 'Naya rule aaya hai'), false, 'the first word of a line has a capital anyway');
  assert.equal(namesSomeone('letter', 'Naya rule aaya', 'Suno. Naya rule aaya hai'), false, 'so has the first word of a sentence');
  assert.equal(namesSomeone('letter', 'sahi AI jawab'), false);
  assert.equal(namesSomeone('laptop', 'Google ne band kiya'), false, 'a screen shows an app, not a paper');
  for (const odd of ['constructor', 'toString', '__proto__']) assert.deepEqual(pageMax(odd), [14, 12], odd);
});

test('makeCard: each view takes only as many letters as it holds', async () => {
  const texts = textsOf(16).map((t) => t.replace(/^(\S+ \S+) \S+ \S+/, '$1 sawaal poochho'));
  const onLetter = pageAi(['letter']);
  assert.equal(pagesOf((await make({ timeline: timelineOf(texts), call: onLetter.call })).card).length, 0);
  assert.match(onLetter.asked[1], /too long \(at most 12 letters\)/);
  assert.equal(pagesOf((await make({ timeline: timelineOf(texts), call: pageAi(['slips']).call })).card).length, 1);
});

test('makeCard: a channel name too long for the masthead is not printed', async () => {
  const { card } = await make({ series: 'Meri Bahut Lambi Series', call: pageAi(['glass']).call });
  assert.equal(pagesOf(card)[0].beat.args.paper, 'Video Notes');
});

test('makeCard: the small print and the labels are fixed, hold no number and no name, and no page has a number the line does not say', async () => {
  for (const view of ALL_VIEWS) {
    const { card } = await make({ series: 'Top 5 tricks', call: pageAi([view]).call });
    const [{ beat }] = pagesOf(card);
    for (const text of printed(beat.args)) assert.doesNotMatch(text, /\d/, `${view}: ${text}`);
    assert.doesNotMatch(beat.args.body ?? '', /ChatGPT|Google|OpenAI|Times|tricks/);
    assert.ok(printed(beat.args).some((t) => /draw/i.test(t)), `${view} says it is a drawing`);
  }
  const named = await make({ series: 'Meri Series', call: pageAi(['glass']).call });
  assert.equal(pagesOf(named.card)[0].beat.args.paper, 'Meri Series');
});

test('makeCard: the small print never holds the words of its own page (the engine refuses that)', async () => {
  const texts = textsOf(16).map((t) => t.replace(/^\S+ \S+/, 'video drawing'));
  const { card } = await make({ timeline: timelineOf(texts), call: pageAi(['clipped']).call });
  const [{ beat }] = pagesOf(card);
  assert.ok(beat.args.body.length > 60);
  assert.doesNotMatch(beat.args.body, /video drawing/i);
});

test('makeCard: a kept page pick gives the same card without the AI; an older engine has it asked again', async () => {
  const one = await make();
  const down = async () => { throw new Error('must not be asked'); };
  const two = await make({ call: down, picks: one.picks });
  assert.deepEqual(two.card, one.card);
  const byId = (picks) => [...picks].sort((a, b) => a.id.localeCompare(b.id)); // a shot that was asked twice stands last
  assert.deepEqual(byId(two.picks), byId(one.picks));
  const ai = pageAi();
  const old = await make({ pages: [], call: ai.call, picks: one.picks });
  assert.equal(pagesOf(old.card).length, 0);
  assert.deepEqual(askedShots(ai.asked[0]).map((s) => s.id).sort(), one.picks.filter((p) => p.template === 'page').map((p) => p.id).sort());
});

test('makeCard: a page the engine refuses only once a limit lets it in costs that shot, not every picture of the reel', async () => {
  const check = async (card) => ({ refused: shotsOf(card).flatMap((s, i) => (s.beats.some((b) => b.args.view === 'phone') ? [`scene ${i + 1}: no phone`] : [])), warned: [] });
  let next = 0;
  const views = ['laptop', 'phone', 'glass'];
  const ai = pageAi(views, (s) => pagePick(s, views[Math.min(next++, 2)]));
  const { card } = await make({ check, call: ai.call });
  assert.ok(!pagesOf(card).some((p) => p.beat.args.view === 'phone'));
  assert.ok(pagesOf(card).some((p) => p.beat.args.view === 'laptop'), 'the other pages stay');
});

test('makeCard: the plain card draws chat only when the engine has no other drawing', async () => {
  const down = async () => { throw new Error('down'); };
  const kindsOf = (card) => shotsOf(card).flatMap((s) => s.beats.map((b) => b.args.kind)).filter(Boolean);
  const many = kindsOf((await make({ kinds: ['chat', 'exam', 'book', 'search'], call: down })).card);
  assert.ok(many.length > 0 && !many.includes('chat'), many.join());
  const only = kindsOf((await make({ kinds: ['chat'], call: down })).card);
  assert.ok(only.length > 0 && only.every((k) => k === 'chat'));
});

test('makeCard: the AI is told to use chat only for talking or asking', async () => {
  const ai = pageAi();
  await make({ pages: [], call: ai.call });
  assert.doesNotMatch(ai.asked[0], /else "chat"/);
  assert.match(ai.asked[0], /"chat" only when/);
});

test('cardOf: a page starts on a word early enough for all its moments to be read before the cut', () => {
  const texts = textsOf(16);
  const timeline = timelineOf(texts, 0.45);
  const shots = shotPlan(timeline);
  const last = shots[3].words.slice(-2).map((w) => w.w);
  const fill = (view) => new Map([[shots[3].id, { template: 'page', things: [{ kind: view, text: `${shots[3].words[0].w} ${shots[3].words[1].w}`, at: '' }, { kind: '', text: last.join(' '), at: '' }] }]]);
  const at = (view) => {
    const [{ beat }] = pagesOf(cardOf(shots, fill(view), { kinds: KINDS, series: 's', pages: PAGES }));
    return shots[3].words.find((w) => new RegExp(beat.args.at.word).test(w.w)).t;
  };
  // the marker of a screen comes only after the whole prompt has typed itself
  const typed = Math.min(1.3, 0.03 * `${shots[3].words[0].w} ${shots[3].words[1].w}${last.join(' ')}`.length);
  assert.ok(at('phone') + typed + 0.3 <= shots[3].e - 0.5, `${at('phone')} + ${typed} in a shot that ends at ${shots[3].e}`);
  assert.ok(at('clipped') > at('phone'), 'a paper page only needs the time of its marker');
});
