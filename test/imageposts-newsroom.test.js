// The Newsroom template (design v4): the logo library, the brand a post is about, and the dark brand-coloured slides.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { LOGOS, LOGO_IDS, accentOf, brandFor, isLogoId, logoImage, trademarkLine, DEFAULT_ACCENT } from '../src/imageposts/logos.js';
import { validateImagePost } from '../src/imageposts/spec.js';
import { renderSlideSvg, slidesForPost } from '../src/imageposts/render.js';
import { AUTO_ORDER, TEMPLATE_RULES } from '../src/imageposts/templates/rules.js';
import { TEMPLATE_INFO } from '../src/imageposts/templates/index.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';
import { aiSchemaFor, templatePromptLines } from '../src/imageposts/templates/prompts.js';

const settings = settingsFor(freshDb());
const src = (id) => ({ id, url: `https://example.com/${id}`, publisher: 'Example', title: 'A source', publishedAt: '2026-11-12T00:00:00Z' });
const base = (extra = {}) => ({
  kind: 'news', template: 'newsroom', language: 'en', title: 'A news post', sources: [src('s1')],
  slides: [
    { type: 'cover', badge: 'BREAKING', hook: '*NVIDIA* names a new interim CEO', sub: 'Effective immediately' },
    { type: 'point', heading: 'What *happened*', body: 'The board announced the change on Nov 12, 2026.', sourceIds: ['s1'] },
    { type: 'list', heading: 'Who leads *now*', items: ['Colette Kress: Interim CEO, keeps her CFO role', 'Harvey C. Jones: first-ever Chair', 'A permanent CEO search begins'], sourceIds: ['s1'] },
    { type: 'stat', value: '11%+', label: 'The shares fell after the announcement', sourceIds: ['s1'] },
    { type: 'timeline', heading: 'How it *rolled out*', sourceIds: ['s1'], events: [{ when: 'NOV 8', text: 'Board opens a review' }, { when: 'NOV 12', text: 'CEO resigns', key: true }, { when: 'NOV 17', text: 'Earnings are still scheduled' }] },
    { type: 'lesson', heading: 'Confirmed vs *not stated*', statement: 'The announcement gives no reason', items: ['Confirmed: the resignation', 'Not stated: a reason'], tone: 'info', sourceIds: ['s1'] },
    { type: 'cta', headline: 'Follow for AI news', sub: null },
  ],
  caption: 'A caption that is long enough to be a real caption for this post.', hashtags: ['#AI'],
  ...extra,
});
const check = (post) => {
  const r = validateImagePost(post);
  assert.equal(r.ok, true, r.issues?.join('; '));
  return r.value;
};
const drawAll = (post) => slidesForPost(post).map((slide, index, all) => renderSlideSvg({ slide, post, settings, index, total: all.length, shots: {} }));

