// R4-V2 P6-B1: the Image posts pages (plan 5.7, tests first). Dependency-free: node built-ins only (no zod, no browser).
// - the limits are the ones in src/imageposts/spec.js (read as text, so a change there fails here), the endpoints are the ones api-imageposts.js registers.
// - counts: every filter number is the length of the list it shows; All is the total.
// - the cover is locked first (and the call to action last); slide count stays 4 to 9; only his own photo or screenshot slides can be removed.
// - Approve turns into "Publish to Instagram"; an edit sends an approved post back to Your turn.
// - caption 2,100 (2,200 with the hashtags on Instagram) and at most 5 hashtags.
// The views' markup is checked as a string through a tiny document stub (the primitives import the v1 lib.js, which reads `document` once).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const A = await import('../public/v2/features/posts/posts.api.js');
const { listHtml } = await import('../public/v2/features/posts/list.view.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
const { STRINGS: S } = await import('../public/v2/strings/en.js');

// ---------- fixtures: the shapes GET /api/image-posts and GET /api/image-posts/:id return ----------
let n = 0;
const row = (state, extra = {}) => ({
  id: `p${++n}`, kind: 'daily', template: 'chat', title: `Post number ${n}`, state, origin: 'manual', createdAt: '2026-11-0' + (1 + (n % 5)) + 'T10:00:00.000Z', updatedAt: '2026-11-05T10:00:00.000Z',
  cover: '/files/a/0.png', slides: 7, slideImages: ['/files/a/0.jpg', '/files/a/1.jpg', '/files/a/2.jpg'], igPostedAt: null, ytPostedAt: null, fbPostedAt: null, lastError: null, ...extra,
});
const many = (count, state) => Array.from({ length: count }, () => row(state));
const FIVE_STATES = [...many(2, 'review'), ...many(3, 'approved'), row('publishing'), ...many(4, 'published'), row('failed'), row('generating', { slides: 0, slideImages: [] }), row('rejected')];

const slide = (type, extra = {}) => ({ type, ...extra });
const SLIDES = [
  slide('cover', { badge: 'AI TRICK', hook: 'Use *Gmail* search like a pro', sub: 'Three operators that save an hour', hookOptions: undefined }),
  slide('point', { heading: 'Find mail from one person', body: 'Type from:name in the search box.', teaser: 'Next: dates' }),
  slide('steps', { heading: 'Three steps', steps: ['Open Gmail', 'Type from:', 'Press Enter'] }),
  slide('prompt', { label: 'Copy this', prompt: 'Summarise [email] in 3 lines', note: 'Fill in [email]' }),
  slide('shot', { assetId: 'ast_abc123', heading: 'My screen', caption: 'Real inbox' }),
  slide('point', { heading: 'Why it works', body: 'Search is faster than folders.' }),
  slide('cta', { headline: 'Which trick do you use?', sub: 'Tell me below' }),
];
const detail = (state, extra = {}) => ({
  ...row(state), theme: null, spec: { kind: 'daily', template: 'chat', slides: SLIDES, caption: 'Three Gmail tricks that save time every week. Save this post for later.', hashtags: ['#AI', '#Gmail'], hookOptions: ['Gmail search *tricks* nobody told you', 'Stop *scrolling* your inbox'] },
  slideFiles: SLIDES.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })),
  slideText: SLIDES.map((s) => [s.hook ?? s.heading ?? s.label ?? s.headline, s.sub ?? s.body ?? '']),
  renderIssues: [], caption: 'x', evidence: [], generation: { method: 'ai', model: 'm' }, igUrl: null, ytUrl: null, fbUrl: null, igState: null, fbState: null,
  instagram: { ready: true, missing: [], mode: 'live', via: 'quick' }, facebook: { ready: false, missing: ['Connect your Page'], connected: false, page: null }, job: null,
  value: { passed: 4, total: 6, items: [{ id: 'hook', ok: true, label: 'Hook stops the scroll', fix: null, critical: false }, { id: 'prompt', ok: false, label: 'A copy-paste prompt', fix: 'Add a prompt slide.', critical: true }], critical: [] },
  coverPhoto: false, ...extra,
});
const OPTIONS = { templates: ['breaking', 'chat', 'quiz', 'mistake', 'top3', 'classic'].map((id) => ({ id, name: id, help: '', kinds: id === 'breaking' ? ['news'] : id === 'chat' || id === 'mistake' ? ['daily', 'work'] : ['news', 'daily', 'work'] })) };

// ---------- limits and endpoints are the real ones ----------
test('the limits are the ones spec.js and the Instagram publisher enforce', () => {
  const spec = read('src/imageposts/spec.js');
  const num = (name) => Number(new RegExp(`${name}\\s*=\\s*([\\d_]+)`).exec(spec)[1].replace(/_/g, ''));
  assert.equal(A.LIMITS.slidesMin, num('MIN_SLIDES'));
  assert.equal(A.LIMITS.slidesMax, num('MAX_SLIDES'));
  assert.equal(A.LIMITS.hashtagsMax, num('MAX_HASHTAGS'));
  assert.equal(A.LIMITS.captionMax, num('CAPTION_MAX'));
  assert.equal(A.LIMITS.captionWithTagsMax, 2200, 'Instagram allows 2,200 with the hashtags (spec.js comment)');
  assert.deepEqual([A.LIMITS.slidesMin, A.LIMITS.slidesMax, A.LIMITS.hashtagsMax, A.LIMITS.captionMax], [4, 9, 5, 2100]);
  assert.deepEqual([A.LIMITS.instagramPicturesMin, A.LIMITS.instagramPicturesMax], [2, 10]);
  assert.ok(Object.isFrozen(A.LIMITS));
});

