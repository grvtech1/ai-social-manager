// A stand-in for the Ideas screen around one tab controller: the api answers from a table, the clock only moves when the test says so.
export const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

export function fakeClock() {
  let now = 0;
  let next = 1;
  const waiting = new Map();
  return {
    setTimeout(fn, ms) { const id = next++; waiting.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { waiting.delete(id); },
    waiting: () => waiting.size,
    async tick(ms) {
      now += ms;
      for (const [id, t] of [...waiting]) if (t.at <= now) { waiting.delete(id); t.fn(); }
      await settle();
    },
  };
}

/** `routes` = { 'GET /api/x': data | (body) => data }; a thrown error is the server's refusal. */
export function fakeCtx(routes = {}, data = {}) {
  const calls = [];
  const said = [];
  const gone = [];
  const state = { data: { topics: [], error: null, drafts: null, settings: {}, videos: [], ...data }, hidden: new Set(), laterIds: [], videos: new Map(), reloads: 0 };
  const api = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    const answer = routes[`${method} ${path}`];
    if (answer === undefined) throw Object.assign(new Error(`no answer for ${method} ${path}`), { status: 404 });
    return typeof answer === 'function' ? answer(body) : answer;
  };
  const timers = fakeClock();
  const ctx = {
    api, timers, say: (t) => said.push(t), focus: () => {}, redraw: () => {}, patch: (next) => { state.data = { ...state.data, ...next }; },
    now: () => Date.parse('2030-05-10T12:00:00Z'), alive: () => true, data: () => state.data, videos: () => state.videos, ui: () => ({}),
    hidden: () => state.hidden, laterIds: () => state.laterIds, reloadTopics: async () => { state.reloads += 1; await routes.reload?.(state); },
    go: (href) => gone.push(href), readNews: (url) => gone.push(url), board: () => ({ later: [] }),
  };
  return { ctx, calls, said, gone, state, timers };
}

/** An element as the tabs read one. */
export const el = (dataset = {}, over = {}) => ({ dataset, ...over });
/** A field inside the form named `form`. */
export const field = (form, name, value) => ({ name, value, type: 'text', closest: (sel) => (sel === `[data-form="${form}"]` ? {} : null) });