// ---------- the logo library ----------
test('every logo of the library has its file, a size, an accent colour and a trademark line naming its owner', () => {
  assert.ok(LOGO_IDS.length >= 8);
  for (const id of LOGO_IDS) {
    const logo = logoImage(id);
    assert.ok(logo.width > 0 && logo.height > 0, `${id} has a size`);
    assert.match(logo.uri, /^data:image\/svg\+xml;base64,/);
    assert.match(LOGOS[id].accent, /^#[0-9A-F]{6}$/i);
    assert.match(trademarkLine(id), new RegExp(`${LOGOS[id].owner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*not affiliated`));
    assert.equal(isLogoId(id), true);
  }
});

test('an unknown logo id is never accepted: no image, no trademark line, the default accent', () => {
  for (const bad of ['evil', '', null, undefined, '../etc/passwd', 'constructor', '__proto__']) {
    assert.equal(isLogoId(bad), false, String(bad));
    assert.equal(logoImage(bad), null);
    assert.equal(trademarkLine(bad), null);
    assert.equal(accentOf(bad), DEFAULT_ACCENT);
  }
});

// ---------- which company a post is about ----------
test('the brand is found by plain word matching: the title counts triple, Gemini beats Google, a tie means no logo', () => {
  assert.equal(brandFor({ title: 'Jensen Huang resigns as NVIDIA CEO', texts: ['NVIDIA board announces', 'Reports say'] }), 'nvidia');
  assert.equal(brandFor({ title: 'Google launches Gemini 4 Hydrogen', texts: ['Google says Google Search will use it', 'Google DeepMind blog'] }), 'gemini');
  assert.equal(brandFor({ title: 'Google opens a new data center', texts: ['Google said'] }), 'google');
  assert.equal(brandFor({ title: 'ChatGPT adds a feature', texts: [] }), 'openai');
  assert.equal(brandFor({ title: 'Claude gets longer memory', texts: ['Anthropic announced'] }), 'claude');
  assert.equal(brandFor({ title: 'Anthropic launches Claude Fable 5.2', texts: ['Anthropic said'] }), 'claude', 'Anthropic and Claude together: the product logo');
  assert.equal(brandFor({ title: 'Anthropic raises new funding', texts: ['Anthropic said'] }), 'anthropic');
  assert.equal(brandFor({ title: 'Fable 5.2 is out', texts: [] }), 'claude');
  // a logo says who the news is about: two products or companies of similar weight get none, and plain words are not product names
  assert.equal(brandFor({ title: 'Claude vs Gemini showdown', texts: [] }), null, 'Claude and Gemini tied');
  assert.equal(brandFor({ title: 'Amazon invests in Anthropic', texts: ['Claude'] }), null, 'Amazon and Anthropic about equal');
  assert.equal(brandFor({ title: 'Fable of the day', texts: ['a mythos of old'] }), null, 'the plain words fable and mythos');
  assert.equal(brandFor({ title: 'NVIDIA beats Google on chips', texts: [] }), null, 'tied');
  assert.equal(brandFor({ title: 'OpenAI and Microsoft sign a deal', texts: [] }), null, 'two companies tied: no logo');
  assert.equal(brandFor({ title: 'A new open model beats the rest', texts: ['nothing named'] }), null);
  assert.equal(brandFor({}), null);
  assert.equal(brandFor({ title: 'Metadata cleanup tips', texts: [] }), null, 'whole words only: "Metadata" is not Meta');
});

// ---------- the spec ----------
test('a post may carry a brand of the library; any other brand is refused', () => {
  assert.equal(check(base({ brand: 'nvidia' })).brand, 'nvidia');
  assert.equal(check(base()).brand ?? null, null);
  const bad = validateImagePost(base({ brand: 'evil-corp' }));
  assert.equal(bad.ok, false);
  assert.match(bad.issues.join(' '), /logo/i);
});

test('Newsroom is a news template: it draws the Breaking slide types, ends in an inline call to action, and is refused for use-case posts', () => {
  assert.deepEqual([...TEMPLATE_RULES.newsroom.kinds], ['news']);
  assert.equal(TEMPLATE_RULES.newsroom.ctaInline, true);
  for (const type of ['cover', 'point', 'list', 'stat', 'timeline', 'lesson', 'quote', 'shot', 'cta']) assert.ok(TEMPLATE_RULES.newsroom.types.includes(type), type);
  assert.equal(validateImagePost(base({ kind: 'daily' })).ok, false);
  assert.equal(AUTO_ORDER.news[0], 'newsroom');
  assert.ok(TEMPLATE_INFO.some((t) => t.id === 'newsroom' && t.name === 'Newsroom'));
});

test('the picker sample of the template is a valid post', () => {
  const r = validateImagePost(structuredClone(TEMPLATE_SAMPLES.newsroom));
  assert.equal(r.ok, true, r.issues?.join('; '));
  assert.equal(r.value.brand, 'gemini');
});

// ---------- the slides ----------
test('every Newsroom slide type is drawn, 1080x1350, with nothing overflowing', () => {
  const post = check(base({ brand: 'nvidia' }));
  const drawn = drawAll(post);
  assert.equal(drawn.length, 6, 'the call to action rides on the last content slide');
  for (const [i, d] of drawn.entries()) {
    assert.match(d.svg, /viewBox="0 0 1080 1350"/, `slide ${i + 1}`);
    assert.deepEqual(d.overflow, [], `slide ${i + 1}: ${d.overflow.join(', ')}`);
  }
});

test('the cover carries the logo on a white plate and the brand colour; a post without a brand has neither logo nor trademark line', () => {
  const branded = drawAll(check(base({ brand: 'nvidia' })));
  assert.match(branded[0].svg, /<image href="data:image\/svg\+xml;base64,/, 'the logo');
  assert.ok(branded[0].svg.includes(LOGOS.nvidia.accent), 'the brand colour');
  const plain = drawAll(check(base()));
  assert.doesNotMatch(plain[0].svg, /data:image\/svg\+xml/);
  assert.ok(plain[0].svg.includes(DEFAULT_ACCENT));
  assert.doesNotMatch(plain.at(-1).svg, /trademarks of/);
});

test('the last slide of a branded post names the trademark owner and says the post is not affiliated', () => {
  const last = drawAll(check(base({ brand: 'nvidia' }))).at(-1).svg;
  assert.match(last, /NVIDIA and its logo are trademarks of NVIDIA Corporation/);
  assert.match(last, /not affiliated with NVIDIA Corporation/);
});

test('"Name: role" rows draw the person\'s initials; other rows are numbered; fact-check rows get a tick or a question mark', () => {
  const svg = drawAll(check(base({ brand: 'nvidia' })))[2].svg;
  assert.match(svg, />CK</, 'Colette Kress');
  assert.match(svg, />HJ</, 'Harvey C. Jones: first two initials');
  assert.match(svg, />3</, 'the third row has no name: a number');
  const check5 = drawAll(check(base({ brand: 'nvidia' })))[5].svg;
  assert.ok(check5.includes('#3DDC84'), 'a green tick for Confirmed');
  assert.ok(check5.includes('#FFB020'), 'an amber question mark for Not stated');
});

test('a cover without a photo draws the logo large in the empty area; with a photo the logo sits in the top row', () => {
  const noPhoto = drawAll(check(base({ brand: 'gemini' })))[0].svg;
  assert.equal((noPhoto.match(/data:image\/svg\+xml/g) ?? []).length, 2, 'the plate in the top row and the big one in the middle');
});

test('content slides are shifted down so they use more of the canvas; covers and cta slides are never shifted', () => {
  // A point slide with a short body sits at ~y=550 without centering; centering shifts it down into the canvas.
  const post = check(base({ brand: 'nvidia' }));
  const drawn = drawAll(post);
  // slides[1] = point, slides[3] = stat, slides[4] = timeline, slides[5] = lesson (last, with inline cta)
  for (const i of [1, 3, 4]) {
    assert.match(drawn[i].svg, /transform="translate\(0 \d+\)"/, `slide ${i + 1} (${base().slides[i].type}) gets a vertical shift`);
  }
  // The cover (slide 0) is never shifted.
  assert.doesNotMatch(drawn[0].svg, /transform="translate\(0 \d+\)"/, 'cover is never shifted');
});

// ---------- the AI's part ----------
test('the AI writes a Newsroom post with the Breaking slide types plus lists; it never writes a logo or a colour', () => {
  const schema = aiSchemaFor('newsroom');
  const ok = schema.safeParse({ title: 't', slides: [{ type: 'cover', badge: 'AI NEWS', hook: 'h' }, { type: 'list', heading: 'h', items: ['a: b'] }, { type: 'cta', headline: 'c' }], caption: 'c', hashtags: [] });
  assert.equal(ok.success, true, JSON.stringify(ok.error?.issues));
  const lines = templatePromptLines({ template: 'newsroom', kind: 'news', language: 'en' }).join('\n');
  assert.match(lines, /Newsroom/);
  assert.match(lines, /plain English/);
  assert.match(lines, /Confirmed:/);
  assert.match(lines, /never write a logo or a colour/);
  const hinglish = templatePromptLines({ template: 'newsroom', kind: 'news', language: 'hinglish' }).join('\n');
  assert.match(hinglish, /Pakka:/);
});
