// Shared by the R5 P5b browser tests: the P5a boot (one tiny local server for the public files plus generated pages, one real browser)
// and three fixture pages: the Changes log on a stand-in `fetch` that keeps a small draft history (undo and redo move a cursor, the
// revision goes up by one, a stale revision is a 409), the chat reply card, and the Settings switch. No app server, no live data,
// no network, no AI.
import { boot, closeAfter, hooks, skip, sleep, cutDiff, capDiff } from './editor-suggest-browser-helpers.js';

export { boot, closeAfter, skip, sleep, cutDiff, capDiff, hooks };

export const cutNew = { ...cutDiff, newRange: { from: 9, to: 9.1 } };
export const step = (over = {}) => ({ type: 'caption.override', at: '2026-11-25T09:00:00Z', by: 'owner', why: null, commandKinds: ['caption.override'], ...over });
export const scenes = [{ id: 's1' }, { id: 's2' }, { id: 's3' }];
/** Three steps, oldest first: a caption by hand (an old row), music by hand, and an AI batch of two cuts with a why. */
export const threeSteps = () => ({
  rev: 3, cursor: 3, scenes,
  steps: [
    step(),
    step({ type: 'music.set', at: '2026-11-25T11:00:00Z', commandKinds: ['music.set'] }),
    step({ type: 'line.decision', at: '2026-11-25T11:50:00Z', by: 'ai', why: 'The word matlab is said twice', commandKinds: ['line.decision', 'line.decision'] }),
  ],
  details: { 0: { total: 1, kinds: { captions_text: 1 }, items: [capDiff] }, 2: { total: 1, kinds: { cut: 1 }, items: [cutNew] } },
});

const PAGE = (title, body, script) => '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"><link rel="stylesheet" href="/css/aiedit.css">'
  + `<title>${title}</title></head><body><main id="view">${body}</main><div id="toasts" aria-live="polite"></div><div id="alert-region" role="alert"></div><script type="module" src="${script}"></script></body></html>`;

const CHANGES_PAGE = PAGE('changes', '<div class="ew" data-ew-step="captions"><div class="ew-body"><nav class="ew-steps" aria-label="Editor steps"></nav><div class="ew-main"><section id="host" class="ew-changes" data-ew-changes hidden></section></div></div></div>', '/changes-fixture.js');

const CHANGES_JS = `
import { mountChanges } from '/js/views/editor-changes.js';
const realFetch = window.fetch.bind(window);
window.__calls = [];
window.__changed = [];
window.__previews = [];
window.__S = { rev: 3, cursor: 0, steps: [], scenes: [], details: {} };
const reply = (status, ok, payload) => ({ status, json: async () => (ok ? { ok: true, data: payload } : { ok: false, error: payload }) });
const conflict = () => reply(409, false, { code: 'conflict', message: 'This draft changed in another window' });
const draftOf = (S) => ({ rev: S.rev, canUndo: S.cursor > 0, canRedo: S.cursor < S.steps.length, project: { package: { scenes: S.scenes } }, history: S.steps.map((s, i) => ({ ...s, applied: i < S.cursor })) });
window.__draftOf = () => draftOf(window.__S);
window.fetch = async (url, o = {}) => {
  const S = window.__S;
  const method = o.method ?? 'GET';
  const body = o.body ? JSON.parse(o.body) : null;
  window.__calls.push({ method, url, body });
  if (S.passthrough) return realFetch(url, o);
  const route = String(url).split('/editor')[1] ?? '';
  if (method === 'GET' && route === '') return S.getError ? reply(S.getError.status, false, S.getError.error) : reply(200, true, draftOf(S));
  if (method === 'GET' && route.startsWith('/history/')) {
    const index = Number(route.split('/')[2].split('?')[0]);
    const rev = new URL(url, location.href).searchParams.get('rev');
    if (S.detailError) return reply(S.detailError.status, false, S.detailError.error);
    if (S.staleDetail) { S.staleDetail = false; S.rev += 1; return conflict(); }
    if (Number(rev) !== S.rev) return conflict();
    if (!S.steps[index]) return reply(404, false, { code: 'not_found', message: 'A change in this draft was not found' });
    return reply(200, true, { index, rev: S.rev, ...draftOf(S).history[index], summary: S.details[index] ?? { total: 0, kinds: {}, items: [] } });
  }
  if (method === 'POST' && (route === '/undo' || route === '/redo')) {
    S.moves = (S.moves ?? 0) + 1;
    if (S.conflictOnMove === S.moves) { S.rev += 1; return conflict(); }
    if (body.rev !== S.rev) return conflict();
    S.cursor += route === '/undo' ? -1 : 1;
    S.rev += 1;
    return reply(200, true, draftOf(S));
  }
  return reply(404, false, { code: 'not_found', message: 'Not found' });
};
window.__mount = (opts = {}) => {
  window.__log?.destroy();
  const preview = opts.preview ? { can: () => opts.preview !== 'off', run: (i) => window.__previews.push(i) } : null;
  window.__log = mountChanges(document.getElementById('host'), { id: 'c1', onChanged: (d) => window.__changed.push(d.rev), preview, now: () => Date.parse('2026-11-25T12:00:00Z') });
  return window.__log.ready.then(() => true);
};
window.__ready = true;
`;

