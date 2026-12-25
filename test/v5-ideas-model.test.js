// App v5 Ideas: the rules behind the board: score words and their reasons, ages, facts and how sure they are, warnings, the order, the forms
// and the other views' rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wordOf, decidingReasons, sidesOf, STRONG, GOOD } from '../public/v5/features/ideas/score.model.js';
import { toStory, factsOf, whyOf, ageParts, langOf, sameStories } from '../public/v5/features/ideas/story.model.js';
import { boardKey, buildBoard, stepId, videosByTopic } from '../public/v5/features/ideas/board.model.js';
import { linkRequest, ownIdea, sourceRequest } from '../public/v5/features/ideas/forms.model.js';
import { channelRows, researchState, sourceHealth, topicRows, trendingRows } from '../public/v5/features/ideas/lists.model.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { validatePackage } from '../src/content/package-schema.js';
import { contentChecks } from '../src/qc/checks.js';
import { defaultSettings } from '../src/core/settings.js';
import { IDEAS } from '../public/v5/strings/en.ideas.js';
import { ago, board, breakdown, evidence, NOW, topic } from './v5-ideas-fixtures.mjs';

test('a score is a word, with the two reasons that decided it', () => {
  assert.equal(wordOf(STRONG), 'strong');
  assert.equal(wordOf(STRONG - 0.01), 'good');
  assert.equal(wordOf(GOOD - 0.01), 'weak');
  assert.equal(wordOf(undefined), 'weak');
  assert.deepEqual(decidingReasons(breakdown(), 'strong'), [{ key: 'channelFit', good: true }, { key: 'evidenceStrength', good: true }]);
  const weak = breakdown({ channelFit: { value: 0.1, weight: 0.3 }, recency: { value: 0.3, weight: 1 } });
  assert.deepEqual(decidingReasons(weak, 'weak'), [{ key: 'recency', good: false }, { key: 'channelFit', good: false }]);
  assert.deepEqual(sidesOf(null), { pro: [], con: [] });
});

test('every reason key the server writes has plain words', () => {
  for (const key of ['channelFit', 'audienceRelevance', 'evidenceStrength', 'practicalUsefulness', 'freshness', 'demand', 'visualPotential', 'originalAngle', 'productionEffort', 'shelfLife', 'coverage', 'recency']) {
    assert.ok(IDEAS.reason[key]?.good && IDEAS.reason[key]?.bad, key);
  }
});

test('ages are said in minutes, hours and days; an unknown date says so', () => {
  assert.deepEqual(ageParts(null), { key: 'unknown', n: 0 });
  assert.deepEqual(ageParts(0.5), { key: 'minutes', n: 30 });
  assert.deepEqual(ageParts(1.2), { key: 'hour', n: 1 });
  assert.deepEqual(ageParts(30), { key: 'day', n: 1 });
  assert.deepEqual(ageParts(75), { key: 'days', n: 3 });
});

test('the same thing said by two sites is one confirmed fact; one site, one source', () => {
  const t = topic('a', {
    evidence: [
      evidence('e1', { publisher: 'Acme Blog', claims: [{ text: 'Parrot reads menus aloud in ten languages', type: 'vendor_claim' }, { text: 'It costs nothing this month', type: 'vendor_claim' }] }),
      evidence('e2', { publisher: 'Daily Wire Example', trust_tier: 'reputable', claims: [{ text: 'Parrot reads menus aloud in ten languages today', type: 'confirmed_fact' }] }),
    ],
  });
  const [first, second] = factsOf(t, { now: NOW });
  assert.equal(first.state, 'confirmed');
  assert.equal(first.sources.length, 2);
  assert.equal(second.state, 'one');
  assert.equal(second.byCompany, true);
});

