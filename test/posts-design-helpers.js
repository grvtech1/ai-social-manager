// Shared fixtures and a route harness for the P09 step 4 view tests (posts-single-view, posts-guide-view, posts-status-view,
// v2-ai-design-tools, posts-imported-view). Importing this file first sets the few browser globals the v2 modules read at load.
// Synthetic data only: no real post, no network, no data folder.
globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

export const OPTIONS = { templates: [] };

export const SLIDES = [
  { type: 'cover', badge: 'AI TRICK', hook: 'Use *Gmail* search like a pro', sub: 'Three operators' },
  { type: 'point', heading: 'Search by sender', body: 'Type from: and a name.' },
  { type: 'point', heading: 'Search by size', body: 'Type larger: and a size.' },
  { type: 'cta', headline: 'Which trick?', sub: 'Tell me below' },
];
const withIds = (slides) => slides.map((s, i) => ({ ...s, id: `s${i + 1}` }));

/** One post as GET /api/image-posts/:id answers it. `on` adds the keys the server sends only while the design tools are on. */
export function detail(state = 'review', extra = {}, { slides = SLIDES, ids = false, on = false } = {}) {
  const list = ids ? withIds(slides) : slides;
  return {
    id: 'p1', kind: 'daily', template: 'classic', title: 'Post one', state, createdAt: '2026-11-05T10:00:00Z', slides: list.length, lastError: null,
    spec: { kind: 'daily', template: 'classic', slides: list, caption: 'Three Gmail tricks that save time every week.', hashtags: ['#AI'], hookOptions: [] },
    slideFiles: list.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })), slideText: list.map((s) => [s.hook ?? s.heading ?? s.headline]),
    renderIssues: [], evidence: [], igUrl: null, ytUrl: null, fbUrl: null, igPostedAt: null, fbPostedAt: null, ytPostedAt: null, igState: null, fbState: null, job: null, value: null,
    instagram: { ready: false, missing: [], via: null }, facebook: { ready: false, missing: [], page: null },
    publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {},
    importStatus: null, importChecks: null, checking: false, generation: null,
    ...(on ? { specHash: 'hash-1', undoSteps: 0 } : {}),
    ...extra,
  };
}

/** A single picture made from slide 2 of another post (spec.format 'single'), as the server stores it. */
export function singleOf(state = 'review', extra = {}, { on = true, altText = 'Search Gmail by sender' } = {}) {
  const slide = { type: 'point', heading: 'Search by sender', body: 'Type from: and a name.', id: 's2' };
  const base = detail(state, {}, { slides: [slide], on });
  return {
    ...base, title: 'Post one', slides: 1,
    spec: { ...base.spec, format: 'single', altText, slides: [slide] },
    generation: { method: 'single', madeFrom: { postId: 'p0', slideId: 's2' } },
    ...extra,
  };
}

const GUIDE_SLIDES = [
  { type: 'cover', badge: 'GUIDE', hook: 'Which Gmail trick fits you?', sub: 'Six slides' },
  { type: 'point', heading: 'The question', body: 'How do you find old mail?' },
  { type: 'list', heading: 'Examples', items: ['from:', 'larger:'] },
  { type: 'point', heading: 'How to choose', body: 'Pick by what you remember.' },
  { type: 'point', heading: 'The caveat', body: 'Operators are not case sensitive.' },
  { type: 'cta', headline: 'Try one today', sub: 'Tell me which' },
];

/** A short guide (spec.guide true). `items` are the value-check rows; `phone` the kept phone check. */
export function guideOf(state = 'review', extra = {}, { on = true, items = [], phone = null } = {}) {
  const base = detail(state, {}, { slides: GUIDE_SLIDES, ids: true, on });
  return {
    ...base, spec: { ...base.spec, guide: true },
    value: items.length ? { passed: items.filter((i) => i.ok).length, total: items.length, items } : null,
    ...(on ? { phoneCheck: phone } : {}),
    ...extra,
  };
}

export const okItem = (id, label) => ({ id: `guide-${id}`, ok: true, label, fix: null, critical: true });
export const badItem = (id, label, fix) => ({ id: `guide-${id}`, ok: false, label, fix, critical: true });

/**
 * Opens the real post route on a fake page and returns the way to press its buttons. `post` is what loadDetail answers (change it
 * with set()); `answers` maps an endpoint name to its reply or a function (a function may throw). Everything the page tells him is logged.
 */
export async function openPost(post, { answers = {}, phone = false } = {}) {
  const { render } = await import('../public/v2/features/posts/posts.route.js');
  const listeners = {};
  const docStub = { activeElement: null, documentElement: { dataset: {} }, querySelector: () => null, addEventListener() {}, removeEventListener() {}, defaultView: { location: { hash: '' }, history: null, matchMedia: () => ({ matches: false }) } };
  const el = { innerHTML: '', ownerDocument: docStub, contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); } };
  const control = (attrs) => ({ tagName: 'BUTTON', getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs, setAttribute() {}, removeAttribute() {} });
  const log = { sent: [], said: [], toasts: [], went: [], asked: [], loads: 0 };
  let current = post;
  await render(el, ['p1'], {}, {
    loadDetail: async () => { log.loads += 1; return { post: structuredClone(current), options: OPTIONS }; },
    send: async (name, id, body) => {
      log.sent.push([name, id, body]);
      const reply = answers[name];
      return typeof reply === 'function' ? reply(body) : (reply ?? {});
    },
    sure: async (question) => { log.asked.push(question); return true; },
    say: (kind, text) => log.said.push([kind, text]), toast: (text, opts) => log.toasts.push([text, opts]), go: (hash) => log.went.push(hash),
    jobs: { subscribe: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout() {} }, phone: () => phone, appData: { store: { get: () => ({ snapshot: null }) } },
  });
  const click = (action, attrs = {}) => listeners.click[0]({ target: { closest: () => control({ 'data-action': action, ...attrs }) }, preventDefault() {} });
  const type = (attrs, value) => listeners.input[0]({ target: { getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs, value, dataset: {} } });
  return { el, log, click, type, set: (next) => { current = next; } };
}

export const textOf = (markup) => String(markup).replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
