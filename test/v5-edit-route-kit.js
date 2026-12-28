// UI3 step 8 (S1 fixes + S3): a stand-in page and a stand-in server for the real Edit route (public/v5/features/edit/edit.route.js), so route
// behaviour is tested in plain node, with no browser. The server runs the REAL command function (src/content/edit-project.js applyEditorCommand)
// on a schema-valid package, checks the rev like the real one (409 on an old rev), and keeps an undo stack. Requests can be held, refused, or
// answered with a lost reply, by the number of the write.
import { applyEditorCommand } from '../src/content/edit-project.js';
import { captionLinesFor } from '../src/content/caption-lines.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';

export const ID = 'cnt_1';
export const TAKE_ID = 'tk_a';
export const WORDS = takeWords(48);
export const settle = async () => { for (let i = 0; i < 25; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

/** A place on the page: keeps its listeners and what was written to it; any other call a drawing step makes does nothing. */
export function place(name = '') {
  let listeners = [];
  let markup = '';
  let text = '';
  const node = {
    name, className: '', hidden: false, disabled: false, value: '', dataset: {}, firstElementChild: {}, focusCount: 0, attrs: {}, sets: 0, texts: [],
    get innerHTML() { return markup; },
    set innerHTML(v) { markup = String(v); node.sets += 1; },
    get textContent() { return text; },
    set textContent(v) { text = String(v); node.texts = [...node.texts, text]; },
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener: (type, fn) => { listeners = [...listeners, { type, fn }]; },
    emit: (type, ev) => { for (const l of listeners.filter((x) => x.type === type)) l.fn(ev); },
    contains: () => false, focus() { node.focusCount += 1; globalThis.document.activeElement = node; }, setAttribute(k, v) { node.attrs[k] = String(v); }, removeAttribute(k) { delete node.attrs[k]; },
    removeEventListener: (type, fn) => { listeners = listeners.filter((l) => l.type !== type || l.fn !== fn); },
    getAttribute: (k) => node.attrs[k] ?? null, scrollIntoView() {}, append() {}, remove() {}, pause() {}, load() {}, animate: () => ({ pause() {}, cancel() {} }), querySelector: () => null, closest: () => null,
  };
  return node;
}

/** A press on a button with these data attributes. */
export const button = (dataset, extra = {}) => ({ dataset, id: '', disabled: false, attrs: {}, getAttribute() { return null; }, closest() { return this; }, ...extra });

/**
 * over.words: the take's words; over.pkg: the package; over.stale / over.unreadable / over.loadFails: the draft states;
 * over.patchable: the transcript slot takes in-place patches (a route test of the patched redraw).
 * over.reads: more answers, by address (one that throws is a read that failed).
 * over.files: his files, as a file over his words needs them (over-words.js overFile).
 * over.plan(state): what GET .../editor/plan answers (the join's own plan of the draft), or a promise of it; without it the screen only has its estimate.
 * over.proposal(state): what GET .../editor/proposal answers ("Ask for changes"); its ticked commands are really applied. over.running: another wish of this video is at work.
 * over.saveSettings(body): the settings are changed (PUT /api/settings). over.hostname: the address the page was opened on (the laptop's own, if not given).
 * over.canvas(): the canvas the page measures its letters with; without it they are only counted.
 * over.commands: { [type]: (package, command) => package } for a command that is not in the app yet. over.posts: { [address]: (body) => answer } of other writes.
 * over.answers: { [address]: (state, query) => answer } of other reads; one with a `status` is a refusal of the server ({ status, error }).
 * over.realCommands: false = every command is just counted (no package change).
 */
export function server(over = {}) {
  const words = over.words ?? WORDS;
  const takes = over.editorTakes ?? [{ id: TAKE_ID, name: 'rec.mp4', seconds: 24, clock: 'file', words }]; // several for a video of several takes
  const wordsBy = Object.fromEntries(takes.map((t) => [t.id, t.words]));
  const apply = (pkg, command) => over.commands?.[command.type]?.(pkg, command) ?? applyEditorCommand({ package: pkg }, command, { takeWords: wordsBy[command.takeId] ?? words, takeLimit: 30, overFile: over.files?.find((f) => f.id === command.file?.assetId) }).project.package;
  const first = over.pkg ?? baseProject().package;
  const state = { rev: 2, pkg: first, undo: [], redo: [], unreadable: over.unreadable === true, loadFails: false };
  const writes = [];
  const gets = [];
  const heard = [];
  const made = [];
  let poison = false; // the next write's answer is one the screen cannot use (a throw after the server wrote)
  let holding = false;
  let held = [];
  let refusals = new Map(); // write number (from 1) -> { status, error, after } ; after = true: the server saved it, then the reply is lost
  let always = null;
  // over.history: the list of steps, one per change kept for Undo, the taken back ones after them (the address of a step: over.reads; where it acted: over.spots).
  const steps = () => Array.from({ length: state.undo.length + state.redo.length }, (_, i) => ({ type: 'words.cut', at: `2026-12-27T00:00:0${i}.000Z`, applied: i < state.undo.length, by: 'owner', why: null, commandKinds: ['words.cut'], ...(over.spots?.[i] ? { spots: over.spots[i] } : {}) }));
  const editor = () => ({
    rev: state.rev, baseVersionId: 'ver_2', project: { package: state.pkg }, canUndo: state.undo.length > 0, canRedo: state.redo.length > 0,
    captionLines: captionLinesFor(state.pkg, wordsBy), dirty: state.undo.length > 0, stale: over.stale === true, history: over.history ? steps() : [], takes,
  });
  const reads = {
    [`/api/content/${ID}`]: () => ({ item: { id: ID, title: 'My recording', language: 'hinglish', current_version_id: 'ver_2', targetPlatforms: ['instagram'] }, version: { id: 'ver_2', package: first }, versions: [], approvals: over.approved ? [{ decision: 'approved', version_id: 'ver_2' }] : [], posts: [], render: null, urls: {} }),
    [`/api/content/${ID}/editor`]: () => ({ ...editor(), ...over.editorExtra }), // editorExtra: what only the read carries
    [`/api/content/${ID}/takes`]: () => ({ takes: [{ id: TAKE_ID, url: '/files/uploads/tk_a.mp4', ...(over.video ? { proxyUrl: '/files/uploads/tk_a-light.mp4' } : {}), seconds: 24 }], pauses: { face: 1.4, broll: 1 }, speed: 1 }),
    '/api/accounts': () => ({ instagram: { status: 'connected' } }),
    '/api/settings': () => ({ settings: { publishing: { mode: 'publish_approved', platforms: ['instagram'] } } }),
    '/api/preflight': () => ({ checks: [] }),
    ...(over.plan ? { [`/api/content/${ID}/editor/plan`]: () => over.plan(state) } : {}),
    ...(over.proposal ? { [`/api/content/${ID}/editor/proposal`]: () => over.proposal(state) } : {}),
    ...over.reads,
  };
  const reply = (data) => ({ ok: true, status: 200, json: async () => structuredClone({ ok: true, data }) });
  const refused = (status, error) => ({ ok: false, status, json: async () => ({ ok: false, error }) });
  const keep = (next) => { state.undo = [...state.undo, state.pkg]; state.redo = []; state.pkg = next; state.rev += 1; };
  const doWrite = (path, body) => {
    if (over.posts?.[path]) return reply(over.posts[path](body));
    if (path === '/api/settings') return reply(over.saveSettings?.(body) ?? {});
    if (path.endsWith('/propose')) return reply({ jobId: 'job_1', status: 'queued', alreadyRunning: over.running === true });
    if (path.endsWith('/proposal/skip')) return reply({ proposal: { id: body.proposalId, state: 'skipped' } });
    if (path.endsWith('/proposal/accept')) {
      keep(over.proposal(state).proposal.items.filter((it) => body.pick.includes(it.index)).map((it) => it.command).reduce(apply, state.pkg));
      return reply({ ...editor(), proposal: { id: body.proposalId, picked: body.pick } });
    }
    if (path.endsWith('/reset')) { state.pkg = first; state.undo = []; state.redo = []; state.rev += 1; state.unreadable = false; return reply(editor()); }
    if (body.rev !== state.rev) return refused(409, { code: 'conflict', message: 'This edit changed in another window' });
    if (path.endsWith('/line-actions/suggest')) return reply(over.suggest());
    if (path.endsWith('/undo')) { state.redo = [...state.redo, state.pkg]; state.pkg = state.undo.at(-1); state.undo = state.undo.slice(0, -1); state.rev += 1; return reply(editor()); }
    if (path.endsWith('/redo')) { state.undo = [...state.undo, state.pkg]; state.pkg = state.redo.at(-1); state.redo = state.redo.slice(0, -1); state.rev += 1; return reply(editor()); }
    if (/\/commands?$/.test(path) && over.realCommands !== false) {
      try {
        keep((body.commands ?? [body.command]).reduce(apply, state.pkg)); // several: all or nothing, one history step
      } catch (err) {
        return refused(422, { code: 'validation_failed', message: err.message, details: err.details });
      }
    } else { state.rev += 1; }
    return reply(editor());
  };
  const fetch = async (path, opts = {}) => {
    if ((opts.method ?? 'GET') === 'GET') {
      gets.push(path);
      if (state.unreadable && path === `/api/content/${ID}/editor`) return refused(409, { code: 'conflict', message: 'This saved draft cannot be read', details: { rev: 7, resettable: true } });
      if (state.loadFails && path === `/api/content/${ID}/editor`) return refused(503, { code: 'unavailable', message: 'The app is busy' });
      const [address, query] = path.split('?');
      if (over.answers?.[address]) { const got = await over.answers[address](state, new URLSearchParams(query)); return got.status ? refused(got.status, got.error) : reply(got); }
      return reply(await (reads[path] ?? reads[path.split('?')[0]])?.() ?? []);
    }
    const body = JSON.parse(opts.body);
    if (path.endsWith('/editor/first/make')) { made.push(body); return reply({ job: { id: 'j1' } }); }
    if (path.endsWith('/editor/first/heard')) { heard.push(body); return reply({ counted: true }); } // counts of a listening: no change of the draft
    writes.push({ path, body });
    const n = writes.length;
    if (holding) await new Promise((resolve) => { held = [...held, resolve]; });
    const bad = refusals.get(n) ?? always;
    if (bad && !bad.after) return refused(bad.status, bad.error);
    const done = doWrite(path, body);
    if (poison && !bad) {
      poison = false;
      const broken = await done.json();
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { ...broken.data, project: { package: { ...broken.data.project.package, takePlan: { engine: 'lines', lines: [null] } } } } }) };
    }
    return bad ? refused(bad.status, bad.error) : done;
  };
  return {
    writes, gets, heard, made, fetch, state,
    poisonNext: () => { poison = true; },
    refuseWrite: (n, status, error, { after = false } = {}) => { refusals = new Map([...refusals, [n, { status, error, after }]]); },
    refuseWrites: (status, error) => { always = { status, error }; },
    allowWrites: () => { always = null; refusals = new Map(); },
    breakLoad: (on = true) => { state.loadFails = on; },
    hold: () => { holding = true; },
    /** Answers the oldest held request only. */
    releaseOne: async () => { held.shift()?.(); await settle(); },
    release: async () => { holding = false; for (const go of held.splice(0)) go(); await settle(); },
    /** The server's own document of this take: what a fresh GET would show. */
    truth: () => structuredClone(state.pkg),
  };
}

