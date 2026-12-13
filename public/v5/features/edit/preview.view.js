// App v5 P1C (PR C4): the left column. Pure. His take video (this app's own files only; nothing loads until he plays),
// its play bar, the length before and after cuts, the platform chips, and the captions look: Clean or Bold yellow
// (captions.set highlightStyle 'none' / 'highlighter'; there is no captions-off in the package, so no "None").
import { html } from '../../core/html.js';
import { ownFile, ownPath } from '../../core/own-path.js'; // the one allow-list for media addresses
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';
import { windowShell } from './window.view.js';
import { placeView, soundView } from './controls.view.js';

const E = STRINGS.edit;
const ownStill = (url) => ownPath(url, ['/api/takes/']) !== null;
const CAPTIONS = Object.freeze([['clean', E.capClean], ['bold', E.capBold]]);

/** { url, poster (a still of the take), length: '1:12 → 0:54', chips: readiness(rows), captions, playing } -> the column. */
export function previewView({ url, poster = null, length = '', chips = { ready: '', fixes: [] }, captions = '', playing = false, ...controls }) {
  const video = ownFile(url)
    ? html`<div class="phone"><video class="screen" id="e-video" src="${url}"${ownStill(poster) ? html` poster="${poster}"` : ''} preload="metadata" playsinline></video></div>
<div class="vbar"><button type="button" class="pb" id="e-vplay" aria-label="${playing ? E.pause : E.playVideo}">${icon(playing ? 'pause' : 'play', { small: true })}</button><svg class="pg" aria-hidden="true"><rect class="bg" x="0" y="0" width="100%" height="100%" rx="2"/><rect class="fg" id="e-pg" x="0" y="0" width="0%" height="100%" rx="2"/></svg><span class="tm" id="e-vt">0:00</span></div>`
    : html`<div class="phone empty"><p>${E.noVideo}</p></div>`;
  // Editor 2c: "Preview this section" right under the video (drawn once; the screen changes only its parts).
  return html`${video}${windowShell()}<div id="e-pmeta">${previewMetaView({ length, chips, captions, ...controls })}</div>`;
}

/**
 * The part under the video that changes with each edit: length, platform chips, captions, and (editor 3a + 3b) the
 * caption place and the sound levels (redrawn without the video). place/mix/sound: edit.data.js screenState.
 */
export function previewMetaView({ length = '', chips = { ready: '', fixes: [] }, captions = '', place = 'auto', mix = { voice: 0, music: 0, sfx: 0 }, sound = { music: false, sfx: true } }) {
  const ready = chips.ready ? html`<span class="chip ok">${chips.ready}</span>` : '';
  const fixes = chips.fixes.map((f) => html`<span class="chip warn" title="${f.why}">${f.text}</span>`);
  const caps = CAPTIONS.map(([key, name]) => html`<button type="button" data-cap="${key}" aria-pressed="${captions === key ? 'true' : 'false'}">${name}</button>`);
  return html`<div class="meta">${length ? html`<span class="chip len" title="${E.length}">${length}</span>` : ''}${ready}${fixes}</div>
<div class="caps"><p>${E.captions}</p><div class="seg">${caps}</div></div>${placeView(place)}${soundView({ mix, on: sound })}`;
}
