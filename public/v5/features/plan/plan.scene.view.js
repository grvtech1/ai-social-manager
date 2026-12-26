// UI3 step 11 (B2): one scene of the picture plan: its print (the real page picture, else a pencil sketch that says so), the
// caption under it, the privacy look of its page, and the open sheet with what is known about it. Pure: model in, markup out.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { PLAN } from '../../strings/en.plan.js';
import { halfPageView, sketchView } from './plan.sketch.view.js';

const W = PLAN.screen;

/** A long scene is a wider print: five widths, by its seconds. */
export const lengthStep = (seconds) => [2.5, 4, 5.5, 7.5].filter((limit) => seconds >= limit).length + 1;

// Whole seconds; a very short scene keeps one decimal (1.4 s).
export const secondsWords = (s) => fmt(s.approx ? W.about : W.secs, { n: s.seconds < 3 ? Math.round(s.seconds * 10) / 10 : Math.round(s.seconds) });

/** The picture of a scene: the captured page itself, or a sketch of this scene (marked, never a made-up photo). now = it is on at this moment (Watch the plan): no wait for it. */
export function scenePictureView(scene, { now = false } = {}) {
  if (scene.kind !== 'page' || !scene.page?.url) return sketchView(scene);
  const img = html`<img src="${scene.page.url}" alt="${fmt(W.pageAlt, { name: scene.page.name ?? '' })}" ${now ? html` decoding="sync"` : html` loading="lazy"`}>`;
  return scene.split ? halfPageView(scene, img) : html`<span class="pl-pic real">${img}</span>`;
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
  return html`<li class="pl-sheet" data-tools="${scene.id}"><div class="pl-sheet-head"><h3>${fmt(W.scene, { n: scene.n })} <span class="pl-secs">${scene.startText}</span></h3><button type="button" class="btn sm" data-plan="close" data-focus="close">${W.close}</button></div>
<dl class="pl-facts"><dt>${W.spoken}</dt><dd${attrs}>${scene.line}</dd>${scene.words.length ? html`<dt>${W.words}</dt><dd${attrs}>${scene.words.join(' / ')}</dd>` : null}<dt>${W.picture}</dt><dd>${scene.kindText}${scene.why ? html`. ${scene.why}` : ''}${by ? html` <span class="pl-by">${by}</span>` : ''}</dd><dt>${W.where}</dt><dd>${scene.showText}</dd></dl>${tools}</li>`;
}