test('a flagged source makes its facts disputed; a source past the news age makes them old', () => {
  const flagged = topic('a', { evidence: [evidence('e1', { status: 'disputed' })] });
  assert.equal(factsOf(flagged, { now: NOW })[0].state, 'disputed');
  const stale = topic('b', { evidence: [evidence('e2', { published_at: ago(24 * 9) })] });
  assert.equal(factsOf(stale, { now: NOW })[0].state, 'old');
  assert.equal(factsOf({ ...stale, kind: 'evergreen' }, { now: NOW })[0].state, 'one');
});

test('a story says when only one source says it, when no source is official and when it is older than two days', () => {
  const s = toStory(topic('a', { evidence: [evidence('e1', { trust_tier: 'community', published_at: ago(60) })] }), { now: NOW });
  assert.deepEqual(s.warnings, ['not-official', 'old'], 'one line, not two that say nearly the same');
  assert.deepEqual(toStory(topic('o', { evidence: [evidence('e1', { trust_tier: 'primary' })] }), { now: NOW }).warnings, ['one-source']);
  assert.equal(s.ageHours, 60);
  const two = toStory(topic('b', { evidence: [evidence('e1'), evidence('e2', { publisher: 'Other Site' })] }), { now: NOW });
  assert.deepEqual(two.warnings, []);
  const idea = toStory(topic('c', { kind: 'evergreen', evidence: [], idea: { takeaway: 'Trim long pastes', problem: 'Messages get refused' } }), { now: NOW });
  assert.deepEqual(idea.warnings, []);
  assert.deepEqual(idea.what, ['Messages get refused']);
});

test('the headline is not repeated as what happened, and nothing is made up when a source gives only its title', () => {
  const t = topic('a', { title: 'Parrot reads menus aloud', evidence: [evidence('e1', { claims: [{ text: 'Parrot reads menus aloud', type: 'confirmed_fact' }, { text: 'The update adds spoken menus to the free plan from Monday.', type: 'confirmed_fact' }] })] });
  const s = toStory(t, { now: NOW });
  assert.deepEqual(s.what, ['The update adds spoken menus to the free plan from Monday.']);
  assert.equal(s.ticks.length, 0);
  assert.deepEqual(toStory(topic('b', { title: 'Parrot reads menus', evidence: [evidence('e2', { claims: [{ text: 'Parrot reads menus', type: 'confirmed_fact' }] })] }), { now: NOW }).what, []);
});

test('why you is the app\'s own reason, with a marker on its first words', () => {
  assert.deepEqual(whyOf(topic('a', { daily: { rank: 1, why: 'AI trick viewers can use today · 5h old' } }), NOW), { text: 'AI trick viewers can use today · 5h old', mark: 'AI trick viewers can use today' });
  const insight = whyOf(topic('b', { demand: { insight: { text: 'Your phone can now read a menu to you, which helps at small shops with no printed card at all.' } } }), NOW);
  assert.equal(insight.mark, 'Your phone can now read a menu to you');
});

test('a Hindi headline and a Hinglish one are marked for the screen reader', () => {
  assert.equal(langOf('अब फ़ोन मेन्यू पढ़कर सुनाएगा'), 'hi');
  assert.equal(langOf('Phone se menu kaise sunein'), 'hi-Latn');
  assert.equal(langOf('Parrot reads menus'), '');
});

test('the board: one big cutting, three smaller, the rest; later ones leave it and keep their order', () => {
  const b = buildBoard(board(), { now: NOW });
  assert.equal(b.lead.id, 't1');
  assert.deepEqual(b.second.map((s) => s.id), ['t2', 't3', 't4']);
  assert.deepEqual(b.rest.map((s) => s.id), ['t5', 't6']);
  const l = buildBoard(board(), { now: NOW, laterIds: ['t3', 't1'], hidden: new Set(['t2']) });
  assert.equal(l.lead.id, 't4');
  assert.deepEqual(l.later.map((s) => s.id), ['t3', 't1']);
  assert.equal(l.total, 5);
  assert.equal(buildBoard([], { now: NOW }).empty, true);
  assert.equal(buildBoard([topic('w', { score: 0.2 })], { now: NOW }).weakOnly, true);
});

