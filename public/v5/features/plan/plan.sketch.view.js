// The pencil sketch of a scene: its own card words set by hand where they will stand, the presenter where they stand, and the
// word "Sketch" so nobody takes it for the finished picture. Only what the plan has is drawn. Spans only: a sketch sits inside
// a button. Pure.
import { html, raw } from '../../core/html.js';
import { PLAN } from '../../strings/en.plan.js';

// Pencil drawings for what has no words of its own. Strokes only; colour and width come from plan.css.
const FACE = '<path d="M45 30c11 0 18 8 17 20-1 13-8 21-17 21s-16-8-17-21c-1-12 6-20 17-20z"/><path d="M29 47c-1-14 8-22 17-22 11 0 19 8 16 23-4-6-8-9-9-13-6 7-15 11-24 12z"/><path d="M37 50h4M51 50h4M40 61c4 3 8 3 11 0"/><path d="M12 112c2-20 14-29 26-32l7 7 8-7c13 3 24 12 26 32"/>';
const FILM = '<path d="M12 28l66-2 1 66-66 2z"/><path d="M12 39l66-2M12 82l66-2"/><path d="M20 28v10M34 28v9M48 27v10M62 27v10M20 83v10M34 82v11M48 82v10M62 81v11"/><path d="M37 48l22 12-21 13z"/>';
const BLANK = '<path d="M14 24l62-2 1 74-63 2z"/><path d="M24 40l42-1M24 50l36-1"/><path d="M24 64h20v17H24zM52 67l15-1M52 76l11-1"/>';
const PAGE = '<path d="M10 20l71-1 1 82-71 1z"/><path d="M10 33l71-1"/><path d="M16 26h2M23 26h2M30 26h2"/><path d="M19 44l40-1M19 53l52-1M19 61l47-1"/><path d="M19 70h52v22H19z"/><path d="M22 89l13-11 9 7 12-13 13 17"/>';
const CARD_KINDS = new Set(['quote', 'big', 'rules', 'timeline', 'access', 'end', 'visual', 'card']);
const drawing = (paths, box) => html`<svg viewBox="${box}" aria-hidden="true" focusable="false">${raw(paths)}</svg>`;

const span = (cls, words) => (words ? html`<span class="${cls}">${words}</span>` : null);
const plain = (words) => String(words ?? '').replaceAll('*', ''); // the accent marks of a closing question are not words

const CARD = Object.freeze({
  big: (m) => [span('sk-kick', m.kicker), span('sk-big', m.value), span('sk-sub', m.sub)],
  rules: (m) => [span('sk-head', m.title), ...(m.items ?? []).map((i) => span(i.missing ? 'sk-line missing' : 'sk-line', i.text))],
  timeline: (m) => (m.events ?? []).map((e) => html`<span class="sk-line"><b>${e.date}</b> ${e.what}</span>`),
  access: (m) => [span('sk-head', m.title), ...(m.items ?? []).map((i) => span('sk-line', i.label))],
  end: (m) => [span('sk-head', plain(m.question)), span('sk-cta', m.cta)],
  quote: (m) => [span('sk-quote', m.text), span('sk-kick', m.who)],
});

/** The script's own card: its words, the first one large; two are a title and the line under it, more are a list. */
const ownCard = (words) => words.map((w, i) => span(i === 0 ? 'sk-head' : words.length === 2 ? 'sk-sub' : 'sk-line', w));
const face = () => html`<span class="sk-face">${drawing(FACE, '8 18 74 100')}</span>`;
const drawn = (paths, label) => html`<span class="sk-card">${drawing(paths, '8 18 74 86')}${span('sk-label', label)}</span>`;

/** Which family of picture this is: your face, a card, a page, or moving footage. */
const familyOf = (scene) => {
  if (scene.kind === 'face') return scene.kindText === PLAN.kind.card ? 'card' : 'face';
  if (CARD_KINDS.has(scene.kind)) return 'card';
  return scene.kind === 'page' ? 'page' : 'clip';
};

/** What fills the frame apart from the presenter: the card's words where the plan has them, else a drawing that says which. */
function contentOf(scene, family) {
  if (scene.motion && CARD[scene.motion.type]) return html`<span class="sk-card">${CARD[scene.motion.type](scene.motion)}</span>`;
  const own = scene.kind === 'visual' || scene.kindText === PLAN.kind.card;
  const words = own && scene.cardWords.length ? scene.cardWords : scene.words;
  if (family === 'card' && words.length) return html`<span class="sk-card">${ownCard(words)}</span>`;
  return drawn({ card: BLANK, page: PAGE }[family] ?? FILM, scene.kindText);
}

const sheet = (cls, inner) => html`<span class="pl-pic pl-sketch ${cls}">${inner}<span class="pl-mark">${PLAN.screen.sketch}</span></span>`;

/** The frame split in two, in the order the video has them. */
const halves = (scene, picture) => (scene.split === 'faceTop' ? [face(), picture] : [picture, face()]);

/** A sketch of the whole frame. */
export function sketchView(scene) {
  const family = familyOf(scene);
  if (family === 'face') return sheet('face', face());
  if (scene.split) return sheet(`${family} sk-half`, halves(scene, contentOf(scene, family)));
  return sheet(family, contentOf(scene, family));
}

/** The captured page on half the frame: the real picture and the presenter. */
export const halfPageView = (scene, img) => html`<span class="pl-pic real sk-half">${halves(scene, html`<span class="sk-card">${img}</span>`)}</span>`;

/** The scene card as it would be drawn, for the picture choice. */
export const cardThumbView = (scene) => sheet('card mini', scene.cardWords.length ? html`<span class="sk-card">${ownCard(scene.cardWords)}</span>` : drawn(BLANK, ''));
