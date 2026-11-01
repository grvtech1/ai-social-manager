/**
 * Home → "My videos": every video in data\uploads\my-videos (posted or only recorded), with the
 * views of the posts linked to it in Stats → Published links, and every video the app published
 * (its chosen cover and each post's numbers). Click a card to play it here.
 * All layout via CSS classes (CSP blocks inline style="...").
 */
import { act, api, html, modal, num, fmtDate } from '../lib.js';
import { MY_VIDEOS } from '../strings.js';

const PLATFORM = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };
const SHORT = { youtube: 'YT', instagram: 'IG', facebook: 'FB' };

const views = (p) => (p.views === null || p.views === undefined ? '—' : num(p.views));
// Only plain https links become clickable (a stored javascript: or file link would run or open on click).
const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u ?? '')) ? u : null);
export const notLinkedNote = (name) => html`<p class="small muted">${MY_VIDEOS.playerNotLinkedLead} <strong>${name}</strong>.</p>`;
const when = (v) => (v.publishedAt
  ? MY_VIDEOS.when_posted(fmtDate(v.publishedAt, false))
  : MY_VIDEOS.when_folder(fmtDate(v.addedAt, false)));

// What a video's numbers say (src/analytics/why-views.js), in a few words for its card; the pop-up has the sentence.
const whyLine = (v) => (v.why && MY_VIDEOS.WHY_SHORT[v.why.key]
  ? html`<p class="small mv-why mv-why-${v.why.key}" title="${v.why.text}">${MY_VIDEOS.WHY_SHORT[v.why.key]}</p>`
  : '');

/** A post with no number yet where one should be: a button that asks for it again. */
const missingChip = (p) => html`<button class="mv-chip mv-chip-${p.platform} mv-chip-missing" type="button" data-collect="${p.id}" title="${MY_VIDEOS.chipMissingTitle(PLATFORM[p.platform] ?? p.platform)}">${SHORT[p.platform] ?? p.platform} ⟳</button>`;

function chips(v) {
  if (!v.posts.length) return html`<div class="mv-chips"><span class="mv-chip mv-chip-none">${MY_VIDEOS.chipNoLink}</span></div>`;
  return html`<div class="mv-chips">${v.posts.map((p) => {
    if (p.missing && v.source === 'app') return missingChip(p);
    return safeUrl(p.url)
      ? html`<a class="mv-chip mv-chip-${p.platform}" href="${p.url}" target="_blank" rel="noopener noreferrer" title="${MY_VIDEOS.chipOpenOn(PLATFORM[p.platform] ?? p.platform)}">${SHORT[p.platform] ?? p.platform} ${views(p)}</a>`
      : html`<span class="mv-chip mv-chip-${p.platform}">${SHORT[p.platform] ?? p.platform} ${views(p)}</span>`;
  })}</div>${v.source === 'app' && v.posts.some((p) => p.missing) ? html`<p class="small muted mv-missing">${MY_VIDEOS.chipMissingNote}</p>` : ''}`;
}

/** The section, or an empty state that names the folder. `data` = /api/my-videos (null if it failed). */
export function myVideosSection(data) {
  if (!data) return '';
  const list = data.videos ?? [];
  // (the hint's folder and link are built here, not in strings.js: html`` escapes interpolated strings)
  const hint = html`<p class="small muted mv-hint">${MY_VIDEOS.hintLead} <code>${data.folder}</code> ${MY_VIDEOS.hintLinkLead} <a href="#/analytics">${MY_VIDEOS.hintLinkLabel}</a>.</p>`;
  // C2 Slice 5: my-videos-published class hides this grid on phone (already on Videos page)
  const body = list.length
    ? html`<div class="grid g4 my-videos-published vid-grid">${list.map((v) => html`
        <div class="vid-card">
          <button class="mv-open" type="button" data-play="${v.name}" aria-label="Play: ${v.title}">
            <div class="vc-img mv-img">
              ${v.coverUrl ? html`<img src="${v.coverUrl}" alt="" loading="lazy" class="vc-img-cover">` : html`<div class="vc-placeholder">&#9654;</div>`}
              <span class="mv-play" aria-hidden="true">&#9654;</span>
            </div>
          </button>
          ${chips(v)}
          ${whyLine(v)}
          <div class="vc-t"><button class="mv-title" type="button" data-play="${v.name}">${v.title}</button></div>
          <div class="small muted">${when(v)}</div>
        </div>`)}
      </div>`
    : html`<div class="empty">${MY_VIDEOS.empty}</div>`;
  return html`
    <div class="home-vids-header">
      <h3 class="home-section-title">${MY_VIDEOS.sectionTitle}</h3>
      <a href="#/analytics" class="home-see-all">${MY_VIDEOS.numbersLink} &rarr;</a>
    </div>
    ${hint}
    ${body}`;
}

function player(v) {
  const links = v.posts.length
    ? html`<div class="mv-chips">${v.posts.map((p) => {
      const text = `${PLATFORM[p.platform] ?? p.platform}: ${views(p)} views${p.likes !== null && p.likes !== undefined ? ` · ${num(p.likes)} likes` : ''}${p.stayed ? ` · ${p.stayed}` : ''}`;
      return safeUrl(p.url) ? html`<a class="btn sm" href="${p.url}" target="_blank" rel="noopener noreferrer">${text}</a>` : html`<span class="btn sm">${text}</span>`;
    })}</div>`
    : notLinkedNote(v.name);
  modal(v.title, html`
    <video class="mv-player" controls autoplay playsinline preload="metadata" src="${v.videoUrl}" ${v.coverUrl ? html`poster="${v.coverUrl}"` : ''}></video>
    ${links}
    ${v.why && MY_VIDEOS.WHY_SHORT[v.why.key] ? html`<p class="small mv-why-full">${v.why.text} <a href="#/analytics">Stats → Why views?</a></p>` : ''}
    <p class="help">${v.source === 'app' ? 'Published by app' : v.name}${v.sizeMb === null || v.sizeMb === undefined ? '' : ` · ${num(v.sizeMb, 1)} MB`} · ${when(v)}</p>`.toString(), {
    onClose: () => document.querySelector('#modal-root video')?.pause(),
  });
}

/** Click a card → play the video in a pop-up; ⟳ on a post with no numbers asks for them again. */
export function wireMyVideos(el, data) {
  el.querySelectorAll('[data-play]').forEach((b) => {
    b.onclick = () => {
      const v = data?.videos?.find((x) => x.name === b.dataset.play);
      if (v?.videoUrl) player(v);
    };
  });
  el.querySelectorAll('[data-collect]').forEach((b) => {
    b.onclick = () => act(b, () => api('POST', `/api/posts/${encodeURIComponent(b.dataset.collect)}/collect`), 'Requested: numbers will appear in a minute.');
  });
}