/** Open the Changes fixture at `width`, say what the stand-in server holds (`scenario`), and mount the log. */
export async function openChanges({ width = 1440, scenario = {}, mountOptions = {}, reduced = false } = {}) {
  const t = await boot();
  hooks.pages['/changes.html'] = ['text/html', CHANGES_PAGE];
  hooks.pages['/changes-fixture.js'] = ['text/javascript', CHANGES_JS];
  await t.goto('/changes.html', { width, reduced });
  await t.waitFor('window.__ready === true', 15000);
  await t.evalJs(`Object.assign(window.__S, ${JSON.stringify(scenario)})`);
  await t.evalJs(`window.__mount(${JSON.stringify(mountOptions)})`);
  return t;
}

const CHAT_PAGE = PAGE('chat', '<section id="host"></section>', '/chat-fixture.js');
// OLD is the line studio-aiedit.js drew before P5b, copied word for word: the flag-off identity test compares against it.
const CHAT_JS = `
import { html, mount } from '/js/lib.js';
import { chatReplyHtml } from '/js/views/studio-chat-reply.js';
const OLD = (chat) => (chat ? html\`<p class="small ae-chat-reply"><span class="muted">"\${chat.text}" →</span> \${chat.status === 'failed' ? html\`<span class="text-bad">\${chat.error}</span>\` : chat.result ? \`\${chat.result.reply}\${chat.result.errors?.length ? \` (\${chat.result.errors.join('; ')})\` : ''}\` : 'working…'}</p>\` : '');
window.__draw = (chat, id = 'c1') => { mount(document.getElementById('host'), chatReplyHtml(chat, id)); return document.getElementById('host').innerHTML; };
window.__old = (chat) => { mount(document.getElementById('host'), OLD(chat)); return document.getElementById('host').innerHTML; };
window.__ready = true;
`;

export async function openChat({ width = 1440 } = {}) {
  const t = await boot();
  hooks.pages['/chat.html'] = ['text/html', CHAT_PAGE];
  hooks.pages['/chat-fixture.js'] = ['text/javascript', CHAT_JS];
  await t.goto('/chat.html', { width });
  await t.waitFor('window.__ready === true', 15000);
  return t;
}

const SWITCH_PAGE = PAGE('switch', '<div id="host"></div>', '/switch-fixture.js');
const SWITCH_JS = `
import { mount } from '/js/lib.js';
import { suggestSwitchCard, wireSuggestSwitch } from '/js/views/setup-suggest.js';
window.__calls = [];
window.__S = { fail: false };
window.fetch = async (url, o = {}) => {
  window.__calls.push({ method: o.method ?? 'GET', url, body: o.body ? JSON.parse(o.body) : null });
  const reply = (status, ok, payload) => ({ status, json: async () => (ok ? { ok: true, data: payload } : { ok: false, error: payload }) });
  if (window.__S.fail) return reply(400, false, { code: 'validation_failed', message: 'AI Edit must use the free AI for suggestions' });
  return reply(200, true, { ok: true });
};
window.addEventListener('app:settings-changed', () => { window.__changedEvents = (window.__changedEvents ?? 0) + 1; });
window.__draw = (settings) => { const host = document.getElementById('host'); mount(host, suggestSwitchCard(settings)); wireSuggestSwitch(host); };
window.__ready = true;
`;

export async function openSwitch({ width = 1440, settings = { aiEdit: { ai: 'free', proposals: false } } } = {}) {
  const t = await boot();
  hooks.pages['/switch.html'] = ['text/html', SWITCH_PAGE];
  hooks.pages['/switch-fixture.js'] = ['text/javascript', SWITCH_JS];
  await t.goto('/switch.html', { width });
  await t.waitFor('window.__ready === true', 15000);
  await t.evalJs(`window.__draw(${JSON.stringify(settings)})`);
  return t;
}
