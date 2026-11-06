// R4-V2 P3-B1: the lead card on Today: the one next thing to do (marker, title with one accent word, context, facts, one
// primary button, an optional quiet link, an optional tilted poster) and its "published" moment (a 167 ms stamp pop).
// The jobline is NOT a live region: whoever fills it also calls announce('polite', ...) (X9, only two live regions).
import { html } from '../core/dom.js';
import { button, icon, safeLang, fmt, fmtHtml } from './button.js';
import { titleWithAccent } from './page-header.js';

const TONES = Object.freeze({ good: ' fact-good', warn: ' fact-warn' });
const PLATFORM_ICON = Object.freeze({ youtube: 'yt', instagram: 'ig', facebook: 'fb' });
const TEXT = Object.freeze({
  factsLabel: 'Checks', liveNow: 'Live now', liveTitle: 'It is live.', liveWord: 'live', platformsLabel: 'Where it went',
  wentOut: '{video} went out on {platforms}.', wentOutAnywhere: '{video} went out.', platformDone: '{platform} · done',
  nextReview: 'Next: review “{title}”', finish: 'Done',
});

const facts = (list) => (list?.length
  ? html`<ul class="facts" aria-label="${TEXT.factsLabel}">${list.map((f) => html`<li class="fact${TONES[f.tone] ?? ''}">${icon(f.icon)}${f.text}</li>`)}</ul>`
  : '');

const posterSlot = (posterHtml) => (posterHtml
  ? html`<div class="hero-poster">${posterHtml}<div class="segs" data-frame="0" aria-hidden="true"><span></span><span></span><span></span><span></span></div></div>`
  : '');

/** nextActionCard({ marker, title, accentWord?, contextHtml?, facts?, primary, secondary?, poster? }); primary / secondary are button props. */
export function nextActionCard(props = {}) {
  const p = props;
  const actions = html`${p.primary ? button({ variant: 'neo', size: 'lg', ...p.primary }) : ''}${p.secondary ? button({ variant: 'quiet', ...p.secondary }) : ''}`;
  return html`<section class="next" aria-labelledby="h-next"><div><p class="marker mono">${p.marker}</p><h2 class="hero-title" id="h-next">${titleWithAccent(p.title, p.accentWord)}</h2>${p.contextHtml ? html`<p class="hero-ctx">${p.contextHtml}</p>` : ''}${facts(p.facts)}<div class="hero-actions">${actions}</div><p class="jobline" data-jobline></p></div>${posterSlot(p.poster)}</section>`;
}

const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** publishedMoment({ video: { title, short, lang?, poster? }, platforms: ['YouTube', ...], next: { id, short } | null }) */
export function publishedMoment({ video = {}, platforms = [], next = null } = {}) {
  const lang = safeLang(video.lang);
  const quoted = html`<q${lang ? html` lang="${lang}"` : ''}>${video.title}</q>`;
  const sentence = fmtHtml(platforms.length ? TEXT.wentOut : TEXT.wentOutAnywhere, { video: quoted, platforms: LIST.format(platforms.map(String)) });
  const pub = platforms.length
    ? html`<ul class="pubrow" aria-label="${TEXT.platformsLabel}">${platforms.map((name) => html`<li class="fact fact-good">${icon(PLATFORM_ICON[String(name).toLowerCase()] ?? 'check')}${fmt(TEXT.platformDone, { platform: name })}</li>`)}</ul>`
    : '';
  const go = next
    ? button({ variant: 'neo', size: 'lg', label: fmt(TEXT.nextReview, { title: next.short }), href: `#/videos/${encodeURIComponent(next.id)}`, action: 'ackpub' })
    : button({ variant: 'neo', size: 'lg', label: TEXT.finish, action: 'ackpub' });
  return html`<section class="next" aria-labelledby="h-next"><div><p class="marker mono live stamp">${icon('check')}${TEXT.liveNow}</p><h2 class="hero-title" id="h-next">${titleWithAccent(TEXT.liveTitle, TEXT.liveWord)}</h2><p class="hero-ctx">${sentence}</p>${pub}<div class="hero-actions">${go}</div></div>${posterSlot(video.poster)}</section>`;
}