test('300 topics: the board keeps them all, off the screen until asked', () => {
  const many = Array.from({ length: 300 }, (_, i) => topic(`m${i}`, { title: `Story number ${i} about gadget ${i}` }));
  const b = buildBoard(many, { now: NOW });
  assert.equal(b.total, 300);
  assert.equal(b.order.length, 300);
});

test('a video already made for a story is found by its topic', () => {
  const map = videosByTopic([{ id: 'v1', topic_id: 't1', state: 'idea' }, { id: 'v2', topic_id: 't2', state: 'cancelled' }]);
  assert.deepEqual([...map], [['t1', 'v1']]);
});

test('keys: J K and the arrows move inside the board, Enter opens, M makes, L keeps for later; none while typing', () => {
  const ctx = { typing: false, dialog: false, onControl: false };
  assert.equal(boardKey({ key: 'j' }, ctx), 'next');
  assert.equal(boardKey({ key: 'ArrowUp' }, ctx), 'previous');
  assert.equal(boardKey({ key: 'Enter' }, ctx), 'open');
  assert.equal(boardKey({ key: 'M' }, ctx), 'make');
  assert.equal(boardKey({ key: 'l' }, ctx), 'later');
  assert.equal(boardKey({ key: 'Enter' }, { ...ctx, onControl: true }), null);
  assert.equal(boardKey({ key: 'm' }, { ...ctx, typing: true }), null);
  assert.equal(boardKey({ key: 'm' }, { ...ctx, dialog: true }), null);
  assert.equal(boardKey({ key: 'l', ctrlKey: true }, ctx), null);
  assert.equal(stepId(['a', 'b'], 'b', 1), 'b');
  assert.equal(stepId(['a', 'b'], null, 1), 'a');
  assert.equal(stepId([], 'a', 1), null);
});

test('a pasted link: its site name, how far it is trusted, and his tick for the company\'s own page', () => {
  assert.equal(linkRequest({ url: 'parrot news' }).problem, 'bad');
  assert.deepEqual(linkRequest({ url: 'https://www.acme.example/news/1' }).body, { url: 'https://www.acme.example/news/1', publisher: 'acme.example', trust_tier: 'community', is_vendor: false });
  assert.equal(linkRequest({ url: 'https://acme.example/x', official: true }).body.trust_tier, 'primary');
  assert.equal(linkRequest({ url: 'https://acme.example/x', needWords: true }).problem, 'words');
  assert.equal(linkRequest({ url: 'https://acme.example/x', needWords: true, title: 'Parrot' }).body.title, 'Parrot');
  assert.equal(sourceRequest({ name: 'A', url: 'https://acme.example/feed' }).ok, false);
  assert.equal(sourceRequest({ name: 'Acme', url: 'https://acme.example/feed', kind: 'atom' }).body.kind, 'atom');
});

test('his own idea (title, first line, points) passes the app\'s own package check, in his words', () => {
  const settings = defaultSettings();
  const made = ownIdea({ title: 'Ask your phone to read a menu', first: 'Can your phone read this menu to you?', points: '- Open the camera\n- Press the speaker button\n' }, settings);
  assert.equal(made.ok, true);
  assert.equal(made.idea.scenes.length, 2);
  assert.equal(made.idea.takeaway, 'Press the speaker button');
  assert.deepEqual(made.idea.claims, []);
  const pkg = packageFromIdea({ ...made.idea, id: 'x' }, settings);
  assert.deepEqual(validatePackage(pkg).issues ?? [], []);
  assert.deepEqual(contentChecks(pkg, { settings }).filter((c) => c.status === 'fail'), []);
  assert.equal(ownIdea({ title: 'Hi', first: 'A first line', points: 'x' }, settings).field, 'title');
  assert.equal(ownIdea({ title: 'A long title', first: '', points: 'x' }, settings).field, 'first');
  assert.equal(ownIdea({ title: 'A long title', first: 'A first line', points: 'x\n'.repeat(7) }, settings).field, 'points');
});

