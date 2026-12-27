// UI3 step 11 (D, E): what can be changed on one scene, by the laptop's own rules (edit-chat.js, point-order.js): half or full
// screen needs a real page or a card; a demo keeps a real screen; only pages and recordings already saved are offered (never an
// AI clip); scene 1 stays first and a closing call to action stays last; a video keeps at least three scenes. Pure.
import { fmt } from '../../strings/en.js';
import { PLAN } from '../../strings/en.plan.js';

const W = PLAN.tools;
const MIN_SCENES = 3;
const MAX_SCENES = 10;
const CARDS = new Set(['big', 'rules', 'timeline', 'access', 'end']);

const field = (name, label, max, value, required = true) => Object.freeze({ name, label, max, value: String(value ?? ''), required });

/** The words of a card as boxes: `name` is the path in the card ("items.1.text"). null = no words to type here. */
function fieldsOf(motion) {
  if (motion.type === 'big') return [field('kicker', W.kicker, 40, motion.kicker, false), field('value', W.big, 24, motion.value), field('sub', W.small, 80, motion.sub, false)];
  if (motion.type === 'rules') return [field('title', W.heading, 40, motion.title), ...motion.items.map((it, i) => field(`items.${i}.text`, fmt(W.line, { n: i + 1 }), 40, it.text))];
  if (motion.type === 'timeline') return motion.events.flatMap((ev, i) => [field(`events.${i}.date`, fmt(W.date, { n: i + 1 }), 16, ev.date), field(`events.${i}.what`, fmt(W.what, { n: i + 1 }), 40, ev.what)]);
  if (motion.type === 'access') return [field('title', W.heading, 40, motion.title), ...motion.items.map((it, i) => field(`items.${i}.label`, fmt(W.label, { n: i + 1 }), 16, it.label))];
  return [field('question', W.question, 90, motion.question), field('cta', W.cta, 40, motion.cta, false)];
}

/** The card's words: the boxes of the card on screen, else the two boxes of a new card. A demo keeps its real screen. */
function wordsOf(scene) {
  const own = scene.motion && CARDS.has(scene.motion.type) ? scene.motion : null;
  if (own) return Object.freeze({ title: W.words, fields: Object.freeze(fieldsOf(own)), note: '' });
  if (scene.role === 'demo') return null;
  const note = scene.motion?.type === 'quote' ? W.quote : '';
  return Object.freeze({ title: W.newCard, fields: Object.freeze([field('value', W.big, 24, ''), field('sub', W.small, 80, '', false)]), note });
}

const at = (value, keys) => keys.reduce((v, k) => v?.[k], value);
/** A copy of `value` with `text` at the path; an emptied optional word is taken off the card. */
function withWord(value, [key, ...rest], text) {
  const copy = Array.isArray(value) ? [...value] : { ...value };
  if (rest.length) copy[key] = withWord(at(value, [key]), rest, text);
  else if (text) copy[key] = text;
  else delete copy[key];
  return copy;
}

/** { motion } the card to save from the typed boxes, or { missing } the label of the first required box that is empty. */
export function cardFrom(scene, words, typed = {}) {
  const values = words.fields.map((f) => ({ ...f, text: String(typed[f.name] ?? f.value).replace(/\s+/g, ' ').trim() }));
  const missing = values.find((f) => f.required && !f.text);
  if (missing) return Object.freeze({ missing: missing.label });
  const start = scene.motion && CARDS.has(scene.motion.type) ? scene.motion : { type: 'big' };
  return Object.freeze({ motion: values.reduce((card, f) => withWord(card, f.name.split('.'), f.text), start) });
}

/** The pages the plan already shows somewhere, each once, with everything it was saved with (lines, stamps, typing). */
export const savedPages = (model) => [...new Map(model.scenes.filter((s) => s.page?.spec && s.kind === 'page').map((s) => [s.page.assetId, s.page])).values()];

function picturesOf(scene, model) {
  const card = model.presenter === 'none' && scene.role !== 'demo'
    ? [{ key: 'card', label: W.sceneCard, url: null, on: scene.kind === 'face' || scene.kind === 'visual' }] : [];
  const pages = savedPages(model).map((p) => ({ key: `page:${p.assetId}`, label: `${W.realPage}: ${p.name}`, url: p.url, on: scene.page?.assetId === p.assetId }));
  const recordings = model.recordings.map((r) => ({ key: `rec:${r.assetId}`, label: `${W.recording}: ${r.name}`, url: null, on: scene.recordingId === r.assetId }));
  return Object.freeze([...card, ...pages, ...recordings].map((p) => Object.freeze(p)));
}

function placesOf(scene, model) {
  if (model.presenter === 'none') return null;
  const picture = scene.kind === 'page' || scene.kind === 'quote' || CARDS.has(scene.kind);
  const demo = scene.role === 'demo';
  const place = (id, off) => Object.freeze({ id, label: W[id], on: scene.show === id, off });
  return Object.freeze({
    options: Object.freeze([place('face', demo), place('half', !picture), place('full', !picture)]),
    why: demo ? W.demo : picture ? '' : W.needPicture,
  });
}

const SAYS = /[\p{L}\p{N}]/u;
/** The places a line can be split (the server's own rule): how many words stay, with a real word on each side of the cut. */
export function splitPoints(line) {
  const words = String(line ?? '').match(/\S+/g) ?? [];
  return words.map((_word, i) => i).filter((i) => i > 0 && SAYS.test(words[i - 1]) && SAYS.test(words[i]));
}

/** "Split in two" and "Say it again": only when the server offers them (an AI voice), and only while there is room. */
function newLinesOf(scene, model) {
  if (!model.lineTools) return {};
  const room = model.scenes.length < MAX_SCENES;
  return { split: room && splitPoints(scene.line).length > 0, twice: room };
}

function orderOf(scene, model) {
  const count = model.scenes.length;
  const next = model.scenes[scene.n];
  return Object.freeze({
    earlier: scene.n > 2 && scene.role !== 'cta',
    later: scene.n > 1 && scene.n < count && next?.role !== 'cta',
    takeOut: scene.n > 1 && count > MIN_SCENES,
    ...newLinesOf(scene, model),
  });
}

/** Everything the tools of one scene offer. */
export const toolsOf = (scene, model) => Object.freeze({
  places: placesOf(scene, model),
  pictures: picturesOf(scene, model),
  words: wordsOf(scene),
  order: orderOf(scene, model),
});

const clean = (value) => String(value).replace(/\s+/g, ' ').trim();
/** The first scene with words typed on its card but not saved, or null. An OK never leaves typed words behind. */
export const unsavedScene = (model, drafts = {}) => model.scenes.find((s) => toolsOf(s, model).words?.fields
  .some((f) => drafts[s.id]?.[f.name] !== undefined && clean(drafts[s.id][f.name]) !== clean(f.value))) ?? null;
