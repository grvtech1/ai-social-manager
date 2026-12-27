// A stand-in Edit screen for "Show over these words" (over.route.js): the panel's slot, the queue that keeps the draft with the
// server's own rules (src/content/edit-inserts.js), a player and a clock the test moves. Made-up words and files.
import { clearInsert, setInsert } from '../src/content/edit-inserts.js';
import { createOver } from '../public/v5/features/edit/over.route.js';
import { createPlayOnly } from '../public/v5/features/edit/play.only.js';
import { CLIP, LAY, PICTURE, PLACES, WORDS, world } from './v5-over-fixture.js';

const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((done) => { setImmediate(done); }); };
const node = (extra = {}) => ({ innerHTML: '', textContent: '', open: false, contains: () => false, querySelector: () => null, focus() {}, classList: { toggle() {} }, ...extra });

/** over: { inserts, cut, files, answer (more of the app's answer), refuse (text), calm, dialogOpen, asked(command),
 * capture(body, add) -> the asset of a web page, which add(file) puts among his files }. */
export async function screen(over = {}) {
  const files = [...(over.files ?? [CLIP, PICTURE])];
  let clockNow = 0;
  let timers = [];
  const focused = [];
  const slots = {
    '#e-ov': node({ querySelector: (sel) => ({ focus: () => focused.push(sel) }) }),
    '#e-ovsay': node(), '#e-ovadd': node(), '.edit-page': node(),
  };
  const listeners = {};
  const root = {
    ownerDocument: { activeElement: null },
    querySelector: (sel) => slots[sel] ?? null,
    addEventListener: (type, fn) => { listeners[type] = [...(listeners[type] ?? []), fn]; },
  };
  const win = {
    document: root.ownerDocument,
    setTimeout: (fn, ms) => { const t = { fn, at: clockNow + ms }; timers = [...timers, t]; return t; },
    clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    matchMedia: (query) => ({ matches: Boolean(over.calm) && query.includes('reduced-motion') }), scrollBy() {},
  };
  let { pkg, doc, clock } = world({ inserts: over.inserts, cut: over.cut });
  const past = [];
  const rebuild = (next) => { pkg = next; ({ doc, clock } = world({ inserts: pkg.editSettings?.inserts, cut: over.cut })); };
  let range = null;
  const asked = [];
  const captured = [];
  const sent = [];
  let refuse = over.refuse ?? '';
  const known = new Map(files.map((f) => [f.id, f]));
  const api = async (method, path, body) => {
    if (path.endsWith('/pages/capture')) { captured.push(body); return { asset: await over.capture(body, (file) => { files.unshift(file); known.set(file.id, file); }) }; }
    asked.push(Object.fromEntries(new URL(`http://app${path}`).searchParams));
    const used = doc.inserts.filter((x) => x.look === 'file').map((x) => known.get(x.file.assetId)).filter(Boolean);
    return { taken: null, places: PLACES, lay: LAY, used, files, next: null, ...(typeof over.answer === 'function' ? over.answer(asked.at(-1)) : over.answer) };
  };
  const context = (command) => ({ takeWords: WORDS, overFile: command.file ? { id: command.file.assetId, moving: known.get(command.file.assetId)?.moving, seconds: known.get(command.file.assetId)?.seconds } : null });
  const send = async (command, after, refused) => {
    const list = [command].flat();
    sent.push(list);
    await settle();
    if (refuse) { refused(refuse); me.draw(); return; }
    past.push(pkg);
    rebuild(list.reduce((p, c) => (c.type === 'insert.set' ? setInsert(p, c, context(c)) : clearInsert(p, c)), pkg));
    after?.();
    me.draw();
  };
  const told = [];
  const video = { currentTime: 0, paused: true };
  const player = {
    video: () => video, ready: () => true, now: () => video.currentTime, paused: () => video.paused,
    seek: (t) => { video.currentTime = t; told.push(`seek ${Math.round(t * 100) / 100}`); },
    play: () => { video.paused = false; told.push('play'); },
    stop: () => { if (!video.paused) told.push('stop'); video.paused = true; only.playing(false); },
  };
  const only = createPlayOnly({ state: () => ({ doc, clock }), player });
  const stage = { plan: null, seen: over.seen ?? true, hooks: null };
  let marks = 0;
  const adders = [];
  const stop = new AbortController();
  const me = createOver({
    root, api, id: 'cnt1', signal: stop.signal, win, send, player, only, now: () => clockNow,
    state: () => ({ s: { take: { id: 'tk1' }, draft: { insertNotes: over.notes ?? [] } }, doc, clock, range }),
    asked: over.asked ?? ((command) => command), onMarks: () => { marks += 1; }, unselect: () => { range = null; },
    makeStage: (hooks) => { stage.hooks = hooks; return { show: (plan) => { stage.plan = plan; }, paint() {}, ready: () => stage.seen }; },
    makeAdder: (deps) => { const adder = { deps, on: true, chosen: 0, sending: false }; adders.push(adder); return { choose: () => { adder.chosen += 1; }, busy: () => adder.sending, destroy: () => { adder.on = false; } }; },
  });
  me.draw();
  await settle();
  const strip = { getBoundingClientRect: () => ({ left: 100, width: 300 }), focus() {}, setPointerCapture() {} };
  const tell = (type, ev) => { for (const fn of listeners[type] ?? []) fn(ev); };
  const target = (sel) => ({ closest: (s) => (s === sel ? strip : null) });
  return {
    me, asked, captured, sent, told, focused, stage, adders, player, only, video, settle, slots,
    html: () => slots['#e-ov'].innerHTML,
    text: () => slots['#e-ov'].innerHTML.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim(),
    inserts: () => doc.inserts.map(({ fromWord, toWord, look, file }) => ({ fromWord, toWord, look, file })),
    marks: () => marks,
    refuse: (text) => { refuse = text; },
    select(from, to) { range = from === null ? null : { from, to }; },
    range: () => range,
    async press(dataset, { off = false } = {}) { me.click({ detail: 1 }, { dataset, getAttribute: (name) => (off && name === 'aria-disabled' ? 'true' : null) }); await settle(); },
    async open(from, to) { me.openRange({ from, to }, false); await settle(); },
    async key(name, { shift = false, strip: onStrip = true } = {}) {
      let taken = false;
      me.key({ key: name, shiftKey: shift, target: target(onStrip ? '[data-ov-strip]' : ''), preventDefault: () => { taken = true; } });
      await settle();
      return taken;
    },
    /** `finger`: 2 is a second one, put down while the first is still there. */
    down: (share, pointerType = 'mouse', finger = 1) => tell('pointerdown', { button: 0, pointerId: finger, isPrimary: finger === 1, pointerType, clientX: 100 + 300 * share, target: target('[data-ov-strip]') }),
    move: (share, finger = 1) => tell('pointermove', { pointerId: finger, clientX: 100 + 300 * share }),
    async up(share = 0, finger = 1) { tell('pointerup', { pointerId: finger, clientX: 100 + 300 * share }); await settle(); },
    /** The browser takes the finger for itself: he scrolls. */
    async cancel(finger = 1) { tell('pointercancel', { pointerId: finger, clientX: 0 }); await settle(); },
    type: (value) => tell('input', { target: { dataset: { ovFind: '' }, value } }),
    typeWeb: (name, value) => tell('input', { target: { dataset: { ovWeb: name }, value } }),
    async pass(ms) { clockNow += ms; const due = timers.filter((t) => t.at <= clockNow); timers = timers.filter((t) => t.at > clockNow); for (const t of due) t.fn(); await settle(); },
    async undo() { rebuild(past.pop()); me.draw(); await settle(); },
    leave: () => stop.abort(),
  };
}
