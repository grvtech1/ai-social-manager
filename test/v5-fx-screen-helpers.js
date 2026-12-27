// A stand-in screen for the effects controller: the panel slot, the server, the queue of commands. Made-up words only.
import { planFootage } from '../src/footage-fx/core/plan.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { numbersIn } from '../src/edit/spoken-numbers.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { createEffects } from '../public/v5/features/edit/fx.route.js';

export const settle = () => new Promise((done) => setImmediate(done));
const DEFAULT = [
  ['s1', 'Seeds sleep inside tiny brown shells all winter long.'],
  ['s2', 'Water reaches them slowly.'],
  ['s2', 'Every root wakes up under the dark soil.'],
];
const wordsOf = (sentences) => {
  let t = 0.6;
  return sentences.flatMap(([, text]) => text.split(' ')).map((text) => {
    const word = { text, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 };
    t += 0.3 + (/\.$/.test(text) ? 1.6 : 0.08);
    return word;
  });
};
export const WORDS = wordsOf(DEFAULT);
export const at = (text, words = WORDS) => words.findIndex((w) => w.text === text);
function packageWith(sentences, words, effects) {
  let n = 0;
  const lines = sentences.map(([sceneId, text], k) => {
    const [a, b] = [n, (n += text.split(' ').length)];
    return { id: `l${k + 1}`, sceneId, takeId: 'take1', status: 'kept', text, start: words[a].start, end: words[b - 1].end };
  });
  const scenes = [...new Set(sentences.map(([id]) => id))].map((id) => ({ id, role: 'context', narration: sentences.filter(([s]) => s === id).map(([, t]) => t).join(' ') }));
  return { takePlan: { engine: 'lines', lines }, scenes, presenter: { layout: 'face' }, editSettings: { effects } };
}
export const zoomOn = (word, extra = {}) => ({ id: 'fx1', effect: 'zoom', v: 1, params: { ...RECIPES.zoom.defaults }, anchor: { takeId: 'take1', sceneId: 's1', firstWord: at(word), lastWord: at(word), lead: 0, lag: 0 }, ...extra });

const node = (extra = {}) => ({ innerHTML: '', textContent: '', scrollTop: 0, classList: { toggle() {} }, contains: () => false, querySelector: () => null, focus() {}, ...extra });

export function screen({ effects = [zoomOn('shells')], looks = [], refuse = null, engine = {}, production = { footageEffects: true }, sentences = DEFAULT, approved = false, queued = false, info = { popups: [], dismissed: [] }, server = null, image = null } = {}) {
  const focused = [];
  const heading = node({ focus: () => focused.push('h2') });
  const body = node();
  const slot = node({ contains: (el) => el?.inPanel === true, querySelector: (sel) => ({ '.fxp': body, h2: heading })[sel] ?? null });
  const say = node();
  const word = node({ focus: () => focused.push('words') });
  const listeners = {};
  const root = {
    ownerDocument: { activeElement: null },
    querySelector: (sel) => ({ '#e-fx': slot, '#e-fxsay': say, '#e-doc [data-w]': word })[sel] ?? null,
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
  };
  const posted = [];
  const api = async (method, path, data) => {
    const own = server?.(method, path, data);
    if (own !== undefined) return own;
    if (path.endsWith('/editor/effects/suggest')) { if (info instanceof Error) throw info; return info; }
    if (method === 'GET') return { looks };
    if (refuse) throw refuse;
    posted.push({ path, data });
    return { looks: [...looks, { id: 'lk_new', ...data }] };
  };
  const words = wordsOf(sentences);
  const pkg = packageWith(sentences, words, effects);
  let doc = buildDoc({ pkg, take: { id: 'take1', words }, rules: pauseRules() });
  const clock = outputClock(doc, { rules: pauseRules() });
  const sent = [];
  const waiting = [];
  const send = (command, after) => {
    sent.push(command);
    return new Promise((done) => waiting.push(() => { after?.(); done(); }));
  };
  const timers = []; // queued: each timer is its own task, run by tick()
  const win = { setTimeout: (fn) => { if (queued) timers.push(fn); else fn(); return 0; }, clearTimeout() {}, matchMedia: () => ({ matches: false }), addEventListener() {}, scrollBy() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, Image: image };
  const full = { planFootage, effects: effectsFrom(RECIPES), recipes: RECIPES, createCompositor: () => ({ load: async () => {}, draw() {}, close() {} }), numbersIn, ...engine };
  const fx = createEffects({ root, api, send, signal: new AbortController().signal, win, load: async () => full, state: () => ({ s: { id: 'cnt1', approved, pkg, raw: { settings: { presenter: {}, production } }, draft: { effectNotes: [], stale: false } }, doc, clock }) });
  const button = (dataset, inPanel) => ({ dataset, inPanel, tagName: 'BUTTON', attributes: Object.entries(dataset).map(([k, v]) => ({ name: `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, value: v })), closest: (sel) => (sel === '#e-fx' && inPanel ? slot : null), getAttribute: () => null });
  return {
    fx, slot, say, sent, posted, focused, words,
    html: () => slot.innerHTML,
    tick() { const next = timers.shift(); next?.(); return Boolean(next); },
    async answer() { waiting.splice(0).forEach((done) => done()); await settle(); },
    /** A press on an effect's tag in his words. */
    /** The draft answers without its effects, as after Undo. */
    undo() { doc = buildDoc({ pkg: packageWith(sentences, words, []), take: { id: 'take1', words }, rules: pauseRules() }); fx.draw(); },
    async open(id = 'fx1') { fx.click({ detail: 1 }, button({ fx: id }, false)); await settle(); },
    /** A press on a button that stands outside the panel (the Effects tab). */
    async outside(dataset) { fx.click({ detail: 1 }, button(dataset, false)); await settle(); await settle(); },
    async press(dataset) { const t = button(dataset, true); root.ownerDocument.activeElement = t; fx.click({ detail: 1 }, t); await settle(); },
    change(dataset, value) { for (const fn of listeners.change) fn({ target: { dataset, value } }); },
    async type(dataset, value, el = { setAttribute() {} }) { for (const fn of listeners.input) fn({ target: { ...el, dataset, value } }); await settle(); },
  };
}