test('every endpoint the page calls is registered by api-imageposts.js, with the same verb', () => {
  const server = read('src/web/api-imageposts.js');
  const routes = [...server.matchAll(/router\.(get|post|put)\('([^']+)'/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`);
  for (const name of Object.keys(A.ENDPOINTS)) {
    const { method, path: p } = A.endpoint(name, 'ID');
    const pattern = p.replace(/\/ID(?=\/|$)/g, '/:id').replace(/\/templates\/[^/]+/, '/templates/:id');
    assert.ok(routes.includes(`${method} ${pattern}`), `${name}: ${method} ${pattern} is a real route`);
  }
  assert.equal(A.endpoint('approve', 'a b').path, '/api/image-posts/a%20b/approve', 'the id is encoded');
  assert.throws(() => A.endpoint('nope', 'x'), /unknown/i);
});

// ---------- states and counts ----------
test('every server state has one group; an unknown state is shown, never dropped', () => {
  assert.deepEqual(['generating', 'review', 'approved', 'publishing', 'published', 'failed', 'rejected'].map(A.stateKey), ['making', 'review', 'approved', 'publishing', 'published', 'failed', 'rejected']);
  assert.equal(A.stateKey('something_new'), 'other');
  assert.equal(A.groupOf('publishing'), 'approved', 'publishing is in the Ready group');
  assert.equal(A.groupOf('generating'), null, 'being made is in All only');
  assert.equal(A.parseFilter('review'), 'review');
  assert.equal(A.parseFilter('rejected'), 'all', 'a filter that is not in the bar falls back to All');
  assert.equal(A.parseFilter(undefined), 'all');
});

test('counts: each filter number is the length of the list it shows, All is the total, needs-you is Your turn', () => {
  const all = A.buildList(FIVE_STATES);
  assert.equal(all.total, FIVE_STATES.length);
  assert.deepEqual(all.counts, { all: 13, review: 2, approved: 4, published: 4, failed: 1 });
  assert.equal(all.cards.length, all.counts.all);
  for (const f of ['review', 'approved', 'published', 'failed']) {
    const view = A.buildList(FIVE_STATES, { filter: f });
    assert.equal(view.cards.length, all.counts[f], `${f}: list length = count`);
    assert.ok(view.cards.every((c) => A.groupOf(c.state) === f));
  }
  assert.equal(all.needsYou, 2);
  assert.equal(A.postsNeedYou(FIVE_STATES), 2);
  assert.equal(A.buildList([]).empty, true);
  assert.equal(A.buildList([]).counts.all, 0);
  assert.equal(A.buildList(null).total, 0, 'a bad answer is an empty list');
});

test('a card has what the page shows and nothing it cannot trust', () => {
  const [card] = A.buildList([row('published', { igPostedAt: '2026-11-04T10:00:00Z', fbPostedAt: '2026-11-04T10:05:00Z', title: 'Gmail ke tricks jo aap nahi jaante hai' })]).cards;
  assert.match(card.href, /^#\/posts\/p\d+$/);
  assert.deepEqual(card.postedOn, ['instagram', 'facebook']);
  assert.equal(card.images.length, 2, 'two slides are enough for the stack');
  assert.equal(card.lang, 'hi-Latn', 'a Hinglish title is marked');
  assert.equal(A.langOf('Five free AI tools for students'), null);
  assert.equal(A.langOf('AI से काम करें'), 'hi');
  const [bad] = A.buildList([row('review', { slideImages: ['javascript:alert(1)', 'https://evil.example/x.jpg', '/files/ok.jpg'] })]).cards;
  assert.deepEqual(bad.images, ['/files/ok.jpg'], 'only the app\'s own media paths become pictures');
});

// ---------- the cover is locked first; 4 to 9 slides ----------
test('cover locked first, call to action locked last, only his own photo or screenshot slides can be removed', () => {
  const rules = A.slideRules(SLIDES);
  assert.equal(rules.length, SLIDES.length);
  assert.deepEqual([rules[0].locked, rules[0].canRemove], [true, false], 'the cover');
  assert.match(rules[0].reason, /cover stays first/i);
  assert.deepEqual([rules.at(-1).locked, rules.at(-1).canRemove], [true, false], 'the last slide');
  assert.equal(rules[1].canRemove, false, 'a written slide stays: the AI wrote it');
  assert.match(rules[1].reason, /own photo or screenshot/i);
  assert.equal(rules[4].canRemove, true, 'the shot slide can go (7 slides, minimum 4)');
});

test('a post keeps 4 to 9 slides: removing stops at the minimum, a full post says why nothing can be added', () => {
  const four = [SLIDES[0], SLIDES[1], SLIDES[4], SLIDES[6]];
  const r = A.slideRules(four);
  assert.equal(r[2].canRemove, false);
  assert.match(r[2].reason, /at least 4 slides/i);
  const nine = [...SLIDES, SLIDES[1], SLIDES[5]];
  assert.equal(nine.length, 9);
  assert.equal(A.canAddSlide(nine).ok, false);
  assert.match(A.canAddSlide(nine).reason, /at most 9 slides/i);
  assert.equal(A.canAddSlide(SLIDES).ok, true);
  assert.equal(A.canAddSlide([SLIDES[0], SLIDES[1], SLIDES[2]]).ok, true, 'below the minimum nothing blocks adding');
});

test('editing a slide returns new slides and leaves the old ones alone; the cover, type and photo stay', () => {
  const before = JSON.stringify(SLIDES);
  const next = A.editSlide(SLIDES, 0, { hook: 'New *hook* here', sub: '  A new line  ' });
  assert.equal(JSON.stringify(SLIDES), before, 'the input is not changed');
  assert.notEqual(next, SLIDES);
  assert.equal(next[0].hook, 'New *hook* here');
  assert.equal(next[0].sub, 'A new line', 'trimmed');
  assert.equal(next[0].type, 'cover');
  assert.equal(next[1], SLIDES[1], 'a slide that was not edited is the same object');
  const steps = A.editSlide(SLIDES, 2, { steps: 'One\n\n Two \nThree' });
  assert.deepEqual(steps[2].steps, ['One', 'Two', 'Three'], 'one per line, blanks dropped');
  const cleared = A.editSlide(SLIDES, 1, { teaser: '   ' });
  assert.equal(cleared[1].teaser, null, 'an empty optional line becomes null');
  assert.equal(A.editSlide(SLIDES, 0, { type: 'cta', assetId: 'x' })[0].type, 'cover', 'only text keys are written');
  assert.equal(A.editSlide(SLIDES, 99, { hook: 'x' }), SLIDES, 'a slide that does not exist changes nothing');
  assert.deepEqual(A.removeSlide(SLIDES, 4).map((s) => s.type), ['cover', 'point', 'steps', 'prompt', 'point', 'cta']);
  assert.equal(A.removeSlide(SLIDES, 0), SLIDES, 'the cover cannot be removed');
});

test('the slide form lists the text a slide has, with a limit only where the spec has one', () => {
  const cover = A.slideFields(SLIDES[0]);
  assert.deepEqual(cover.map((f) => f.key), ['badge', 'hook', 'sub']);
  assert.equal(cover.find((f) => f.key === 'hook').max, 80);
  assert.equal(cover.find((f) => f.key === 'sub').max, 110);
  const steps = A.slideFields(SLIDES[2]);
  assert.equal(steps.find((f) => f.key === 'steps').multiline, true);
  assert.equal(A.slideFields(slide('cta', { headline: 'Hi', sub: 'x' })).map((f) => f.key).join(), 'headline,sub');
  assert.deepEqual(A.slideFields(slide('shot', { assetId: 'ast_abc123' })), [], 'an asset id is not text');
});

// ---------- caption and hashtags ----------
test('caption counts: 2,100 for the caption, 2,200 with the hashtags on Instagram, at most 5 hashtags', () => {
  const ok = A.captionCounts({ caption: 'a'.repeat(100), hashtags: ['#AI', '#Gmail'] });
  assert.deepEqual([ok.chars, ok.tags, ok.overCaption, ok.overInstagram], [100, 2, false, false]);
  assert.equal(ok.withTags, 100 + 2 + '#AI #Gmail'.length, 'caption, a blank line, the hashtags');
  assert.equal(A.captionCounts({ caption: 'a'.repeat(2100), hashtags: [] }).overCaption, false, '2,100 is allowed');
  assert.equal(A.captionCounts({ caption: 'a'.repeat(2101), hashtags: [] }).overCaption, true);
  const longTags = Array.from({ length: 5 }, (_, i) => `#${String(i).repeat(40)}`);
  assert.equal(A.captionCounts({ caption: 'a'.repeat(2100), hashtags: longTags }).overInstagram, true, '2,100 plus five long hashtags goes over 2,200');
  assert.equal(A.captionCounts({ caption: 'a'.repeat(2100), hashtags: ['#AI'] }).overInstagram, false);
  assert.equal(A.captionCounts({ caption: '', hashtags: [] }).withTags, 0);
});

test('hashtags: one word, # added, 2 to 40 letters or digits, no repeats, the sixth is refused', () => {
  assert.deepEqual(A.addTag(['#AI'], 'gmail'), { tags: ['#AI', '#gmail'] });
  assert.deepEqual(A.addTag(['#AI'], '##Tips ').tags, ['#AI', '#Tips']);
  assert.match(A.addTag(['#AI'], 'a').error, /letters, digits or _/);
  assert.match(A.addTag(['#AI'], 'two words').error, /letters, digits or _/);
  assert.match(A.addTag(['#AI'], '#ai').error, /already there/i, 'case does not make a new tag');
  const five = ['#AI', '#a1', '#a2', '#a3', '#a4'];
  assert.match(A.addTag(five, 'more').error, /5 is the limit/);
  assert.equal(A.addTag(five, 'more').tags, five);
  assert.deepEqual(A.removeTag(['#AI', '#x1'], '#AI'), ['#x1']);
  assert.deepEqual(A.removeTag(['#AI', '#x1'], '#none'), ['#AI', '#x1']);
});

// ---------- the status box: Approve -> Publish to Instagram ----------
test('Your turn has one primary button: Approve. Once approved the primary is Publish to Instagram', () => {
  const review = A.buildDetail(detail('review'), { options: OPTIONS });
  assert.deepEqual([review.status.key, review.status.primary.label, review.status.primary.action], ['review', 'Approve', 'approve']);
  const approved = A.buildDetail(detail('approved'), { options: OPTIONS });
  assert.deepEqual([approved.status.key, approved.status.primary.label, approved.status.primary.action], ['approved', 'Publish to Instagram', 'publish']);
  assert.match(approved.status.sub, /7 pictures/);
  assert.match(approved.status.sub, /any edit sends it back to Your turn/);
  assert.equal(A.afterEdit('approved'), 'review', 'an edit sends an approved post back to Your turn');
  assert.equal(A.afterEdit('review'), 'review');
  assert.equal(A.afterEdit('published'), 'published', 'a published post is not reopened by the page');
});

test('every state says what is happening, and a button only where there is something to press', () => {
  const by = (state, extra) => A.buildDetail(detail(state, extra), { options: OPTIONS }).status;
  assert.equal(by('generating', { job: { id: 'j', type: 'imagepost.make', status: 'running' } }).primary, null, 'being made: nothing to do');
  assert.equal(by('generating', { job: { id: 'j', type: 'imagepost.make', status: 'running' } }).key, 'making');
  assert.equal(by('generating').primary.action, 'rewrite', 'interrupted: Try again');
  assert.match(by('generating').line, /interrupted/i);
  assert.equal(by('failed', { lastError: 'Model timed out' }).primary.action, 'rewrite');
  assert.match(by('failed', { lastError: 'Model timed out' }).line, /took too long/);
  assert.equal(by('rejected').primary, null);
  const noIg = by('approved', { instagram: { ready: false, missing: ['Connect Instagram'], mode: 'live', via: null } });
  assert.equal(noIg.primary, null, 'no Publish button when the app cannot publish');
  assert.match(noIg.line, /cannot publish to Instagram yet/);
  const busy = by('approved', { job: { id: 'j', type: 'imagepost.publish', status: 'running' } });
  assert.equal(busy.primary.busy, true, 'while publishing the button shows it is busy');
  const stopped = by('publishing');
  assert.equal(stopped.key, 'publishingStopped', 'publishing with no job left = stopped halfway');
  assert.equal(stopped.primary.action, 'publish');
  const done = by('published', { igPostedAt: '2026-11-05T10:00:00Z', fbPostedAt: '2026-11-05T10:01:00Z' });
  assert.equal(done.primary, null);
  assert.equal(done.line, 'Published on Instagram and Facebook.');
  assert.match(by('approved', { lastError: 'Instagram refused the picture' }).error, /Instagram refused the picture/);
});

test('slides in the detail: the real picture, the written label, the locked cover', () => {
  const m = A.buildDetail(detail('review'), { options: OPTIONS });
  assert.equal(m.slides.length, 7);
  assert.equal(m.slides[0].isCover, true);
  assert.equal(m.slides[0].image, '/files/a/0.jpg');
  assert.match(m.slides[0].label, /^Slide 1 of 7: Use Gmail search like a pro/, 'the stars are not read out');
  assert.deepEqual(m.limits, { count: 7, min: 4, max: 9, atMin: false, atMax: false });
  assert.equal(m.editable, true);
  assert.equal(A.buildDetail(detail('published'), { options: OPTIONS }).editable, false);
  assert.equal(m.value.passed, 4);
  assert.equal(m.hooks.length, 2);
  assert.equal(A.buildDetail(detail('published'), { options: OPTIONS }).hooks.length, 0, 'hooks can be changed only while it can still be edited');
});

// ---------- templates ----------
test('the template picker: 7 + Auto, English names, a template that does not suit the kind is off with the reason', () => {
  const news = A.templateChoices({ kind: 'news', current: 'breaking', info: OPTIONS.templates });
  assert.deepEqual(news.map((t) => t.id), ['auto', 'newsroom', 'breaking', 'chat', 'quiz', 'mistake', 'top3', 'classic']);
  assert.deepEqual(news.map((t) => t.name), ['Auto', 'Newsroom', 'Breaking news', 'Chat screenshot', 'Quiz', 'Mistake vs right', 'Top 3 countdown', 'Classic']);
  assert.equal(news.find((t) => t.id === 'chat').disabled, true);
  assert.equal(news.find((t) => t.id === 'chat').reason, 'Not for AI and tech news');
  assert.equal(news.find((t) => t.id === 'breaking').checked, true);
  const daily = A.templateChoices({ kind: 'daily', current: 'auto', info: OPTIONS.templates });
  assert.equal(daily.find((t) => t.id === 'breaking').disabled, true);
  assert.equal(daily.find((t) => t.id === 'auto').checked, true);
  assert.equal(A.templateChoices({ kind: 'daily', current: 'chat', info: null }).every((t) => !t.disabled), true, 'no server info: nothing is switched off, the server still checks');
  for (const t of daily) assert.ok(!/karo|galti|akhbaar|sawaal/i.test(`${t.name} ${t.help}`), `${t.id}: English only`);
});

// ---------- the keyboard model for the list ----------
test('J and K move through the posts and stop at the ends; the first J starts at the first post', () => {
  assert.equal(A.moveSelection(-1, 'j', 5), 0);
  assert.equal(A.moveSelection(0, 'j', 5), 1);
  assert.equal(A.moveSelection(4, 'j', 5), 4, 'stops at the last');
  assert.equal(A.moveSelection(0, 'k', 5), 0, 'stops at the first');
  assert.equal(A.moveSelection(3, 'k', 5), 2);
  assert.equal(A.moveSelection(-1, 'k', 5), 0);
  assert.equal(A.moveSelection(2, 'j', 0), -1, 'an empty list selects nothing');
  assert.equal(A.moveSelection(2, 'x', 5), 2, 'another key changes nothing');
});

// ---------- the words ----------
test('the strings block is complete: 7 templates + Auto, 5 filters, every state', () => {
  const T = S.posts;
  assert.deepEqual(Object.keys(T.templates).sort(), ['auto', 'breaking', 'chat', 'classic', 'mistake', 'newsroom', 'quiz', 'top3']);
  assert.deepEqual(Object.keys(T.filters).sort(), ['all', 'approved', 'failed', 'label', 'published', 'review']);
  for (const k of ['making', 'review', 'approved', 'publishing', 'published', 'failed', 'rejected']) assert.ok(T.states[k], `state ${k}`);
  assert.deepEqual(T.kinds, { news: 'AI and tech news', daily: 'AI trick', work: 'Office hack' });
});

// ---------- the markup ----------
const text = (markup) => String(markup);
const count = (markup, re) => (text(markup).match(re) ?? []).length;
const noInline = (markup) => { assert.doesNotMatch(text(markup), /\sstyle=|\sonclick=|\sonerror=|\sonload=|<script|javascript:|confirm\(/i); };

test('list markup: one primary, the filter bar with counts, a link and a named picture for every card', () => {
  const model = A.buildList(FIVE_STATES);
  const markup = listHtml(model, { strip: 'Fri 6 Nov' });
  noInline(markup);
  assert.equal(count(markup, /btn-neo|btn-primary/g), 1, 'one primary: Make a post');
  assert.equal(count(markup, /type="radio" name="pfilter"/g), 5);
  assert.match(text(markup), /Your turn <span class="num">2<\/span>|Your turn[^<]*<span[^>]*>2</);
  assert.equal(count(markup, /<li class="pp-pcard[ "]/g), 13);
  assert.equal(count(markup, /href="#\/posts\/p\d+"/g), 13);
  assert.match(text(markup), /2 posts need you/);
  assert.match(text(markup), /13 posts in total/);
  assert.equal(count(markup, /<h1/g), 1);
  assert.equal(count(markup, /<img[^>]*\salt=/g), count(markup, /<img/g), 'every picture has alt');
  assert.match(text(markup), /Being made/);
  assert.doesNotMatch(text(markup), /undefined|NaN|\[object/);
});

test('list markup: the empty state carries its own single primary; the page header does not repeat it', () => {
  const markup = listHtml(A.buildList([]), { strip: '' });
  assert.equal(count(markup, /btn-neo|btn-primary/g), 1);
  assert.match(text(markup), /No image posts yet/);
  assert.equal(count(markup, /name="pfilter"/g), 0, 'no filter bar over nothing');
});

test('list markup: a quiet "More tools" link to #/posts/tools shows with posts and in the empty state, without a second primary', () => {
  const link = /<a class="btn btn-quiet btn-sm" href="#\/posts\/tools">More tools<\/a>/;
  const full = listHtml(A.buildList(FIVE_STATES), {});
  const none = listHtml(A.buildList([]), {});
  assert.match(text(full), link);
  assert.match(text(none), link);
  assert.equal(count(full, /btn-neo|btn-primary/g), 1);
  assert.equal(count(none, /btn-neo|btn-primary/g), 1);
});

test('detail markup: a quiet "More tools" link goes to #/posts/<id>/tools, with the id encoded, on a post with slides and one still being made', () => {
  const link = /<a class="btn btn-quiet btn-sm" href="#\/posts\/p%207%2Fx\/tools">More tools<\/a>/;
  assert.match(text(detailHtml(A.buildDetail(detail('review', { id: 'p 7/x' }), { options: OPTIONS }), { selected: 0 })), link);
  assert.match(text(detailHtml(A.buildDetail(detail('generating', { id: 'p 7/x', slideFiles: [], slideText: [], spec: { kind: 'daily', template: 'chat', slides: [] } }), { options: OPTIONS }), {})), link);
});

test('a title from the data is escaped', () => {
  const markup = listHtml(A.buildList([row('review', { title: '<img src=x onerror=alert(1)>' })]), {});
  assert.doesNotMatch(text(markup), /<img src=x/);
  assert.match(text(markup), /&lt;img src=x/);
});

test('detail markup: one primary, Approve then Publish to Instagram, the locked cover, counters and limits in words', () => {
  const review = detailHtml(A.buildDetail(detail('review'), { options: OPTIONS }), { selected: 0 });
  noInline(review);
  assert.equal(count(review, /btn-neo|btn-primary/g), 1, 'one primary');
  assert.match(text(review), /data-action="approve"/);
  assert.match(text(review), />Approve</);
  assert.equal(count(review, /<h1/g), 1);
  assert.match(text(review), /role="img"/);
  assert.match(text(review), /Slide 1 of 7: Use Gmail search like a pro/);
  assert.equal(count(review, /aria-current="true"/g), 1, 'one slide is current');
  assert.match(text(review), /The cover stays first/);
  assert.match(text(review), /2100|2,100/);
  assert.match(text(review), /2,200/);
  assert.match(text(review), /5 hashtags|of 5/);
  assert.match(text(review), /Layout checks 4 of 6/);
  assert.doesNotMatch(text(review), /Value check/, 'the checks count layout, so the label must not claim value');
  assert.match(text(review), /name="ptpl"/);
  assert.equal(count(review, /name="ptpl"/g), 8, '7 templates + Auto');
  const approved = detailHtml(A.buildDetail(detail('approved'), { options: OPTIONS }), { selected: 0 });
  assert.equal(count(approved, /btn-neo|btn-primary/g), 1);
  assert.match(text(approved), /data-action="publish"/);
  assert.match(text(approved), />Publish to Instagram</);
  assert.doesNotMatch(text(approved), />Approve</, 'Approve is gone once it is approved');
  assert.match(text(approved), /Image posts cannot be scheduled/);
});

test('detail markup: the phone folds Look, Checks and Where closed by default (details without the open attribute under 48rem is the view\'s job)', () => {
  const m = detailHtml(A.buildDetail(detail('review'), { options: OPTIONS }), { selected: 2, open: true });
  assert.equal(count(m, /<details[^>]*class="pp-psec"[^>]*\sopen/g), 3, 'laptop: the three long sections start open');
  const phone = detailHtml(A.buildDetail(detail('review'), { options: OPTIONS }), { selected: 2, open: false });
  assert.equal(count(phone, /<details[^>]*class="pp-psec"[^>]*\sopen/g), 0, 'phone: closed');
  assert.match(text(phone), /Steps, one per line/);
});

test('detail markup: a published post cannot be edited and has no primary; a making post has no editor', () => {
  const pub = detailHtml(A.buildDetail(detail('published', { igPostedAt: '2026-11-05T10:00:00Z', igUrl: 'https://www.instagram.com/p/abc/' }), { options: OPTIONS }), { selected: 0 });
  assert.equal(count(pub, /btn-neo|btn-primary/g), 0);
  assert.doesNotMatch(text(pub), /data-action="slide-save"|data-action="caption-save"/);
  assert.match(text(pub), /href="https:\/\/www\.instagram\.com\/p\/abc\/"/);
  const making = detailHtml(A.buildDetail(detail('generating', { spec: null, slideFiles: [], slideText: [], slideImages: [], slides: 0, job: { id: 'j', type: 'imagepost.make', status: 'running' }, value: null }), { options: OPTIONS }), { selected: 0 });
  assert.match(text(making), /writing and drawing the slides/i);
  assert.equal(count(making, /btn-neo|btn-primary/g), 0);
  noInline(making);
});

// ---------- loading and writing ----------
test('loadList needs the rows, may lose the options, and lets a route change (AbortError) through', async () => {
  const calls = [];
  const api = async (method, p) => { calls.push(`${method} ${p}`); return p.endsWith('/options') ? { templates: [] } : [row('review')]; };
  const ask = (key, fetcher) => fetcher({});
  const ok = await A.loadList({ ask, api });
  assert.equal(ok.rows.length, 1);
  assert.deepEqual(calls.sort(), ['GET /api/image-posts', 'GET /api/image-posts/options']);
  const noOptions = await A.loadList({ ask: (key, f) => (String(key).endsWith('options') ? Promise.reject(new Error('down')) : f({})), api });
  assert.equal(noOptions.options, null, 'the options are an extra');
  await assert.rejects(A.loadList({ ask: (key) => (String(key).endsWith('list') ? Promise.reject(new Error('down')) : Promise.resolve(null)), api }), /down/, 'the rows are required');
  const gone = Object.assign(new Error('cancelled'), { name: 'AbortError' });
  await assert.rejects(A.loadList({ ask: () => Promise.reject(gone), api }), { name: 'AbortError' });
  assert.deepEqual((await A.loadList({ ask: () => Promise.resolve('not a list'), api })).rows, [], 'a bad answer is an empty list');
});

test('send uses the right verb and path, then drops the kept list; a failure drops nothing and keeps the server\'s words', async () => {
  const seen = [];
  const dropped = [];
  const api = async (method, p, body) => { seen.push([method, p, body]); return { ok: true }; };
  await A.send('slides', 'p1', { slides: [] }, { api, drop: (k) => dropped.push(k) });
  assert.deepEqual(seen[0], ['PUT', '/api/image-posts/p1/slides', { slides: [] }]);
  assert.deepEqual(dropped, [A.POSTS_LIST_KEY]);
  const bad = async () => { throw Object.assign(new Error('Approve the post first'), { hint: 'Open the post.' }); };
  await assert.rejects(A.send('publish', 'p1', undefined, { api: bad, drop: (k) => dropped.push(k) }), /Approve the post first/);
  assert.equal(dropped.length, 1, 'nothing was dropped after the failure');
  assert.equal(A.whyText(Object.assign(new Error('Approve the post first'), { hint: 'Open the post.' })), 'Approve the post first Open the post.');
  assert.equal(A.whyText(null), 'This did not work. The reason is not clear. Try again.');
});

test('unsaved text of several slides is applied together; the input is not changed', () => {
  const before = JSON.stringify(SLIDES);
  const out = A.applyDrafts(SLIDES, { 0: { hook: 'New *hook*' }, 1: { body: 'New body' } });
  assert.equal(out[0].hook, 'New *hook*');
  assert.equal(out[1].body, 'New body');
  assert.equal(JSON.stringify(SLIDES), before);
  assert.equal(A.applyDrafts(SLIDES, {}), SLIDES);
});

// ---------- the route and the files ----------
test('the route row matches #/posts and nothing else; core/routes.js has the v2 row (wave 2)', async () => {
  const { ROUTE_ROW, render } = await import('../public/v2/features/posts/posts.route.js');
  assert.equal(ROUTE_ROW.kind, 'v2');
  assert.equal(ROUTE_ROW.key, 'posts');
  assert.equal(ROUTE_ROW.match({ name: 'posts' }), true);
  assert.equal(ROUTE_ROW.match({ name: 'videos' }), false);
  assert.equal(typeof render, 'function');
  assert.match(read('public/v2/core/routes.js'), /key: 'posts'[^\n]*kind: 'v2'[^\n]*features\/posts\/posts\.route\.js/, 'the legacy row was replaced by the v2 one');
});

test('the files follow the v2 rules: no inline style, no handler attribute, no confirm(, no variable named style, no console, no rotation, each under 400 lines', () => {
  const files = ['posts.route.js', 'posts.page.js', 'posts.api.js', 'publish-words.js', 'plain-reason.js', 'list.view.js', 'detail.view.js'].map((f) => `public/v2/features/posts/${f}`).concat('public/v2/css/features/posts.css');
  for (const rel of files) {
    const src = read(rel);
    assert.ok(src.split('\n').length <= 400, `${rel} is at most 400 lines`);
    const body = src.replace(/rotate\(var\(--pp-chev-rotate-open\)\)/g, ''); // the one rotation the foundation allows (the details chevron)
    assert.doesNotMatch(body, /\sstyle=|\bon(click|change|input|error|load|submit)=|\bconfirm\(|\b(const|let|var)\s+style\b|console\.(log|debug)|\brotate\(/, rel);
  }
  const css = read('public/v2/css/features/posts.css');
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|\d(\.\d+)?px/i, 'tokens only: no colour or px');
  assert.ok((css.match(/^\[data-kind="v2"\]|^@media|^\s+\[data-kind="v2"\]|^\}/gm) ?? []).length > 10);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => /\{/.test(l) && !/^@media/.test(l));
  // (Wave 4 review M5: the toast lift above the fixed primary starts at :root because the toast container is outside #view; its :has() is still scoped to v2.)
  assert.ok(rules.every((l) => /^\s*(\[data-kind="v2"\]|:root:has\(\[data-kind="v2"\] )/.test(l)), 'every rule is scoped to [data-kind="v2"]');
});

// ---------- the page controllers, driven through a tiny page stub (no DOM: the browser test does the real thing) ----------
function stubPage() {
  const listeners = {};
  const docStub = { activeElement: null, documentElement: { dataset: {} }, querySelector: () => null, addEventListener() {}, removeEventListener() {}, defaultView: { location: { hash: '' }, history: null, matchMedia: () => ({ matches: false }) } };
  const page = { innerHTML: '', ownerDocument: docStub, contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); } };
  const control = (attrs) => ({ tagName: 'BUTTON', getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs, setAttribute() {}, removeAttribute() {} });
  const click = (attrs) => listeners.click[0]({ target: { closest: () => control(attrs) }, preventDefault() {} });
  const type = (key, value) => listeners.input[0]({ target: { getAttribute: (n) => (n === 'data-slide-field' ? key : null), hasAttribute: () => false, value } });
  return { page, click, type };
}

function controllerDeps(over = {}) {
  const log = { sent: [], said: [], toasts: [], went: [] };
  let current = detail('review', { id: 'p9' });
  const deps = {
    loadDetail: async () => ({ post: JSON.parse(JSON.stringify(current)), options: OPTIONS }),
    send: async (name, id, body) => { log.sent.push([name, id, body]); if (name === 'approve') current = detail('approved', { id: 'p9' }); return { post: { id: 'p10' } }; },
    say: (kind, text) => log.said.push([kind, text]), toast: (text) => log.toasts.push(text), go: (h) => log.went.push(h),
    jobs: { subscribe: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout() {} }, phone: () => false, appData: { store: { get: () => ({ snapshot: null }) } },
    ...over,
  };
  return { deps, log };
}

test('controller: Approve sends the approval, reads the post again and the page now offers Publish to Instagram', async () => {
  const { render } = await import('../public/v2/features/posts/posts.route.js');
  const { page, click } = stubPage();
  const { deps, log } = controllerDeps();
  await render(page, ['p9'], {}, deps);
  assert.match(page.innerHTML, /data-action="approve"/);
  await click({ 'data-action': 'approve' });
  assert.deepEqual(log.sent[0].slice(0, 2), ['approve', 'p9']);
  assert.match(page.innerHTML, /data-action="publish"/);
  assert.doesNotMatch(page.innerHTML, /data-action="approve"/);
  assert.deepEqual(log.toasts, [S.posts.actions.approved]);
});

test('controller: a failed write shows the server\'s words on the page and says them assertively; nothing else changes', async () => {
  const { render } = await import('../public/v2/features/posts/posts.route.js');
  const { page, click } = stubPage();
  const { deps, log } = controllerDeps({ send: async () => { throw Object.assign(new Error('The post changed while it was being approved'), { hint: 'Look at it again.' }); } });
  await render(page, ['p9'], {}, deps);
  await click({ 'data-action': 'approve' });
  assert.match(page.innerHTML, /The post changed while it was being approved Look at it again\./);
  assert.match(page.innerHTML, /data-action="approve"/, 'still in Your turn');
  assert.equal(log.said.at(-1)[0], 'assertive');
});

test('controller: typed slide text is sent as the whole slide list with only that text changed, then cleared', async () => {
  const { render } = await import('../public/v2/features/posts/posts.route.js');
  const { page, click, type } = stubPage();
  const { deps, log } = controllerDeps();
  await render(page, ['p9'], {}, deps);
  await click({ 'data-action': 'slide-save' });
  assert.equal(log.sent.length, 0, 'nothing typed: nothing sent');
  assert.equal(log.toasts.at(-1), S.posts.slide.noChange, 'said as a visible toast, which also announces it');
  type('hook', 'A new *hook* here');
  await click({ 'data-action': 'slide-save' });
  const [name, id, body] = log.sent[0];
  assert.deepEqual([name, id, body.slides.length, body.slides[0].hook, body.slides[0].type, body.slides[1].body], ['slides', 'p9', 7, 'A new *hook* here', 'cover', SLIDES[1].body]);
  await click({ 'data-action': 'slide-save' });
  assert.equal(log.sent.length, 1, 'the draft was cleared by the save');
});

test('controller: moving to another slide keeps what was typed on the first; Try again makes a new post and opens it', async () => {
  const { render } = await import('../public/v2/features/posts/posts.route.js');
  const { page, click, type } = stubPage();
  const { deps, log } = controllerDeps();
  await render(page, ['p9'], {}, deps);
  type('hook', 'Draft hook');
  await click({ 'data-action': 'pslide', 'data-i': '2' });
  assert.match(page.innerHTML, /Slide 3 text/);
  await click({ 'data-action': 'pslide', 'data-i': '0' });
  assert.match(page.innerHTML, /Draft hook/, 'the draft is still in the form');
  await click({ 'data-action': 'rewrite' });
  assert.equal(log.sent.at(-1)[0], 'rewrite');
  assert.deepEqual(log.went, ['#/posts/p10']);
});

test('controller: the list tells the shell its Posts number together with the other numbers the shared data knows (inbox), so no badge is wiped', async () => {
  const { render } = await import('../public/v2/features/posts/posts.route.js');
  const { page } = stubPage();
  const sent = [];
  const win = page.ownerDocument.defaultView;
  win.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init.detail; } };
  win.dispatchEvent = (e) => { sent.push(e); return true; };
  const snapshot = { problemCount: 1, needsYou: 2 };
  const { deps } = controllerDeps({ loadList: async () => ({ rows: FIVE_STATES, options: OPTIONS }), appData: { store: { get: () => ({ snapshot, badges: { inbox: 4, posts: 9 } }) } } });
  await render(page, [], {}, deps);
  assert.deepEqual(sent.map((e) => [e.type, e.detail]), [['app:counts', { problems: 1, videos: 2, inbox: 4, posts: 2 }]], 'his live Posts number (2 to review) replaces the stored one; the Inbox number stays');
});