/** Any element a transcript patch looks for: it takes the change and keeps nothing. */
const patchTarget = () => {
  const el = { classList: { toggle() {} }, hasAttribute: () => false, setAttribute() {}, remove() {}, after() {}, textContent: '' };
  return { ...el, ownerDocument: { createElement: () => el, createTextNode: () => ({}) } };
};

/** Opens the real route on the stand-in page. Returns helpers; everything is put back after the test. */
export async function open(t, over = {}) {
  const places = new Map();
  const view = place('view');
  view.contains = () => true;
  const video = over.video ?? null;
  view.querySelector = (sel) => {
    if (sel === '#e-video') return video;
    if (sel === '.emore[open]') return null; // More is closed unless the test opens it
    // the chip's nodes exist only once the top row has been drawn with them (as in a real page)
    if (/^#e-(?:saved|status|saving|alert|sacts|sic)$/.test(sel) && !places.get('#e-top')?.innerHTML.includes('id="e-saved"')) return null;
    if (!places.has(sel)) {
      const node = place(sel);
      if (over.patchable && sel === '#e-doc') node.querySelector = () => patchTarget(); // the transcript can be patched in place (the words are not redrawn)
      if (sel.startsWith('.tx [data-w=')) node.getBoundingClientRect = () => ({ top: 0, bottom: 0 }); // the word that is spoken: in sight
      places.set(sel, node);
    }
    return places.get(sel);
  };
  const keys = place('keys');
  const win = place('window');
  Object.assign(win, { location: { hash: '', hostname: over.hostname ?? '127.0.0.1' }, innerHeight: 580, scrollY: 0, getComputedStyle: () => ({}) });
  const app = server(over);
  const saved = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  const frames = [];
  globalThis.document = { activeElement: null, body: { name: 'body' }, querySelector: () => ({ content: 't' }), addEventListener: keys.addEventListener, removeEventListener: keys.removeEventListener, createElement: (tag) => (tag === 'canvas' && over.canvas ? over.canvas() : place()) };
  view.ownerDocument = globalThis.document;
  globalThis.window = win;
  globalThis.fetch = app.fetch;
  globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  globalThis.cancelAnimationFrame = () => {};
  const { mount } = await import('../public/v5/features/edit/edit.route.js');
  const stop = await mount(view, { rest: [ID] });
  await settle();
  t.after(async () => { await app.release(); stop(); Object.assign(globalThis, saved); });
  return {
    ...app,
    video,
    /** The page goes away (the route's cleanup): what was queued is still sent, nothing is drawn. */
    unmount: stop,
    places,
    /** What a slot of the page holds now (the markup the route drew into it), or the whole page when no slot is given. */
    shown: (sel) => (sel ? places.get(sel)?.innerHTML ?? '' : view.innerHTML),
    /** The text of a persistent node (the status chip's live region and alert), and whether it is hidden. */
    text: (sel) => places.get(sel)?.textContent ?? '',
    hiddenNode: (sel) => places.get(sel)?.hidden === true,
    focusCount: (sel) => places.get(sel)?.focusCount ?? 0,
    /** The name of the node that has the focus now ('body' = the focus fell to the page). */
    active: () => globalThis.document.activeElement?.name ?? (globalThis.document.activeElement ? 'a button' : 'nothing'),
    /** Every text a persistent node was given, and how often a slot was drawn. */
    texts: (sel) => places.get(sel)?.texts ?? [],
    draws: (sel) => places.get(sel)?.sets ?? 0,
    click: async (dataset, extra = {}) => {
      const target = button(dataset, extra);
      if (extra.focused) globalThis.document.activeElement = target;
      view.emit('click', { target, shiftKey: extra.shiftKey === true, clientX: extra.clientX });
      await settle();
      return target;
    },
    /** `word`: the key goes to the button of that word (the focus is on it). `on`: a tag name (like 'summary') the focus is on. Returns whether the page took the key (preventDefault). */
    key: async (key, { ctrl = false, shift = false, repeat = false, word = null, on = null } = {}) => {
      let taken = false;
      const target = { closest: (sel) => (word !== null && String(sel).includes('data-w') ? { dataset: { w: String(word) } } : on && new RegExp(`(^|[ ,])${on}([ ,]|$)`).test(String(sel)) ? {} : null) };
      keys.emit('keydown', { key, ctrlKey: ctrl, shiftKey: shift, repeat, target, preventDefault() { taken = true; } });
      await settle();
      return taken;
    },
    /** A key pressed in an element the test made. Returns whether the page took it. */
    keyOn: async (key, target) => { let taken = false; keys.emit('keydown', { key, target, preventDefault() { taken = true; } }); await settle(); return taken; },
    /** The element the route finds for a selector (the stand-in keeps one per selector). */
    node: (sel) => view.querySelector(sel),
    /** He opens or closes More (the `toggle` event does not bubble: the route listens in the capture phase). */
    toggleMore: async (open) => { view.emit('toggle', { target: { classList: { contains: (c) => c === 'emore' }, open } }); await settle(); },
    /** Something the page tells the route about a control: `input` while he types in it, `change` when he leaves it. */
    tell: async (type, target) => { view.emit(type, { target }); await settle(); },
    /** Something the whole page hears before the screen does: a press that begins, ends, or becomes a click. */
    press: async (type) => { keys.emit(type, {}); await settle(); },
    ctrlZ: async ({ shift = false, repeat = false } = {}) => {
      keys.emit('keydown', { key: shift ? 'Z' : 'z', ctrlKey: true, shiftKey: shift, repeat, target: { closest: () => null }, preventDefault() {} });
      await settle();
    },
    /** Fires beforeunload; returns whether the page asked the question. */
    leave: () => {
      let asked = false;
      win.emit('beforeunload', { preventDefault() { asked = true; }, set returnValue(v) { asked = asked || v !== undefined; } });
      return asked;
    },
    runFrames: () => { for (const fn of frames.splice(0)) fn(); },
  };
}

/** A stand-in for the <video> of the player: a clock the test moves, and the events the player listens for. */
export function fakeVideo() {
  const listeners = {};
  const video = {
    name: 'video', paused: true, currentTime: 0, playbackRate: 1, seeks: [],
    addEventListener: (type, fn) => { listeners[type] = [...(listeners[type] ?? []), fn]; },
    emit: (type) => { for (const fn of listeners[type] ?? []) fn(); },
    pause() { video.paused = true; video.emit('pause'); },
    play() { video.paused = false; video.emit('play'); return Promise.resolve(); },
    setAttribute() {}, removeAttribute() {}, getAttribute: (name) => video[name] ?? null, load() {}, getBoundingClientRect: () => ({ left: 0, width: 100 }),
  };
  return video;
}
