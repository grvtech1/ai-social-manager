// What Check, Post and My videos show for a video whose file he deleted (Settings, "Old files and disk room"): the day and
// where to watch it, under its cover; never a broken player and never "missing". Pure: values in, markup out.
import { html } from '../core/html.js';
import { ownFile } from '../core/own-path.js';
import { films as W } from '../strings/en.films.js';
import { STRINGS, fmt } from '../strings/en.js';

/** "3 Jan 2027"; '' for anything that is not a date. */
export const goneDay = (iso, timeZone) => (Number.isNaN(Date.parse(iso)) ? ''
  : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone }).format(new Date(iso)));

const WEB = /^https:\/\/[^\s"'<>]+$/i;

/** The links of the app's answer that are safe to show: an https address of a platform the app knows. */
export const watchable = (links) => (Array.isArray(links) ? links : [])
  .filter((l) => Object.hasOwn(STRINGS.post.platform, l?.platform) && WEB.test(String(l.url ?? '')));

export const linkView = ({ platform, url }) => html`<a class="tlink" href="${url}" target="_blank" rel="noopener noreferrer">${STRINGS.post.platform[platform]}</a>`;

/** "The video file was deleted from this computer on 3 Jan 2027. Watch it on YouTube and Instagram." ('' when nothing was deleted). */
export function goneLine(gone, timeZone) {
  if (!gone?.at) return '';
  const links = watchable(gone.links).map(linkView);
  const joined = links.map((link, i) => html`${i === 0 ? '' : i === links.length - 1 ? ` ${W.and} ` : ', '}${link}`);
  return html`<p class="film-gone">${fmt(W.gone, { date: goneDay(gone.at, timeZone) })}${links.length ? html` ${W.watch} ${joined}.` : ''}</p>`;
}

/** The cover with the line under it, where the player would stand. */
export const goneView = (gone, coverUrl, timeZone) => (gone?.at
  ? html`<figure class="film-gone-box">${ownFile(coverUrl) ? html`<img class="film-gone-cover" src="${coverUrl}" alt="">` : ''}<figcaption>${goneLine(gone, timeZone)}</figcaption></figure>`
  : '');