test('controller: the list opens a filter from the address and Make a post asks, then opens the new post', async () => {
  const { render } = await import('../public/v2/features/posts/posts.route.js');
  const { page, click } = stubPage();
  const { deps, log } = controllerDeps({ loadList: async () => ({ rows: FIVE_STATES, options: OPTIONS }), askDialog: async () => ({ kind: 'daily', instructions: null }) });
  await render(page, [], { state: 'failed' }, deps);
  assert.equal((page.innerHTML.match(/<li class="pp-pcard[ "]/g) ?? []).length, 1, 'only the post that needs a fix');
  await click({ 'data-action': 'make' });
  assert.deepEqual(log.sent[0].slice(0, 3), ['create', '', { kind: 'daily', instructions: null }]);
  assert.deepEqual(log.went, ['#/posts/p10']);
});

// ---------- Publish everywhere: one press for both, and the retry paths a chained run makes common ----------
const FB_READY = { ready: true, missing: [], connected: true, page: null };
test('approved and both platforms ready: the one primary action publishes to both; Facebook not ready keeps Instagram only', () => {
  const both = text(detailHtml(A.buildDetail(detail('approved', { facebook: FB_READY }), { options: OPTIONS }), { selected: 0 }));
  assert.match(both, /data-action="publish-all"/);
  assert.match(both, />Publish to Instagram and Facebook</);
  const igOnly = text(detailHtml(A.buildDetail(detail('approved'), { options: OPTIONS }), { selected: 0 }));
  assert.doesNotMatch(igOnly, /data-action="publish-all"/);
  assert.match(igOnly, /data-action="publish"/);
});

