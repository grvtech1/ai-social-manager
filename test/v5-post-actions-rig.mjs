// The real post.route.js on a stand-in page with a stand-in fetch, for the "Post it now" and Facebook cut tests: a small server that
// holds one video and its catch-up offers. Synthetic data only, no network, no browser.
import { detailOf, ID } from './v5-post-decide-standin.mjs';

export { ID };
export const KEY = 'p3@2026-12-22T11:00:00.000Z';
const OK = { id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null };
const PKG = { platforms: { instagram: { caption: 'Saved caption', hashtags: ['#one'], isAiGenerated: false }, youtube: { title: 'Title', description: 'Description' } } };
const ALL = ['youtube', 'instagram', 'facebook'];
export const MISSED = Object.freeze({ id: 'p3', platform: 'instagram', state: 'missed', approval_id: 'a1', version_id: 'v2', scheduled_at: '2026-12-22T10:00:00Z' });
export const OFFER = Object.freeze({ key: KEY, postId: 'p3', contentId: ID, platform: 'instagram', slotAt: '2026-12-22T10:00:00Z', expiresAt: '2026-12-22T23:00:00.000Z' });
/** A long video whose Facebook cut was made by hand and waits for his word. */
export const MADE = '2026-12-22T09:00:00.000Z';
export const CUT = Object.freeze({ urls: { video: '/files/renders/demo/video.mp4', fb: '/files/renders/demo/facebook.mp4', fbNeedsReview: true }, render: { id: 'r1', status: 'succeeded', duration_s: 132, timings: { fbVersion: { needsReview: true, madeAt: MADE } } } });

export const videoWith = ({ posts = [], ...more } = {}) => {
  const base = detailOf({ state: 'approved', approvals: [OK], posts });
  return { ...base, item: { ...base.item, targetPlatforms: ALL }, version: { ...base.version, package: PKG }, ...more };
};

export const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

/** A place on the page. querySelector finds a control by its data attributes in the markup drawn there; focus() is recorded. */
function place(name, focused) {
  let markup = '';
  let listeners = [];
  const findIn = (selector) => {
    const pairs = [...selector.matchAll(/\[([\w-]+)="([^"]*)"\]/g)].map(([, k, v]) => `${k}="${v}"`);
    if (!pairs.length) return null;
    const tag = markup.match(/<[a-z][^>]*>/g)?.find((t) => pairs.every((p) => t.includes(p)));
    return tag ? { disabled: /\sdisabled/.test(tag), focus: () => focused.push(`${name} ${selector}`) } : null;
  };
  return {
    textContent: '', className: '', hidden: false, disabled: false, value: '', dataset: {}, firstElementChild: {},
    get innerHTML() { return markup; },
    set innerHTML(v) { markup = String(v); },
    addEventListener: (type, fn, { signal } = {}) => {
      listeners = [...listeners, { type, fn }];
      signal?.addEventListener('abort', () => { listeners = listeners.filter((l) => l.fn !== fn); });
    },
    emit: (type, ev) => { for (const l of listeners.filter((x) => x.type === type)) l.fn(ev); },
    contains: () => false, focus: () => focused.push(name), removeAttribute: () => {}, scrollIntoView: () => {}, querySelector: findIn,
  };
}

export const button = (dataset) => ({ dataset, id: '', classList: { contains: () => false }, closest(sel) { return sel === 'button' ? this : null; } });

/**
 * Mounts the real route. video = what GET /api/content/:id answers; offers = the catch-up answer's list (or `answer` for an odd one).
 * server: refuse = { message, hint } for the next write, lost = the next write gets no answer, readDown = the video cannot be read,
 * answers = { [path]: data } of reads that a test answers itself; refuse.status = another status than 409;
 * hold(path) = the next request ending in path stays open until release() (option holding = from the start).
 */
export async function open(t, { video = videoWith(), offers = [], answer, canWrite = true, ops = null, mode = 'approve', rest = [ID], route = null, holding = '', answers = {} } = {}) {
  const focused = [];
  const places = new Map();
  const at = (sel) => { if (!places.has(sel)) places.set(sel, place(sel, focused)); return places.get(sel); };
  const view = place('view', focused);
  view.contains = () => true;
  view.querySelector = (sel) => (sel === '#p-approve' || sel === '#p-decide-acts' ? null : at(sel));
  const server = { video, offers, answer, answers, refuse: null, lost: false, readDown: false, offersDown: false, holding, held: [], after: null };
  const calls = [];
  const saved = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
  globalThis.document = { activeElement: null, querySelector: () => ({ content: 't', getAttribute: () => 't' }), addEventListener() {}, createElement: () => place('new', focused) };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, location: { hash: '' } };
  const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => JSON.parse(body), text: async () => body });
  globalThis.fetch = async (path, opts = {}) => {
    const method = opts.method ?? 'GET';
    calls.push({ method, path, body: opts.body ? JSON.parse(opts.body) : null });
    if (server.holding && path.endsWith(server.holding)) { server.holding = ''; await new Promise((resolve) => server.held.push(resolve)); }
    if (method !== 'GET') {
      if (server.lost) throw new TypeError('Failed to fetch');
      server.after?.(server);
      if (server.refuse) return reply(server.refuse.status ?? 409, JSON.stringify({ ok: false, error: { code: 'conflict', ...server.refuse } }));
    } else if ((server.readDown && path === `/api/content/${ID}`) || (server.offersDown && path.endsWith('/catch-up'))) throw new TypeError('Failed to fetch');
    const data = method !== 'GET' ? {}
      : server.answers[path] !== undefined ? server.answers[path]
      : path === `/api/content/${ID}` ? server.video
        : path === `/api/content/${ID}/catch-up` ? (server.answer !== undefined ? server.answer : { offers: server.offers })
          : path === '/api/settings' ? { settings: { publishing: { timezone: 'Asia/Kolkata', platforms: ALL, mode } }, ops }
            : path === '/api/accounts' ? Object.fromEntries(ALL.map((k) => [k, { status: 'connected' }]))
              : path.includes('ai-picks') ? { picks: [], canWrite }
                : path.includes('/covers') ? { renderId: 'r1', chosen: null, runs: [] }
                  : [];
    return reply(200, JSON.stringify({ ok: true, data }));
  };
  const { mount } = route ?? await import('../public/v5/features/post/post.route.js');
  const stop = await mount(view, { rest });
  await settle();
  const release = async () => { for (const go of server.held.splice(0)) go(); await settle(); };
  t.after(async () => { await release(); stop(); Object.assign(globalThis, saved); });
  const press = async (target) => { view.emit('click', { target }); await settle(); };
  const click = (dataset) => press(button(dataset));
  const key = async (name, inside) => {
    const ev = { key: name, target: { closest: (sel) => (sel === inside ? {} : null) }, prevented: false, preventDefault() { ev.prevented = true; } };
    view.emit('keydown', ev);
    await settle();
    return ev;
  };
  return {
    at, click, press, key, focused, server, calls, release, leave: stop,
    html: (sel) => at(sel).innerHTML,
    text: (sel) => at(sel).textContent,
    writes: () => calls.filter((c) => c.method !== 'GET'),
    reads: (path) => calls.filter((c) => c.method === 'GET' && c.path === path).length,
    hold: (path) => { server.holding = path; },
  };
}
