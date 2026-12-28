// App v5 P1C (PR C4), UI3 step 8 S4: the player and what sits beside it. Pure. previewView is the player alone: his take video (this app's own files only; nothing loads
// until he plays) and its play bar. That is the one part that stays in view while he works on the words. sideView is the rest: the length before and after cuts, the
// platform chips and "Preview this section". On a phone the side comes after the transcript.
import { html } from '../../core/html.js';
import { ownFile, ownPath } from '../../core/own-path.js'; // the one allow-list for media addresses
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';
import { windowShell } from './window.view.js';

const E = STRINGS.edit;
const ownStill = (url) => ownPath(url, ['/api/takes/']) !== null;

/** The label and the picture of the player's one Play button, by the state of the player (drawn here, and again by the route when the state changes). */
export const vplayParts = (playing) => ({ label: playing ? E.pause : E.playVideo, icon: icon(playing ? 'pause' : 'play', { small: true }) });

/** The same for the button that makes the small player large, and small again. */
export const vzoomParts = (big) => ({ label: big ? E.zoomOut : E.zoomIn, icon: icon(big ? 'smaller' : 'bigger') });

/** { url, poster (a still of the take), playing, wait (roll.route.js rollWait: what stands there instead) } -> the player. */
export function previewView({ url, poster = null, playing = false, wait = null }) {
  if (wait) return html`<div class="phone empty rollwait"><p role="status">${wait.text}</p><p class="sub">${wait.note}</p></div>`;
  const play = vplayParts(playing);
  const zoom = vzoomParts(false);
  return ownFile(url)
    ? html`<div class="phone"><video class="screen" id="e-video" src="${url}"${ownStill(poster) ? html` poster="${poster}"` : ''} preload="metadata" playsinline></video><svg class="capst" id="e-cap" viewBox="0 0 1080 1920" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"></svg><button type="button" class="pzoom" id="e-vzoom" aria-pressed="false" aria-label="${zoom.label}">${zoom.icon}</button></div>
<div class="vbar"><button type="button" class="pb" id="e-vplay" aria-label="${play.label}">${play.icon}</button><svg class="pg" aria-hidden="true"><rect class="bg" x="0" y="0" width="100%" height="100%" rx="2"/><rect class="fg" id="e-pg" x="0" y="0" width="0%" height="100%" rx="2"/></svg><span class="tm" id="e-vt">0:00</span></div><p class="capst-say" id="e-capsay"></p><div class="epart" id="e-part"></div><p class="sr" id="e-partsay" role="status"></p>`
    : html`<div class="phone empty"><p>${E.noVideo}</p></div>`;
}

/** The part that changes with each edit: the length and the platform chips. */
export function previewMetaView({ length = '', promise = '', chips = { ready: '', fixes: [] }, postHref = '' }) {
  const ready = chips.ready ? html`<span class="chip ok">${chips.ready}</span>` : '';
  // A platform that cannot take the video says why in a few words; the chip leads to the Post page, where the whole sentence and the way out are.
  const fixes = chips.fixes.map(({ text, done }) => (postHref ? html`<a class="chip ${done ? 'ok' : 'warn'}" href="${postHref}">${text}</a>` : html`<span class="chip ${done ? 'ok' : 'warn'}">${text}</span>`));
  return html`<div class="meta">${length ? html`<span class="chip len" title="${E.length}">${length}</span>` : ''}${ready}${fixes}</div>${length && promise ? html`<p class="len-promise">${promise}</p>` : ''}`;
}

/** The side: chips, then "Preview this section" (drawn once; the screen changes only its parts). */
export function sideView({ length = '', promise = '', chips, postHref = '' }) {
  return html`<div id="e-pmeta">${previewMetaView({ length, promise, chips, postHref })}</div>${windowShell()}`;
}