test('Facebook went out and Instagram did not: Instagram can be published again from its own place (no way back otherwise)', () => {
  const m = A.buildDetail(detail('published', { fbPostedAt: '2026-11-14T08:00:00Z', fbUrl: 'https://www.facebook.com/x/posts/1', facebook: FB_READY }), { options: OPTIONS });
  const page = text(detailHtml(m, { selected: 0 }));
  assert.match(page, /data-action="publish"/);
  assert.match(page, />Publish to Instagram</);
  const done = text(detailHtml(A.buildDetail(detail('published', { igPostedAt: '2026-11-14T08:00:00Z', igUrl: 'https://www.instagram.com/p/abc/', fbPostedAt: '2026-11-14T08:00:00Z', facebook: FB_READY }), { options: OPTIONS }), { selected: 0 }));
  assert.doesNotMatch(done, /data-action="publish"/, 'nothing to publish once both are posted');
});

test('Instagram may already show the post (it took it, but the app could not confirm): the check-first warning stays even after Facebook made the post "published"', () => {
  const halfSent = { pictures: 7, carousel: true, published: true };
  const m = A.buildDetail(detail('published', { fbPostedAt: '2026-11-14T08:00:00Z', facebook: FB_READY, igState: halfSent }), { options: OPTIONS });
  assert.equal(m.where.instagram.halfSent, true);
  assert.match(text(detailHtml(m, { selected: 0 })), /Instagram may already show this post/);
  assert.equal(A.buildDetail(detail('published', { igPostedAt: '2026-11-14T08:00:00Z', igState: halfSent }), { options: OPTIONS }).where.instagram.halfSent, false, 'posted: no warning');
  assert.equal(A.buildDetail(detail('approved', { igState: { pictures: 3, carousel: false, published: false } }), { options: OPTIONS }).where.instagram.halfSent, false, 'only pictures sent: nothing live yet');
});

