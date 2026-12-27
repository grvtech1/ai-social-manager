// Music and sound on the Edit screen (pure views): the panel. First what he uses every day, the tunes and the three levels; the rest is folded away.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { CS } from '../../strings/en.capsound.js';
import { CHANGES as C } from '../../strings/en.edit-changes.js';
import { tunesLink } from '../files/way-in.view.js';
import { soundView } from './controls.view.js';
import { FADE_NAMES, PAUSE_NAMES } from './sound.model.js';

const off = (is) => (is ? html` disabled` : '');
const inVideo = html`<span class="snd-now">${CS.inVideo}</span>`;
const useButton = (id, name, disabled) => html`<button type="button" class="btn sm" data-cs="use:${id}" aria-label="${fmt(CS.useOf, { name })}"${off(disabled)}>${CS.use}</button>`;

const tuneView = (r, { hearing, locked }) => {
  const on = hearing === r.id;
  return html`<li class="snd"><button type="button" class="snd-hear" data-cs="hear:${r.id}" aria-pressed="${on ? 'true' : 'false'}" aria-label="${fmt(CS.hearOf, { name: r.name })}"${off(!r.url)}>${icon(on ? 'pause' : 'play', { small: true })}<span><b>${r.name}</b>${r.about ? html`<small>${r.about}</small>` : ''}</span></button>${r.now ? inVideo : useButton(r.id, r.name, !r.url || locked)}</li>`;
};

function tunesView({ tunes, failed, hearing, say, locked, on }) {
  if (failed) return html`<p class="fxp-note">${CS.tunesFailed}</p><button type="button" class="btn sm" data-cs="tunes">${CS.again}</button>`;
  if (!tunes) return html`<p class="fxp-help">${CS.loadingTunes}</p>`;
  return html`<ul class="snd-list">${tunes.map((r) => tuneView(r, { hearing, locked }))}<li class="snd"><b class="snd-none">${CS.noMusic}</b>${on.music ? useButton('', CS.noMusic, locked) : inVideo}</li></ul><p class="${say ? 'fxp-say' : 'fxp-help'}">${say || (tunes.some((r) => r.url) ? CS.hearNote : CS.noTunes)}</p>${tunesLink()}`;
}

const ops = (title, verb, names, words, now) => html`<div class="fxp-ops" role="group" aria-label="${title}">${names.map((n) => html`<button type="button" class="fxp-op" data-cs="${verb}:${n}" aria-pressed="${now === n ? 'true' : 'false'}">${words[n]}</button>`)}</div>`;
const pick = (title, ...rest) => html`<div class="fxp-c"><p class="lb">${title}</p>${ops(title, ...rest)}</div>`;

/** The speed of the whole video, each choice with the length it gives. rows: speedRows(), null when the video has none. */
const speedView = (rows) => (rows ? html`<h3 class="fxp-pack">${C.speedTitle}</h3><div class="fxp-ops snd-speed" role="group" aria-label="${C.speedTitle}">${rows.map((r) => html`<button type="button" class="fxp-op" data-cs="speed:${r.name}" aria-pressed="${r.on ? 'true' : 'false'}"><span>${C.speeds[r.name]}</span><small>${r.length}</small></button>`)}</div><p class="fxp-help">${C.speedNote}</p>` : '');

/** The part he seldom needs. open: he opened it (the route remembers it through a redraw). */
const moreView = ({ fades, pauses, speeds, on, open }) => html`<details class="fxp-fine cs-more"${open ? html` open` : ''}><summary id="e-cs-more">${CS.more}</summary>
${on.music ? html`<h3 class="fxp-pack">${CS.fadeTitle}</h3>${pick(CS.fadeIn, 'fade:in', FADE_NAMES, CS.fades, fades.in)}${pick(CS.fadeOut, 'fade:out', FADE_NAMES, CS.fades, fades.out)}` : ''}
<h3 class="fxp-pack">${CS.sfxTitle}</h3>${ops(CS.sfxTitle, 'sfx', ['on', 'off'], CS, on.sfx ? 'on' : 'off')}<p class="fxp-help">${CS.sfxNote}</p>
${speedView(speeds)}
<h3 class="fxp-pack">${CS.pauseTitle}</h3>${pick(CS.pauseFace, 'pause:face', PAUSE_NAMES, CS.pauses, pauses.face)}${pick(CS.pauseBroll, 'pause:broll', PAUSE_NAMES, CS.pauses, pauses.broll)}<p class="fxp-help">${CS.pauseNote}</p></details>`;

/** The whole Sound panel. tunes: tuneRows(), null while they load; hearing: the id of the tune that plays; say: the line under the tunes; keep: the "for your next video" part. */
export function soundPanel({ tunes = null, failed = false, hearing = null, say = '', locked = false, mix, on, fades = {}, pauses = {}, speeds = null, more = false, keep = '' }) {
  return html`<h3 class="fxp-pack">${CS.musicTitle}</h3>${tunesView({ tunes, failed, hearing, say, locked, on })}${soundView({ mix, on })}${moreView({ fades, pauses, speeds, on, open: more })}${keep}`;
}
