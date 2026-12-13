// Editor 3a + 3b (pure): the caption place buttons and the three sound levels, shown under his video (never behind a
// menu). Each level: Quieter, its value, Louder (off at its limit, or when the video has no such sound). No style attribute.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { MIX_LIMITS, PLACES, levelText } from './controls.model.js';

const E = STRINGS.edit;
const PLACE_NAMES = Object.freeze({ auto: E.placeAuto, top: E.placeTop, middle: E.placeMiddle, bottom: E.placeBottom });
const ROWS = Object.freeze([['voice', E.mixVoice], ['music', E.mixMusic], ['sfx', E.mixSfx]]);

/** Auto / Top / Middle / Bottom; `place` is the pressed one ('' = a position he set elsewhere: none pressed). */
export function placeView(place) {
  const buttons = PLACES.map((key) => html`<button type="button" data-place="${key}" aria-pressed="${place === key ? 'true' : 'false'}">${PLACE_NAMES[key]}</button>`);
  return html`<div class="caps eplace"><p>${E.capPlace}</p><div class="seg">${buttons}</div><p class="enote">${E.placeNote}</p></div>`;
}

function levelRow([key, name], value, on) {
  const { min, max } = MIX_LIMITS[key];
  // With no such sound the buttons are off, except one that moves a stored level back toward "As made" (0).
  const off = (limit, toward) => (value === limit || (!on && !toward) ? html` disabled` : '');
  return html`<div class="mixrow"><span class="mixname">${name}</span>
<button type="button" class="btn sm" data-mix="${key}-down" aria-label="${fmt(E.quieterOf, { name })}"${off(min, value > 0)}>${E.quieter}</button>
<output class="mixval" id="e-mix-${key}" aria-live="polite">${levelText(value, key)}</output>
<button type="button" class="btn sm" data-mix="${key}-up" aria-label="${fmt(E.louderOf, { name })}"${off(max, value < 0)}>${E.louder}</button></div>`;
}

/** mix = { voice, music, sfx } dB; on = { music, sfx } (the voice buttons need one of them: a louder voice lowers the others). */
export function soundView({ mix, on }) {
  const has = { voice: Boolean(on.music || on.sfx), ...on }; // a louder voice lowers the music and effects, so it needs one
  const notes = [!has.voice ? E.noBalance : '', !has.music ? E.noMusic : '', !has.sfx ? E.noSfx : '', E.soundNote].filter(Boolean).map((t) => html`<p class="enote">${t}</p>`);
  return html`<div class="emix"><p>${E.sound}</p>${ROWS.map((row) => levelRow(row, mix[row[0]], has[row[0]]))}${notes}</div>`;
}