// ---------- A5: an imported design is read-only, says so, and offers "Copy to template" and "Run checks again" ----------
test('an imported design: the model is read-only and says what it is; a normal post has no import part', () => {
  assert.equal(A.buildDetail(detail('review'), { options: OPTIONS }).imported, null);
  const saved = A.buildDetail(detail('review', { importStatus: 'saved_unchecked', importChecks: 'pending', checking: false }), { options: OPTIONS });
  assert.equal(saved.editable, false);
  assert.deepEqual([saved.imported.status, saved.imported.canRunChecks, saved.imported.checking], ['saved_unchecked', true, false]);
  assert.equal(saved.imported.label, 'Imported design · checks pending');
  const failed = A.buildDetail(detail('review', { importStatus: 'saved_unchecked', importChecks: 'failed' }), { options: OPTIONS });
  assert.equal(failed.imported.label, 'Imported design · checks failed');
  const running = A.buildDetail(detail('review', { importStatus: 'saved_unchecked', importChecks: 'pending', checking: true }), { options: OPTIONS });
  assert.equal(running.imported.canRunChecks, false, 'not while they run');
  const ok = A.buildDetail(detail('review', { importStatus: 'verified', importChecks: 'passed' }), { options: OPTIONS });
  assert.equal(ok.imported.label, 'Imported design · read-only');
  assert.equal(ok.imported.canRunChecks, false);
  const legacy = A.buildDetail(detail('approved', { importStatus: 'legacy_unverified', importChecks: null }), { options: OPTIONS });
  assert.equal(legacy.imported.label, 'Imported design · not verified');
  assert.equal(legacy.editable, false);
  assert.deepEqual(A.buildDetail(detail('review', { importStatus: 'verified' }), { options: OPTIONS }).hooks, []);
});