test('a title and one line are enough: the app\'s own checks pass, and only his words are spoken', () => {
  const settings = defaultSettings();
  for (const [title, first] of [['Ask your phone to read a menu', 'Can your phone read this menu to you?'], ['Phone menu reader', 'Your phone reads the menu out loud.']]) {
    const made = ownIdea({ title, first, points: '  \n' }, settings);
    assert.equal(made.ok, true);
    assert.deepEqual(made.idea.claims, []);
    const pkg = packageFromIdea({ ...made.idea, id: 'x' }, settings);
    assert.deepEqual(validatePackage(pkg).issues ?? [], []);
    assert.deepEqual(contentChecks(pkg, { settings }).filter((c) => c.status === 'fail'), []);
    assert.equal(new Set(made.idea.hooks.map((h) => h.text)).size, made.idea.hooks.length, 'no hook twice');
    for (const scene of made.idea.scenes) assert.ok([title, first].includes(scene.narration), scene.narration);
  }
});

test('all topics: search and the chosen part', () => {
  const list = [topic('a', { title: 'Parrot reads menus', score: 0.9 }), topic('b', { title: 'Lantern translates signs', score: 0.3, pillar: 'tutorial' })];
  assert.deepEqual(topicRows(list, { now: NOW }).map((s) => s.id), ['a', 'b']);
  assert.deepEqual(topicRows(list, { q: 'lantern', now: NOW }).map((s) => s.id), ['b']);
  assert.deepEqual(topicRows(list, { filter: 'strong', now: NOW }).map((s) => s.id), ['a']);
  assert.deepEqual(topicRows(list, { filter: 'tutorial', now: NOW }).map((s) => s.id), ['b']);
  assert.deepEqual(topicRows(list, { hidden: new Set(['a']), now: NOW }).map((s) => s.id), ['b']);
});

test('trending, channels, sources and the research line turn server answers into plain rows', () => {
  const t = trendingRows({ fetchedAt: ago(1), google: { items: [{ query: 'parrot app', trafficLabel: '5K+', startedAt: ago(3), news: [{ title: 'n', url: 'javascript:x', source: 'S' }] }] }, gnews: { items: [], error: 'HTTP 500' }, youtube: { items: [], skipped: 'No key' } }, NOW);
  assert.equal(t.google.rows[0].url, '', 'only web links');
  assert.equal(t.news.failed, 'HTTP 500');
  assert.equal(t.youtube.skipped, 'No key');
  const [v] = channelRows([{ video_id: 'v1', title: 'T', channel: 'C', views: 2400, published_at: ago(2), url: 'https://youtube.example/v1' }], NOW);
  assert.equal(v.perHour, 1200);
  assert.equal(sourceHealth({}).state, 'never');
  assert.equal(sourceHealth({ last_fetched_at: ago(1), last_status: 'ok (12 items)' }).items, 12);
  assert.deepEqual(sourceHealth({ last_fetched_at: ago(1), last_status: 'error: HTTP 403' }).error, { key: 'http', n: 403 });
  assert.equal(sourceHealth({ last_fetched_at: ago(1), last_status: 'error: getaddrinfo ENOTFOUND x' }).error.key, 'reach');
  assert.equal(researchState(null).state, 'unread');
  assert.equal(researchState([]).state, 'never');
  assert.equal(researchState([{ status: 'running', started_at: ago(0) }]).state, 'running');
  assert.equal(researchState([{ status: 'failed', finished_at: ago(1), error: 'disk full\nstack' }]).why, 'disk full');
  assert.equal(researchState([{ status: 'succeeded', finished_at: ago(1), stats: { topicsCreated: 3, failedSources: [{}] } }]).failed, 1);
});

test('other stories on the same thing', () => {
  const list = [topic('a', { title: 'Parrot app reads menus aloud' }), topic('b', { title: 'Parrot app now reads menus' }), topic('c', { title: 'Lantern translates signs' })];
  assert.deepEqual(sameStories(list, 'a').map((t) => t.id), ['b']);
});
