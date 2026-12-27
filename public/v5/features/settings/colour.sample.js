// App v5 Settings, Colours: where his two colours land, as two small pictures that follow the fields before Save. The colours stand where the code of the app
// puts them: the last line of the big hook (src/media/beats.js depthTitle), the progress bar (src/media/render.js) and the cover of a picture post
// (src/imageposts/visuals.js defs, brandBackground). Pure: colours in, markup out; attributes only, no style, no picture file.
import { html } from '../../core/html.js';
import { settings as W } from '../../strings/en.settings.js';
import { valueNow } from './settings.model.js';

const HEX = /^#[0-9a-f]{6}$/i;
const FONT = 'Caption, Inter, sans-serif';
const ROOM = '#5C5649'; // a room behind him, dark enough for a light hook
const YOU = '#8D8470';

export const coloursNow = (store) => ({ primary: valueNow(store, 'brand.colors.primary'), accent: valueNow(store, 'brand.colors.accent') });

/** A frame of a video, 1080 x 1920: the hook behind his head, its last line in the highlight colour, and the progress bar under the top edge (thicker than the real 8 px, which would be a hair at this size). */
const videoView = ({ accent }) => html`<svg class="set-shot" viewBox="0 0 1080 1920" aria-hidden="true" focusable="false"><rect width="1080" height="1920" fill="${ROOM}"/><g font-family="${FONT}" font-weight="800" font-size="190" letter-spacing="-2" text-anchor="middle"><text data-hook="1" x="540" y="480" fill="#ffffff">${W.colours.hook[0]}</text><text data-hook="2" x="540" y="670" fill="${accent}">${W.colours.hook[1]}</text></g><circle cx="540" cy="900" r="225" fill="${YOU}"/><path d="M90 1920V1590Q90 1230 540 1230T990 1590V1920Z" fill="${YOU}"/><rect y="226" width="1080" height="20" fill="#ffffff" fill-opacity="0.16"/><rect y="226" width="480" height="20" fill="${accent}"/></svg>`;

/** The cover of a picture post, 1080 x 1350, with the same three gradients as the real one. */
const postView = ({ primary, accent }) => html`<svg class="set-shot" viewBox="0 0 1080 1350" aria-hidden="true" focusable="false"><defs><linearGradient id="set-brandGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#140D3A"/><stop offset="0.55" stop-color="#3A22B0"/><stop offset="1" stop-color="${primary}"/></linearGradient><radialGradient id="set-glowCyan" cx="0.1" cy="0.95" r="0.7"><stop offset="0" stop-color="${accent}" stop-opacity="0.45"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient><radialGradient id="set-glowPink" cx="0.95" cy="0.05" r="0.6"><stop offset="0" stop-color="#F472B6" stop-opacity="0.30"/><stop offset="1" stop-color="#F472B6" stop-opacity="0"/></radialGradient></defs>${['brandGrad', 'glowCyan', 'glowPink'].map((id) => html`<rect width="1080" height="1350" fill="url(#set-${id})"/>`)}<g font-family="${FONT}" font-weight="800" font-size="150" fill="#ffffff">${W.colours.post.map((line, i) => html`<text x="90" y="${520 + i * 170}">${line}</text>`)}</g></svg>`;

/** Both pictures, or '' while one of the two is no colour (nothing is guessed). */
export function colourSample(colours) {
  if (!HEX.test(colours.primary ?? '') || !HEX.test(colours.accent ?? '')) return '';
  const shot = (view, name) => html`<li>${view}<span class="set-hint">${name}</span></li>`;
  return html`<figure class="set-sample set-colours"><figcaption class="set-hint">${W.sample.title}</figcaption><ul>${shot(videoView(colours), W.colours.video)}${shot(postView(colours), W.colours.picture)}</ul></figure>`;
}