test('the page of an imported design: label, the reason, Copy to template, Run checks again; no edit control is left live', () => {
  const page = (extra) => text(detailHtml(A.buildDetail(detail('review', extra), { options: OPTIONS }), { selected: 1 }));
  const failed = page({ importStatus: 'saved_unchecked', importChecks: 'failed' });
  assert.match(failed, /Imported design · checks failed/);
  assert.match(failed, /Imported designs can&#39;t be edited here\. Copy it to a template to change it\.|Imported designs can't be edited here\. Copy it to a template to change it\./);
  assert.match(failed, /data-action="copy-to-template"/);
  assert.match(failed, /data-action="run-checks"/);
  assert.doesNotMatch(failed, /data-action="slide-save"|data-action="caption-save"|data-action="hook"|data-action="look-apply"|data-slide-field/);
  for (const action of ['slide-up', 'slide-down', 'slide-copy']) assert.match(failed, new RegExp(`data-action="${action}"[^>]*aria-disabled="true"`), `${action} is off`);
  const verified = page({ importStatus: 'verified', importChecks: 'passed' });
  assert.match(verified, /Imported design · read-only/);
  assert.match(verified, /data-action="copy-to-template"/);
  assert.doesNotMatch(verified, /data-action="run-checks"/);
  const running = page({ importStatus: 'saved_unchecked', importChecks: 'pending', checking: true });
  assert.match(running, /data-action="run-checks"[^>]*aria-disabled="true"|Checking now/);
  assert.doesNotMatch(text(detailHtml(A.buildDetail(detail('review'), { options: OPTIONS }), { selected: 1 })), /copy-to-template|run-checks|Imported design/);
});

test('the two new endpoints are registered by the server with the same verb', () => {
  assert.deepEqual([A.endpoint('copyToTemplate', 'p1').method, A.endpoint('copyToTemplate', 'p1').path], ['POST', '/api/image-posts/p1/copy-to-template']);
  assert.deepEqual([A.endpoint('runChecks', 'p1').method, A.endpoint('runChecks', 'p1').path], ['POST', '/api/image-posts/p1/run-checks']);
});

// ---------- A5 third pass: approve waits for the checks; why a check failed ----------
test('v2: Approve is off with the reason while the checks of an import are pending or failed; verified and old imports can be approved', () => {
  const approve = (extra) => text(detailHtml(A.buildDetail(detail('review', extra), { options: OPTIONS }), { selected: 0 }));
  for (const importChecks of ['pending', 'failed']) {
    const m = approve({ importStatus: 'saved_unchecked', importChecks });
    assert.match(m, /data-action="approve"[^>]*aria-disabled="true"/, importChecks);
    assert.match(m, /The checks of this imported design are not finished or have failed\. Run the checks again\./);
  }
  for (const extra of [{ importStatus: 'verified', importChecks: 'passed' }, { importStatus: 'legacy_unverified' }]) {
    const m = approve(extra);
    assert.match(m, /data-action="approve"/);
    assert.doesNotMatch(m, /data-action="approve"[^>]*aria-disabled="true"/);
  }
});

test('v2: a failed check says what is wrong, at most five lines, then "and N more"', () => {
  const problems = Array.from({ length: 7 }, (_, i) => `Slide ${i + 1}: the picture is missing or changed after it was saved.`);
  const m = A.buildDetail(detail('review', { importStatus: 'saved_unchecked', importChecks: 'failed', generation: { method: 'import', import: { checks: 'failed', problems } } }), { options: OPTIONS });
  assert.equal(m.imported.problems.length, 5);
  assert.equal(m.imported.moreProblems, 2);
  const page = text(detailHtml(m, { selected: 0 }));
  assert.match(page, /Slide 1: the picture is missing or changed after it was saved\./);
  assert.match(page, /and 2 more/);
  assert.doesNotMatch(page, /Slide 6:/);
  assert.deepEqual(A.buildDetail(detail('review', { importStatus: 'verified' }), { options: OPTIONS }).imported.problems, []);
});

// ---------- Review fix R4: copying an imported design that was copied before must not say a copy was made ----------
test('v2: the copy toast says "a copy was made" only when a job drew one; an earlier copy is named as such', async () => {
  const { copyNoteOf } = await import('../public/v2/features/posts/imported.js');
  assert.equal(copyNoteOf({ post: { id: 'p2' }, job: { id: 'j1' } }), 'A copy was made. You can edit it.');
  const before = copyNoteOf({ post: { id: 'p2' }, job: null });
  assert.equal(before, 'This design was copied before. Opening that copy.');
  assert.equal(S.posts.imported.copiedBefore, before);
  assert.match(read('public/v2/features/posts/posts.route.js'), /ctx\.note\(copyNoteOf\(made\)\)/, 'the route uses it');
});
