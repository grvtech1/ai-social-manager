// "Keep this look and sound" (pure): what of a video is kept under a name for the next one (the app's presets, src/content/editor-library.js), and the views.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CS } from '../../strings/en.capsound.js';
import { isStartingLook } from './capfx/new-video.js';

const drop = (track, names) => Object.fromEntries(Object.entries(track ?? {}).filter(([k, v]) => !names.includes(k) && v !== undefined));
/** The captions' look, the fades and levels and the card style of a video; never its words, its caption times or its tune. */
export function keptOf(pkg) {
  const from = pkg?.editSettings ?? {};
  const parts = { captions: drop(from.captions, ['cues', 'lines']), music: drop(from.music, ['assetId', 'enabled', 'mute']), sfx: drop(from.sfx, []), mix: drop(from.mix, []) };
  return { settings: Object.fromEntries(Object.entries(parts).filter(([, v]) => Object.keys(v).length)), ...(pkg?.cardStyle ? { cardStyle: pkg.cardStyle } : {}) };
}
/** Has this video a look or sound of its own already? */
export const hasOwn = (pkg) => Object.keys(keptOf(pkg).settings).length > 0;
/** As hasOwn, but the look every new video starts with (capfx/new-video.js) is not one he gave it: what he kept is still offered. */
export function choseOwn(pkg) {
  const { captions, ...rest } = keptOf(pkg).settings;
  return Object.keys(rest).length > 0 || Boolean(captions && !isStartingLook(captions));
}
export const useKept = (preset) => ({ type: 'preset.apply', editSettings: preset.settings, ...(preset.cardStyle ? { cardStyle: preset.cardStyle } : {}) });
/** The one he kept last. */
export const newestOf = (presets) => [...presets].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] ?? null;
/** Why a name cannot be taken; '' when it can. */
export function nameProblem(name, presets) {
  const wanted = name.trim();
  if (!wanted) return CS.keepNeedsName;
  return presets.some((p) => p.name.toLowerCase() === wanted.toLowerCase()) ? fmt(CS.keepTaken, { name: wanted }) : '';
}

/** The slip that stands first on a video with no look of its own. */
export const offerView = (preset) => html`<button type="button" class="cs-slip cs-offer" data-cs="kept:${preset.id}"><b>${fmt(CS.offer, { name: preset.name })}</b><span>${CS.offerWhy}</span></button>`;

/** The foot of both panels: keep this one, and the ones he kept. naming: he is typing the name; say: what happened. */
export function keepView({ presets, own, naming, say = '', locked = false }) {
  const list = presets.length ? html`<ul class="cap-list">${presets.map((p) => html`<li><span>${p.name}</span><button type="button" class="btn sm" data-cs="kept:${p.id}" aria-label="${fmt(CS.useOf, { name: p.name })}"${locked ? html` disabled` : ''}>${CS.use}</button></li>`)}</ul>` : '';
  const form = naming
    ? html`<div class="fxp-save"><label class="lb" for="e-keep-name">${CS.keepName}</label><input type="text" id="e-keep-name" maxlength="80" autocomplete="off" aria-label="${CS.keepField}"><button type="button" class="btn sm k" id="e-keep-save" data-cs="keep:save">${CS.keepSave}</button><button type="button" class="btn sm" data-cs="keep:cancel">${CS.keepCancel}</button></div>`
    : own ? html`<button type="button" class="btn" id="e-keep" data-cs="keep:ask">${CS.keepLook}</button>` : html`<p class="fxp-help">${CS.keepNothing}</p>`;
  return html`<h3 class="fxp-pack">${CS.keepTitle}</h3>${list}${form}${say ? html`<p class="fxp-say">${say}</p>` : ''}`;
}
