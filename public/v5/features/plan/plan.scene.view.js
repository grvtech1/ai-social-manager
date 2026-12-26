// UI3 step 11 (B2): one scene of the picture plan: its print (the real page picture, else a pencil sketch that says so), the
// caption under it, the privacy look of its page, and the open sheet with what is known about it. Pure: model in, markup out.
import { html, raw } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { PLAN } from '../../strings/en.plan.js';

const W = PLAN.screen;
const CARD_KINDS = new Set(['quote', 'big', 'rules', 'timeline', 'access', 'end', 'visual', 'card']);

/** A long scene is a wider print: five widths, by its seconds. */
export const lengthStep = (seconds) => [2.5, 4, 5.5, 7.5].filter((limit) => seconds >= limit).length + 1;

// Whole seconds; a very short scene keeps one decimal (1.4 s).
export const secondsWords = (s) => fmt(s.approx ? W.about : W.secs, { n: s.seconds < 3 ? Math.round(s.seconds * 10) / 10 : Math.round(s.seconds) });

// Pencil drawings on a 90 x 120 sheet. Strokes only; the colour and the width come from plan.css.
const DRAWINGS = Object.freeze({
  face: '<path d="M45 30c11 0 18 8 17 20-1 13-8 21-17 21s-16-8-17-21c-1-12 6-20 17-20z"/><path d="M29 47c-1-14 8-22 17-22 11 0 19 8 16 23-4-6-8-9-9-13-6 7-15 11-24 12z"/><path d="M37 50h4M51 50h4M40 61c4 3 8 3 11 0"/><path d="M12 112c2-20 14-29 26-32l7 7 8-7c13 3 24 12 26 32"/>',
  card: '<path d="M14 24l62-2 1 74-63 2z"/><path d="M24 40l42-1M24 50l36-1"/><path d="M24 64h20v17H24zM52 67l15-1M52 76l11-1"/>',
  page: '<path d="M10 20l71-1 1 82-71 1z"/><path d="M10 33l71-1"/><path d="M16 26h2M23 26h2M30 26h2"/><path d="M19 44l40-1M19 53l52-1M19 61l47-1"/><path d="M19 70h52v22H19z"/><path d="M22 89l13-11 9 7 12-13 13 17"/>',
  clip: '<path d="M12 28l66-2 1 66-66 2z"/><path d="M12 39l66-2M12 82l66-2"/><path d="M20 28v10M34 28v9M48 27v10M62 27v10M20 83v10M34 82v11M48 82v10M62 81v11"/><path d="M37 48l22 12-21 13z"/>',
});

const sketchOf = (kind) => {
  if (CARD_KINDS.has(kind)) return 'card';
  if (kind === 'face' || kind === 'page') return kind;
  return 'clip';
};

/** The picture of a scene: the captured page itself, or a sketch of its kind (marked, never a made-up photo). */
export function scenePictureView(scene) {
  if (scene.kind === 'page' && scene.page?.url) return html`<span class="pl-pic real"><img src="${scene.page.url}" alt="${fmt(W.pageAlt, { name: scene.page.name ?? '' })}" loading="lazy"></span>`;
  // A point with no picture of its own shows the scene card when the video has no presenter (plan.model.js kindWords).
  const sketch = scene.kind === 'face' && scene.kindText === PLAN.kind.card ? 'card' : sketchOf(scene.kind);
  return html`<span class="pl-pic pl-sketch ${sketch}"><svg viewBox="0 0 90 120" aria-hidden="true" focusable="false">${raw(DRAWINGS[sketch])}</svg><span class="pl-mark">${W.sketch}</span></span>`;
}
const flagsView = (flags) => (flags.length ? html`<span class="pl-flags">${flags.map((f) => html`<span class="pl-flag">${f.text}</span>`)}</span>` : null);

function privacyView(scene, busy) {
  if (!scene.page || scene.page.looked) return null;
  return html`<div class="pl-privacy"><span>${W.pageCheck}</span><a class="link" href="${scene.page.url}" target="_blank" rel="noopener">${W.pageOpen}</a><button type="button" class="btn sm" data-plan="looked" data-asset="${scene.page.assetId}" data-focus="looked-${scene.id}"${busy ? html` aria-disabled="true"` : ''}>${W.pageLooked}</button></div>`;
}

/** One print on the desk: a button that opens the scene. `first` is scene 1, the large one. */
export function sceneView(scene, { open = false, first = false, lang = '', busy = false, note = null } = {}) {
  const size = first ? 'first' : `len-${lengthStep(scene.seconds)}`;
  const name = fmt(W.scene, { n: scene.n });
  return html`<li class="pl-shot ${size}${open ? ' on' : ''}${scene.flags.length ? ' flagged' : ''}"><button type="button" class="pl-print" data-scene="${scene.id}" aria-expanded="${open ? 'true' : 'false'}" data-focus="scene-${scene.id}">${scenePictureView(scene)}<span class="pl-num"><span class="sr">${name} </span><span aria-hidden="true">${scene.n}</span></span><span class="pl-cap"><span class="pl-say"${lang ? html` lang="${lang}"` : ''}>${scene.line}</span><span class="pl-meta">${scene.kindText} <span class="pl-secs">${secondsWords(scene)}</span></span>${flagsView(scene.flags)}</span></button>${note}${privacyView(scene, busy)}</li>`;
}

/** The open sheet of the chosen scene: its whole line, the words drawn, why this picture and who chose it, then its tools. */
export function sheetView(scene, { lang = '', tools = null } = {}) {
  const attrs = lang ? html` lang="${lang}"` : '';
  const by = scene.byText ? fmt(W.chosenBy, { by: scene.byText }) : '';
  return html`<li class="pl-sheet" data-tools="${scene.id}"><div class="pl-sheet-head"><h3>${fmt(W.scene, { n: scene.n })} <span class="pl-secs">${scene.startText}</span></h3><button type="button" class="btn sm" data-plan="close">${W.close}</button></div>
<dl class="pl-facts"><dt>${W.spoken}</dt><dd${attrs}>${scene.line}</dd>${scene.words.length ? html`<dt>${W.words}</dt><dd${attrs}>${scene.words.join(' / ')}</dd>` : null}<dt>${W.picture}</dt><dd>${scene.kindText}${scene.why ? html`. ${scene.why}` : ''}${by ? html` <span class="pl-by">${by}</span>` : ''}</dd><dt>${W.where}</dt><dd>${scene.showText}</dd></dl>${tools}</li>`;
}
