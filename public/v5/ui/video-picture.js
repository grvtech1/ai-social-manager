// App v5: the small picture of a video, one drawing for every screen: its cover, else a still of his take, else a slip
// of paper with the first words of its title, as a script would start. The frame around it belongs to the screen.
import { html } from '../core/html.js';

const WORDS = 4;

export function slipWords(title) {
  const words = String(title ?? '').trim().split(/\s+/).filter(Boolean);
  return words.length > WORDS ? `${words.slice(0, WORDS).join(' ')}…` : words.join(' ');
}

// In a frame too small for words (a search line, a quiet row) the slip has the first letter of the title instead.
const initialOf = (title) => [...String(title ?? '').trim()][0]?.toUpperCase() ?? '';

/** The address of its picture, or '' when it has none and gets a slip. */
export const pictureOf = (video) => video.coverUrl || video.frameUrl || '';

export function videoPicture(video, { lazy = false, tiny = false, words = slipWords(video.title) } = {}) {
  const src = pictureOf(video);
  if (!src) return html`<span class="pt${tiny ? ' initial' : ''}" aria-hidden="true"${video.lang ? html` lang="${video.lang}"` : ''}>${tiny ? initialOf(video.title) : words}</span>`;
  return html`<img src="${src}" alt=""${lazy ? html` loading="lazy"` : ''} decoding="async" data-title="${video.title}"${tiny ? html` data-tiny="1"` : ''}>`;
}

/** A picture that did not load (its file is gone, or the still could not be made) turns into the slip. For a capture listener. */
export function onPictureError(ev) {
  const { title, tiny } = ev.target.dataset ?? {};
  if (ev.target.tagName !== 'IMG' || title === undefined) return;
  ev.target.parentElement.classList.add('nopic');
  ev.target.replaceWith(Object.assign(ev.target.ownerDocument.createElement('span'), { className: tiny ? 'pt initial' : 'pt', textContent: tiny ? initialOf(title) : slipWords(title) }));
}
